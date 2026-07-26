import type {
  CreateKeyResultInput,
  CreateObjectiveInput,
  CreateTaskInput,
  KeyResult,
  Objective,
  ProviderCapabilities,
  StartTimeEntryInput,
  Task,
  TaskDeleteScope,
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

export type ProviderReadCoverageStatus = "complete" | "partial" | "unavailable";

export interface ProviderReadError {
  provider: string;
  code: string;
  message: string;
}

export interface ProviderReadCoverage {
  status: ProviderReadCoverageStatus;
  errors?: ProviderReadError[];
}

export interface TaskMutationContext {
  /** Only trusted, server-selected human flows may change a locked goal path. */
  classificationAuthority?: "agent" | "human";
  /** Additive Pomodoro counts may only be written by the event-idempotent provider path. */
  pomodoroAuthority?: "event";
}

export interface OkrProvider extends ProviderIdentity {
  observerReadCoverage?(): { objectives: ProviderReadCoverage; keyResults: ProviderReadCoverage };
  listObjectives(cycleId?: string): Promise<Objective[]>;
  listKeyResults(objectiveId?: string): Promise<KeyResult[]>;
  createObjective(input: CreateObjectiveInput): Promise<Objective>;
  createKeyResult(input: CreateKeyResultInput): Promise<KeyResult>;
  updateKeyResultProgress(id: string, progress: number, expectedRevision?: number): Promise<KeyResult>;
  deleteObjective(id: string, expectedRevision?: number): Promise<void>;
  deleteKeyResult(id: string, expectedRevision?: number): Promise<void>;
}

export interface TaskProvider extends ProviderIdentity {
  observerReadCoverage?(): { tasks: ProviderReadCoverage };
  listTasks(query?: TaskQuery): Promise<Task[]>;
  getTask(id: string): Promise<Task | null>;
  createTask(input: CreateTaskInput): Promise<Task>;
  updateTask(id: string, input: UpdateTaskInput, context?: TaskMutationContext): Promise<Task>;
  recordPomodoro(id: string, eventId: string, completedAt?: string): Promise<Task>;
  completeTask(id: string, expectedRevision?: number): Promise<Task>;
  reopenTask(id: string, expectedRevision?: number): Promise<Task>;
  deleteTask(id: string, expectedRevision?: number, confirmed?: boolean, scope?: TaskDeleteScope): Promise<void>;
}

export interface TimeProvider extends ProviderIdentity {
  getCurrent(): Promise<TimeEntry | null>;
  start(input: StartTimeEntryInput): Promise<TimeEntry>;
  stop(stoppedAt?: string): Promise<TimeEntry | null>;
  report(query: TimeReportQuery): Promise<TimeReport>;
}
