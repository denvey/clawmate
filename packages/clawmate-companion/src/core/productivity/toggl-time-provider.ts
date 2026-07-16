import { ClawMateError } from "../errors";
import { asRecord, asRecords, runJsonCommand } from "./cli";
import type { JsonCommandRunner } from "./cli";
import type { TimeProvider } from "./ports";
import type { StartTimeEntryInput, TimeEntry, TimeReport, TimeReportQuery } from "./types";

export interface TogglTimeProviderOptions {
  command?: string;
  timeoutMs?: number;
  maxEntries?: number;
  runner?: JsonCommandRunner;
  now?: () => Date;
}

const TOGGL_CAPABILITIES = {
  create: true,
  update: false,
  delete: false,
  subtasks: false,
  assignees: false,
  reminders: false,
  customFields: false,
  comments: false,
} as const;

const TASK_TAG_PREFIX = "xinmo-task:";

function taskTag(taskId: string): string {
  return `${TASK_TAG_PREFIX}${Buffer.from(taskId, "utf8").toString("base64url")}`;
}

function taskIdFromTags(tags: string[]): string | undefined {
  const encoded = tags.find((tag) => tag.startsWith(TASK_TAG_PREFIX))?.slice(TASK_TAG_PREFIX.length);
  if (!encoded) return undefined;
  try {
    return Buffer.from(encoded, "base64url").toString("utf8") || undefined;
  } catch {
    return undefined;
  }
}

function validIso(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : undefined;
}

function revisionFrom(raw: Record<string, unknown>): number {
  const basis = validIso(raw.stop) ?? validIso(raw.start);
  return basis ? Math.max(1, Math.floor(Date.parse(basis) / 1000)) : 1;
}

function entryRecord(payload: unknown): Record<string, unknown> {
  const root = asRecord(payload);
  const data = asRecord(root.data);
  return asRecord(root.entry ?? data.entry ?? root);
}

export function mapTogglTimeEntry(raw: Record<string, unknown>, now = new Date()): TimeEntry | null {
  if (raw.running === false || raw.id === undefined || raw.id === null) return null;
  const startedAt = validIso(raw.start);
  if (!startedAt) throw new ClawMateError("Toggl 返回了无效的开始时间", { code: "XINMO_TOGGL_INVALID_RESPONSE" });
  const stoppedAt = validIso(raw.stop);
  const rawTags = Array.isArray(raw.tags) ? raw.tags.filter((tag): tag is string => typeof tag === "string") : [];
  const project = asRecord(raw.project);
  const id = String(raw.id);
  const durationSeconds = stoppedAt
    ? (typeof raw.duration === "number" && raw.duration >= 0
        ? Math.round(raw.duration)
        : Math.max(0, Math.round((Date.parse(stoppedAt) - Date.parse(startedAt)) / 1000)))
    : Math.max(0, Math.round((now.getTime() - Date.parse(startedAt)) / 1000));

  return {
    id,
    revision: revisionFrom(raw),
    createdAt: startedAt,
    updatedAt: stoppedAt ?? startedAt,
    taskId: taskIdFromTags(rawTags),
    description: typeof raw.description === "string" ? raw.description : "",
    project: typeof project.name === "string" ? project.name : undefined,
    tags: rawTags.filter((tag) => !tag.startsWith(TASK_TAG_PREFIX)),
    startedAt,
    stoppedAt,
    durationSeconds,
    providerRef: { provider: "toggl", externalId: id },
  };
}

export class TogglTimeProvider implements TimeProvider {
  readonly name = "toggl";
  readonly capabilities = TOGGL_CAPABILITIES;
  private readonly command: string;
  private readonly timeoutMs: number;
  private readonly maxEntries: number;
  private readonly runner: JsonCommandRunner;
  private readonly now: () => Date;

  constructor(options: TogglTimeProviderOptions = {}) {
    this.command = options.command ?? "toggl";
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.maxEntries = options.maxEntries ?? 10_000;
    this.runner = options.runner ?? runJsonCommand;
    this.now = options.now ?? (() => new Date());
  }

  private run(args: string[]): Promise<unknown> {
    return this.runner(this.command, args, { timeoutMs: this.timeoutMs });
  }

  async getCurrent(): Promise<TimeEntry | null> {
    return mapTogglTimeEntry(entryRecord(await this.run(["entry", "current", "--json"])), this.now());
  }

  async start(input: StartTimeEntryInput): Promise<TimeEntry> {
    const description = input.description.trim();
    if (!description) throw new ClawMateError("计时说明不能为空", { code: "XINMO_TIME_DESCRIPTION_REQUIRED" });
    const args = ["entry", "start", "--description", description];
    if (input.project) args.push("--project", input.project);
    if (input.startedAt) args.push("--start", input.startedAt);
    const tags = [...(input.tags ?? [])];
    if (input.taskId) tags.push(taskTag(input.taskId));
    for (const tag of tags) args.push("--tags", tag);
    args.push("--json");
    const entry = mapTogglTimeEntry(entryRecord(await this.run(args)), this.now());
    if (!entry) throw new ClawMateError("Toggl 未返回新计时", { code: "XINMO_TOGGL_INVALID_RESPONSE" });
    return entry;
  }

  async stop(stoppedAt?: string): Promise<TimeEntry | null> {
    if (stoppedAt) {
      const timestamp = Date.parse(stoppedAt);
      if (!Number.isFinite(timestamp)) throw new ClawMateError("计时停止时间无效", { code: "XINMO_TIME_INVALID_STOP" });
      if (Math.abs(timestamp - this.now().getTime()) > 60_000) {
        throw new ClawMateError("Toggl CLI 只能将当前计时停止在当前时间", {
          code: "XINMO_PROVIDER_OPERATION_UNSUPPORTED",
        });
      }
    }
    return mapTogglTimeEntry(entryRecord(await this.run(["entry", "stop", "--json"])), this.now());
  }

  async report(query: TimeReportQuery): Promise<TimeReport> {
    const since = Date.parse(query.since);
    const until = Date.parse(query.until);
    if (!Number.isFinite(since) || !Number.isFinite(until) || since >= until) {
      throw new ClawMateError("时间报表范围无效", { code: "XINMO_TIME_INVALID_REPORT_RANGE" });
    }
    const payload = await this.run([
      "entry", "list", "--since", query.since, "--until", query.until,
      "--number", String(this.maxEntries), "--json",
    ]);
    const rawEntries = Array.isArray(payload) ? asRecords(payload) : asRecords(asRecord(payload).entries);
    const entries = rawEntries
      .map((raw) => mapTogglTimeEntry(raw, this.now()))
      .filter((entry): entry is TimeEntry => Boolean(entry));
    const byTask: Record<string, number> = {};
    const byProject: Record<string, number> = {};
    let totalSeconds = 0;
    for (const entry of entries) {
      const startMs = Math.max(Date.parse(entry.startedAt), since);
      const stopMs = Math.min(entry.stoppedAt ? Date.parse(entry.stoppedAt) : this.now().getTime(), until);
      const duration = Math.max(0, Math.round((stopMs - startMs) / 1000));
      totalSeconds += duration;
      if (entry.taskId) byTask[entry.taskId] = (byTask[entry.taskId] ?? 0) + duration;
      if (entry.project) byProject[entry.project] = (byProject[entry.project] ?? 0) + duration;
    }
    return { entries, totalSeconds, byTask, byProject };
  }
}
