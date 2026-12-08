import crypto from "node:crypto";
import { ClawMateError } from "../errors";
import type { OkrProvider, TaskMutationContext, TaskProvider, TimeProvider } from "./ports";
import {
  assertTaskClassificationUpdateAllowed,
  assertTaskPomodoroUpdateAllowed,
  assertTaskUpdateAllowed,
  assertUniqueAiSession,
  resolveTaskAiBinding,
} from "./task-state";
import { resolveTaskPlanning } from "./task-planning";
import { JsonCollectionStore } from "./store";
import { normalizedClassification } from "./execution-services";
import type {
  CreateKeyResultInput,
  CreateObjectiveInput,
  CreateTaskInput,
  KeyResult,
  Objective,
  StartTimeEntryInput,
  Task,
  TaskQuery,
  TimeEntry,
  TimeReport,
  TimeReportQuery,
  UpdateTaskInput,
} from "./types";

interface LocalProviderOptions {
  rootDir?: string;
  agentId?: string;
  workspaceId?: string;
  legacyAgentId?: string;
  now?: () => Date;
}

const LOCAL_CAPABILITIES = {
  create: true,
  update: true,
  delete: true,
  subtasks: true,
  assignees: true,
  reminders: false,
  customFields: false,
  comments: false,
} as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function localEntityId(value: string | undefined, prefix: "objective" | "kr"): string {
  const candidate = value?.trim();
  if (!candidate) return `${prefix}_${crypto.randomUUID()}`;
  if (!new RegExp(`^${prefix}_[a-zA-Z0-9._-]{1,120}$`).test(candidate)) {
    throw new ClawMateError("本地目标 ID 无效", { code: "XINMO_INVALID_ENTITY_ID" });
  }
  return candidate;
}

function assertRevision(entity: { revision: number }, expectedRevision?: number): void {
  if (expectedRevision !== undefined && entity.revision !== expectedRevision) {
    throw new ClawMateError("数据已被其他客户端更新，请刷新后重试", {
      code: "XINMO_REVISION_CONFLICT",
      details: { expectedRevision, actualRevision: entity.revision },
    });
  }
}

function requireEntity<T>(items: T[], id: string, label: string): { entity: T; index: number } {
  const index = items.findIndex((item) => (item as { id?: string }).id === id);
  if (index === -1) {
    throw new ClawMateError(`${label}不存在: ${id}`, {
      code: "XINMO_ENTITY_NOT_FOUND",
      details: { id, label },
    });
  }
  return { entity: items[index], index };
}

function sortTasks(tasks: Task[]): Task[] {
  return [...tasks].sort((a, b) => {
    if (a.status === "completed" && b.status !== "completed") return 1;
    if (a.status !== "completed" && b.status === "completed") return -1;
    if (a.priority !== b.priority) return b.priority - a.priority;
    const aDue = a.dueAt ? Date.parse(a.dueAt) : Number.POSITIVE_INFINITY;
    const bDue = b.dueAt ? Date.parse(b.dueAt) : Number.POSITIVE_INFINITY;
    return aDue - bDue || a.createdAt.localeCompare(b.createdAt);
  });
}

function normalizedTask(task: Task): Task {
  return {
    ...task,
    ...resolveTaskAiBinding({}, task),
    lifecycleStage: task.lifecycleStage ?? "task",
    priority: task.priority ?? 1,
    tier: task.tier ?? (task.keyResultId ? "frog" : "side"),
    completedPomodoros: task.completedPomodoros ?? 0,
    pomodoroEventIds: [...(task.pomodoroEventIds ?? [])],
    classification: normalizedClassification(task.classification, task.keyResultId ? "classified" : "unclassified"),
    origin: task.origin ?? { type: "migration", createdAt: task.createdAt },
    acceptanceCriteria: [...(task.acceptanceCriteria ?? [])],
    acceptanceEvidence: [...(task.acceptanceEvidence ?? [])],
    acceptanceHistory: [...(task.acceptanceHistory ?? [])],
    blockedByTaskIds: [...(task.blockedByTaskIds ?? [])],
    relatedTaskIds: [...(task.relatedTaskIds ?? [])],
  };
}

export class LocalTaskProvider implements TaskProvider {
  readonly name = "local";
  readonly capabilities = LOCAL_CAPABILITIES;
  private readonly store: JsonCollectionStore<Task>;
  private readonly now: () => Date;

  constructor(options: LocalProviderOptions = {}) {
    this.store = new JsonCollectionStore<Task>({ ...options, fileName: "tasks.json" });
    this.now = options.now ?? (() => new Date());
  }

  async listTasks(query: TaskQuery = {}): Promise<Task[]> {
    let tasks = (await this.store.list()).map(normalizedTask);
    const lifecycleStages = query.lifecycleStages ?? ["task"];
    tasks = tasks.filter((task) => lifecycleStages.includes(task.lifecycleStage ?? "task"));
    if (query.statuses?.length) tasks = tasks.filter((task) => query.statuses!.includes(task.status));
    if (query.objectiveId) tasks = tasks.filter((task) => task.objectiveId === query.objectiveId);
    if (query.keyResultId) tasks = tasks.filter((task) => task.keyResultId === query.keyResultId);
    if (query.projectId) tasks = tasks.filter((task) => task.projectId === query.projectId);
    if (query.classificationStatuses?.length) {
      tasks = tasks.filter((task) => query.classificationStatuses!.includes(task.classification.status));
    }
    if (query.assigneeId) tasks = tasks.filter((task) => task.assigneeIds.includes(query.assigneeId!));
    if (query.dueBefore) {
      const dueBefore = Date.parse(query.dueBefore);
      tasks = tasks.filter((task) => task.dueAt && Date.parse(task.dueAt) <= dueBefore);
    }
    if (query.dueAfter) {
      const dueAfter = Date.parse(query.dueAfter);
      tasks = tasks.filter((task) => task.dueAt && Date.parse(task.dueAt) >= dueAfter);
    }
    const sorted = sortTasks(tasks);
    return query.limit && query.limit > 0 ? sorted.slice(0, query.limit) : sorted;
  }

  async getTask(id: string): Promise<Task | null> {
    const task = (await this.store.list()).find((item) => item.id === id);
    return task ? normalizedTask(task) : null;
  }

  async createTask(input: CreateTaskInput): Promise<Task> {
    const title = input.title.trim();
    if (!title) {
      throw new ClawMateError("任务标题不能为空", { code: "XINMO_TASK_TITLE_REQUIRED" });
    }
    const timestamp = this.now().toISOString();
    const taskId = input.idempotencyKey
      ? `task_${crypto.createHash("sha256").update(input.idempotencyKey).digest("hex").slice(0, 32)}`
      : `task_${crypto.randomUUID()}`;
    const planning = resolveTaskPlanning(input, undefined, taskId);
    const task: Task = {
      id: taskId,
      revision: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
      title,
      lifecycleStage: input.lifecycleStage ?? "task",
      capturedText: input.capturedText?.trim() || undefined,
      capturedAt: input.capturedAt,
      archivedAt: input.archivedAt,
      description: input.description?.trim() || undefined,
      listId: input.listId,
      parentTaskId: input.parentTaskId,
      status: "todo",
      priority: input.priority ?? 1,
      tier: input.tier ?? (input.keyResultId ? "frog" : "side"),
      dueAt: input.dueAt,
      ...planning,
      assigneeIds: [...(input.assigneeIds ?? [])],
      objectiveId: input.objectiveId,
      keyResultId: input.keyResultId,
      projectId: input.projectId,
      classification: normalizedClassification(input.classification, input.keyResultId ? "classified" : "unclassified"),
      origin: {
        type: input.origin?.type ?? "unknown",
        agentId: input.origin?.agentId,
        channel: input.origin?.channel,
        createdAt: input.origin?.createdAt ?? timestamp,
      },
      estimatedPomodoros: input.estimatedPomodoros,
      completedPomodoros: 0,
      tags: [...(input.tags ?? [])],
      ...resolveTaskAiBinding(input),
      codexProjectId: resolveTaskAiBinding(input).aiSession?.provider === "claude-code" ? undefined : input.codexProjectId,
      workflowState: input.workflowState,
      acceptanceCriteria: [...(input.acceptanceCriteria ?? [])],
      acceptanceEvidence: [...(input.acceptanceEvidence ?? [])],
      reviewNote: input.reviewNote,
      acceptedAt: undefined,
      acceptedBy: undefined,
      acceptanceSource: undefined,
      acceptanceNote: undefined,
      acceptanceHistory: [],
      providerRef: { provider: "local", externalId: "" },
    };
    task.providerRef!.externalId = task.id;
    return this.store.transaction((items) => {
      const existing = items.find((item) => item.id === task.id);
      if (existing && normalizedTask(existing).title !== task.title) {
        throw new ClawMateError("相同幂等键已用于不同的任务内容", { code: "XINMO_IDEMPOTENCY_CONFLICT" });
      }
      if (!existing) assertUniqueAiSession(items, task.id, task.aiSession);
      return existing ? { items, result: normalizedTask(existing) } : { items: [...items, task], result: task };
    });
  }

  async updateTask(id: string, input: UpdateTaskInput, context?: TaskMutationContext): Promise<Task> {
    return this.store.transaction((items) => {
      const { entity, index } = requireEntity(items, id, "任务");
      assertRevision(entity, input.expectedRevision);
      const now = this.now().toISOString();
      const status = input.status ?? entity.status;
      const current = normalizedTask(entity);
      assertTaskUpdateAllowed(current, input);
      const binding = resolveTaskAiBinding(input, current);
      assertUniqueAiSession(items, id, binding.aiSession);
      assertTaskClassificationUpdateAllowed(current, input, context);
      assertTaskPomodoroUpdateAllowed(current, input, context);
      const planning = resolveTaskPlanning(input, current);
      const next: Task = {
        ...current,
        ...input,
        origin: current.origin,
        title: input.title?.trim() || current.title,
        lifecycleStage: input.lifecycleStage ?? current.lifecycleStage,
        capturedText: input.capturedText === undefined
          ? current.capturedText
          : input.capturedText?.trim() || undefined,
        capturedAt: input.capturedAt === undefined ? current.capturedAt : input.capturedAt,
        archivedAt: input.archivedAt === undefined ? current.archivedAt : input.archivedAt,
        parentTaskId: input.parentTaskId ?? current.parentTaskId,
        priority: input.priority ?? current.priority,
        tier: input.tier ?? current.tier,
        description: input.description === undefined
          ? current.description
          : input.description?.trim() || undefined,
        listId: input.listId === undefined ? current.listId : input.listId ?? undefined,
        dueAt: input.dueAt === undefined ? current.dueAt : input.dueAt ?? undefined,
        ...planning,
        objectiveId: input.objectiveId === undefined
          ? current.objectiveId
          : input.objectiveId ?? undefined,
        keyResultId: input.keyResultId === undefined
          ? current.keyResultId
          : input.keyResultId ?? undefined,
        projectId: input.projectId === undefined ? current.projectId : input.projectId ?? undefined,
        classification: input.classification
          ? normalizedClassification({ ...current.classification, ...input.classification }, current.classification.status)
          : current.classification,
        estimatedPomodoros: input.estimatedPomodoros === undefined
          ? current.estimatedPomodoros
          : input.estimatedPomodoros ?? undefined,
        completedPomodoros: input.completedPomodoros ?? current.completedPomodoros ?? 0,
        pomodoroEventIds: input.pomodoroEventIds
          ? [...input.pomodoroEventIds]
          : [...(current.pomodoroEventIds ?? [])],
        ...binding,
        codexProjectId: binding.aiSession?.provider === "claude-code" ? undefined : input.codexProjectId === undefined
          ? current.codexProjectId
          : input.codexProjectId ?? undefined,
        workflowState: input.workflowState === undefined
          ? current.workflowState
          : input.workflowState ?? undefined,
        acceptanceCriteria: input.acceptanceCriteria
          ? [...input.acceptanceCriteria]
          : [...(current.acceptanceCriteria ?? [])],
        acceptanceEvidence: input.acceptanceEvidence
          ? [...input.acceptanceEvidence]
          : [...(current.acceptanceEvidence ?? [])],
        reviewNote: input.reviewNote === undefined
          ? current.reviewNote
          : input.reviewNote ?? undefined,
        acceptedAt: input.acceptedAt === undefined ? current.acceptedAt : input.acceptedAt ?? undefined,
        acceptedBy: input.acceptedBy === undefined ? current.acceptedBy : input.acceptedBy ?? undefined,
        acceptanceSource: input.acceptanceSource === undefined
          ? current.acceptanceSource
          : input.acceptanceSource ?? undefined,
        acceptanceNote: input.acceptanceNote === undefined
          ? current.acceptanceNote
          : input.acceptanceNote ?? undefined,
        acceptanceHistory: input.acceptanceHistory
          ? [...input.acceptanceHistory]
          : [...(current.acceptanceHistory ?? [])],
        assigneeIds: input.assigneeIds ? [...input.assigneeIds] : current.assigneeIds,
        tags: input.tags ? [...input.tags] : current.tags,
        status,
        completedAt: status === "completed"
          ? input.completedAt ?? current.completedAt ?? now
          : undefined,
        revision: current.revision + 1,
        updatedAt: now,
      };
      delete (next as Task & { expectedRevision?: number }).expectedRevision;
      items[index] = next;
      return { items, result: next };
    });
  }

  async recordPomodoro(id: string, eventId: string): Promise<Task> {
    return this.store.transaction((items) => {
      const { entity, index } = requireEntity(items, id, "任务");
      const current = normalizedTask(entity);
      if (current.pomodoroEventIds?.includes(eventId)) return { items, result: current };
      const next: Task = {
        ...current,
        completedPomodoros: current.completedPomodoros + 1,
        pomodoroEventIds: [...(current.pomodoroEventIds ?? []), eventId],
        revision: current.revision + 1,
        updatedAt: this.now().toISOString(),
      };
      items[index] = next;
      return { items, result: next };
    });
  }

  completeTask(id: string, expectedRevision?: number): Promise<Task> {
    return this.updateTask(id, { status: "completed", expectedRevision });
  }

  reopenTask(id: string, expectedRevision?: number): Promise<Task> {
    return this.updateTask(id, { status: "todo", workflowState: null, expectedRevision });
  }

  async deleteTask(id: string, expectedRevision?: number): Promise<void> {
    return this.store.transaction((items) => {
      const index = items.findIndex((item) => item.id === id);
      if (index < 0) return { items, result: undefined };
      const entity = items[index];
      assertRevision(entity, expectedRevision);
      items.splice(index, 1);
      return { items, result: undefined };
    });
  }
}

export class LocalOkrProvider implements OkrProvider {
  readonly name = "local";
  readonly capabilities = LOCAL_CAPABILITIES;
  private readonly objectives: JsonCollectionStore<Objective>;
  private readonly keyResults: JsonCollectionStore<KeyResult>;
  private readonly now: () => Date;

  constructor(options: LocalProviderOptions = {}) {
    this.objectives = new JsonCollectionStore<Objective>({ ...options, fileName: "objectives.json" });
    this.keyResults = new JsonCollectionStore<KeyResult>({ ...options, fileName: "key-results.json" });
    this.now = options.now ?? (() => new Date());
  }

  async listObjectives(cycleId?: string): Promise<Objective[]> {
    const items = await this.objectives.list();
    return items.filter((objective) => !cycleId || objective.cycleId === cycleId);
  }

  async listKeyResults(objectiveId?: string): Promise<KeyResult[]> {
    const items = await this.keyResults.list();
    return items.filter((keyResult) => !objectiveId || keyResult.objectiveId === objectiveId);
  }

  async createObjective(input: CreateObjectiveInput): Promise<Objective> {
    const title = input.title.trim();
    if (!title) {
      throw new ClawMateError("目标标题不能为空", { code: "XINMO_OBJECTIVE_TITLE_REQUIRED" });
    }
    const timestamp = this.now().toISOString();
    const objective: Objective = {
      id: localEntityId(input.clientId, "objective"),
      revision: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
      cycleId: input.cycleId,
      title,
      description: input.description?.trim() || undefined,
      status: "active",
      weight: clamp(input.weight ?? 1, 0, 100),
      providerRef: { provider: "local", externalId: "" },
    };
    objective.providerRef!.externalId = objective.id;
    return this.objectives.transaction((items) => {
      const existing = items.find((item) => item.id === objective.id);
      return existing ? { items, result: existing } : { items: [...items, objective], result: objective };
    });
  }

  async createKeyResult(input: CreateKeyResultInput): Promise<KeyResult> {
    const title = input.title.trim();
    if (!title) {
      throw new ClawMateError("关键结果标题不能为空", { code: "XINMO_KEY_RESULT_TITLE_REQUIRED" });
    }
    if (!(await this.objectives.list()).some((objective) => objective.id === input.objectiveId)) {
      throw new ClawMateError(`目标不存在: ${input.objectiveId}`, {
        code: "XINMO_ENTITY_NOT_FOUND",
        details: { id: input.objectiveId, label: "目标" },
      });
    }
    const timestamp = this.now().toISOString();
    const keyResult: KeyResult = {
      id: localEntityId(input.clientId, "kr"),
      revision: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
      objectiveId: input.objectiveId,
      title,
      description: input.description?.trim() || undefined,
      status: "active",
      weight: clamp(input.weight ?? 1, 0, 100),
      progress: clamp(input.progress ?? 0, 0, 100),
      metric: input.metric,
      dueAt: input.dueAt,
      providerRef: { provider: "local", externalId: "" },
    };
    keyResult.providerRef!.externalId = keyResult.id;
    return this.keyResults.transaction((items) => {
      const existing = items.find((item) => item.id === keyResult.id);
      return existing ? { items, result: existing } : { items: [...items, keyResult], result: keyResult };
    });
  }

  async updateKeyResultProgress(id: string, progress: number, expectedRevision?: number): Promise<KeyResult> {
    return this.keyResults.transaction((items) => {
      const { entity, index } = requireEntity(items, id, "关键结果");
      assertRevision(entity, expectedRevision);
      const next: KeyResult = {
        ...entity,
        progress: clamp(progress, 0, 100),
        revision: entity.revision + 1,
        updatedAt: this.now().toISOString(),
      };
      items[index] = next;
      return { items, result: next };
    });
  }

  async deleteObjective(id: string, expectedRevision?: number): Promise<void> {
    const objective = (await this.objectives.list()).find((item) => item.id === id);
    if (!objective) throw new ClawMateError(`目标不存在: ${id}`, { code: "XINMO_ENTITY_NOT_FOUND" });
    assertRevision(objective, expectedRevision);
    await this.keyResults.transaction((items) => ({
      items: items.filter((item) => item.objectiveId !== id),
      result: undefined,
    }));
    await this.objectives.transaction((items) => ({
      items: items.filter((item) => item.id !== id),
      result: undefined,
    }));
  }

  async deleteKeyResult(id: string, expectedRevision?: number): Promise<void> {
    await this.keyResults.transaction((items) => {
      const { entity, index } = requireEntity(items, id, "关键结果");
      assertRevision(entity, expectedRevision);
      items.splice(index, 1);
      return { items, result: undefined };
    });
  }
}

export class LocalTimeProvider implements TimeProvider {
  readonly name = "local";
  readonly capabilities = LOCAL_CAPABILITIES;
  private readonly entries: JsonCollectionStore<TimeEntry>;
  private readonly now: () => Date;

  constructor(options: LocalProviderOptions = {}) {
    this.entries = new JsonCollectionStore<TimeEntry>({ ...options, fileName: "time-entries.json" });
    this.now = options.now ?? (() => new Date());
  }

  async getCurrent(): Promise<TimeEntry | null> {
    return (await this.entries.list()).find((entry) => !entry.stoppedAt) ?? null;
  }

  async start(input: StartTimeEntryInput): Promise<TimeEntry> {
    const description = input.description.trim();
    if (!description) {
      throw new ClawMateError("计时说明不能为空", { code: "XINMO_TIME_DESCRIPTION_REQUIRED" });
    }
    const startedAt = input.startedAt ?? this.now().toISOString();
    const startMs = Date.parse(startedAt);
    if (!Number.isFinite(startMs)) {
      throw new ClawMateError("计时开始时间无效", { code: "XINMO_TIME_INVALID_START" });
    }
    return this.entries.transaction((items) => {
      const current = items.find((entry) => !entry.stoppedAt);
      if (current && Date.parse(current.startedAt) > startMs) {
        throw new ClawMateError("新计时不能早于当前计时的开始时间", { code: "XINMO_TIME_REVERSED" });
      }
      const stoppedItems = items.map((entry) => {
        if (entry.stoppedAt) return entry;
        const durationSeconds = Math.max(0, Math.round((startMs - Date.parse(entry.startedAt)) / 1000));
        return {
          ...entry,
          stoppedAt: startedAt,
          durationSeconds,
          revision: entry.revision + 1,
          updatedAt: startedAt,
        };
      });
      const entry: TimeEntry = {
        id: `time_${crypto.randomUUID()}`,
        revision: 1,
        createdAt: startedAt,
        updatedAt: startedAt,
        taskId: input.taskId,
        description,
        project: input.project,
        tags: [...(input.tags ?? [])],
        startedAt,
        providerRef: { provider: "local", externalId: "" },
      };
      entry.providerRef!.externalId = entry.id;
      return { items: [...stoppedItems, entry], result: entry };
    });
  }

  async stop(stoppedAt = this.now().toISOString()): Promise<TimeEntry | null> {
    const stopMs = Date.parse(stoppedAt);
    if (!Number.isFinite(stopMs)) {
      throw new ClawMateError("计时停止时间无效", { code: "XINMO_TIME_INVALID_STOP" });
    }
    return this.entries.transaction((items) => {
      const index = items.findIndex((entry) => !entry.stoppedAt);
      if (index === -1) return { items, result: null };
      const current = items[index];
      if (Date.parse(current.startedAt) > stopMs) {
        throw new ClawMateError("计时停止时间不能早于开始时间", { code: "XINMO_TIME_REVERSED" });
      }
      const next: TimeEntry = {
        ...current,
        stoppedAt,
        durationSeconds: Math.max(0, Math.round((stopMs - Date.parse(current.startedAt)) / 1000)),
        revision: current.revision + 1,
        updatedAt: stoppedAt,
      };
      items[index] = next;
      return { items, result: next };
    });
  }

  async report(query: TimeReportQuery): Promise<TimeReport> {
    const since = Date.parse(query.since);
    const until = Date.parse(query.until);
    if (!Number.isFinite(since) || !Number.isFinite(until) || since >= until) {
      throw new ClawMateError("时间报表范围无效", { code: "XINMO_TIME_INVALID_REPORT_RANGE" });
    }
    const nowMs = this.now().getTime();
    const entries = (await this.entries.list()).filter((entry) => {
      const start = Date.parse(entry.startedAt);
      const stop = entry.stoppedAt ? Date.parse(entry.stoppedAt) : nowMs;
      return start < until && stop >= since;
    });
    const byTask: Record<string, number> = {};
    const byProject: Record<string, number> = {};
    let totalSeconds = 0;
    for (const entry of entries) {
      const startMs = Math.max(Date.parse(entry.startedAt), since);
      const stopMs = Math.min(entry.stoppedAt ? Date.parse(entry.stoppedAt) : nowMs, until);
      const duration = Math.max(0, Math.round((stopMs - startMs) / 1000));
      totalSeconds += duration;
      if (entry.taskId) byTask[entry.taskId] = (byTask[entry.taskId] ?? 0) + duration;
      if (entry.project) byProject[entry.project] = (byProject[entry.project] ?? 0) + duration;
    }
    return { entries, totalSeconds, byTask, byProject };
  }
}
