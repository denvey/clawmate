import crypto from "node:crypto";
import { ClawMateError } from "../errors";
import { JsonCollectionStore } from "./store";
import type { DailyPlan, SetDailyPlanInput } from "./types";

const MAX_DAILY_PLANS = 180;

export interface LocalDailyPlanServiceOptions {
  agentId?: string;
  workspaceId?: string;
  legacyAgentId?: string;
  rootDir?: string;
  now?: () => Date;
}

export function localDateKey(date = new Date()): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function timeZoneParts(date: Date, timeZone: string): Record<string, number> {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts
    .filter((part) => part.type !== "literal")
    .map((part) => [part.type, Number(part.value)]));
}

export function dateKeyInTimeZone(date: Date, timeZone: string): string {
  const parts = timeZoneParts(date, timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

function utcForZonedMidnight(year: number, month: number, day: number, timeZone: string): Date {
  const desiredUtc = Date.UTC(year, month - 1, day);
  let candidate = desiredUtc;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = timeZoneParts(new Date(candidate), timeZone);
    const representedUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    candidate -= representedUtc - desiredUtc;
  }
  return new Date(candidate);
}

export function dayRangeInTimeZone(date: string, timeZone: string): { since: string; until: string } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) {
    throw new ClawMateError("每日计划日期无效", { code: "XINMO_DAILY_PLAN_INVALID_DATE" });
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarDate.getUTCFullYear() !== year
    || calendarDate.getUTCMonth() !== month - 1
    || calendarDate.getUTCDate() !== day
  ) {
    throw new ClawMateError("每日计划日期无效", { code: "XINMO_DAILY_PLAN_INVALID_DATE" });
  }
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  const start = utcForZonedMidnight(year, month, day, timeZone);
  const end = utcForZonedMidnight(
    next.getUTCFullYear(),
    next.getUTCMonth() + 1,
    next.getUTCDate(),
    timeZone,
  );
  if (dateKeyInTimeZone(start, timeZone) !== date) {
    throw new ClawMateError("每日计划日期或时区无效", { code: "XINMO_DAILY_PLAN_INVALID_DATE" });
  }
  return { since: start.toISOString(), until: end.toISOString() };
}

export function localDayRange(date: string): { since: string; until: string } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) {
    throw new ClawMateError("每日计划日期无效", { code: "XINMO_DAILY_PLAN_INVALID_DATE" });
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const start = new Date(year, month - 1, day);
  if (start.getFullYear() !== year || start.getMonth() !== month - 1 || start.getDate() !== day) {
    throw new ClawMateError("每日计划日期无效", { code: "XINMO_DAILY_PLAN_INVALID_DATE" });
  }
  const end = new Date(year, month - 1, day + 1);
  return { since: start.toISOString(), until: end.toISOString() };
}

export class LocalDailyPlanService {
  private readonly plans: JsonCollectionStore<DailyPlan>;
  private readonly now: () => Date;

  constructor(options: LocalDailyPlanServiceOptions = {}) {
    this.plans = new JsonCollectionStore<DailyPlan>({ ...options, fileName: "daily-plans.json" });
    this.now = options.now ?? (() => new Date());
  }

  async getPlan(date = localDateKey(this.now())): Promise<DailyPlan | null> {
    localDayRange(date);
    return (await this.plans.list()).find((plan) => plan.date === date) ?? null;
  }

  async setPlan(input: SetDailyPlanInput): Promise<DailyPlan> {
    localDayRange(input.date);
    const taskIds = [...new Set(input.taskIds.map((id) => id.trim()).filter(Boolean))];
    if (taskIds.length > 100) {
      throw new ClawMateError("每日计划最多包含 100 个任务", {
        code: "XINMO_DAILY_PLAN_TOO_LARGE",
      });
    }
    const note = input.note?.trim() || undefined;
    const timestamp = this.now().toISOString();
    return this.plans.transaction((items) => {
      const index = items.findIndex((plan) => plan.date === input.date);
      const current = index >= 0 ? items[index] : undefined;
      const actualRevision = current?.revision ?? 0;
      if (input.expectedRevision !== undefined && input.expectedRevision !== actualRevision) {
        throw new ClawMateError("每日计划已更新，请刷新后重试", {
          code: "XINMO_REVISION_CONFLICT",
          details: { expectedRevision: input.expectedRevision, actualRevision },
        });
      }
      const plan: DailyPlan = {
        id: current?.id ?? `daily_${crypto.randomUUID()}`,
        revision: actualRevision + 1,
        createdAt: current?.createdAt ?? timestamp,
        updatedAt: timestamp,
        date: input.date,
        taskIds,
        note,
      };
      if (index >= 0) items[index] = plan;
      else items.push(plan);
      items.sort((a, b) => b.date.localeCompare(a.date));
      return { items: items.slice(0, MAX_DAILY_PLANS), result: plan };
    });
  }
}
