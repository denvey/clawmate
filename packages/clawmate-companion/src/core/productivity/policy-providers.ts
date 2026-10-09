import { resolveTaskAiBinding } from "./task-state";
import { ClawMateError } from "../errors";
import type { ProductivityDataSourcePolicyService } from "./data-source-policy";
import type { OkrProvider, ProviderReadCoverage, TaskMutationContext, TaskProvider } from "./ports";
import { MemoryTaskLinkRepository, type TaskLink, type TaskLinkRepository } from "./task-links";
import type {
  CreateKeyResultInput,
  CreateObjectiveInput,
  CreateTaskInput,
  KeyResult,
  Objective,
  Task,
  TaskDeleteScope,
  TaskQuery,
  UpdateTaskInput,
} from "./types";

const HYBRID_CAPABILITIES = {
  create: true,
  update: true,
  delete: true,
  subtasks: true,
  assignees: true,
  reminders: true,
  customFields: true,
  comments: true,
} as const;

const COMPLETE_READ: ProviderReadCoverage = { status: "complete" };

function degradedRead(error: unknown): ProviderReadCoverage {
  return {
    status: "partial",
    errors: [{
      provider: "feishu",
      code: error instanceof ClawMateError ? error.code : "XINMO_PROVIDER_READ_FAILED",
      message: error instanceof Error ? error.message : "飞书数据暂时不可用",
    }],
  };
}

function mergedById<T extends { id: string }>(local: T[], remote: T[]): T[] {
  const items = new Map(local.map((item) => [item.id, item]));
  for (const item of remote) items.set(item.id, item);
  return [...items.values()];
}

const LOGICAL_DUPLICATE_WINDOW_MS = 5 * 60 * 1_000;

function normalizedDuplicateText(value: string | undefined): string {
  return (value ?? "")
    .normalize("NFKC")
    .toLocaleLowerCase("zh-CN")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function characterBigrams(value: string): Set<string> {
  const characters = [...value];
  const result = new Set<string>();
  for (let index = 0; index + 1 < characters.length; index += 1) {
    result.add(`${characters[index]}${characters[index + 1]}`);
  }
  return result;
}

function duplicateTextSimilarity(left: string | undefined, right: string | undefined): number {
  const a = normalizedDuplicateText(left);
  const b = normalizedDuplicateText(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) return Math.min(a.length, b.length) / Math.max(a.length, b.length);
  const aPairs = characterBigrams(a);
  const bPairs = characterBigrams(b);
  if (aPairs.size === 0 || bPairs.size === 0) return 0;
  let intersection = 0;
  for (const pair of aPairs) if (bPairs.has(pair)) intersection += 1;
  return (2 * intersection) / (aPairs.size + bPairs.size);
}

function isLogicalTaskDuplicate(local: Task, remote: Task): boolean {
  if (local.providerRef?.provider !== "local" || remote.providerRef?.provider !== "feishu") return false;
  if (normalizedDuplicateText(local.title) !== normalizedDuplicateText(remote.title)) return false;
  const localCreatedAt = Date.parse(local.createdAt);
  const remoteCreatedAt = Date.parse(remote.createdAt);
  if (!Number.isFinite(localCreatedAt) || !Number.isFinite(remoteCreatedAt)) return false;
  if (Math.abs(localCreatedAt - remoteCreatedAt) > LOGICAL_DUPLICATE_WINDOW_MS) return false;
  return duplicateTextSimilarity(local.description, remote.description) >= 0.6;
}

function mergeLogicalTaskPair(local: Task, remote: Task): Task {
  const latest = Date.parse(remote.updatedAt) > Date.parse(local.updatedAt) ? remote : local;
  const accepted = local.workflowState === "accepted" ? local : remote.workflowState === "accepted" ? remote : undefined;
  const completed = local.status === "completed" ? local : remote.status === "completed" ? remote : undefined;
  const workflowState = accepted ? "accepted" : local.workflowState ?? remote.workflowState;
  const status = accepted || completed ? "completed" : latest.status;
  const classification = local.classification.locked
    ? local.classification
    : remote.classification.locked
      ? remote.classification
      : (remote.classification.confidence ?? 0) > (local.classification.confidence ?? 0)
        ? remote.classification
        : local.classification;
  const blockedByTaskIds = [...new Set([...(local.blockedByTaskIds ?? []), ...(remote.blockedByTaskIds ?? [])])];
  const blockedByTaskIdSet = new Set(blockedByTaskIds);
  const relatedTaskIds = [...new Set([...(local.relatedTaskIds ?? []), ...(remote.relatedTaskIds ?? [])])]
    .filter((taskId) => !blockedByTaskIdSet.has(taskId));
  const bindingOwner = local.aiSession || local.codexThreadId ? local : remote;
  const binding = resolveTaskAiBinding({}, bindingOwner);
  return {
    ...local,
    createdAt: Date.parse(local.createdAt) <= Date.parse(remote.createdAt) ? local.createdAt : remote.createdAt,
    updatedAt: Date.parse(local.updatedAt) >= Date.parse(remote.updatedAt) ? local.updatedAt : remote.updatedAt,
    description: (local.description?.length ?? 0) >= (remote.description?.length ?? 0)
      ? local.description
      : remote.description,
    status,
    completedAt: accepted?.completedAt ?? accepted?.acceptedAt ?? completed?.completedAt
      ?? latest.completedAt ?? local.completedAt ?? remote.completedAt,
    priority: Math.max(local.priority, remote.priority) as Task["priority"],
    tier: local.tier ?? remote.tier,
    dueAt: local.dueAt ?? remote.dueAt,
    plannedStartAt: local.plannedStartAt ?? remote.plannedStartAt,
    plannedEndAt: local.plannedEndAt ?? remote.plannedEndAt,
    blockedByTaskIds,
    relatedTaskIds,
    assigneeIds: [...new Set([...local.assigneeIds, ...remote.assigneeIds])],
    objectiveId: local.objectiveId ?? remote.objectiveId,
    keyResultId: local.keyResultId ?? remote.keyResultId,
    projectId: local.projectId ?? remote.projectId,
    classification,
    estimatedPomodoros: local.estimatedPomodoros ?? remote.estimatedPomodoros,
    completedPomodoros: Math.max(local.completedPomodoros, remote.completedPomodoros),
    pomodoroEventIds: [...new Set([...(local.pomodoroEventIds ?? []), ...(remote.pomodoroEventIds ?? [])])],
    tags: [...new Set([...local.tags, ...remote.tags])],
    ...binding,
    codexProjectId: binding.aiSession?.provider === "claude-code" ? undefined : bindingOwner.codexProjectId,
    workflowState,
    acceptanceCriteria: local.acceptanceCriteria?.length ? local.acceptanceCriteria : remote.acceptanceCriteria,
    acceptanceEvidence: local.acceptanceEvidence?.length ? local.acceptanceEvidence : remote.acceptanceEvidence,
    reviewNote: local.reviewNote ?? remote.reviewNote,
    acceptedAt: accepted?.acceptedAt ?? local.acceptedAt ?? remote.acceptedAt,
    acceptedBy: accepted?.acceptedBy ?? local.acceptedBy ?? remote.acceptedBy,
    acceptanceSource: accepted?.acceptanceSource ?? local.acceptanceSource ?? remote.acceptanceSource,
    acceptanceNote: accepted?.acceptanceNote ?? local.acceptanceNote ?? remote.acceptanceNote,
    acceptanceHistory: [...(local.acceptanceHistory ?? []), ...(remote.acceptanceHistory ?? [])]
      .filter((event, index, events) => events.findIndex((candidate) => candidate.id === event.id) === index),
    linkedProviderRefs: [
      ...(local.linkedProviderRefs ?? []),
      ...(remote.linkedProviderRefs ?? []),
      ...(remote.providerRef ? [remote.providerRef] : []),
    ].filter((reference, index, references) => references.findIndex((candidate) => (
      candidate.provider === reference.provider && candidate.externalId === reference.externalId
    )) === index),
    providerRef: {
      ...(local.providerRef ?? { provider: "local", externalId: local.id }),
      externalUrl: remote.providerRef?.externalUrl ?? local.providerRef?.externalUrl,
    },
  };
}

function logicalDuplicatePairs(local: Task[], remote: Task[]): Array<{ local: Task; remote: Task }> {
  const sameId = new Set(remote.map((task) => task.id));
  const distinctLocal = local.filter((task) => !sameId.has(task.id));
  const distinctRemote = remote.filter((task) => !local.some((candidate) => candidate.id === task.id));
  const matches = distinctRemote.map((remoteTask) => ({
    remoteTask,
    localMatches: distinctLocal.filter((localTask) => isLogicalTaskDuplicate(localTask, remoteTask)),
  }));
  const localMatchCounts = new Map<string, number>();
  for (const match of matches) {
    for (const localTask of match.localMatches) {
      localMatchCounts.set(localTask.id, (localMatchCounts.get(localTask.id) ?? 0) + 1);
    }
  }
  return matches.flatMap((match) => {
    if (match.localMatches.length !== 1) return [];
    const [localTask] = match.localMatches;
    return localMatchCounts.get(localTask.id) === 1 ? [{ local: localTask, remote: match.remoteTask }] : [];
  });
}

export function mergeLogicalDuplicateTasks(local: Task[], remote: Task[]): Task[] {
  const sameId = new Set(remote.map((task) => task.id));
  const distinctLocal = local.filter((task) => !sameId.has(task.id));
  const distinctRemote = remote.filter((task) => !local.some((candidate) => candidate.id === task.id));
  const matches = distinctRemote.map((remoteTask) => ({
    remoteTask,
    localMatches: distinctLocal.filter((localTask) => isLogicalTaskDuplicate(localTask, remoteTask)),
  }));
  const localMatchCounts = new Map<string, number>();
  for (const match of matches) {
    for (const localTask of match.localMatches) {
      localMatchCounts.set(localTask.id, (localMatchCounts.get(localTask.id) ?? 0) + 1);
    }
  }
  const mergedLocalIds = new Set<string>();
  const mergedRemoteIds = new Set<string>();
  const merged: Task[] = [];
  for (const match of matches) {
    if (match.localMatches.length !== 1) continue;
    const [localTask] = match.localMatches;
    if (localMatchCounts.get(localTask.id) !== 1) continue;
    mergedLocalIds.add(localTask.id);
    mergedRemoteIds.add(match.remoteTask.id);
    merged.push(mergeLogicalTaskPair(localTask, match.remoteTask));
  }
  return [
    ...merged,
    ...distinctLocal.filter((task) => !mergedLocalIds.has(task.id)),
    ...distinctRemote.filter((task) => !mergedRemoteIds.has(task.id)),
    ...remote.filter((task) => local.some((candidate) => candidate.id === task.id)),
  ];
}

function mergeTasksUsingLinks(local: Task[], remote: Task[], links: TaskLink[]): Task[] {
  const localById = new Map(local.map((task) => [task.id, task]));
  const remoteById = new Map(remote.map((task) => [task.id, task]));
  const mergedLocalIds = new Set<string>();
  const mergedRemoteIds = new Set<string>();
  const merged: Task[] = [];
  for (const link of links) {
    const localTask = localById.get(link.localTaskId);
    const remoteTask = remoteById.get(link.feishuTaskId);
    if (!localTask || !remoteTask) continue;
    mergedLocalIds.add(localTask.id);
    mergedRemoteIds.add(remoteTask.id);
    merged.push(mergeLogicalTaskPair(localTask, remoteTask));
  }
  const sameIds = new Set(remote.map((task) => task.id));
  return [
    ...merged,
    ...local.filter((task) => !mergedLocalIds.has(task.id) && !sameIds.has(task.id)),
    ...remote.filter((task) => !mergedRemoteIds.has(task.id)),
  ];
}

function taskMatchesQuery(task: Task, query: TaskQuery): boolean {
  const lifecycleStages = query.lifecycleStages ?? ["task"];
  if (!lifecycleStages.includes(task.lifecycleStage ?? "task")) return false;
  if (query.statuses?.length && !query.statuses.includes(task.status)) return false;
  if (query.objectiveId && task.objectiveId !== query.objectiveId) return false;
  if (query.keyResultId && task.keyResultId !== query.keyResultId) return false;
  if (query.projectId && task.projectId !== query.projectId) return false;
  if (query.classificationStatuses?.length && !query.classificationStatuses.includes(task.classification.status)) return false;
  if (query.assigneeId && !task.assigneeIds.includes(query.assigneeId)) return false;
  if (query.dueBefore && (!task.dueAt || Date.parse(task.dueAt) > Date.parse(query.dueBefore))) return false;
  if (query.dueAfter && (!task.dueAt || Date.parse(task.dueAt) < Date.parse(query.dueAfter))) return false;
  return true;
}

function isCycleNotFound(error: unknown): boolean {
  return error instanceof ClawMateError && error.code === "XINMO_FEISHU_OKR_CYCLE_NOT_FOUND";
}

export class PolicyOkrProvider implements OkrProvider {
  readonly capabilities = HYBRID_CAPABILITIES;
  private objectiveCoverage: ProviderReadCoverage = COMPLETE_READ;
  private keyResultCoverage: ProviderReadCoverage = COMPLETE_READ;

  constructor(
    private readonly policy: ProductivityDataSourcePolicyService,
    private readonly local: OkrProvider,
    private readonly remote: OkrProvider,
  ) {}

  get name(): string {
    const mode = this.policy.current().okrMode;
    return mode === "remote" ? "feishu" : mode;
  }

  observerReadCoverage(): { objectives: ProviderReadCoverage; keyResults: ProviderReadCoverage } {
    return { objectives: this.objectiveCoverage, keyResults: this.keyResultCoverage };
  }

  private async remoteObjectives(cycleId?: string): Promise<Objective[]> {
    try {
      return await this.remote.listObjectives(cycleId);
    } catch (error) {
      if (isCycleNotFound(error)) return [];
      throw error;
    }
  }

  private async remoteKeyResults(objectiveId?: string): Promise<KeyResult[]> {
    try {
      return await this.remote.listKeyResults(objectiveId);
    } catch (error) {
      if (isCycleNotFound(error)) return [];
      throw error;
    }
  }

  async listObjectives(cycleId?: string): Promise<Objective[]> {
    const mode = (await this.policy.get()).okrMode;
    if (mode === "local") {
      this.objectiveCoverage = COMPLETE_READ;
      return this.local.listObjectives(cycleId);
    }
    if (mode === "remote") {
      try {
        const result = await this.remoteObjectives(cycleId);
        this.objectiveCoverage = COMPLETE_READ;
        return result;
      } catch (error) {
        this.objectiveCoverage = { ...degradedRead(error), status: "unavailable" };
        throw error;
      }
    }
    const local = await this.local.listObjectives(cycleId);
    try {
      const result = mergedById(local, await this.remoteObjectives(cycleId));
      this.objectiveCoverage = COMPLETE_READ;
      return result;
    } catch (error) {
      this.objectiveCoverage = degradedRead(error);
      return local;
    }
  }

  async listKeyResults(objectiveId?: string): Promise<KeyResult[]> {
    const mode = (await this.policy.get()).okrMode;
    if (mode === "local") {
      this.keyResultCoverage = COMPLETE_READ;
      return this.local.listKeyResults(objectiveId);
    }
    if (mode === "remote") {
      try {
        const result = await this.remoteKeyResults(objectiveId);
        this.keyResultCoverage = COMPLETE_READ;
        return result;
      } catch (error) {
        this.keyResultCoverage = { ...degradedRead(error), status: "unavailable" };
        throw error;
      }
    }
    const local = await this.local.listKeyResults(objectiveId);
    try {
      const result = mergedById(local, await this.remoteKeyResults(objectiveId));
      this.keyResultCoverage = COMPLETE_READ;
      return result;
    } catch (error) {
      this.keyResultCoverage = degradedRead(error);
      return local;
    }
  }

  async createObjective(input: CreateObjectiveInput): Promise<Objective> {
    return (await this.policy.get()).okrMode === "remote"
      ? this.remote.createObjective(input)
      : this.local.createObjective(input);
  }

  async createKeyResult(input: CreateKeyResultInput): Promise<KeyResult> {
    const mode = (await this.policy.get()).okrMode;
    if (mode === "remote") return this.remote.createKeyResult(input);
    if ((await this.local.listObjectives()).some((item) => item.id === input.objectiveId)) {
      return this.local.createKeyResult(input);
    }
    return this.remote.createKeyResult(input);
  }

  async updateKeyResultProgress(id: string, progress: number, expectedRevision?: number): Promise<KeyResult> {
    const mode = (await this.policy.get()).okrMode;
    if (mode === "remote") return this.remote.updateKeyResultProgress(id, progress, expectedRevision);
    if ((await this.local.listKeyResults()).some((item) => item.id === id)) {
      return this.local.updateKeyResultProgress(id, progress, expectedRevision);
    }
    return this.remote.updateKeyResultProgress(id, progress, expectedRevision);
  }

  async deleteObjective(id: string, expectedRevision?: number): Promise<void> {
    const mode = (await this.policy.get()).okrMode;
    if (mode === "remote") return this.remote.deleteObjective(id, expectedRevision);
    if ((await this.local.listObjectives()).some((item) => item.id === id)) {
      return this.local.deleteObjective(id, expectedRevision);
    }
    return this.remote.deleteObjective(id, expectedRevision);
  }

  async deleteKeyResult(id: string, expectedRevision?: number): Promise<void> {
    const mode = (await this.policy.get()).okrMode;
    if (mode === "remote") return this.remote.deleteKeyResult(id, expectedRevision);
    if ((await this.local.listKeyResults()).some((item) => item.id === id)) {
      return this.local.deleteKeyResult(id, expectedRevision);
    }
    return this.remote.deleteKeyResult(id, expectedRevision);
  }
}

export class PolicyTaskProvider implements TaskProvider {
  readonly capabilities = HYBRID_CAPABILITIES;
  private taskCoverage: ProviderReadCoverage = COMPLETE_READ;

  constructor(
    private readonly policy: ProductivityDataSourcePolicyService,
    private readonly local: TaskProvider,
    private readonly remoteAssigned: TaskProvider,
    private readonly remoteRelated: TaskProvider,
    private readonly links: TaskLinkRepository = new MemoryTaskLinkRepository(),
  ) {}

  get name(): string {
    const mode = this.policy.current().taskMode;
    return mode === "remote" ? "feishu" : mode;
  }

  observerReadCoverage(): { tasks: ProviderReadCoverage } {
    return { tasks: this.taskCoverage };
  }

  private async remote(): Promise<TaskProvider> {
    return (await this.policy.get()).taskScope === "assigned" ? this.remoteAssigned : this.remoteRelated;
  }

  async listTasks(query: TaskQuery = {}): Promise<Task[]> {
    const mode = (await this.policy.get()).taskMode;
    if (mode === "local") {
      this.taskCoverage = COMPLETE_READ;
      return this.local.listTasks(query);
    }
    const remote = await this.remote();
    if (mode === "remote") {
      try {
        const result = await remote.listTasks(query);
        this.taskCoverage = COMPLETE_READ;
        return result;
      } catch (error) {
        this.taskCoverage = { ...degradedRead(error), status: "unavailable" };
        throw error;
      }
    }
    const mergeQuery = { ...query, statuses: undefined, limit: undefined };
    const local = await this.local.listTasks(mergeQuery);
    try {
      const remoteTasks = await remote.listTasks(mergeQuery);
      for (const pair of logicalDuplicatePairs(local, remoteTasks)) {
        await this.links.upsert(pair.local.id, pair.remote.id);
      }
      const tasks = mergeTasksUsingLinks(local, remoteTasks, await this.links.list())
        .filter((task) => taskMatchesQuery(task, query))
        .sort((a, b) => b.priority - a.priority
          || (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999")
          || a.id.localeCompare(b.id));
      this.taskCoverage = COMPLETE_READ;
      return query.limit ? tasks.slice(0, query.limit) : tasks;
    } catch (error) {
      this.taskCoverage = degradedRead(error);
      const tasks = local.filter((task) => taskMatchesQuery(task, query));
      return query.limit ? tasks.slice(0, query.limit) : tasks;
    }
  }

  async getTask(id: string): Promise<Task | null> {
    const mode = (await this.policy.get()).taskMode;
    if (mode === "local") return this.local.getTask(id);
    const remote = await this.remote();
    if (mode === "remote") return remote.getTask(id);
    // Exact-ID reads participate in mutation guards. Prefer a known local
    // owner, but never turn a remote outage into an authoritative "missing"
    // result. Explicit local IDs remain idempotently local after deletion.
    if (id.startsWith("task_")) return this.local.getTask(id);
    const local = await this.local.getTask(id);
    return local ?? remote.getTask(id);
  }

  async createTask(input: CreateTaskInput): Promise<Task> {
    return (await this.policy.get()).taskMode === "remote"
      ? (await this.remote()).createTask(input)
      : this.local.createTask(input);
  }

  private async owner(id: string): Promise<TaskProvider> {
    const mode = (await this.policy.get()).taskMode;
    if (mode === "local") return this.local;
    const remote = await this.remote();
    if (mode === "remote") return remote;
    if (id.startsWith("task_")) return this.local;
    // Preserve legacy local IDs by checking the local store first. Once local
    // ownership is ruled out, a remote read failure must propagate so the
    // Observer can retry instead of rejecting a valid remote mutation.
    if (await this.local.getTask(id)) return this.local;
    return await remote.getTask(id) ? remote : this.local;
  }

  async updateTask(id: string, input: UpdateTaskInput, context?: TaskMutationContext): Promise<Task> {
    const link = input.status ? await this.links.findByTaskId(id) : undefined;
    if (!link) return (await this.owner(id)).updateTask(id, input, context);
    const remote = await this.remote();
    const localCurrent = await this.local.getTask(link.localTaskId);
    const remoteCurrent = await remote.getTask(link.feishuTaskId);
    if (!localCurrent || !remoteCurrent) {
      await this.links.remove(link.localTaskId, link.feishuTaskId);
      return (await this.owner(id)).updateTask(id, input, context);
    }
    const completed = input.status === "completed";
    let localResult = localCurrent;
    let remoteResult = remoteCurrent;
    if (id === link.localTaskId) {
      remoteResult = completed
        ? (remoteCurrent.status === "completed" ? remoteCurrent : await remote.completeTask(remoteCurrent.id, remoteCurrent.revision))
        : (remoteCurrent.status === "completed" ? await remote.reopenTask(remoteCurrent.id, remoteCurrent.revision) : remoteCurrent);
      localResult = await this.local.updateTask(id, input, context);
    } else {
      localResult = completed
        ? (localCurrent.status === "completed" ? localCurrent : await this.local.completeTask(localCurrent.id, localCurrent.revision))
        : (localCurrent.status === "completed" ? await this.local.reopenTask(localCurrent.id, localCurrent.revision) : localCurrent);
      remoteResult = await remote.updateTask(id, input, context);
    }
    return mergeLogicalTaskPair(localResult, remoteResult);
  }

  async recordPomodoro(id: string, eventId: string, completedAt?: string): Promise<Task> {
    return (await this.owner(id)).recordPomodoro(id, eventId, completedAt);
  }

  async completeTask(id: string, expectedRevision?: number): Promise<Task> {
    return this.updateTask(id, { status: "completed", expectedRevision });
  }

  async reopenTask(id: string, expectedRevision?: number): Promise<Task> {
    return this.updateTask(id, { status: "todo", workflowState: null, expectedRevision });
  }

  async deleteTask(id: string, expectedRevision?: number, confirmed?: boolean, scope?: TaskDeleteScope): Promise<void> {
    const link = await this.links.findByTaskId(id);
    if (link) {
      if (!scope) {
        throw new ClawMateError("关联任务删除前必须选择仅本地、仅飞书或两端", {
          code: "XINMO_TASK_DELETE_SCOPE_REQUIRED",
        });
      }
      const remote = await this.remote();
      const localCurrent = await this.local.getTask(link.localTaskId);
      const remoteCurrent = await remote.getTask(link.feishuTaskId);
      const deleteLocal = async () => this.local.deleteTask(
        link.localTaskId,
        id === link.localTaskId ? expectedRevision : localCurrent?.revision,
        confirmed,
      );
      const deleteRemote = async () => remote.deleteTask(
        link.feishuTaskId,
        id === link.feishuTaskId ? expectedRevision : remoteCurrent?.revision,
        confirmed,
      );
      if (scope === "local") await deleteLocal();
      else if (scope === "feishu") await deleteRemote();
      else if (id === link.localTaskId) {
        await deleteRemote();
        await deleteLocal();
      } else {
        await deleteLocal();
        await deleteRemote();
      }
      await this.links.remove(link.localTaskId, link.feishuTaskId);
      return;
    }
    const mode = (await this.policy.get()).taskMode;
    if (mode === "local") return this.local.deleteTask(id, expectedRevision, confirmed);
    const remote = await this.remote();
    if (mode === "remote") return remote.deleteTask(id, expectedRevision, confirmed);
    // LocalTaskProvider owns the explicit task_ namespace. Do not send those
    // IDs to Feishu as task_guid values: the OpenAPI rejects them before it can
    // return a semantic not-found result, which would strand confirmed local
    // deletes in the merge-mode conflict queue.
    if (id.startsWith("task_")) {
      return this.local.deleteTask(id, expectedRevision, confirmed);
    }
    // A remote read failure must not degrade a destructive operation into a
    // local no-op. Only an explicit remote "not found" may route to local.
    return await remote.getTask(id)
      ? remote.deleteTask(id, expectedRevision, confirmed)
      : this.local.deleteTask(id, expectedRevision, confirmed);
  }
}
