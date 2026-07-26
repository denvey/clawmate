import crypto from "node:crypto";
import { ClawMateError } from "../errors";
import { localDateKey, localDayRange } from "./daily-plan";
import { JsonCollectionStore } from "./store";
import type {
  ClassificationJob,
  CreateProjectInput,
  DailyCandidate,
  Project,
  Task,
  TaskClassification,
  UpdateProjectInput,
} from "./types";

interface WorkspaceServiceOptions {
  workspaceId: string;
  rootDir?: string;
  legacyAgentId?: string;
  now?: () => Date;
}

function assertRevision(entity: { revision: number }, expectedRevision?: number): void {
  if (expectedRevision !== undefined && entity.revision !== expectedRevision) {
    throw new ClawMateError("数据已被其他客户端更新，请刷新后重试", {
      code: "XINMO_REVISION_CONFLICT",
      details: { expectedRevision, actualRevision: entity.revision },
    });
  }
}

function uniqueIds(values: string[] | undefined): string[] {
  return [...new Set((values ?? []).map((value) => value.trim()).filter(Boolean))];
}

export class LocalProjectService {
  private readonly projects: JsonCollectionStore<Project>;
  private readonly now: () => Date;

  constructor(options: WorkspaceServiceOptions) {
    this.projects = new JsonCollectionStore<Project>({ ...options, fileName: "projects.json" });
    this.now = options.now ?? (() => new Date());
  }

  async list(primaryKeyResultId?: string): Promise<Project[]> {
    const projects = await this.projects.list();
    return projects
      .filter((project) => !primaryKeyResultId || project.primaryKeyResultId === primaryKeyResultId)
      .sort((a, b) => a.status.localeCompare(b.status) || a.createdAt.localeCompare(b.createdAt));
  }

  async get(id: string): Promise<Project | null> {
    return (await this.projects.list()).find((project) => project.id === id) ?? null;
  }

  async create(input: CreateProjectInput): Promise<Project> {
    const title = input.title.trim();
    const primaryKeyResultId = input.primaryKeyResultId.trim();
    if (!title) throw new ClawMateError("项目标题不能为空", { code: "XINMO_PROJECT_TITLE_REQUIRED" });
    if (!primaryKeyResultId) throw new ClawMateError("项目必须关联一个主 KR", { code: "XINMO_PROJECT_KR_REQUIRED" });
    const timestamp = this.now().toISOString();
    const project: Project = {
      id: `project_${crypto.randomUUID()}`,
      revision: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
      title,
      description: input.description?.trim() || undefined,
      status: "active",
      primaryKeyResultId,
      supportingKeyResultIds: uniqueIds(input.supportingKeyResultIds).filter((id) => id !== primaryKeyResultId),
      dueAt: input.dueAt,
      feishuTaskListId: input.feishuTaskListId?.trim() || undefined,
    };
    return this.projects.transaction((items) => ({ items: [...items, project], result: project }));
  }

  async update(id: string, input: UpdateProjectInput): Promise<Project> {
    return this.projects.transaction((items) => {
      const index = items.findIndex((project) => project.id === id);
      if (index < 0) throw new ClawMateError(`项目不存在: ${id}`, { code: "XINMO_ENTITY_NOT_FOUND" });
      const current = items[index];
      assertRevision(current, input.expectedRevision);
      const primaryKeyResultId = input.primaryKeyResultId?.trim() || current.primaryKeyResultId;
      const next: Project = {
        ...current,
        title: input.title?.trim() || current.title,
        description: input.description === undefined ? current.description : input.description?.trim() || undefined,
        status: input.status ?? current.status,
        primaryKeyResultId,
        supportingKeyResultIds: input.supportingKeyResultIds === undefined
          ? current.supportingKeyResultIds
          : uniqueIds(input.supportingKeyResultIds).filter((krId) => krId !== primaryKeyResultId),
        dueAt: input.dueAt === undefined ? current.dueAt : input.dueAt ?? undefined,
        feishuTaskListId: input.feishuTaskListId === undefined
          ? current.feishuTaskListId
          : input.feishuTaskListId?.trim() || undefined,
        revision: current.revision + 1,
        updatedAt: this.now().toISOString(),
      };
      items[index] = next;
      return { items, result: next };
    });
  }

  async delete(id: string, expectedRevision?: number): Promise<void> {
    return this.projects.transaction((items) => {
      const index = items.findIndex((project) => project.id === id);
      if (index < 0) return { items, result: undefined };
      assertRevision(items[index], expectedRevision);
      items.splice(index, 1);
      return { items, result: undefined };
    });
  }
}

export class LocalClassificationQueue {
  private readonly jobs: JsonCollectionStore<ClassificationJob>;
  private readonly now: () => Date;

  constructor(options: WorkspaceServiceOptions) {
    this.jobs = new JsonCollectionStore<ClassificationJob>({ ...options, fileName: "classification-jobs.json" });
    this.now = options.now ?? (() => new Date());
  }

  list(status?: ClassificationJob["status"]): Promise<ClassificationJob[]> {
    return this.jobs.list().then((jobs) => jobs.filter((job) => !status || job.status === status));
  }

  async enqueue(taskId: string): Promise<ClassificationJob> {
    const timestamp = this.now().toISOString();
    return this.jobs.transaction((items) => {
      const existing = items.find((job) => job.taskId === taskId && ["pending", "processing"].includes(job.status));
      if (existing) return { items, result: existing };
      const job: ClassificationJob = {
        id: `classification_${crypto.randomUUID()}`,
        revision: 1,
        createdAt: timestamp,
        updatedAt: timestamp,
        taskId,
        status: "pending",
        attempts: 0,
      };
      return { items: [...items, job], result: job };
    });
  }

  async completeForTask(taskId: string): Promise<void> {
    await this.jobs.transaction((items) => ({
      items: items.map((job) => job.taskId === taskId && job.status !== "completed"
        ? { ...job, status: "completed" as const, revision: job.revision + 1, updatedAt: this.now().toISOString() }
        : job),
      result: undefined,
    }));
  }
}

export interface ReplaceDailyCandidatesInput {
  date?: string;
  generatedByAgentId: string;
  candidates: Array<{
    kind: DailyCandidate["kind"];
    taskId?: string;
    proposedTitle?: string;
    objectiveId?: string;
    keyResultId?: string;
    projectId?: string;
    reason: string;
    score: number;
    estimatedPomodoros?: number;
  }>;
}

export class LocalDailyCandidateService {
  private readonly candidates: JsonCollectionStore<DailyCandidate>;
  private readonly now: () => Date;

  constructor(options: WorkspaceServiceOptions) {
    this.candidates = new JsonCollectionStore<DailyCandidate>({ ...options, fileName: "daily-candidates.json" });
    this.now = options.now ?? (() => new Date());
  }

  async list(date = localDateKey(this.now()), status?: DailyCandidate["status"]): Promise<DailyCandidate[]> {
    localDayRange(date);
    return (await this.candidates.list())
      .filter((candidate) => candidate.date === date && (!status || candidate.status === status))
      .sort((a, b) => b.score - a.score || a.createdAt.localeCompare(b.createdAt));
  }

  async replace(input: ReplaceDailyCandidatesInput, validTaskIds: Set<string>, validObjectiveIds: Set<string>, validKrIds: Set<string>, validProjectIds: Set<string>): Promise<DailyCandidate[]> {
    const date = input.date ?? localDateKey(this.now());
    localDayRange(date);
    if (input.candidates.length > 5) throw new ClawMateError("每日候选最多 5 个", { code: "XINMO_CANDIDATE_LIMIT" });
    const generatedActions = input.candidates.filter((item) => item.kind === "new_action");
    if (generatedActions.length > 2) throw new ClawMateError("每日最多建议 2 个新行动", { code: "XINMO_NEW_ACTION_LIMIT" });
    const timestamp = this.now().toISOString();
    const seenTasks = new Set<string>();
    const next = input.candidates.map((item): DailyCandidate => {
      if (item.kind === "existing_task") {
        if (!item.taskId || !validTaskIds.has(item.taskId)) throw new ClawMateError("候选任务 ID 无效", { code: "XINMO_INVALID_ENTITY_ID" });
        if (seenTasks.has(item.taskId)) throw new ClawMateError("候选任务重复", { code: "XINMO_DUPLICATE_CANDIDATE" });
        seenTasks.add(item.taskId);
      } else if (!item.proposedTitle?.trim()) {
        throw new ClawMateError("新行动标题不能为空", { code: "XINMO_CANDIDATE_TITLE_REQUIRED" });
      }
      if (item.keyResultId && !validKrIds.has(item.keyResultId)) throw new ClawMateError("候选 KR ID 无效", { code: "XINMO_INVALID_ENTITY_ID" });
      if (item.objectiveId && !validObjectiveIds.has(item.objectiveId)) throw new ClawMateError("候选 Objective ID 无效", { code: "XINMO_INVALID_ENTITY_ID" });
      if (item.projectId && !validProjectIds.has(item.projectId)) throw new ClawMateError("候选项目 ID 无效", { code: "XINMO_INVALID_ENTITY_ID" });
      return {
        id: `candidate_${crypto.randomUUID()}`,
        revision: 1,
        createdAt: timestamp,
        updatedAt: timestamp,
        date,
        kind: item.kind,
        status: "pending",
        taskId: item.taskId,
        proposedTitle: item.proposedTitle?.trim() || undefined,
        objectiveId: item.objectiveId,
        keyResultId: item.keyResultId,
        projectId: item.projectId,
        reason: item.reason.trim(),
        score: Math.max(0, Math.min(100, item.score)),
        estimatedPomodoros: item.estimatedPomodoros,
        generatedByAgentId: input.generatedByAgentId,
      };
    });
    await this.candidates.transaction((items) => ({
      items: [...items.filter((candidate) => candidate.date !== date), ...next].slice(-900),
      result: undefined,
    }));
    return next;
  }

  async setStatus(ids: string[], status: "accepted" | "dismissed"): Promise<DailyCandidate[]> {
    const idSet = new Set(ids);
    return this.candidates.transaction((items) => {
      const updated: DailyCandidate[] = [];
      const next = items.map((candidate) => {
        if (!idSet.has(candidate.id) || candidate.status !== "pending") return candidate;
        const value = { ...candidate, status, revision: candidate.revision + 1, updatedAt: this.now().toISOString() };
        updated.push(value);
        return value;
      });
      return { items: next, result: updated };
    });
  }

  async bindTaskIds(bindings: ReadonlyMap<string, string>): Promise<DailyCandidate[]> {
    if (bindings.size === 0) return [];
    return this.candidates.transaction((items) => {
      const updated: DailyCandidate[] = [];
      const next = items.map((candidate) => {
        const taskId = bindings.get(candidate.id);
        if (!taskId) return candidate;
        if (candidate.kind !== "new_action") {
          throw new ClawMateError("只有新行动候选可以绑定物化任务", { code: "XINMO_CANDIDATE_STALE" });
        }
        if (candidate.taskId && candidate.taskId !== taskId) {
          throw new ClawMateError("候选已绑定到其他任务", { code: "XINMO_CANDIDATE_STALE" });
        }
        if (candidate.taskId === taskId) return candidate;
        const value = {
          ...candidate,
          taskId,
          revision: candidate.revision + 1,
          updatedAt: this.now().toISOString(),
        };
        updated.push(value);
        return value;
      });
      return { items: next, result: updated };
    });
  }
}

export function normalizedClassification(input: Partial<TaskClassification> | undefined, fallbackStatus: TaskClassification["status"]): TaskClassification {
  return {
    status: input?.status ?? fallbackStatus,
    confidence: input?.confidence === undefined ? undefined : Math.max(0, Math.min(1, input.confidence)),
    reason: input?.reason?.trim() || undefined,
    locked: input?.locked === true,
    classifiedAt: input?.classifiedAt,
    classifiedByAgentId: input?.classifiedByAgentId?.trim() || undefined,
  };
}

export function taskNeedsClassification(task: Task): boolean {
  return !task.classification.locked && ["unclassified", "failed"].includes(task.classification.status);
}
