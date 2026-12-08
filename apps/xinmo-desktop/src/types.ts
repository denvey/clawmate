export type TaskStatus = "todo" | "in_progress" | "completed" | "cancelled";
export type TaskTier = "frog" | "habit" | "side";
export type WorkItemStage = "inbox" | "task" | "archived";
export type TaskWorkflowState = "defining" | "ready" | "executing" | "awaiting_acceptance" | "changes_requested" | "accepted";
export type TaskRuntimeState = "queued" | "running" | "waiting_approval" | "waiting_input" | "interrupted" | "failed" | "completed" | "idle" | "unknown";
export type AiProvider = "codex" | "claude-code";
export interface AiSessionBinding { provider: AiProvider; sessionId: string }
export interface AiSessionLaunchResult { command: string; opened: boolean; directoryKnown: boolean }
export interface AiLaunchResult extends AiSessionLaunchResult { task: DesktopTask }
export type ProductivityDataSourceMode = "local" | "remote" | "merge";
export type FeishuTaskScope = "assigned" | "related";
export type TaskDeleteScope = "local" | "feishu" | "all";

export interface ProductivityDataSources {
  revision: number;
  updatedAt: string;
  okrMode: ProductivityDataSourceMode;
  taskMode: ProductivityDataSourceMode;
  taskScope: FeishuTaskScope;
}

export interface DesktopTask {
  id: string;
  title: string;
  lifecycleStage?: WorkItemStage;
  capturedText?: string;
  capturedAt?: string;
  archivedAt?: string;
  description?: string;
  status: TaskStatus;
  priority: number;
  tier: TaskTier;
  dueAt?: string;
  plannedStartAt?: string;
  plannedEndAt?: string;
  blockedByTaskIds?: string[];
  relatedTaskIds?: string[];
  completedAt?: string;
  estimatedPomodoros?: number;
  completedPomodoros: number;
  objectiveId?: string;
  keyResultId?: string;
  projectId?: string;
  classificationStatus: "unclassified" | "classifying" | "classified" | "needs_confirmation" | "failed";
  classificationConfidence?: number;
  classificationReason?: string;
  classificationLocked: boolean;
  originType: "desktop" | "feishu" | "agent" | "migration" | "unknown" | string;
  originAgentId?: string;
  originChannel?: string;
  codexThreadId?: string;
  aiSession?: AiSessionBinding;
  codexProjectId?: string;
  workflowState?: TaskWorkflowState;
  acceptanceCriteria?: string[];
  acceptanceEvidence?: string[];
  reviewNote?: string;
  acceptedAt?: string;
  acceptedBy?: string;
  acceptanceSource?: "workflow" | "manual";
  acceptanceNote?: string;
  acceptanceHistory?: Array<{
    id: string;
    acceptedAt: string;
    acceptedBy: string;
    source: "workflow" | "manual";
    previousWorkflowState: TaskWorkflowState | "legacy";
    note?: string;
  }>;
  attachments?: TaskAttachment[];
  provider: string;
  linkedProvider?: "feishu" | string;
  externalUrl?: string;
  revision: number;
  syncState: "synced" | "pending" | "conflict";
}

export interface TaskAttachment {
  id: string;
  taskId: string;
  kind: "image";
  mimeType: "image/png" | "image/jpeg" | string;
  fileName?: string;
  localPath: string;
  sha256: string;
  width: number;
  height: number;
  source: "clipboard" | "drag" | "capture";
  createdAt: string;
}

export interface TaskImageAttachmentInput {
  fileName?: string;
  mimeType: string;
  bytes: number[];
  source: "clipboard" | "drag" | "capture";
}

export interface DesktopTaskUpdate {
  expectedRevision: number;
  title: string;
  description?: string;
  priority: number;
  dueAt?: string;
  plannedStartAt?: string;
  plannedEndAt?: string;
  blockedByTaskIds?: string[];
  relatedTaskIds?: string[];
  estimatedPomodoros?: number;
  objectiveId?: string;
  keyResultId?: string;
  projectId?: string;
  codexProjectId?: string | null;
}

export interface CodexProject {
  id: string;
  name: string;
  workspacePath: string;
  createdAt: string;
  updatedAt: string;
}

export interface DesktopProject {
  id: string;
  title: string;
  description?: string;
  status: "active" | "completed" | "paused" | "cancelled" | string;
  primaryKeyResultId: string;
  supportingKeyResultIds: string[];
  dueAt?: string;
  feishuTaskListId?: string;
  revision: number;
  syncState: "synced" | "pending" | "conflict";
}

export interface DesktopDailyCandidate {
  id: string;
  date: string;
  kind: "existing_task" | "new_action";
  status: "pending" | "accepted" | "dismissed" | "expired";
  taskId?: string;
  proposedTitle?: string;
  objectiveId?: string;
  keyResultId?: string;
  projectId?: string;
  reason: string;
  score: number;
  estimatedPomodoros?: number;
  generatedByAgentId: string;
  revision: number;
}

export interface DesktopTaskRuntime {
  taskId: string;
  state: TaskRuntimeState;
  mode?: "planning" | "execution";
  updatedAt: string;
  detail?: string;
  threadId?: string;
  turnId?: string;
  provider?: AiProvider;
  source?: "controller" | "hooks";
  questions?: string[];
  plan?: Array<{ step: string; status: "pending" | "in_progress" | "completed" }>;
  correlation?: "turn" | "session-order" | "unknown";
}

export interface DesktopAiSessionRuntime extends AiSessionBinding {
  state: TaskRuntimeState;
  confirmedAt?: string;
  mode?: "planning" | "execution";
  updatedAt: string;
  detail?: string;
  questions?: string[];
  cwd?: string;
  title?: string;
  source: "controller" | "hooks";
  correlation?: "turn" | "session-order" | "unknown";
}

export interface CodexPendingQuestion {
  id: string;
  prompt: string;
  options: string[];
  secret: boolean;
}

export interface CodexPendingRequest {
  id: string;
  taskId: string;
  threadId: string;
  turnId: string;
  kind: "command" | "file_change" | "user_input";
  summary: string;
  questions: CodexPendingQuestion[];
}

export interface CodexControllerSnapshot {
  status: "offline" | "connecting" | "connected" | "error";
  detail?: string;
  binaryPath?: string;
  runtimes: DesktopTaskRuntime[];
  pendingRequests: CodexPendingRequest[];
}

export type FocusSupervisionStatus = "disabled" | "waiting" | "active" | "paused";

export interface FocusSessionState {
  id?: string;
  phase: "focus" | "short_break" | "long_break";
  status: "idle" | "running" | "paused";
  remainingSeconds: number;
  totalSeconds: number;
  taskId?: string;
  taskTitle?: string;
  elapsedSeconds: number;
  completedFocusSessions: number;
  supervisionStatus: FocusSupervisionStatus;
  nextCaptureAt?: string;
}

export interface DesktopTimeEntry {
  id: string;
  focusSessionId?: string;
  taskId?: string;
  description: string;
  project?: string;
  startedAt: string;
  elapsedSeconds: number;
}

export interface DesktopFocusSegment {
  id: string;
  startedAt: string;
  stoppedAt?: string;
  durationSeconds: number;
}

export interface DesktopFocusSession {
  id: string;
  taskId: string;
  taskTitle: string;
  startedAt: string;
  endedAt?: string;
  status: "running" | "paused" | "completed" | string;
  outcome?: "completed" | "cancelled" | "switched" | string;
  accumulatedSeconds: number;
  segments: DesktopFocusSegment[];
  activitySummaries: DesktopActivitySummary[];
}

export interface Recommendation {
  taskId: string;
  score: number;
  reasons: string[];
  suggestedPomodoros: number;
}

export interface DesktopKeyResult {
  id: string;
  objectiveId: string;
  title: string;
  status: string;
  progress: number;
  weight: number;
  dueAt?: string;
  provider: string;
  externalUrl?: string;
  revision: number;
}

export interface DesktopObjective {
  id: string;
  title: string;
  description?: string;
  status: string;
  weight: number;
  provider: string;
  externalUrl?: string;
  revision: number;
  keyResults: DesktopKeyResult[];
}

export interface DesktopDailyPlan {
  date: string;
  taskIds: string[];
  note?: string;
  revision: number;
  syncState: "synced" | "pending" | "conflict";
}

export interface DesktopDailySummary {
  date: string;
  planned: number;
  completed: number;
  completionRate: number;
  overdue: number;
  unfinished: number;
  trackedSeconds: number;
  plannedTaskIds: string[];
  completedTaskIds: string[];
}

export interface DesktopActivitySummary {
  id: string;
  focusSessionId?: string;
  taskId?: string;
  capturedAt: string;
  category: string;
  applications: string[];
  alignment: "aligned" | "uncertain" | "misaligned" | string;
  confidence: number;
  note?: string;
}

export interface SupervisionDeviationAlert {
  activityId: string;
  focusSessionId: string;
  taskId?: string;
  taskTitle: string;
  detectedAt: string;
  note: string;
}

export interface SupervisionState {
  enabled: boolean;
  captureIntervalMinutes: number;
  nextCaptureAt?: string;
  countdownSeconds?: number;
  lastSummary?: string;
}

export type SupervisionScheduleSlotId = "morning" | "checkin" | "evening" | "companion";

export interface DesktopSupervisionScheduleSlot {
  id: SupervisionScheduleSlotId;
  enabled: boolean;
  cron: string;
  jobId?: string;
  status: string;
  nextRunAt?: string;
  lastRunAt?: string;
  lastError?: string;
}

export interface DesktopSupervisionSchedule {
  revision: number;
  timezone: string;
  agentId: string;
  channel: string;
  to?: string;
  account?: string;
  slots: DesktopSupervisionScheduleSlot[];
  scheduler: {
    available: boolean;
    enabled?: boolean;
    nextWakeAt?: string;
  };
  lastAppliedAt?: string;
  lastRefreshedAt?: string;
  lastError?: string;
  syncState: "synced" | "pending" | "conflict";
}

export interface SupervisionScheduleUpdate {
  timezone: string;
  agentId: string;
  channel: string;
  to?: string;
  account?: string;
  slots: Array<{
    id: SupervisionScheduleSlotId;
    enabled: boolean;
    cron: string;
  }>;
}

export interface DesktopGamificationAchievement {
  id: string;
  title: string;
  unlockedAt: string;
}

export interface DesktopGamification {
  affinity: number;
  level: string;
  currentStreak: number;
  longestStreak: number;
  totalCompletedTasks: number;
  totalFocusSeconds: number;
  achievements: DesktopGamificationAchievement[];
}

export type CompanionMode = "push" | "care" | "neutral";

export interface DesktopCompanionMessage {
  id: string;
  source: "random" | "break";
  text: string;
  createdAt: string;
}

/**
 * 心魔角色在桌面的露面状态（沿 gamification 快照通道下发）。
 * 数值由插件端确定性结算，桌面只渲染，绝不回写。
 */
export interface DesktopCompanion {
  /** 关系/意志阶段名（初识…同频），仅供展示，不播报原始分。 */
  stage: string;
  /** 意志等级名（来自 gamification.level）。 */
  willpowerLevel: string;
  /** 双面态：push 施压 / care 关怀 / neutral 中性，驱动整窗氛围。 */
  mode: CompanionMode;
  /** 角色当日心情基调一句话（确定性派生）。 */
  moodLine: string;
  /** 角色对用户说的一句心里话（push/care 叙事）。 */
  message: string;
  /** 这句话具体指向的任务（push=最早逾期的青蛙，care=最近吃掉的青蛙），可能已不存在。 */
  anchorTaskId?: string;
  /** 最近真正发送过的随机问候/休息问候。 */
  messages?: DesktopCompanionMessage[];
  /** 对话中最近生成的一张 selfie 本地路径；无则用静态立绘。 */
  selfiePath?: string;
  /** 当日逾期的青蛙数（push 施压素材）。 */
  overdueFrogs: number;
}

export interface DesktopTrendPoint {
  date: string;
  focusSeconds: number;
  focusSessions: number;
  planned?: number | null;
  completed?: number | null;
}

export type SyncIssueResolution = "retry_local" | "accept_server" | "preserve_recovery";

export interface SyncIssueResolutionResult {
  syncError?: string;
}

export interface SyncIssue {
  eventId: string;
  eventType: string;
  entityId?: string;
  createdAt: string;
  error?: string;
}

export interface SyncRecoveryEntry {
  id: string;
  eventId?: string;
  eventType: string;
  entityId?: string;
  error?: string;
  resolution: string;
  archivedAt: string;
}

export interface SyncProviderReadError {
  provider: string;
  code: string;
  message: string;
}

export interface SyncCollectionCoverage {
  status: "complete" | "partial" | "unavailable";
  providerErrors?: SyncProviderReadError[];
}

export interface SyncSnapshotCoverage {
  objectives: SyncCollectionCoverage;
  keyResults: SyncCollectionCoverage;
  projects: SyncCollectionCoverage;
  tasks: SyncCollectionCoverage;
  dailyCandidates: SyncCollectionCoverage;
  classificationJobs: SyncCollectionCoverage;
  recommendations: SyncCollectionCoverage;
  currentTimeEntry: SyncCollectionCoverage;
}

export interface DashboardState {
  workspaceId: string;
  planningAgentId: string;
  dataSources: ProductivityDataSources;
  tasks: DesktopTask[];
  inboxItems?: DesktopTask[];
  archivedInboxItems?: DesktopTask[];
  taskRuntimes?: DesktopTaskRuntime[];
  aiSessions?: DesktopAiSessionRuntime[];
  codexController?: CodexControllerSnapshot;
  codexProjects?: CodexProject[];
  projects: DesktopProject[];
  dailyCandidates: DesktopDailyCandidate[];
  goals: DesktopObjective[];
  dailyPlan?: DesktopDailyPlan;
  dailySummary: DesktopDailySummary;
  activitySummaries: DesktopActivitySummary[];
  focusSession: FocusSessionState;
  recentFocusSessions: DesktopFocusSession[];
  legacyTimeEntry?: DesktopTimeEntry;
  recommendations: Recommendation[];
  recoveryNotice?: string;
  supervision: SupervisionState;
  supervisionSchedule: DesktopSupervisionSchedule;
  gamification?: DesktopGamification | null;
  companion?: DesktopCompanion | null;
  sync: {
    provider: string;
    pendingEvents: number;
    conflictEvents: number;
    lastSyncedAt?: string;
    /** Last automatic-sync failure. Present while the queue is stalled. */
    lastError?: string;
    /** When automatic retries resume. Present only during backoff. */
    nextRetryAt?: string;
    coverage?: SyncSnapshotCoverage;
  };
}

export interface SyncConfig {
  enabled: boolean;
  gatewayUrl: string;
  agentId: string;
  workspaceId: string;
  deviceId: string;
  deviceName: string;
  hasToken: boolean;
  tokenPreview?: string;
  lastSyncedAt?: string;
  lastError?: string;
}

export interface TaskDraftInput {
  title: string;
  description?: string;
  acceptanceCriteria?: string[];
}

export interface TaskDraftImprovement {
  title: string;
  description: string;
  acceptanceCriteria: string[];
  suggestedSteps: string[];
  reason?: string;
  analyzedBy: "openclaw";
}

export interface InboxPromotionInput {
  expectedRevision: number;
  title: string;
  description?: string;
  acceptanceCriteria?: string[];
  addToToday?: boolean;
}

export interface VisionConfig {
  provider: "app-only" | "openclaw";
  uploadScreenshots: boolean;
  openclawConnected: boolean;
}
