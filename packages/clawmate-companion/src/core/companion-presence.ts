import crypto from "node:crypto";
import { ClawMateError } from "./errors";
import { JsonCollectionStore } from "./productivity/store";
import type { HolidayInfo, WeatherInfo, WorldState } from "./world-state";

export interface PresenceQuietHours {
  start: string;
  end: string;
}

export interface PresenceRandomWindow {
  start: string;
  end: string;
}

export interface CompanionPresenceConfig {
  enabled: boolean;
  breakChat: boolean;
  randomChat: boolean;
  randomWindow: PresenceRandomWindow;
  maxPerDay: number;
  minGapMinutes: number;
  quietHours: PresenceQuietHours;
}

export const DEFAULT_PRESENCE_CONFIG: CompanionPresenceConfig = {
  enabled: false,
  breakChat: true,
  randomChat: true,
  randomWindow: { start: "10:00", end: "20:00" },
  maxPerDay: 3,
  minGapMinutes: 90,
  quietHours: { start: "22:30", end: "08:00" },
};

export type PresenceDenyReason =
  | "disabled"
  | "focus_running"
  | "quiet_hours"
  | "daily_cap"
  | "min_gap";

export interface PresenceGateResult {
  allowed: boolean;
  reason?: PresenceDenyReason;
}

export type CompanionPresenceMessageSource = "random" | "break";

export interface CompanionPresenceMessage {
  id: string;
  source: CompanionPresenceMessageSource;
  text: string;
  createdAt: string;
}

interface PresenceRecord {
  id: "companion-presence";
  revision: number;
  createdAt: string;
  updatedAt: string;
  lastTriggeredAt: string | null;
  triggerDate: string | null;
  triggersToday: number;
  cronRolledOn: string | null;
  messages?: CompanionPresenceMessage[];
}

const MAX_PRESENCE_MESSAGES = 20;
const MAX_PRESENCE_MESSAGE_LENGTH = 500;

export interface CompanionPresenceServiceOptions {
  agentId?: string;
  rootDir?: string;
  config?: Partial<CompanionPresenceConfig>;
  now?: () => Date;
}

export function parseTimeOfDay(value: string, label: string): number {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) {
    throw new ClawMateError(`${label}必须是 HH:MM 格式`, {
      code: "XINMO_PRESENCE_INVALID_TIME",
      details: { value },
    });
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

function localDateKey(date: Date): string {
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Quiet-hours check supporting overnight spans (e.g. 22:30–08:00). */
export function inQuietHours(minuteOfDay: number, quiet: PresenceQuietHours): boolean {
  const start = parseTimeOfDay(quiet.start, "静音开始时间");
  const end = parseTimeOfDay(quiet.end, "静音结束时间");
  if (start === end) return false;
  if (start < end) return minuteOfDay >= start && minuteOfDay < end;
  return minuteOfDay >= start || minuteOfDay < end;
}

export function normalizePresenceConfig(value: unknown): CompanionPresenceConfig {
  const source = (value && typeof value === "object" && !Array.isArray(value)
    ? value
    : {}) as Record<string, unknown>;
  const windowSource = (source.randomWindow && typeof source.randomWindow === "object"
    ? source.randomWindow
    : {}) as Record<string, unknown>;
  const quietSource = (source.quietHours && typeof source.quietHours === "object"
    ? source.quietHours
    : {}) as Record<string, unknown>;
  const text = (input: unknown, fallback: string): string =>
    typeof input === "string" && input.trim() ? input.trim() : fallback;
  const bounded = (input: unknown, fallback: number, min: number, max: number): number =>
    typeof input === "number" && Number.isFinite(input)
      ? Math.min(max, Math.max(min, Math.round(input)))
      : fallback;
  const config: CompanionPresenceConfig = {
    enabled: source.enabled === true,
    breakChat: source.breakChat !== false,
    randomChat: source.randomChat !== false,
    randomWindow: {
      start: text(windowSource.start, DEFAULT_PRESENCE_CONFIG.randomWindow.start),
      end: text(windowSource.end, DEFAULT_PRESENCE_CONFIG.randomWindow.end),
    },
    maxPerDay: bounded(source.maxPerDay, DEFAULT_PRESENCE_CONFIG.maxPerDay, 1, 10),
    minGapMinutes: bounded(source.minGapMinutes, DEFAULT_PRESENCE_CONFIG.minGapMinutes, 15, 12 * 60),
    quietHours: {
      start: text(quietSource.start, DEFAULT_PRESENCE_CONFIG.quietHours.start),
      end: text(quietSource.end, DEFAULT_PRESENCE_CONFIG.quietHours.end),
    },
  };
  // Validate times eagerly so a bad config fails at load, not at 2am in a cron.
  const windowStart = parseTimeOfDay(config.randomWindow.start, "随机窗口开始时间");
  const windowEnd = parseTimeOfDay(config.randomWindow.end, "随机窗口结束时间");
  if (windowStart >= windowEnd) {
    throw new ClawMateError("随机窗口开始时间必须早于结束时间", {
      code: "XINMO_PRESENCE_INVALID_WINDOW",
      details: { window: config.randomWindow },
    });
  }
  inQuietHours(0, config.quietHours);
  return config;
}

export class CompanionPresenceService {
  private readonly store: JsonCollectionStore<PresenceRecord>;
  private readonly config: CompanionPresenceConfig;
  private readonly now: () => Date;

  constructor(options: CompanionPresenceServiceOptions = {}) {
    this.store = new JsonCollectionStore<PresenceRecord>({
      agentId: options.agentId,
      rootDir: options.rootDir,
      fileName: "companion-presence.json",
    });
    this.config = { ...DEFAULT_PRESENCE_CONFIG, ...options.config };
    this.now = options.now ?? (() => new Date());
  }

  getConfig(): CompanionPresenceConfig {
    return { ...this.config };
  }

  /**
   * Deterministic gate for every proactive companion contact (random cron and
   * Desktop break trigger both land here through the presence_gate action).
   * When allowed, the trigger is recorded inside the same transaction, so
   * concurrent triggers cannot exceed the caps.
   */
  async gate(input: { focusRunning: boolean }): Promise<PresenceGateResult> {
    if (!this.config.enabled) return { allowed: false, reason: "disabled" };
    if (input.focusRunning) return { allowed: false, reason: "focus_running" };
    const nowDate = this.now();
    const minuteOfDay = nowDate.getHours() * 60 + nowDate.getMinutes();
    if (inQuietHours(minuteOfDay, this.config.quietHours)) {
      return { allowed: false, reason: "quiet_hours" };
    }
    const today = localDateKey(nowDate);
    const timestamp = nowDate.toISOString();
    return this.store.transaction<PresenceGateResult>((items) => {
      const record = items[0] ?? this.emptyRecord(timestamp);
      const triggersToday = record.triggerDate === today ? record.triggersToday : 0;
      if (triggersToday >= this.config.maxPerDay) {
        return { items, result: { allowed: false, reason: "daily_cap" as const } };
      }
      if (record.lastTriggeredAt) {
        const elapsedMinutes = (nowDate.getTime() - Date.parse(record.lastTriggeredAt)) / 60_000;
        if (elapsedMinutes >= 0 && elapsedMinutes < this.config.minGapMinutes) {
          return { items, result: { allowed: false, reason: "min_gap" as const } };
        }
      }
      const next: PresenceRecord = {
        ...record,
        lastTriggeredAt: timestamp,
        triggerDate: today,
        triggersToday: triggersToday + 1,
        updatedAt: timestamp,
        revision: record.revision + 1,
      };
      return { items: [next], result: { allowed: true } };
    });
  }

  /** True when the companion cron has not been re-rolled on the current local date. */
  async shouldRollCron(): Promise<boolean> {
    const record = (await this.store.list())[0];
    return record?.cronRolledOn !== localDateKey(this.now());
  }

  async recordCronRoll(): Promise<void> {
    const nowDate = this.now();
    const timestamp = nowDate.toISOString();
    await this.store.transaction((items) => {
      const record = items[0] ?? this.emptyRecord(timestamp);
      const next: PresenceRecord = {
        ...record,
        cronRolledOn: localDateKey(nowDate),
        updatedAt: timestamp,
        revision: record.revision + 1,
      };
      return { items: [next], result: undefined };
    });
  }

  /** Persist the exact proactive message sent by the isolated companion session. */
  async recordMessage(input: {
    id?: string;
    source: CompanionPresenceMessageSource;
    text: string;
  }): Promise<CompanionPresenceMessage> {
    const text = input.text.trim();
    if (!text) {
      throw new ClawMateError("陪伴消息不能为空", { code: "XINMO_PRESENCE_MESSAGE_EMPTY" });
    }
    if (text.length > MAX_PRESENCE_MESSAGE_LENGTH) {
      throw new ClawMateError(`陪伴消息不能超过 ${MAX_PRESENCE_MESSAGE_LENGTH} 个字符`, {
        code: "XINMO_PRESENCE_MESSAGE_TOO_LONG",
      });
    }
    const timestamp = this.now().toISOString();
    const id = input.id?.trim() || crypto.randomUUID();
    return this.store.transaction((items) => {
      const record = items[0] ?? this.emptyRecord(timestamp);
      const messages = record.messages ?? [];
      const existing = messages.find((message) => message.id === id);
      if (existing) return { items, result: existing };
      const message: CompanionPresenceMessage = { id, source: input.source, text, createdAt: timestamp };
      const next: PresenceRecord = {
        ...record,
        messages: [...messages, message].slice(-MAX_PRESENCE_MESSAGES),
        updatedAt: timestamp,
        revision: record.revision + 1,
      };
      return { items: [next], result: message };
    });
  }

  async listMessages(limit = 10): Promise<CompanionPresenceMessage[]> {
    const record = (await this.store.list())[0];
    const boundedLimit = Math.min(MAX_PRESENCE_MESSAGES, Math.max(0, Math.round(limit)));
    return (record?.messages ?? []).slice(-boundedLimit);
  }

  /** Draw a uniform five-field cron inside the configured daily window. */
  drawRandomCron(random: () => number = Math.random): string {
    const start = parseTimeOfDay(this.config.randomWindow.start, "随机窗口开始时间");
    const end = parseTimeOfDay(this.config.randomWindow.end, "随机窗口结束时间");
    const minuteOfDay = start + Math.floor(random() * Math.max(1, end - start));
    return `${minuteOfDay % 60} ${Math.floor(minuteOfDay / 60)} * * *`;
  }

  private emptyRecord(timestamp: string): PresenceRecord {
    return {
      id: "companion-presence",
      revision: 0,
      createdAt: timestamp,
      updatedAt: timestamp,
      lastTriggeredAt: null,
      triggerDate: null,
      triggersToday: 0,
      cronRolledOn: null,
      messages: [],
    };
  }
}

export interface DailyMood {
  key: string;
  label: string;
  line: string;
}

function dateSeed(date: Date): number {
  const key = localDateKey(date);
  let hash = 2166136261;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function weatherMood(weather: WeatherInfo | null): { key: string; label: string } | null {
  if (!weather) return null;
  const description = weather.description.toLowerCase();
  if (/雪|snow/.test(description)) return { key: "snow", label: "看到下雪的兴奋" };
  if (/雨|rain|drizzle|shower/.test(description)) return { key: "rain", label: "听雨天的温柔安静" };
  if (/晴|sun|clear/.test(description)) return { key: "sunny", label: "被太阳晒暖的明朗" };
  return null;
}

function holidayMood(holiday: HolidayInfo | null): { key: string; label: string } | null {
  if (!holiday) return null;
  if (holiday.daysUntil === 0) return { key: "holiday", label: `过${holiday.name}的雀跃` };
  return { key: "holiday-soon", label: `盼着${holiday.name}的期待` };
}

const FALLBACK_MOODS: ReadonlyArray<{ key: string; label: string }> = [
  { key: "calm", label: "平静从容" },
  { key: "energetic", label: "元气满满" },
  { key: "lazy", label: "有点慵懒" },
  { key: "chatty", label: "想找人说说话" },
];

/**
 * Derive the character's daily mood deterministically from date, world state,
 * and relationship stage. Same inputs always yield the same mood — the LLM
 * only narrates it, never chooses it.
 */
export function dailyMood(date: Date, world: WorldState | null, relationshipStage?: string): DailyMood {
  const picked =
    holidayMood(world?.holiday ?? null) ??
    weatherMood(world?.weather ?? null) ??
    (date.getDay() === 5
      ? { key: "friday", label: "周五傍晚式的轻快" }
      : date.getDay() === 1
        ? { key: "monday", label: "认真模式的沉稳" }
        : FALLBACK_MOODS[dateSeed(date) % FALLBACK_MOODS.length]);
  const closeness = relationshipStage === "亲近" || relationshipStage === "知己"
    ? "，对熟悉的人可以更放松随意"
    : "";
  return {
    key: picked.key,
    label: picked.label,
    line: `角色今日心情基调：${picked.label}${closeness}。仅用于把握语气与开场，不必向用户明说。`,
  };
}
