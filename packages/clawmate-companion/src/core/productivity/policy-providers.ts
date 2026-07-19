import { ClawMateError } from "../errors";
import type { ProductivityDataSourcePolicyService } from "./data-source-policy";
import type { OkrProvider, TaskProvider } from "./ports";
import type {
  CreateKeyResultInput,
  CreateObjectiveInput,
  CreateTaskInput,
  KeyResult,
  Objective,
  Task,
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

function mergedById<T extends { id: string }>(local: T[], remote: T[]): T[] {
  const items = new Map(local.map((item) => [item.id, item]));
  for (const item of remote) items.set(item.id, item);
  return [...items.values()];
}

function isCycleNotFound(error: unknown): boolean {
  return error instanceof ClawMateError && error.code === "XINMO_FEISHU_OKR_CYCLE_NOT_FOUND";
}

export class PolicyOkrProvider implements OkrProvider {
  readonly capabilities = HYBRID_CAPABILITIES;

  constructor(
    private readonly policy: ProductivityDataSourcePolicyService,
    private readonly local: OkrProvider,
    private readonly remote: OkrProvider,
  ) {}

  get name(): string {
    const mode = this.policy.current().okrMode;
    return mode === "remote" ? "feishu" : mode;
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
    if (mode === "local") return this.local.listObjectives(cycleId);
    if (mode === "remote") return this.remoteObjectives(cycleId);
    const local = await this.local.listObjectives(cycleId);
    try {
      return mergedById(local, await this.remoteObjectives(cycleId));
    } catch {
      return local;
    }
  }

  async listKeyResults(objectiveId?: string): Promise<KeyResult[]> {
    const mode = (await this.policy.get()).okrMode;
    if (mode === "local") return this.local.listKeyResults(objectiveId);
    if (mode === "remote") return this.remoteKeyResults(objectiveId);
    const local = await this.local.listKeyResults(objectiveId);
    try {
      return mergedById(local, await this.remoteKeyResults(objectiveId));
    } catch {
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

  constructor(
    private readonly policy: ProductivityDataSourcePolicyService,
    private readonly local: TaskProvider,
    private readonly remoteAssigned: TaskProvider,
    private readonly remoteRelated: TaskProvider,
  ) {}

  get name(): string {
    const mode = this.policy.current().taskMode;
    return mode === "remote" ? "feishu" : mode;
  }

  private async remote(): Promise<TaskProvider> {
    return (await this.policy.get()).taskScope === "assigned" ? this.remoteAssigned : this.remoteRelated;
  }

  async listTasks(query: TaskQuery = {}): Promise<Task[]> {
    const mode = (await this.policy.get()).taskMode;
    if (mode === "local") return this.local.listTasks(query);
    const remote = await this.remote();
    if (mode === "remote") return remote.listTasks(query);
    const local = await this.local.listTasks(query);
    try {
      return mergedById(local, await remote.listTasks(query));
    } catch {
      return local;
    }
  }

  async getTask(id: string): Promise<Task | null> {
    const mode = (await this.policy.get()).taskMode;
    if (mode === "local") return this.local.getTask(id);
    const remote = await this.remote();
    if (mode === "remote") return remote.getTask(id);
    try {
      return await remote.getTask(id) ?? this.local.getTask(id);
    } catch {
      return this.local.getTask(id);
    }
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
    try {
      return await remote.getTask(id) ? remote : this.local;
    } catch {
      return this.local;
    }
  }

  async updateTask(id: string, input: UpdateTaskInput): Promise<Task> {
    return (await this.owner(id)).updateTask(id, input);
  }

  async completeTask(id: string, expectedRevision?: number): Promise<Task> {
    return (await this.owner(id)).completeTask(id, expectedRevision);
  }

  async reopenTask(id: string, expectedRevision?: number): Promise<Task> {
    return (await this.owner(id)).reopenTask(id, expectedRevision);
  }

  async deleteTask(id: string, expectedRevision?: number, confirmed?: boolean): Promise<void> {
    const mode = (await this.policy.get()).taskMode;
    if (mode === "local") return this.local.deleteTask(id, expectedRevision, confirmed);
    const remote = await this.remote();
    if (mode === "remote") return remote.deleteTask(id, expectedRevision, confirmed);
    // A remote read failure must not degrade a destructive operation into a
    // local no-op. Only an explicit remote "not found" may route to local.
    return await remote.getTask(id)
      ? remote.deleteTask(id, expectedRevision, confirmed)
      : this.local.deleteTask(id, expectedRevision, confirmed);
  }
}
