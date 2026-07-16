import crypto from "node:crypto";
import { ClawMateError } from "../errors";
import { JsonCollectionStore } from "./store";
import type { MemoryEntry, MemoryKind, MoodEntry, MoodSummary } from "./types";

export interface LocalMemoryServiceOptions {
  rootDir?: string;
  agentId?: string;
  now?: () => Date;
}

export interface SaveMemoryInput {
  kind: MemoryKind;
  content: string;
  tags?: string[];
  confirmed: boolean;
}

export interface LogMoodInput {
  mood: string;
  valence?: number;
  energy?: number;
  note?: string;
  recordedAt?: string;
}

function requireEntity<T extends { id: string }>(items: T[], id: string, label: string): number {
  const index = items.findIndex((item) => item.id === id);
  if (index === -1) throw new ClawMateError(`${label}不存在: ${id}`, { code: "XINMO_ENTITY_NOT_FOUND" });
  return index;
}

export class LocalMemoryService {
  private readonly memories: JsonCollectionStore<MemoryEntry>;
  private readonly moods: JsonCollectionStore<MoodEntry>;
  private readonly now: () => Date;

  constructor(options: LocalMemoryServiceOptions = {}) {
    this.memories = new JsonCollectionStore<MemoryEntry>({ ...options, fileName: "memories.json" });
    this.moods = new JsonCollectionStore<MoodEntry>({ ...options, fileName: "moods.json" });
    this.now = options.now ?? (() => new Date());
  }

  async listMemories(kind?: MemoryKind): Promise<MemoryEntry[]> {
    const entries = await this.memories.list();
    return entries
      .filter((entry) => entry.confirmed && (!kind || entry.kind === kind))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async saveMemory(input: SaveMemoryInput): Promise<MemoryEntry> {
    if (input.confirmed !== true) {
      throw new ClawMateError("只有用户明确确认的信息才能写入长期记忆", { code: "XINMO_MEMORY_CONFIRMATION_REQUIRED" });
    }
    const content = input.content.trim();
    if (!content) throw new ClawMateError("记忆内容不能为空", { code: "XINMO_MEMORY_CONTENT_REQUIRED" });
    const timestamp = this.now().toISOString();
    return this.memories.transaction((items) => {
      const duplicate = items.find((entry) => entry.kind === input.kind && entry.content === content);
      if (duplicate) {
        const next: MemoryEntry = {
          ...duplicate,
          tags: [...new Set([...(duplicate.tags ?? []), ...(input.tags ?? [])])],
          revision: duplicate.revision + 1,
          updatedAt: timestamp,
          confirmed: true,
        };
        items[items.indexOf(duplicate)] = next;
        return { items, result: next };
      }
      const entry: MemoryEntry = {
        id: `memory_${crypto.randomUUID()}`,
        revision: 1,
        createdAt: timestamp,
        updatedAt: timestamp,
        kind: input.kind,
        content,
        tags: [...(input.tags ?? [])],
        confirmed: true,
        providerRef: { provider: "local", externalId: "" },
      };
      entry.providerRef!.externalId = entry.id;
      return { items: [...items, entry], result: entry };
    });
  }

  async deleteMemory(id: string): Promise<void> {
    return this.memories.transaction((items) => {
      items.splice(requireEntity(items, id, "记忆"), 1);
      return { items, result: undefined };
    });
  }

  async clearMemories(): Promise<void> {
    return this.memories.transaction(() => ({ items: [], result: undefined }));
  }

  async contextSummary(limit = 12): Promise<string> {
    const memories = (await this.listMemories()).slice(0, Math.max(1, limit));
    if (memories.length === 0) return "";
    const labels: Record<MemoryKind, string> = {
      profile: "用户资料",
      preference: "偏好",
      style: "交流风格",
      goal_context: "目标背景",
    };
    return [
      "以下是用户明确确认并允许长期保存的心魔记忆；不得把未列出的推测当作事实：",
      ...memories.map((entry) => `- [${labels[entry.kind]}] ${entry.content}`),
      "用户可随时要求查看、删除或清空这些记忆。",
    ].join("\n");
  }

  async listMoods(since?: string, until?: string): Promise<MoodEntry[]> {
    const sinceMs = since ? Date.parse(since) : Number.NEGATIVE_INFINITY;
    const untilMs = until ? Date.parse(until) : Number.POSITIVE_INFINITY;
    return (await this.moods.list())
      .filter((entry) => {
        const timestamp = Date.parse(entry.recordedAt);
        return timestamp >= sinceMs && timestamp < untilMs;
      })
      .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
  }

  async logMood(input: LogMoodInput): Promise<MoodEntry> {
    const mood = input.mood.trim();
    if (!mood) throw new ClawMateError("情绪名称不能为空", { code: "XINMO_MOOD_REQUIRED" });
    const recordedAt = input.recordedAt ?? this.now().toISOString();
    if (!Number.isFinite(Date.parse(recordedAt))) {
      throw new ClawMateError("情绪记录时间无效", { code: "XINMO_MOOD_TIME_INVALID" });
    }
    const timestamp = this.now().toISOString();
    const entry: MoodEntry = {
      id: `mood_${crypto.randomUUID()}`,
      revision: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
      mood,
      valence: input.valence === undefined ? undefined : Math.min(2, Math.max(-2, input.valence)),
      energy: input.energy === undefined ? undefined : Math.min(5, Math.max(1, input.energy)),
      note: input.note?.trim() || undefined,
      recordedAt,
      providerRef: { provider: "local", externalId: "" },
    };
    entry.providerRef!.externalId = entry.id;
    return this.moods.transaction((items) => ({ items: [...items, entry], result: entry }));
  }

  async deleteMood(id: string): Promise<void> {
    return this.moods.transaction((items) => {
      items.splice(requireEntity(items, id, "情绪记录"), 1);
      return { items, result: undefined };
    });
  }

  async moodSummary(since: string, until: string): Promise<MoodSummary> {
    const entries = (await this.listMoods(since, until)).sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
    const valences = entries.filter((entry) => entry.valence !== undefined).map((entry) => entry.valence!);
    const energies = entries.filter((entry) => entry.energy !== undefined).map((entry) => entry.energy!);
    const moodCounts: Record<string, number> = {};
    for (const entry of entries) moodCounts[entry.mood] = (moodCounts[entry.mood] ?? 0) + 1;
    let trend: MoodSummary["trend"] = "insufficient_data";
    if (valences.length >= 4) {
      const middle = Math.floor(valences.length / 2);
      const first = valences.slice(0, middle).reduce((sum, value) => sum + value, 0) / middle;
      const secondValues = valences.slice(middle);
      const second = secondValues.reduce((sum, value) => sum + value, 0) / secondValues.length;
      trend = second - first > 0.35 ? "improving" : first - second > 0.35 ? "declining" : "stable";
    }
    return {
      since,
      until,
      entries: entries.length,
      averageValence: valences.length ? valences.reduce((sum, value) => sum + value, 0) / valences.length : undefined,
      averageEnergy: energies.length ? energies.reduce((sum, value) => sum + value, 0) / energies.length : undefined,
      moodCounts,
      trend,
    };
  }
}
