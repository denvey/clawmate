export type IsoDateTime = string;

export type EntityProvider = "local" | "feishu" | "toggl" | (string & {});

export type ProductivityDataSourceMode = "local" | "remote" | "merge";
export type FeishuTaskScope = "assigned" | "related";

export interface ProductivityDataSources {
  revision: number;
  updatedAt: IsoDateTime;
  okrMode: ProductivityDataSourceMode;
  taskMode: ProductivityDataSourceMode;
  taskScope: FeishuTaskScope;
}

export interface UpdateProductivityDataSourcesInput {
  okrMode: ProductivityDataSourceMode;
  taskMode: ProductivityDataSourceMode;
  taskScope: FeishuTaskScope;
  expectedRevision?: number;
}

export interface ProviderRef {
  provider: EntityProvider;
  externalId: string;
  externalUrl?: string;
}

export interface VersionedEntity {
  id: string;
  revision: number;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  providerRef?: ProviderRef;
}

export type ObjectiveStatus = "draft" | "active" | "completed" | "paused" | "cancelled";
export type KeyResultStatus = "active" | "completed" | "paused" | "cancelled";
export type TaskStatus = "todo" | "in_progress" | "completed" | "cancelled";
export type TaskPriority = 0 | 1 | 2 | 3;
export type WorkItemStage = "inbox" | "task" | "archived";
export type TaskWorkflowState =
  | "defining"
  | "ready"
  | "executing"
  | "awaiting_acceptance"
  | "changes_requested"
  | "accepted";
export type TaskAcceptanceSource = "workflow" | "manual";

export interface TaskAcceptanceAudit {
  id: string;
  acceptedAt: IsoDateTime;
  acceptedBy: string;
  source: TaskAcceptanceSource;
  previousWorkflowState: TaskWorkflowState | "legacy";
  note?: string;
}
/**
 * 任务分层（借鉴心魔任务体系的「三青蛙」结构）：
 * - `frog` 青蛙：与 OKR/KR 关联的当日主线要务，每天最多 3 只，越早完成越好；
 * - `habit` 蝌蚪/副本：需要养成的作息或习惯类可重复任务；
 * - `side` 支线：日常杂事、不影响目标的轻量待办（新任务默认值）。
 * tier 影响奖惩梯度（青蛙逾期重罚、达成重奖；支线轻放）与角色 push/care 力度。
 */
export type TaskTier = "frog" | "habit" | "side";
export const TASK_TIERS: readonly TaskTier[] = ["frog", "habit", "side"];
/** 每日计划中「青蛙」类任务的软上限（超出仅提示，不阻断）。 */
export const MAX_DAILY_FROGS = 3;
export type ProjectStatus = "active" | "completed" | "paused" | "cancelled";
export type TaskClassificationStatus = "unclassified" | "classifying" | "classified" | "needs_confirmation" | "failed";
export type TaskSourceType = "desktop" | "feishu" | "agent" | "migration" | "unknown";

export interface TaskOrigin {
  type: TaskSourceType;
  agentId?: string;
  channel?: string;
  createdAt: IsoDateTime;
}

export interface TaskClassification {
  status: TaskClassificationStatus;
  confidence?: number;
  reason?: string;
  locked: boolean;
  classifiedAt?: IsoDateTime;
  classifiedByAgentId?: string;
}

export interface OkrCycle extends VersionedEntity {
  title: string;
  startAt: IsoDateTime;
  endAt: IsoDateTime;
  status: "upcoming" | "active" | "completed";
}

export interface Objective extends VersionedEntity {
  cycleId?: string;
  title: string;
  description?: string;
  status: ObjectiveStatus;
  weight: number;
}

export interface KeyResultMetric {
  current: number;
  target: number;
  unit?: string;
}

export interface KeyResult extends VersionedEntity {
  objectiveId: string;
  title: string;
  description?: string;
  status: KeyResultStatus;
  weight: number;
  progress: number;
  metric?: KeyResultMetric;
  dueAt?: IsoDateTime;
}

export interface Project extends VersionedEntity {
  title: string;
  description?: string;
  status: ProjectStatus;
  primaryKeyResultId: string;
  supportingKeyResultIds: string[];
  dueAt?: IsoDateTime;
  feishuTaskListId?: string;
}

export interface AiSessionBinding {
  provider: "codex" | "claude-code";
  sessionId: string;
}

export interface Task extends VersionedEntity {
  listId?: string;
  listIds?: string[];
  managedTaskListId?: string;
  parentTaskId?: string;
  title: string;
  /** Capture and task share one durable identity; existing records default to task. */
  lifecycleStage?: WorkItemStage;
  /** Immutable raw text captured before AI or human task definition. */
  capturedText?: string;
  capturedAt?: IsoDateTime;
  archivedAt?: IsoDateTime;
  description?: string;
  status: TaskStatus;
  priority: TaskPriority;
  tier: TaskTier;
  dueAt?: IsoDateTime;
  /** Xinmo-owned planned execution window; independent from the Provider deadline. */
  plannedStartAt?: IsoDateTime;
  plannedEndAt?: IsoDateTime;
  blockedByTaskIds?: string[];
  relatedTaskIds?: string[];
  completedAt?: IsoDateTime;
  assigneeIds: string[];
  objectiveId?: string;
  keyResultId?: string;
  projectId?: string;
  classification: TaskClassification;
  origin: TaskOrigin;
  estimatedPomodoros?: number;
  completedPomodoros: number;
  /** Internal provider ledger used to make additive Pomodoro events idempotent. */
  pomodoroEventIds?: string[];
  tags: string[];
  /** Codex 主任务的技术 thread ID；侧边聊天和子 Agent 不得覆盖。 */
  codexThreadId?: string;
  aiSession?: AiSessionBinding;
  /** 本机 Codex 项目的稳定 ID；绝对工作区路径不进入共享任务数据。 */
  codexProjectId?: string;
  /** AI 任务的人机协作阶段。普通人工任务可以不设置。 */
  workflowState?: TaskWorkflowState;
  /** 人先定义的、可观察的验收标准。 */
  acceptanceCriteria?: string[];
  /** AI 提交待验收时附带的测试、构建或演示证据。 */
  acceptanceEvidence?: string[];
  /** 人工验收不通过时留给同一 Codex 主任务的反馈。 */
  reviewNote?: string;
  /** 最近一次人工验收的结构化结果。 */
  acceptedAt?: IsoDateTime;
  acceptedBy?: string;
  acceptanceSource?: TaskAcceptanceSource;
  acceptanceNote?: string;
  /** 持久化验收审计记录；重复验收不会追加事件。 */
  acceptanceHistory?: TaskAcceptanceAudit[];
  /** Durable logical counterparts collapsed into this canonical task view. */
  linkedProviderRefs?: ProviderRef[];
}

export type TaskDeleteScope = "local" | "feishu" | "all";

export type DailyCandidateKind = "existing_task" | "new_action";
export type DailyCandidateStatus = "pending" | "accepted" | "dismissed" | "expired";

export interface DailyCandidate extends VersionedEntity {
  date: string;
  kind: DailyCandidateKind;
  status: DailyCandidateStatus;
  taskId?: string;
  proposedTitle?: string;
  objectiveId?: string;
  keyResultId?: string;
  projectId?: string;
  reason: string;
  score: number;
  estimatedPomodoros?: number;
  generatedByAgentId: string;
}

export type ClassificationJobStatus = "pending" | "processing" | "completed" | "failed";

export interface ClassificationJob extends VersionedEntity {
  taskId: string;
  status: ClassificationJobStatus;
  attempts: number;
  nextAttemptAt?: IsoDateTime;
  lastError?: string;
}

export interface TimeEntry extends VersionedEntity {
  taskId?: string;
  description: string;
  project?: string;
  tags: string[];
  startedAt: IsoDateTime;
  stoppedAt?: IsoDateTime;
  durationSeconds?: number;
}

export type ActivityAlignment = "aligned" | "uncertain" | "misaligned";

export interface ActivitySummary extends VersionedEntity {
  taskId?: string;
  timeEntryId?: string;
  capturedAt: IsoDateTime;
  category: string;
  applications: string[];
  alignment: ActivityAlignment;
  confidence: number;
  note?: string;
}

export interface DailyPlan extends VersionedEntity {
  date: string;
  taskIds: string[];
  note?: string;
}

export interface SetDailyPlanInput {
  date: string;
  taskIds: string[];
  note?: string | null;
  expectedRevision?: number;
}

export interface DailyCompletionSummary {
  date: string;
  planned: number;
  completed: number;
  completionRate: number;
  overdue: number;
  unfinished: number;
  trackedSeconds: number;
  plannedTaskIds: string[];
  completedTaskIds: string[];
  /** 逾期任务按分层拆分，用于分级惩罚（青蛙逾期重罚、支线轻放）。 */
  overdueByTier: Record<TaskTier, number>;
  /** 已完成计划任务按分层拆分，用于分级奖励（完成青蛙重奖）。 */
  completedByTier: Record<TaskTier, number>;
}

export type SupervisionScheduleSlotId = "morning" | "checkin" | "evening" | "companion";
export type SupervisionScheduleJobStatus =
  | "not_deployed"
  | "disabled"
  | "running"
  | "ok"
  | "error"
  | "skipped"
  | "idle"
  | "missing"
  | "unknown";

export interface SupervisionScheduleSlot {
  id: SupervisionScheduleSlotId;
  enabled: boolean;
  cron: string;
  jobId?: string;
  status: SupervisionScheduleJobStatus;
  nextRunAt?: IsoDateTime;
  lastRunAt?: IsoDateTime;
  lastError?: string;
}

export interface SupervisionScheduleDelivery {
  channel: string;
  to?: string;
  account?: string;
}

export interface SupervisionSchedulerState {
  available: boolean;
  enabled?: boolean;
  nextWakeAt?: IsoDateTime;
  storePath?: string;
}

export interface SupervisionScheduleState {
  id: "supervision-schedule";
  revision: number;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  timezone: string;
  agentId: string;
  delivery: SupervisionScheduleDelivery;
  slots: SupervisionScheduleSlot[];
  scheduler: SupervisionSchedulerState;
  lastAppliedAt?: IsoDateTime;
  lastRefreshedAt?: IsoDateTime;
  lastError?: string;
}

export interface SupervisionScheduleSlotInput {
  id: SupervisionScheduleSlotId;
  enabled: boolean;
  cron: string;
}

export interface ApplySupervisionScheduleInput {
  timezone?: string;
  agentId?: string;
  channel?: string;
  to?: string | null;
  account?: string | null;
  slots?: SupervisionScheduleSlotInput[];
  expectedRevision?: number;
  confirmed: boolean;
}

export interface TaskQuery {
  /** Ordinary task reads default to ["task"]; snapshots opt into every stage. */
  lifecycleStages?: WorkItemStage[];
  statuses?: TaskStatus[];
  dueBefore?: IsoDateTime;
  dueAfter?: IsoDateTime;
  objectiveId?: string;
  keyResultId?: string;
  projectId?: string;
  classificationStatuses?: TaskClassificationStatus[];
  assigneeId?: string;
  limit?: number;
}

export interface CreateTaskInput {
  title: string;
  lifecycleStage?: WorkItemStage;
  capturedText?: string;
  capturedAt?: IsoDateTime;
  archivedAt?: IsoDateTime;
  idempotencyKey?: string;
  description?: string;
  listId?: string;
  parentTaskId?: string;
  priority?: TaskPriority;
  tier?: TaskTier;
  dueAt?: IsoDateTime;
  plannedStartAt?: IsoDateTime;
  plannedEndAt?: IsoDateTime;
  blockedByTaskIds?: string[];
  relatedTaskIds?: string[];
  assigneeIds?: string[];
  objectiveId?: string;
  keyResultId?: string;
  projectId?: string;
  classification?: Partial<TaskClassification>;
  origin?: Partial<TaskOrigin>;
  estimatedPomodoros?: number;
  tags?: string[];
  codexThreadId?: string;
  aiSession?: AiSessionBinding;
  codexProjectId?: string;
  workflowState?: TaskWorkflowState;
  acceptanceCriteria?: string[];
  acceptanceEvidence?: string[];
  reviewNote?: string;
}

export interface UpdateTaskInput extends Partial<Omit<
  CreateTaskInput,
  "title" | "description" | "listId" | "dueAt" | "plannedStartAt" | "plannedEndAt" | "objectiveId" | "keyResultId" | "projectId" | "estimatedPomodoros" | "aiSession"
>> {
  title?: string;
  description?: string | null;
  listId?: string | null;
  dueAt?: IsoDateTime | null;
  plannedStartAt?: IsoDateTime | null;
  plannedEndAt?: IsoDateTime | null;
  objectiveId?: string | null;
  keyResultId?: string | null;
  projectId?: string | null;
  classification?: Partial<TaskClassification>;
  estimatedPomodoros?: number | null;
  status?: TaskStatus;
  completedAt?: IsoDateTime | null;
  completedPomodoros?: number;
  pomodoroEventIds?: string[];
  codexThreadId?: string | null;
  aiSession?: AiSessionBinding | null;
  codexProjectId?: string | null;
  workflowState?: TaskWorkflowState | null;
  acceptanceCriteria?: string[];
  acceptanceEvidence?: string[];
  reviewNote?: string | null;
  acceptedAt?: IsoDateTime | null;
  acceptedBy?: string | null;
  acceptanceSource?: TaskAcceptanceSource | null;
  acceptanceNote?: string | null;
  acceptanceHistory?: TaskAcceptanceAudit[];
  expectedRevision?: number;
}

export interface CreateProjectInput {
  title: string;
  description?: string;
  primaryKeyResultId: string;
  supportingKeyResultIds?: string[];
  dueAt?: IsoDateTime;
  feishuTaskListId?: string;
}

export interface UpdateProjectInput {
  title?: string;
  description?: string | null;
  status?: ProjectStatus;
  primaryKeyResultId?: string;
  supportingKeyResultIds?: string[];
  dueAt?: IsoDateTime | null;
  feishuTaskListId?: string | null;
  expectedRevision?: number;
}

export interface CreateObjectiveInput {
  clientId?: string;
  cycleId?: string;
  title: string;
  description?: string;
  weight?: number;
}

export interface CreateKeyResultInput {
  clientId?: string;
  objectiveId: string;
  title: string;
  description?: string;
  weight?: number;
  progress?: number;
  metric?: KeyResultMetric;
  dueAt?: IsoDateTime;
}

export interface StartTimeEntryInput {
  taskId?: string;
  description: string;
  project?: string;
  tags?: string[];
  startedAt?: IsoDateTime;
}

export interface TimeReportQuery {
  since: IsoDateTime;
  until: IsoDateTime;
}

export interface TimeReport {
  entries: TimeEntry[];
  totalSeconds: number;
  byTask: Record<string, number>;
  byProject: Record<string, number>;
}

export interface ProviderCapabilities {
  create: boolean;
  update: boolean;
  delete: boolean;
  subtasks?: boolean;
  assignees?: boolean;
  reminders?: boolean;
  customFields?: boolean;
  comments?: boolean;
}

export interface RecommendationScore {
  krImpact: number;
  deadlineUrgency: number;
  progressRisk: number;
  continuity: number;
  timeFit: number;
  contextFit: number;
  total: number;
}

export interface TaskRecommendation {
  task: Task;
  score: RecommendationScore;
  reasons: string[];
  suggestedPomodoros: number;
}

export type MemoryKind = "profile" | "preference" | "style" | "goal_context";

export interface MemoryEntry extends VersionedEntity {
  kind: MemoryKind;
  content: string;
  tags: string[];
  confirmed: boolean;
}

export interface MoodEntry extends VersionedEntity {
  mood: string;
  valence?: number;
  energy?: number;
  note?: string;
  recordedAt: IsoDateTime;
}

export interface MoodSummary {
  since: IsoDateTime;
  until: IsoDateTime;
  entries: number;
  averageValence?: number;
  averageEnergy?: number;
  moodCounts: Record<string, number>;
  trend: "improving" | "stable" | "declining" | "insufficient_data";
}
