export type TaskStatus = "todo" | "in_progress" | "completed" | "cancelled";

export interface DesktopTask {
  id: string;
  title: string;
  description?: string;
  status: TaskStatus;
  priority: number;
  dueAt?: string;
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
  provider: string;
  externalUrl?: string;
  revision: number;
  syncState: "synced" | "pending" | "conflict";
}

export interface DesktopTaskUpdate {
  title: string;
  description?: string;
  priority: number;
  dueAt?: string;
  estimatedPomodoros?: number;
  objectiveId?: string;
  keyResultId?: string;
  projectId?: string;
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

export interface DesktopTrendPoint {
  date: string;
  focusSeconds: number;
  focusSessions: number;
  planned?: number | null;
  completed?: number | null;
}

export interface DashboardState {
  workspaceId: string;
  planningAgentId: string;
  tasks: DesktopTask[];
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
  sync: {
    provider: string;
    pendingEvents: number;
    conflictEvents: number;
    lastSyncedAt?: string;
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

export interface VisionConfig {
  provider: "app-only" | "openclaw";
  uploadScreenshots: boolean;
  openclawConnected: boolean;
}
