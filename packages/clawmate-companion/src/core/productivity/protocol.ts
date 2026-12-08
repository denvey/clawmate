import type {
  ActivitySummary,
  CreateTaskInput,
  DailyCompletionSummary,
  DailyPlan,
  IsoDateTime,
  KeyResult,
  Objective,
  Project,
  ProductivityDataSources,
  ProductivityDataSourceMode,
  DailyCandidate,
  ClassificationJob,
  FeishuTaskScope,
  SupervisionScheduleSlotId,
  SupervisionScheduleSlotInput,
  SupervisionScheduleState,
  TaskPriority,
  TaskStatus,
  TaskTier,
  TaskWorkflowState,
  Task,
  TaskDeleteScope,
  TaskRecommendation,
  TimeEntry,
} from "./types";

export const XINMO_OBSERVER_PROTOCOL_VERSION = "3";
export const XINMO_OBSERVER_SUPPORTED_PROTOCOL_VERSIONS = ["3"] as const;

export const XINMO_OBSERVER_CAPABILITIES = [
  "collection-coverage",
  "device-timezone",
  "optional-action-snapshot",
  "resource-revisions",
] as const;

export interface ObserverDeviceInfo {
  deviceId: string;
  name: string;
  platform: "macos" | "windows" | "linux";
  appVersion: string;
  protocolVersion: string;
  /** IANA timezone used for daily plans, summaries, and device-local dates. */
  timezone: string;
}

export type ObserverCollectionCoverageStatus = "complete" | "partial" | "unavailable";

export interface ObserverProviderReadError {
  provider: string;
  code: string;
  message: string;
}

export interface ObserverCollectionCoverage {
  status: ObserverCollectionCoverageStatus;
  providerErrors?: ObserverProviderReadError[];
}

export interface ObserverSnapshotCoverage {
  objectives: ObserverCollectionCoverage;
  keyResults: ObserverCollectionCoverage;
  projects: ObserverCollectionCoverage;
  tasks: ObserverCollectionCoverage;
  dailyCandidates: ObserverCollectionCoverage;
  classificationJobs: ObserverCollectionCoverage;
  recommendations: ObserverCollectionCoverage;
  currentTimeEntry: ObserverCollectionCoverage;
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

export type ObserverCompanionMode = "push" | "care" | "neutral";

export interface ObserverCompanionMessage {
  id: string;
  source: "random" | "break";
  text: string;
  createdAt: string;
}

/**
 * 心魔角色在桌面的露面快照：关系阶段 + 意志等级 + 双面态 + 确定性心里话。
 * 数值由插件端结算，桌面只读渲染。message 是确定性模板（插件无法调 LLM），
 * 真实角色语气发生在对话里；桌面卡片用它做常驻的一句话陪伴。
 */
export interface ObserverCompanionSnapshot {
  stage: string;
  willpowerLevel: string;
  mode: ObserverCompanionMode;
  moodLine: string;
  message: string;
  /** 最近真正发送过的主动陪伴消息，供桌宠气泡展示。 */
  messages: ObserverCompanionMessage[];
  selfiePath?: string;
  overdueFrogs: number;
  /**
   * 角色这句话具体指向的那条任务，由代码确定性挑选（push=最早逾期的青蛙，
   * care=最近吃掉的青蛙）。桌面据此把角色卡变成可点入口；解析不到就静态展示。
   */
  anchorTaskId?: string;
}

export interface ObserverStateSnapshot {
  protocolVersion: string;
  agentId: string;
  workspaceId: string;
  planningAgentId: string;
  /** Stable business-state generation. Device-only state is excluded. */
  workspaceRevision: number;
  /** Device-private state generation for supervision and dismissed recommendations. */
  deviceRevision: number;
  /** Date selected using the requesting device's IANA timezone. */
  effectiveDate: string;
  /** @deprecated Use workspaceRevision. Retained inside v3 while Desktop storage migrates. */
  revision: number;
  generatedAt: string;
  coverage: ObserverSnapshotCoverage;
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
  companion?: ObserverCompanionSnapshot;
  dataSources: ProductivityDataSources;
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
  | ({ type: "task.create"; clientTaskId: string; addToDate?: string } & CreateTaskInput)
  | {
    type: "task.update";
    taskId: string;
    title: string;
    description: string | null;
    priority: TaskPriority;
    tier?: TaskTier;
    dueAt: IsoDateTime | null;
    plannedStartAt?: IsoDateTime | null;
    plannedEndAt?: IsoDateTime | null;
    blockedByTaskIds?: string[];
    relatedTaskIds?: string[];
    objectiveId: string | null;
    keyResultId: string | null;
    projectId?: string | null;
    estimatedPomodoros: number | null;
    status?: TaskStatus;
    codexThreadId?: string | null;
    aiSession?: Task["aiSession"] | null;
    codexProjectId?: string | null;
    workflowState?: TaskWorkflowState | null;
    reviewNote?: string | null;
    lifecycleStage?: Task["lifecycleStage"];
    capturedText?: string | null;
    capturedAt?: IsoDateTime | null;
    archivedAt?: IsoDateTime | null;
    acceptanceCriteria?: string[];
    expectedRevision?: number;
  }
  | { type: "task.complete"; taskId: string; expectedRevision?: number }
  | { type: "task.reopen"; taskId: string; expectedRevision?: number }
  | { type: "task.accept"; taskId: string; confirmed: boolean; acceptanceNote?: string; expectedRevision?: number }
  | { type: "task.record_manual_acceptance"; taskId: string; confirmed: boolean; acceptanceNote?: string; expectedRevision: number }
  | { type: "task.record_pomodoro"; taskId: string; completedAt: IsoDateTime; expectedRevision?: number }
  | { type: "task.delete"; taskId: string; expectedRevision?: number; confirmed: boolean; scope?: TaskDeleteScope }
  | {
    type: "daily_plan.update";
    date: string;
    taskIds: string[];
    note: string | null;
    expectedRevision?: number;
  }
  | { type: "time.start"; taskId?: string; description: string; project?: string; startedAt?: IsoDateTime }
  | { type: "time.stop"; stoppedAt?: IsoDateTime }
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
  | { type: "data_sources.update"; okrMode: ProductivityDataSourceMode; taskMode: ProductivityDataSourceMode; taskScope: FeishuTaskScope; expectedRevision?: number }
  | { type: "objective.create"; clientObjectiveId: string; title: string; description?: string; weight?: number }
  | { type: "key_result.create"; clientKeyResultId: string; objectiveId: string; title: string; description?: string; weight?: number; progress?: number; dueAt?: string }
  | { type: "objective.delete"; objectiveId: string; expectedRevision?: number }
  | { type: "key_result.delete"; keyResultId: string; expectedRevision?: number }
  | { type: "project.create"; clientProjectId: string; title: string; description?: string; primaryKeyResultId: string; supportingKeyResultIds?: string[]; dueAt?: string; feishuTaskListId?: string }
  | { type: "project.update"; projectId: string; title?: string; description?: string | null; status?: "active" | "completed" | "paused" | "cancelled"; primaryKeyResultId?: string; supportingKeyResultIds?: string[]; dueAt?: string | null; feishuTaskListId?: string | null; expectedRevision?: number }
  | { type: "project.delete"; projectId: string; expectedRevision?: number }
  | { type: "classification.correct"; taskId: string; objectiveId?: string | null; keyResultId?: string | null; projectId?: string | null; reason?: string; expectedRevision?: number }
  | { type: "daily_candidates.accept"; candidateIds: string[]; expectedPlanRevision?: number; date?: string }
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

export type ObserverHandshakeRequest = ObserverSnapshotRequest;

export interface ObserverHandshakeResponse {
  protocolVersion: typeof XINMO_OBSERVER_PROTOCOL_VERSION;
  minimumDesktopProtocolVersion: typeof XINMO_OBSERVER_PROTOCOL_VERSION;
  capabilities: typeof XINMO_OBSERVER_CAPABILITIES;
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

export interface ObserverImproveTaskDraftRequest extends ObserverSnapshotRequest {
  title: string;
  description?: string;
  acceptanceCriteria?: string[];
}

export type ObserverCompanionTestRequest = ObserverSnapshotRequest;

export interface ObserverCompanionTestResult {
  generated: boolean;
  message?: ObserverCompanionMessage;
  /** Full authoritative snapshot produced after the test message is recorded. */
  snapshot: ObserverStateSnapshot;
  /** Kept for older Desktop clients that consumed only the companion field. */
  companion?: ObserverCompanionSnapshot;
}

export interface ObserverTaskDraftImprovement {
  title: string;
  description: string;
  acceptanceCriteria: string[];
  suggestedSteps: string[];
  reason?: string;
  analyzedBy: "openclaw";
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
  taskAliases?: ObserverTaskAlias[];
  clientProjectId?: string;
  task?: Task;
  project?: Project;
  timeEntry?: TimeEntry | null;
  error?: ObserverEventError;
}

export interface ObserverTaskAlias {
  clientTaskId: string;
  task: Task;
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
  /** Best-effort post-action snapshot. A committed acknowledgement never depends on it. */
  snapshot?: ObserverStateSnapshot;
  snapshotError?: ObserverEventError;
}

export interface ObserverUploadActivityResponse {
  protocolVersion: string;
  acknowledgements: ObserverActivityAck[];
}
