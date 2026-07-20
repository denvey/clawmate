import crypto from "node:crypto";
import { ClawMateError } from "../errors";
import { asRecord, asRecords, runJsonCommand } from "./cli";
import type { JsonCommandRunner } from "./cli";
import type { TaskProvider } from "./ports";
import type { CreateTaskInput, Task, TaskPriority, TaskQuery, TaskStatus, TaskTier, UpdateTaskInput } from "./types";

interface XinmoTaskMetadata {
  schemaVersion: 1 | 2 | 3;
  status?: TaskStatus;
  priority?: TaskPriority;
  tier?: TaskTier;
  objectiveId?: string;
  keyResultId?: string;
  projectId?: string;
  managedTaskListId?: string;
  classification?: Task["classification"];
  origin?: Task["origin"];
  estimatedPomodoros?: number;
  completedPomodoros?: number;
  tags?: string[];
  codexThreadId?: string;
  workflowState?: Task["workflowState"];
  acceptanceCriteria?: string[];
  acceptanceEvidence?: string[];
  reviewNote?: string;
}

export interface FeishuTaskProviderOptions {
  command?: string;
  identity?: "user" | "bot";
  scope?: "assigned" | "related";
  timeoutMs?: number;
  maxPages?: number;
  runner?: JsonCommandRunner;
}

const FEISHU_TASK_CAPABILITIES = {
  create: true,
  update: true,
  delete: true,
  subtasks: false,
  assignees: true,
  reminders: true,
  customFields: true,
  comments: true,
} as const;

function parseTimestamp(value: unknown, fallback = new Date(0).toISOString()): string {
  if (typeof value !== "string" && typeof value !== "number") return fallback;
  const source = String(value).trim();
  if (!source) return fallback;
  const millis = /^\d+$/.test(source) ? Number(source) : Date.parse(source);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : fallback;
}

function revisionFrom(value: unknown): number {
  const timestamp = Date.parse(parseTimestamp(value));
  return Number.isFinite(timestamp) ? Math.max(1, Math.floor(timestamp)) : 1;
}

function decodeMetadata(value: unknown): XinmoTaskMetadata {
  if (typeof value !== "string" || !value.trim()) return { schemaVersion: 1 };
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64").toString("utf8")) as Partial<XinmoTaskMetadata>;
    return parsed.schemaVersion === 1 || parsed.schemaVersion === 2 || parsed.schemaVersion === 3
      ? parsed as XinmoTaskMetadata
      : { schemaVersion: 1 };
  } catch {
    return { schemaVersion: 1 };
  }
}

function encodeMetadata(metadata: XinmoTaskMetadata): string {
  return Buffer.from(JSON.stringify(metadata), "utf8").toString("base64");
}

function firstString(records: Record<string, unknown>[], key: string): string | undefined {
  for (const record of records) {
    if (typeof record[key] === "string" && record[key]) return record[key] as string;
  }
  return undefined;
}

function taskRecordFromPayload(payload: unknown): Record<string, unknown> {
  const root = asRecord(payload);
  const data = asRecord(root.data);
  return asRecord(root.task ?? data.task ?? root);
}

function taskItemsFromPayload(payload: unknown): { items: Record<string, unknown>[]; hasMore: boolean; pageToken?: string } {
  const root = asRecord(payload);
  const data = asRecord(root.data);
  const source = Object.keys(data).length > 0 ? data : root;
  return {
    items: asRecords(source.items),
    hasMore: source.has_more === true,
    pageToken: typeof source.page_token === "string" ? source.page_token : undefined,
  };
}

export function mapFeishuTask(raw: Record<string, unknown>): Task {
  const metadata = decodeMetadata(raw.extra);
  const due = asRecord(raw.due);
  const tasklists = asRecords(raw.tasklists);
  const listIds = tasklists.map((item) => item.tasklist_guid).filter((id): id is string => typeof id === "string" && Boolean(id));
  const members = asRecords(raw.members);
  const rawStatus = raw.status === "done" ? "completed" : "todo";
  const status = rawStatus === "completed" ? "completed" : metadata.status === "in_progress" ? "in_progress" : "todo";
  const createdAt = parseTimestamp(raw.created_at);
  const updatedAt = parseTimestamp(raw.updated_at, createdAt);
  const completedAt = status === "completed" ? parseTimestamp(raw.completed_at, updatedAt) : undefined;
  const id = typeof raw.guid === "string" ? raw.guid : String(raw.task_id ?? "");
  const url = typeof raw.url === "string" ? raw.url : undefined;

  return {
    id,
    revision: revisionFrom(raw.updated_at ?? raw.created_at),
    createdAt,
    updatedAt,
    title: typeof raw.summary === "string" ? raw.summary : "",
    description: typeof raw.description === "string" && raw.description ? raw.description : undefined,
    listId: metadata.managedTaskListId ?? firstString(tasklists, "tasklist_guid"),
    listIds,
    managedTaskListId: metadata.managedTaskListId,
    parentTaskId: typeof raw.parent_task_guid === "string" && raw.parent_task_guid ? raw.parent_task_guid : undefined,
    status,
    priority: metadata.priority ?? 1,
    tier: metadata.tier ?? (metadata.keyResultId ? "frog" : "side"),
    dueAt: due.timestamp ? parseTimestamp(due.timestamp) : undefined,
    completedAt,
    assigneeIds: members
      .filter((member) => member.role === "assignee" && typeof member.id === "string")
      .map((member) => member.id as string),
    objectiveId: metadata.objectiveId,
    keyResultId: metadata.keyResultId,
    projectId: metadata.projectId,
    classification: metadata.classification ?? {
      status: metadata.keyResultId ? "classified" : "unclassified",
      locked: false,
    },
    origin: metadata.origin ?? { type: "feishu", createdAt },
    estimatedPomodoros: metadata.estimatedPomodoros,
    completedPomodoros: metadata.completedPomodoros ?? 0,
    tags: [...(metadata.tags ?? [])],
    codexThreadId: metadata.codexThreadId,
    workflowState: metadata.workflowState,
    acceptanceCriteria: [...(metadata.acceptanceCriteria ?? [])],
    acceptanceEvidence: [...(metadata.acceptanceEvidence ?? [])],
    reviewNote: metadata.reviewNote,
    providerRef: { provider: "feishu", externalId: id, externalUrl: url },
  };
}

function taskMetadata(input: CreateTaskInput | UpdateTaskInput, current?: Task): XinmoTaskMetadata {
  const objectiveId = input.objectiveId === undefined ? current?.objectiveId : input.objectiveId ?? undefined;
  const keyResultId = input.keyResultId === undefined ? current?.keyResultId : input.keyResultId ?? undefined;
  const projectId = input.projectId === undefined ? current?.projectId : input.projectId ?? undefined;
  const estimatedPomodoros = input.estimatedPomodoros === undefined
    ? current?.estimatedPomodoros
    : input.estimatedPomodoros ?? undefined;
  return {
    schemaVersion: 3,
    status: "status" in input ? input.status ?? current?.status : current?.status,
    priority: input.priority ?? current?.priority ?? 1,
    tier: input.tier ?? current?.tier ?? (keyResultId ? "frog" : "side"),
    objectiveId,
    keyResultId,
    projectId,
    managedTaskListId: input.listId === undefined ? current?.managedTaskListId : input.listId ?? undefined,
    classification: input.classification
      ? { ...(current?.classification ?? { status: "unclassified", locked: false }), ...input.classification }
      : current?.classification ?? { status: keyResultId ? "classified" : "unclassified", locked: false },
    origin: "origin" in input && input.origin
      ? {
          type: input.origin.type ?? "feishu",
          agentId: input.origin.agentId,
          channel: input.origin.channel,
          createdAt: input.origin.createdAt ?? new Date().toISOString(),
        }
      : current?.origin ?? { type: "feishu", createdAt: new Date().toISOString() },
    estimatedPomodoros,
    completedPomodoros: "completedPomodoros" in input
      ? input.completedPomodoros ?? current?.completedPomodoros ?? 0
      : current?.completedPomodoros ?? 0,
    tags: input.tags ? [...input.tags] : [...(current?.tags ?? [])],
    codexThreadId: input.codexThreadId === undefined
      ? current?.codexThreadId
      : input.codexThreadId ?? undefined,
    workflowState: input.workflowState === undefined
      ? current?.workflowState
      : input.workflowState ?? undefined,
    acceptanceCriteria: input.acceptanceCriteria
      ? [...input.acceptanceCriteria]
      : [...(current?.acceptanceCriteria ?? [])],
    acceptanceEvidence: input.acceptanceEvidence
      ? [...input.acceptanceEvidence]
      : [...(current?.acceptanceEvidence ?? [])],
    reviewNote: input.reviewNote === undefined
      ? current?.reviewNote
      : input.reviewNote ?? undefined,
  };
}

function duePayload(value: string | undefined): { timestamp: string; is_all_day: boolean } | undefined {
  if (!value) return undefined;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    throw new ClawMateError("飞书任务截止时间无效", { code: "XINMO_FEISHU_INVALID_DUE" });
  }
  return { timestamp: String(timestamp), is_all_day: false };
}

function assertExpectedRevision(task: Task, expectedRevision?: number): void {
  if (expectedRevision !== undefined && task.revision !== expectedRevision) {
    throw new ClawMateError("飞书任务已更新，请刷新后重试", {
      code: "XINMO_REVISION_CONFLICT",
      details: { expectedRevision, actualRevision: task.revision },
    });
  }
}

export class FeishuTaskProvider implements TaskProvider {
  readonly name = "feishu";
  readonly capabilities = FEISHU_TASK_CAPABILITIES;
  private readonly command: string;
  private readonly identity: "user" | "bot";
  private readonly scope: "assigned" | "related";
  private readonly timeoutMs: number;
  private readonly maxPages: number;
  private readonly runner: JsonCommandRunner;

  constructor(options: FeishuTaskProviderOptions = {}) {
    this.command = options.command ?? "lark-cli";
    this.identity = options.identity ?? "user";
    this.scope = options.scope ?? "assigned";
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.maxPages = options.maxPages ?? 10;
    this.runner = options.runner ?? runJsonCommand;
  }

  private run(args: string[], retries = 0): Promise<unknown> {
    return this.runner(this.command, args, {
      timeoutMs: this.timeoutMs,
      retries,
      env: {
        LARKSUITE_CLI_NO_UPDATE_NOTIFIER: "1",
        LARKSUITE_CLI_NO_SKILLS_NOTIFIER: "1",
      },
    });
  }

  async listTasks(query: TaskQuery = {}): Promise<Task[]> {
    if (this.scope === "related") {
      const args = ["task", "+get-related-tasks"];
      const statuses = query.statuses ?? [];
      if (statuses.length > 0 && statuses.every((status) => status !== "completed")) {
        args.push("--include-complete=false");
      }
      args.push("--page-limit", String(this.maxPages), "--as", this.identity, "--json");
      const pageResult = taskItemsFromPayload(await this.run(args, 2));
      let tasks = pageResult.items.map(mapFeishuTask).filter((task) => task.id);
      if (query.statuses?.length) tasks = tasks.filter((task) => query.statuses!.includes(task.status));
      if (query.objectiveId) tasks = tasks.filter((task) => task.objectiveId === query.objectiveId);
      if (query.keyResultId) tasks = tasks.filter((task) => task.keyResultId === query.keyResultId);
      if (query.projectId) tasks = tasks.filter((task) => task.projectId === query.projectId);
      if (query.classificationStatuses?.length) tasks = tasks.filter((task) => query.classificationStatuses!.includes(task.classification.status));
      if (query.assigneeId) tasks = tasks.filter((task) => task.assigneeIds.includes(query.assigneeId!));
      if (query.dueBefore) {
        const cutoff = Date.parse(query.dueBefore);
        tasks = tasks.filter((task) => task.dueAt && Date.parse(task.dueAt) <= cutoff);
      }
      if (query.dueAfter) {
        const cutoff = Date.parse(query.dueAfter);
        tasks = tasks.filter((task) => task.dueAt && Date.parse(task.dueAt) >= cutoff);
      }
      tasks.sort((a, b) => b.priority - a.priority || (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999"));
      return query.limit ? tasks.slice(0, query.limit) : tasks;
    }
    const params: Record<string, unknown> = { page_size: 100, type: "my_tasks", user_id_type: "open_id" };
    const statuses = query.statuses ?? [];
    if (statuses.length > 0 && statuses.every((status) => status === "completed")) params.completed = true;
    if (statuses.length > 0 && statuses.every((status) => status !== "completed")) params.completed = false;

    const rawItems: Record<string, unknown>[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < this.maxPages; page += 1) {
      if (pageToken) params.page_token = pageToken;
      const payload = await this.run([
        "task", "tasks", "list", "--as", this.identity,
        "--params", JSON.stringify(params), "--format", "json",
      ], 2);
      const pageResult = taskItemsFromPayload(payload);
      rawItems.push(...pageResult.items);
      if (!pageResult.hasMore || !pageResult.pageToken || (query.limit && rawItems.length >= query.limit)) break;
      pageToken = pageResult.pageToken;
    }

    let tasks = rawItems.map(mapFeishuTask).filter((task) => task.id);
    if (query.statuses?.length) tasks = tasks.filter((task) => query.statuses!.includes(task.status));
    if (query.objectiveId) tasks = tasks.filter((task) => task.objectiveId === query.objectiveId);
    if (query.keyResultId) tasks = tasks.filter((task) => task.keyResultId === query.keyResultId);
    if (query.projectId) tasks = tasks.filter((task) => task.projectId === query.projectId);
    if (query.classificationStatuses?.length) tasks = tasks.filter((task) => query.classificationStatuses!.includes(task.classification.status));
    if (query.assigneeId) tasks = tasks.filter((task) => task.assigneeIds.includes(query.assigneeId!));
    if (query.dueBefore) {
      const cutoff = Date.parse(query.dueBefore);
      tasks = tasks.filter((task) => task.dueAt && Date.parse(task.dueAt) <= cutoff);
    }
    if (query.dueAfter) {
      const cutoff = Date.parse(query.dueAfter);
      tasks = tasks.filter((task) => task.dueAt && Date.parse(task.dueAt) >= cutoff);
    }
    tasks.sort((a, b) => b.priority - a.priority || (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999"));
    return query.limit ? tasks.slice(0, query.limit) : tasks;
  }

  async getTask(id: string): Promise<Task | null> {
    try {
      const payload = await this.run([
        "task", "tasks", "get", "--as", this.identity,
        "--params", JSON.stringify({ task_guid: id, user_id_type: "open_id" }), "--format", "json",
      ], 2);
      const raw = taskRecordFromPayload(payload);
      return Object.keys(raw).length > 0 ? mapFeishuTask(raw) : null;
    } catch (error) {
      if (error instanceof Error && /not found|不存在|404/i.test(error.message)) return null;
      throw error;
    }
  }

  async createTask(input: CreateTaskInput): Promise<Task> {
    const data: Record<string, unknown> = {
      summary: input.title.trim(),
      client_token: input.idempotencyKey
        ? crypto.createHash("sha256").update(input.idempotencyKey).digest("hex").slice(0, 32)
        : crypto.randomUUID(),
      extra: encodeMetadata(taskMetadata(input)),
    };
    if (!data.summary) throw new ClawMateError("任务标题不能为空", { code: "XINMO_TASK_TITLE_REQUIRED" });
    if (input.description) data.description = input.description;
    const due = duePayload(input.dueAt);
    if (due) data.due = due;
    if (input.assigneeIds?.length) {
      data.members = input.assigneeIds.map((id) => ({ id, type: "user", role: "assignee" }));
    }
    if (input.listId) data.tasklists = [{ tasklist_guid: input.listId }];

    const payload = await this.run([
      "task", "tasks", "create", "--as", this.identity,
      "--params", JSON.stringify({ user_id_type: "open_id" }),
      "--data", JSON.stringify(data), "--format", "json",
    ]);
    const created = mapFeishuTask(taskRecordFromPayload(payload));
    if (!created.id) throw new ClawMateError("飞书未返回新任务 ID", { code: "XINMO_FEISHU_INVALID_RESPONSE" });
    return created;
  }

  async updateTask(id: string, input: UpdateTaskInput): Promise<Task> {
    const current = await this.getTask(id);
    if (!current) throw new ClawMateError(`任务不存在: ${id}`, { code: "XINMO_ENTITY_NOT_FOUND" });
    assertExpectedRevision(current, input.expectedRevision);
    const data: Record<string, unknown> = { extra: encodeMetadata(taskMetadata(input, current)) };
    if (input.title !== undefined) data.summary = input.title.trim();
    if (input.description !== undefined) data.description = input.description ?? "";
    if (input.dueAt !== undefined) data.due = input.dueAt === null ? null : duePayload(input.dueAt);
    if (input.assigneeIds !== undefined) {
      data.members = input.assigneeIds.map((memberId) => ({ id: memberId, type: "user", role: "assignee" }));
    }
    if (input.listId !== undefined) {
      const preserved = (current.listIds ?? []).filter((listId) => listId !== current.managedTaskListId);
      const nextListIds = [...new Set([...preserved, ...(input.listId ? [input.listId] : [])])];
      data.tasklists = nextListIds.map((tasklist_guid) => ({ tasklist_guid }));
    }

    await this.run([
      "task", "tasks", "patch", "--as", this.identity,
      "--params", JSON.stringify({ task_guid: id, user_id_type: "open_id" }),
      "--data", JSON.stringify(data), "--format", "json",
    ]);
    if (input.status === "completed" && current.status !== "completed") {
      await this.run(["task", "+complete", "--task-id", id, "--as", this.identity, "--json"]);
    } else if (input.status && input.status !== "completed" && current.status === "completed") {
      await this.run(["task", "+reopen", "--task-id", id, "--as", this.identity, "--json"]);
    }
    const updated = await this.getTask(id);
    if (!updated) throw new ClawMateError("更新后无法读取飞书任务", { code: "XINMO_FEISHU_INVALID_RESPONSE" });
    return updated;
  }

  completeTask(id: string, expectedRevision?: number): Promise<Task> {
    return this.updateTask(id, { status: "completed", expectedRevision });
  }

  reopenTask(id: string, expectedRevision?: number): Promise<Task> {
    return this.updateTask(id, { status: "todo", expectedRevision });
  }

  async deleteTask(id: string, expectedRevision?: number, confirmed = false): Promise<void> {
    if (!confirmed) {
      throw new ClawMateError("删除飞书任务需要用户明确确认", {
        code: "XINMO_CONFIRMATION_REQUIRED",
      });
    }
    const current = await this.getTask(id);
    if (!current) return;
    assertExpectedRevision(current, expectedRevision);
    await this.run([
      "task", "tasks", "delete", "--as", this.identity,
      "--task-guid", id, "--format", "json", "--yes",
    ]);
  }
}
