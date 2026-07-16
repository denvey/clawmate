import type {
  ActivitySummary,
  CreateTaskInput,
  DailyCompletionSummary,
  DailyPlan,
  IsoDateTime,
  KeyResult,
  Objective,
  Project,
  DailyCandidate,
  ClassificationJob,
  SupervisionScheduleSlotId,
  SupervisionScheduleSlotInput,
  SupervisionScheduleState,
  TaskPriority,
  Task,
  TaskRecommendation,
  TimeEntry,
} from "./types";

export const XINMO_OBSERVER_PROTOCOL_VERSION = "2";
export const XINMO_OBSERVER_SUPPORTED_PROTOCOL_VERSIONS = ["1", "2"] as const;

export interface ObserverDeviceInfo {
  deviceId: string;
  name: string;
  platform: "macos" | "windows" | "linux";
  appVersion: string;
  protocolVersion: string;
}

export interface ObserverGamificationSnapshot {
  affinity: number;
  level: string;
  currentStreak: number;
  longestStreak: number;
  totalCompletedTasks: number;
  totalFocusSeconds: number;
  achievements: Array<{ id: string; title: string; unlockedAt: string }>;
}

export interface ObserverStateSnapshot {
  protocolVersion: string;
  agentId: string;
  workspaceId: string;
  planningAgentId: string;
  revision: number;
  generatedAt: string;
  objectives: Objective[];
  keyResults: KeyResult[];
  projects: Project[];
  tasks: Task[];
  dailyCandidates: DailyCandidate[];
  classificationJobs: ClassificationJob[];
  recommendations: TaskRecommendation[];
  currentTimeEntry: TimeEntry | null;
  dailyPlan: DailyPlan | null;
  dailySummary: DailyCompletionSummary;
  activitySummaries: ActivitySummary[];
  supervisionSchedule: SupervisionScheduleState;
  gamification?: ObserverGamificationSnapshot;
  supervision: {
    enabled: boolean;
    captureIntervalMinutes: number;
    nextCaptureAt?: string;
    snoozedUntil?: string;
    visionProvider?: "app-only" | "remote";
    uploadScreenshots?: boolean;
  };
}

export interface ObserverActivityEvent {
  eventId: string;
  deviceId: string;
  baseRevision: number;
  createdAt: string;
  activity: ActivitySummary;
}

export type ObserverAction =
  | ({ type: "task.create"; clientTaskId: string } & CreateTaskInput)
  | {
    type: "task.update";
    taskId: string;
    title: string;
    description: string | null;
    priority: TaskPriority;
    dueAt: IsoDateTime | null;
    objectiveId: string | null;
    keyResultId: string | null;
    projectId?: string | null;
    estimatedPomodoros: number | null;
    expectedRevision?: number;
  }
  | { type: "task.complete"; taskId: string; expectedRevision?: number }
  | { type: "task.reopen"; taskId: string; expectedRevision?: number }
  | { type: "task.delete"; taskId: string; expectedRevision?: number }
  | {
    type: "daily_plan.update";
    date: string;
    taskIds: string[];
    note: string | null;
    expectedRevision?: number;
  }
  | { type: "time.start"; taskId?: string; description: string; project?: string }
  | { type: "time.stop" }
  | { type: "supervision.update"; enabled: boolean; captureIntervalMinutes: number }
  | { type: "supervision.snooze"; until: string }
  | {
    type: "supervision_schedule.apply";
    timezone: string;
    agentId: string;
    channel: string;
    to?: string | null;
    account?: string | null;
    slots: SupervisionScheduleSlotInput[];
    expectedRevision?: number;
    confirmed: boolean;
  }
  | { type: "supervision_schedule.refresh" }
  | { type: "supervision_schedule.run"; slot: SupervisionScheduleSlotId; confirmed: boolean }
  | { type: "recommendation.dismiss"; taskId: string; reason?: string }
  | { type: "project.create"; clientProjectId: string; title: string; description?: string; primaryKeyResultId: string; supportingKeyResultIds?: string[]; dueAt?: string; feishuTaskListId?: string }
  | { type: "project.update"; projectId: string; title?: string; description?: string | null; status?: "active" | "completed" | "paused" | "cancelled"; primaryKeyResultId?: string; supportingKeyResultIds?: string[]; dueAt?: string | null; feishuTaskListId?: string | null; expectedRevision?: number }
  | { type: "project.delete"; projectId: string; expectedRevision?: number }
  | { type: "classification.correct"; taskId: string; objectiveId?: string | null; keyResultId?: string | null; projectId?: string | null; reason?: string; expectedRevision?: number }
  | { type: "daily_candidates.accept"; candidateIds: string[]; expectedPlanRevision?: number }
  | { type: "daily_candidates.dismiss"; candidateIds: string[] }
  | { type: "daily_candidates.refresh" };

export interface ObserverActionEvent {
  eventId: string;
  deviceId: string;
  baseRevision: number;
  createdAt: string;
  action: ObserverAction;
}

export interface ObserverSnapshotRequest {
  agentId: string;
  workspaceId?: string;
  device: ObserverDeviceInfo;
}

export interface ObserverPushActionsRequest extends ObserverSnapshotRequest {
  events: ObserverActionEvent[];
}

export interface ObserverUploadActivityRequest extends ObserverSnapshotRequest {
  events: ObserverActivityEvent[];
}

export interface ObserverAnalyzeScreenshotRequest extends ObserverSnapshotRequest {
  imageBase64: string;
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  focusSessionId: string;
  timeEntryId: string;
  taskId?: string | null;
  taskTitle: string;
  application: string;
  fallbackCategory: string;
}

export interface ObserverScreenshotAnalysis {
  category: string;
  applications: string[];
  alignment: "aligned" | "misaligned" | "uncertain";
  confidence: number;
  note: string;
  analyzedBy: "openclaw";
}

export type ObserverEventStatus = "applied" | "duplicate" | "conflict" | "rejected";

export interface ObserverEventError {
  code: string;
  message: string;
  details?: unknown;
  retryable?: boolean;
}

export interface ObserverActionAck {
  eventId: string;
  status: ObserverEventStatus;
  revision: number;
  clientTaskId?: string;
  clientProjectId?: string;
  task?: Task;
  project?: Project;
  timeEntry?: TimeEntry | null;
  error?: ObserverEventError;
}

export interface ObserverActivityAck {
  eventId: string;
  status: Exclude<ObserverEventStatus, "conflict">;
  revision: number;
  error?: ObserverEventError;
}

export interface ObserverPushActionsResponse {
  protocolVersion: string;
  acknowledgements: ObserverActionAck[];
  snapshot: ObserverStateSnapshot;
}

export interface ObserverUploadActivityResponse {
  protocolVersion: string;
  acknowledgements: ObserverActivityAck[];
}
