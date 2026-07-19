import type {
  CreateKeyResultInput,
  CreateObjectiveInput,
  CreateTaskInput,
  KeyResult,
  Objective,
  ProviderCapabilities,
  StartTimeEntryInput,
  Task,
  TaskQuery,
  TimeEntry,
  TimeReport,
  TimeReportQuery,
  UpdateTaskInput,
} from "./types";

export interface ProviderIdentity {
  name: string;
  capabilities: ProviderCapabilities;
}

export interface OkrProvider extends ProviderIdentity {
  listObjectives(cycleId?: string): Promise<Objective[]>;
  listKeyResults(objectiveId?: string): Promise<KeyResult[]>;
  createObjective(input: CreateObjectiveInput): Promise<Objective>;
  createKeyResult(input: CreateKeyResultInput): Promise<KeyResult>;
  updateKeyResultProgress(id: string, progress: number, expectedRevision?: number): Promise<KeyResult>;
  deleteObjective(id: string, expectedRevision?: number): Promise<void>;
  deleteKeyResult(id: string, expectedRevision?: number): Promise<void>;
}

export interface TaskProvider extends ProviderIdentity {
  listTasks(query?: TaskQuery): Promise<Task[]>;
  getTask(id: string): Promise<Task | null>;
  createTask(input: CreateTaskInput): Promise<Task>;
  updateTask(id: string, input: UpdateTaskInput): Promise<Task>;
  completeTask(id: string, expectedRevision?: number): Promise<Task>;
  reopenTask(id: string, expectedRevision?: number): Promise<Task>;
  deleteTask(id: string, expectedRevision?: number, confirmed?: boolean): Promise<void>;
}

export interface TimeProvider extends ProviderIdentity {
  getCurrent(): Promise<TimeEntry | null>;
  start(input: StartTimeEntryInput): Promise<TimeEntry>;
  stop(stoppedAt?: string): Promise<TimeEntry | null>;
  report(query: TimeReportQuery): Promise<TimeReport>;
}
