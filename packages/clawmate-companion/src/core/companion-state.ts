import crypto from "node:crypto";
import { ClawMateError } from "./errors";
import { JsonCollectionStore } from "./productivity/store";

export type RelationshipDimensionKey = "trust" | "closeness" | "rapport";

export type RelationshipDelta =
  | "major_decrease"
  | "minor_decrease"
  | "neutral"
  | "minor_increase"
  | "major_increase";

export const RELATIONSHIP_DELTA_VALUES: Record<RelationshipDelta, number> = {
  major_decrease: -8,
  minor_decrease: -3,
  neutral: 0,
  minor_increase: 3,
  major_increase: 8,
};

export const RELATIONSHIP_DIMENSIONS: RelationshipDimensionKey[] = ["trust", "closeness", "rapport"];

const DIMENSION_MIN = 0;
const DIMENSION_MAX = 100;
const DIMENSION_INITIAL = 30;
const DAILY_NET_CHANGE_CAP = 12;
const FACTS_LIMIT = 100;
const PERSONALITY_FACTOR_MIN = 0.5;
const PERSONALITY_FACTOR_MAX = 1.5;

interface RelationshipRecord {
  id: "relationship";
  revision: number;
  createdAt: string;
  updatedAt: string;
  dimensions: Record<RelationshipDimensionKey, number>;
  dailyNet: { date: string; changes: Record<RelationshipDimensionKey, number> };
  interactions: number;
  lastSettledAt: string | null;
}

export type RevealedFactKind = "setting" | "experience";

export interface RevealedFact {
  id: string;
  kind: RevealedFactKind;
  content: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface RelationshipStateView {
  dimensions: Record<RelationshipDimensionKey, number>;
  stage: string;
  interactions: number;
  lastSettledAt: string | null;
}

export interface SettleRelationshipResult {
  state: RelationshipStateView;
  applied: Partial<Record<RelationshipDimensionKey, number>>;
}

export interface CompanionStateServiceOptions {
  rootDir?: string;
  agentId?: string;
  now?: () => Date;
}

export function relationshipStage(dimensions: Record<RelationshipDimensionKey, number>): string {
  const average = RELATIONSHIP_DIMENSIONS
    .reduce((sum, key) => sum + dimensions[key], 0) / RELATIONSHIP_DIMENSIONS.length;
  if (average >= 80) return "知己";
  if (average >= 60) return "亲近";
  if (average >= 40) return "熟络";
  if (average >= 20) return "破冰";
  return "初识";
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function localDateKey(date: Date): string {
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function emptyDimensions(value: number): Record<RelationshipDimensionKey, number> {
  return { trust: value, closeness: value, rapport: value };
}

function emptyRelationship(timestamp: string): RelationshipRecord {
  return {
    id: "relationship",
    revision: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
    dimensions: emptyDimensions(DIMENSION_INITIAL),
    dailyNet: { date: "", changes: emptyDimensions(0) },
    interactions: 0,
    lastSettledAt: null,
  };
}

function toView(record: RelationshipRecord): RelationshipStateView {
  return {
    dimensions: { ...record.dimensions },
    stage: relationshipStage(record.dimensions),
    interactions: record.interactions,
    lastSettledAt: record.lastSettledAt,
  };
}

function normalizeFactor(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1;
  return clamp(value, PERSONALITY_FACTOR_MIN, PERSONALITY_FACTOR_MAX);
}

export class CompanionStateService {
  private readonly relationship: JsonCollectionStore<RelationshipRecord>;
  private readonly facts: JsonCollectionStore<RevealedFact>;
  private readonly now: () => Date;

  constructor(options: CompanionStateServiceOptions = {}) {
    this.relationship = new JsonCollectionStore<RelationshipRecord>({
      rootDir: options.rootDir,
      agentId: options.agentId,
      fileName: "companion-relationship.json",
    });
    this.facts = new JsonCollectionStore<RevealedFact>({
      rootDir: options.rootDir,
      agentId: options.agentId,
      fileName: "companion-facts.json",
    });
    this.now = options.now ?? (() => new Date());
  }

  async getRelationship(): Promise<RelationshipStateView> {
    const items = await this.relationship.list();
    return toView(items[0] ?? emptyRelationship(this.now().toISOString()));
  }

  async settleRelationship(
    deltas: Partial<Record<RelationshipDimensionKey, RelationshipDelta>>,
    options: { personalityFactors?: Partial<Record<RelationshipDimensionKey, number>> } = {},
  ): Promise<SettleRelationshipResult> {
    const entries = Object.entries(deltas) as Array<[RelationshipDimensionKey, RelationshipDelta]>;
    if (entries.length === 0) {
      throw new ClawMateError("至少提供一个关系维度的枚举增量", { code: "XINMO_RELATIONSHIP_DELTA_REQUIRED" });
    }
    for (const [key, delta] of entries) {
      if (!RELATIONSHIP_DIMENSIONS.includes(key)) {
        throw new ClawMateError(`不支持的关系维度: ${key}`, { code: "XINMO_RELATIONSHIP_DIMENSION_INVALID" });
      }
      if (!(delta in RELATIONSHIP_DELTA_VALUES)) {
        throw new ClawMateError(`关系增量必须是枚举值: ${String(delta)}`, { code: "XINMO_RELATIONSHIP_DELTA_INVALID" });
      }
    }

    const nowDate = this.now();
    const timestamp = nowDate.toISOString();
    const today = localDateKey(nowDate);

    return this.relationship.transaction((items) => {
      const record = items[0] ? { ...items[0], dimensions: { ...items[0].dimensions } } : emptyRelationship(timestamp);
      const dailyNet = record.dailyNet.date === today
        ? { date: today, changes: { ...record.dailyNet.changes } }
        : { date: today, changes: emptyDimensions(0) };

      const applied: Partial<Record<RelationshipDimensionKey, number>> = {};
      for (const [key, delta] of entries) {
        const base = RELATIONSHIP_DELTA_VALUES[delta];
        const factor = normalizeFactor(options.personalityFactors?.[key]);
        const current = record.dimensions[key];
        let change: number;
        if (base > 0) {
          // 越接近满值涨得越慢；负向变化不被人格系数放大。
          const diminishing = 0.5 + (DIMENSION_MAX - current) / (DIMENSION_MAX * 2);
          change = Math.round(base * factor * diminishing);
        } else {
          change = Math.round(base * Math.min(factor, 1));
        }
        const cappedNet = clamp(dailyNet.changes[key] + change, -DAILY_NET_CHANGE_CAP, DAILY_NET_CHANGE_CAP);
        change = cappedNet - dailyNet.changes[key];
        const next = clamp(current + change, DIMENSION_MIN, DIMENSION_MAX);
        change = next - current;
        record.dimensions[key] = next;
        dailyNet.changes[key] += change;
        applied[key] = change;
      }

      record.dailyNet = dailyNet;
      record.interactions += 1;
      record.lastSettledAt = timestamp;
      record.updatedAt = timestamp;
      record.revision += 1;

      return { items: [record], result: { state: toView(record), applied } };
    });
  }

  async listFacts(): Promise<RevealedFact[]> {
    const items = await this.facts.list();
    return [...items].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async revealFact(input: { kind: RevealedFactKind; content: string; id?: string }): Promise<RevealedFact> {
    const content = input.content.trim();
    if (!content) {
      throw new ClawMateError("角色事实内容不能为空", { code: "XINMO_FACT_CONTENT_REQUIRED" });
    }
    if (input.kind !== "setting" && input.kind !== "experience") {
      throw new ClawMateError(`不支持的角色事实类型: ${String(input.kind)}`, { code: "XINMO_FACT_KIND_INVALID" });
    }
    const timestamp = this.now().toISOString();
    return this.facts.transaction((items) => {
      if (input.id) {
        const index = items.findIndex((item) => item.id === input.id);
        if (index === -1) {
          throw new ClawMateError(`角色事实不存在: ${input.id}`, { code: "XINMO_FACT_NOT_FOUND" });
        }
        if (items[index].kind === "setting") {
          throw new ClawMateError("setting 类事实是既定设定，创建后不可修改", { code: "XINMO_FACT_SETTING_IMMUTABLE" });
        }
        const revised: RevealedFact = {
          ...items[index],
          kind: "experience",
          content,
          revision: items[index].revision + 1,
          updatedAt: timestamp,
        };
        const next = [...items];
        next[index] = revised;
        return { items: next, result: revised };
      }

      const duplicate = items.find((item) => item.kind === input.kind && item.content === content);
      if (duplicate) {
        return { items, result: duplicate };
      }
      const fact: RevealedFact = {
        id: `fact_${crypto.randomUUID()}`,
        kind: input.kind,
        content,
        revision: 1,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      // 超出上限时先移除最旧的 experience，保住既定 setting。
      let next = [...items, fact];
      if (next.length > FACTS_LIMIT) {
        const oldestExperience = next.find((item) => item.kind === "experience" && item.id !== fact.id);
        next = next.filter((item) => item.id !== (oldestExperience ?? next[0]).id);
      }
      return { items: next, result: fact };
    });
  }

  async deleteFact(id: string): Promise<void> {
    return this.facts.transaction((items) => {
      const index = items.findIndex((item) => item.id === id);
      if (index === -1) {
        throw new ClawMateError(`角色事实不存在: ${id}`, { code: "XINMO_FACT_NOT_FOUND" });
      }
      const next = [...items];
      next.splice(index, 1);
      return { items: next, result: undefined };
    });
  }

  async contextSummary(factsLimit = 8): Promise<string> {
    const [relationship, facts] = await Promise.all([this.getRelationship(), this.listFacts()]);
    const lines: string[] = [
      `当前关系阶段：${relationship.stage}（供角色把握语气，不要向用户播报数值）。`,
    ];
    const recentFacts = facts.slice(-Math.max(1, factsLimit));
    if (recentFacts.length > 0) {
      lines.push("角色已确立的事实，保持一致、不得矛盾：");
      for (const fact of recentFacts) {
        lines.push(`- [${fact.kind === "setting" ? "设定" : "经历"}] ${fact.content}`);
      }
    }
    return lines.join("\n");
  }
}
