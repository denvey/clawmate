import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import type {
  DashboardState,
  DesktopCompanionMessage,
  DesktopDailyPlan,
  DesktopKeyResult,
  DesktopObjective,
  DesktopProject,
  DesktopTask,
  DesktopTaskUpdate,
  DesktopTrendPoint,
  ProductivityDataSources,
  SupervisionScheduleUpdate,
  SyncConfig,
  SyncIssue,
  SyncIssueResolution,
  SyncIssueResolutionResult,
  SyncRecoveryEntry,
  TaskDeleteScope,
  TaskDraftImprovement,
  VisionConfig,
} from "../types";
import {
  getMockSupervisionSchedule,
  markMockSupervisionScheduleSynced,
  refreshSupervisionSchedule as refreshSupervisionScheduleState,
  updateSupervisionSchedule as updateSupervisionScheduleState,
} from "./supervision-schedule";

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export interface CompanionChatTestResult {
  generated: boolean;
  message?: DesktopCompanionMessage;
}

const mockState: DashboardState = {
  workspaceId: "personal",
  planningAgentId: "main",
  dataSources: {
    revision: 1,
    updatedAt: new Date().toISOString(),
    okrMode: "merge",
    taskMode: "merge",
    taskScope: "related",
  },
  goals: [{
    id: "objective-xinmo",
    title: "发布心魔 Desktop MVP",
    description: "打通目标、任务、专注与隐私监督",
    status: "active",
    weight: 100,
    provider: "feishu",
    externalUrl: "https://applink.feishu.cn/client/okr/objective?objective_id=objective-xinmo",
    revision: 1,
    keyResults: [
      {
        id: "kr-sync",
        objectiveId: "objective-xinmo",
        title: "完成同步闭环",
        status: "active",
        progress: 70,
        weight: 60,
        provider: "feishu",
        externalUrl: "https://applink.feishu.cn/client/okr/key-result?key_result_id=kr-sync",
        revision: 2,
      },
      {
        id: "kr-native",
        objectiveId: "objective-xinmo",
        title: "通过 macOS 原生验收",
        status: "active",
        progress: 90,
        weight: 40,
        provider: "feishu",
        externalUrl: "https://applink.feishu.cn/client/okr/key-result?key_result_id=kr-native",
        revision: 2,
      },
    ],
  }],
  tasks: [
    {
      id: "task-desktop",
      title: "完成菜单栏番茄钟",
      description: "让专注状态在菜单栏中持续可见。",
      status: "in_progress",
      priority: 3,
      tier: "frog",
      dueAt: new Date(Date.now() + 86_400_000).toISOString(),
      estimatedPomodoros: 3,
      completedPomodoros: 1,
      objectiveId: "objective-xinmo",
      keyResultId: "kr-native",
      projectId: "project-desktop",
      classificationStatus: "classified",
      classificationConfidence: 0.96,
      classificationReason: "直接推进 macOS 原生验收",
      classificationLocked: false,
      originType: "agent",
      provider: "local",
      revision: 2,
      syncState: "synced",
    },
    {
      id: "task-provider",
      title: "验证飞书任务同步",
      status: "todo",
      priority: 2,
      tier: "frog",
      estimatedPomodoros: 2,
      completedPomodoros: 0,
      objectiveId: "objective-xinmo",
      keyResultId: "kr-sync",
      classificationStatus: "classified",
      classificationConfidence: 0.91,
      classificationReason: "任务内容与同步闭环直接相关",
      classificationLocked: false,
      originType: "feishu",
      provider: "feishu",
      externalUrl: "https://applink.feishu.cn/client/todo/detail?guid=task-provider",
      revision: 1,
      syncState: "pending",
    },
    {
      id: "task-privacy",
      title: "补齐截图隐私设置",
      status: "todo",
      priority: 2,
      tier: "side",
      estimatedPomodoros: 1,
      completedPomodoros: 0,
      classificationStatus: "unclassified",
      classificationReason: "等待 AI 归类",
      classificationLocked: false,
      originType: "desktop",
      provider: "local",
      revision: 1,
      syncState: "synced",
    },
  ],
  projects: [{
    id: "project-desktop",
    title: "桌面端执行闭环",
    description: "完成桌面专注、监督和原生验收",
    status: "active",
    primaryKeyResultId: "kr-native",
    supportingKeyResultIds: ["kr-sync"],
    feishuTaskListId: "list-desktop",
    revision: 1,
    syncState: "synced",
  }],
  dailyCandidates: [{
    id: "candidate-provider",
    date: new Date().toLocaleDateString("sv-SE"),
    kind: "existing_task",
    status: "pending",
    taskId: "task-provider",
    keyResultId: "kr-sync",
    reason: "同步闭环仍有缺口，且适合今天用两个番茄完成",
    score: 88,
    estimatedPomodoros: 2,
    generatedByAgentId: "main",
    revision: 1,
  }],
  dailyPlan: {
    date: new Date().toLocaleDateString("sv-SE"),
    taskIds: ["task-desktop", "task-provider"],
    note: "先完成桌面闭环，再验证远端同步",
    revision: 2,
    syncState: "synced",
  },
  dailySummary: {
    date: new Date().toLocaleDateString("sv-SE"),
    planned: 2,
    completed: 0,
    completionRate: 0,
    overdue: 0,
    unfinished: 3,
    trackedSeconds: 4_200,
    plannedTaskIds: ["task-desktop", "task-provider"],
    completedTaskIds: [],
  },
  activitySummaries: [
    {
      id: "activity-code",
      focusSessionId: "focus-completed",
      taskId: "task-desktop",
      capturedAt: new Date(Date.now() - 12 * 60_000).toISOString(),
      category: "development",
      applications: ["Visual Studio Code"],
      alignment: "aligned",
      confidence: 0.9,
      note: "正在完善心魔 Desktop",
    },
    {
      id: "activity-browser",
      taskId: "task-provider",
      capturedAt: new Date(Date.now() - 42 * 60_000).toISOString(),
      category: "research",
      applications: ["Safari"],
      alignment: "uncertain",
      confidence: 0.62,
      note: "查阅飞书任务接口资料",
    },
  ],
  focusSession: {
    phase: "focus",
    status: "idle",
    remainingSeconds: 25 * 60,
    totalSeconds: 25 * 60,
    elapsedSeconds: 0,
    completedFocusSessions: 2,
    supervisionStatus: "waiting",
  },
  recentFocusSessions: [{
    id: "focus-completed",
    taskId: "task-desktop",
    taskTitle: "完成菜单栏番茄钟",
    startedAt: new Date(Date.now() - 52 * 60_000).toISOString(),
    endedAt: new Date(Date.now() - 27 * 60_000).toISOString(),
    status: "completed",
    outcome: "completed",
    accumulatedSeconds: 25 * 60,
    segments: [{
      id: "segment-completed",
      startedAt: new Date(Date.now() - 52 * 60_000).toISOString(),
      stoppedAt: new Date(Date.now() - 27 * 60_000).toISOString(),
      durationSeconds: 25 * 60,
    }],
    activitySummaries: [],
  }],
  recommendations: [{
    taskId: "task-desktop",
    score: 0.86,
    reasons: ["关联当前里程碑", "已经开始，继续执行切换成本较低", "适合一个番茄钟"],
    suggestedPomodoros: 1,
  }],
  supervision: {
    enabled: true,
    captureIntervalMinutes: 20,
    nextCaptureAt: new Date(Date.now() + 12 * 60_000).toISOString(),
    lastSummary: "Visual Studio Code · 开发活动 · 与当前任务一致",
  },
  supervisionSchedule: getMockSupervisionSchedule(),
  companion: {
    stage: "知己",
    willpowerLevel: "战友",
    mode: "push",
    moodLine: "今天有点想催你了。",
    message: "那只写发布流程的青蛙，你躲三天了。别再点开又关掉——现在，25 分钟，就它。",
    overdueFrogs: 1,
  },
  sync: { provider: "Local", pendingEvents: 1, conflictEvents: 0, lastSyncedAt: new Date().toISOString() },
};
let mockSyncIssues: SyncIssue[] = [];
let mockSyncRecovery: SyncRecoveryEntry[] = [];
let mockLastTick = Date.now();
let mockSyncConfig: SyncConfig = {
  enabled: false,
  gatewayUrl: "http://127.0.0.1:18789",
  agentId: "main",
  workspaceId: "personal",
  deviceId: "browser-preview",
  deviceName: "Xinmo Desktop",
  hasToken: false,
};

function tokenPreview(value: string): string {
  const characters = Array.from(value.trim());
  if (characters.length <= 8) return "••••••••";
  return `${characters.slice(0, 4).join("")}••••••••${characters.slice(-4).join("")}`;
}
let mockVisionConfig: VisionConfig = {
  provider: "app-only",
  uploadScreenshots: false,
  openclawConnected: false,
};

function refreshMockDailySummary(): void {
  const taskIds = (mockState.dailyPlan?.taskIds ?? mockState.dailySummary.plannedTaskIds)
    .filter((taskId) => mockState.tasks.some((task) => task.id === taskId));
  const completedTaskIds = mockState.tasks
    .filter((task) => taskIds.includes(task.id) && task.status === "completed")
    .map((task) => task.id);
  mockState.dailySummary = {
    ...mockState.dailySummary,
    date: new Date().toLocaleDateString("sv-SE"),
    planned: taskIds.length,
    completed: completedTaskIds.length,
    completionRate: taskIds.length > 0 ? completedTaskIds.length / taskIds.length : 0,
    overdue: mockState.tasks.filter((task) => task.status !== "completed"
      && task.dueAt
      && Date.parse(task.dueAt) < new Date().setHours(0, 0, 0, 0)).length,
    unfinished: mockState.tasks.filter((task) => task.status !== "completed" && task.status !== "cancelled").length,
    plannedTaskIds: taskIds,
    completedTaskIds,
  };
}

async function call<T>(command: string, payload?: Record<string, unknown>): Promise<T> {
  return invoke<T>(command, payload);
}

function validFeishuUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return ["feishu.cn", "larksuite.com", "larkoffice.com"]
      .some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!validFeishuUrl(url)) throw new Error("这个飞书链接无效，无法安全打开");
  if (isTauri) {
    await call("open_external_url", { url });
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export async function openCodexThread(threadId: string): Promise<void> {
  const normalized = threadId.trim().toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(normalized)) {
    throw new Error("Codex 任务 ID 无效，请重新绑定");
  }
  if (isTauri) {
    await call("open_codex_thread", { threadId: normalized });
    return;
  }
  window.open(`codex://threads/${normalized}`, "_blank", "noopener,noreferrer");
}

export async function getDashboardState(): Promise<DashboardState> {
  if (!isTauri) {
    const now = Date.now();
    if (mockState.focusSession.status === "running") {
      const elapsed = Math.floor((now - mockLastTick) / 1000);
      if (elapsed > 0) {
        mockState.focusSession.remainingSeconds = Math.max(0, mockState.focusSession.remainingSeconds - elapsed);
        if (mockState.focusSession.phase === "focus") {
          mockState.focusSession.elapsedSeconds += elapsed;
          const session = mockState.recentFocusSessions.find((item) => item.id === mockState.focusSession.id);
          const segment = session?.segments.find((item) => !item.stoppedAt);
          if (segment) segment.durationSeconds += elapsed;
          if (session) session.accumulatedSeconds += elapsed;
        }
      }
    }
    refreshMockDailySummary();
    mockState.supervisionSchedule = getMockSupervisionSchedule();
    mockLastTick = now;
    const snapshot = structuredClone(mockState);
    snapshot.dailyCandidates = snapshot.dailyCandidates.filter((candidate) => candidate.status === "pending");
    return snapshot;
  }
  return call<DashboardState>("get_dashboard_state");
}

export async function getTrendStats(days: number): Promise<DesktopTrendPoint[]> {
  if (!isTauri) {
    const today = new Date();
    const length = Math.max(1, Math.min(90, days));
    return Array.from({ length }, (_, index) => {
      const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (length - 1 - index));
      const wave = (index * 37) % 7;
      return {
        date: date.toLocaleDateString("sv-SE"),
        focusSeconds: wave * 1500,
        focusSessions: wave > 0 ? Math.ceil(wave / 2) : 0,
        planned: wave > 0 ? 5 : null,
        completed: wave > 0 ? Math.min(5, wave) : null,
      };
    });
  }
  return call<DesktopTrendPoint[]>("get_trend_stats", { days });
}

export async function createTask(title: string, context?: { projectId?: string; keyResultId?: string; addToToday?: boolean }): Promise<DesktopTask> {
  if (!isTauri) {
    const project = context?.projectId ? mockState.projects.find((item) => item.id === context.projectId) : undefined;
    const keyResultId = context?.keyResultId ?? project?.primaryKeyResultId;
    const keyResult = keyResultId ? mockState.goals.flatMap((goal) => goal.keyResults).find((item) => item.id === keyResultId) : undefined;
    const task: DesktopTask = {
      id: crypto.randomUUID(),
      title,
      status: "todo",
      priority: 1,
      tier: keyResultId ? "frog" : "side",
      completedPomodoros: 0,
      objectiveId: keyResult?.objectiveId,
      keyResultId,
      projectId: project?.id,
      classificationStatus: keyResultId ? "classified" : "unclassified",
      classificationConfidence: keyResultId ? 1 : undefined,
      classificationReason: keyResultId ? "从目标或项目内创建" : "等待 AI 归类",
      classificationLocked: Boolean(keyResultId),
      originType: "desktop",
      originChannel: "quick_add",
      provider: "local",
      revision: 1,
      syncState: "pending",
    };
    mockState.tasks.push(task);
    mockState.sync.pendingEvents += 1;
    if (context?.addToToday) {
      await updateDailyPlan(
        [...new Set([...(mockState.dailyPlan?.taskIds ?? []), task.id])],
        mockState.dailyPlan?.note,
      );
    }
    return structuredClone(task);
  }
  return call<DesktopTask>("create_task", {
    title,
    projectId: context?.projectId,
    keyResultId: context?.keyResultId,
    addToToday: context?.addToToday,
  });
}

export async function improveTaskDraft(title: string): Promise<TaskDraftImprovement> {
  const normalized = title.trim();
  if (!normalized) throw new Error("请先输入任务，再使用 AI 完善");
  if (!isTauri) {
    return {
      title: normalized,
      suggestedSteps: [],
      reason: "浏览器预览不会调用 OpenClaw，原任务草稿已保留。",
      analyzedBy: "openclaw",
    };
  }
  return call<TaskDraftImprovement>("improve_task_draft", { title: normalized });
}

export async function acceptDailyCandidates(candidateIds: string[]): Promise<void> {
  if (!isTauri) {
    const selected = mockState.dailyCandidates.filter((candidate) => candidateIds.includes(candidate.id) && candidate.status === "pending");
    const taskIds: string[] = [];
    for (const candidate of selected) {
      if (candidate.kind === "existing_task" && candidate.taskId) taskIds.push(candidate.taskId);
      if (candidate.kind === "new_action" && candidate.proposedTitle) {
        const task = await createTask(candidate.proposedTitle, { projectId: candidate.projectId, keyResultId: candidate.keyResultId });
        taskIds.push(task.id);
      }
      candidate.status = "accepted";
    }
    await updateDailyPlan([...new Set([...(mockState.dailyPlan?.taskIds ?? []), ...taskIds])], mockState.dailyPlan?.note);
    return;
  }
  await call("accept_daily_candidates", { candidateIds });
}

export async function dismissDailyCandidates(candidateIds: string[]): Promise<void> {
  if (!isTauri) {
    mockState.dailyCandidates.forEach((candidate) => { if (candidateIds.includes(candidate.id)) candidate.status = "dismissed"; });
    return;
  }
  await call("dismiss_daily_candidates", { candidateIds });
}

export async function refreshDailyCandidates(): Promise<void> {
  if (!isTauri) return;
  await call("refresh_daily_candidates");
}

export async function createProject(title: string, primaryKeyResultId: string): Promise<DesktopProject> {
  if (!isTauri) {
    const project: DesktopProject = {
      id: crypto.randomUUID(), title: title.trim(), status: "active", primaryKeyResultId,
      supportingKeyResultIds: [], revision: 1, syncState: "pending",
    };
    mockState.projects.push(project);
    mockState.sync.pendingEvents += 1;
    return structuredClone(project);
  }
  return call<DesktopProject>("create_project", { title, primaryKeyResultId });
}

export async function saveDataSources(input: Omit<ProductivityDataSources, "updatedAt">): Promise<ProductivityDataSources> {
  if (!isTauri) {
    mockState.dataSources = {
      ...input,
      revision: input.revision + 1,
      updatedAt: new Date().toISOString(),
    };
    mockState.sync.pendingEvents += 1;
    return structuredClone(mockState.dataSources);
  }
  return call<ProductivityDataSources>("save_data_sources", {
    okrMode: input.okrMode,
    taskMode: input.taskMode,
    taskScope: input.taskScope,
    expectedRevision: input.revision,
  });
}

export async function createObjective(title: string): Promise<DesktopObjective> {
  if (!isTauri) {
    const objective: DesktopObjective = {
      id: `objective_${crypto.randomUUID()}`,
      title: title.trim(),
      status: "active",
      weight: 100,
      provider: "local",
      revision: 1,
      keyResults: [],
    };
    mockState.goals.push(objective);
    mockState.sync.pendingEvents += 1;
    return structuredClone(objective);
  }
  return call<DesktopObjective>("create_objective", { title });
}

export async function createKeyResult(objectiveId: string, title: string): Promise<DesktopKeyResult> {
  if (!isTauri) {
    const objective = mockState.goals.find((item) => item.id === objectiveId);
    if (!objective) throw new Error("目标不存在");
    const keyResult: DesktopKeyResult = {
      id: `kr_${crypto.randomUUID()}`,
      objectiveId,
      title: title.trim(),
      status: "active",
      progress: 0,
      weight: 100,
      provider: "local",
      revision: 1,
    };
    objective.keyResults.push(keyResult);
    mockState.sync.pendingEvents += 1;
    return structuredClone(keyResult);
  }
  return call<DesktopKeyResult>("create_key_result", { objectiveId, title });
}

export async function deleteObjective(id: string): Promise<void> {
  if (!isTauri) {
    const objective = mockState.goals.find((item) => item.id === id);
    if (!objective) return;
    const keyResultIds = new Set(objective.keyResults.map((item) => item.id));
    if (mockState.projects.some((item) => keyResultIds.has(item.primaryKeyResultId))
      || mockState.tasks.some((item) => item.objectiveId === id || Boolean(item.keyResultId && keyResultIds.has(item.keyResultId)))) {
      throw new Error("目标仍关联项目或任务，请先解除关联后再删除");
    }
    mockState.goals = mockState.goals.filter((item) => item.id !== id);
    mockState.sync.pendingEvents += 1;
    return;
  }
  await call("delete_objective", { objectiveId: id });
}

export async function deleteKeyResult(id: string): Promise<void> {
  if (!isTauri) {
    if (mockState.projects.some((item) => item.primaryKeyResultId === id || item.supportingKeyResultIds.includes(id))
      || mockState.tasks.some((item) => item.keyResultId === id)) {
      throw new Error("关键结果仍关联项目或任务，请先解除关联后再删除");
    }
    mockState.goals = mockState.goals.map((objective) => ({
      ...objective,
      keyResults: objective.keyResults.filter((item) => item.id !== id),
    }));
    mockState.sync.pendingEvents += 1;
    return;
  }
  await call("delete_key_result", { keyResultId: id });
}

export async function updateDailyPlan(taskIds: string[], note?: string): Promise<DesktopDailyPlan> {
  if (!isTauri) {
    const missingTaskId = taskIds.find((taskId) => !mockState.tasks.some((task) => task.id === taskId));
    if (missingTaskId) throw new Error(`任务不存在: ${missingTaskId}`);
    mockState.dailyPlan = {
      date: new Date().toLocaleDateString("sv-SE"),
      taskIds: [...new Set(taskIds)],
      note: note?.trim() || undefined,
      revision: (mockState.dailyPlan?.revision ?? 0) + 1,
      syncState: "pending",
    };
    mockState.sync.pendingEvents += 1;
    refreshMockDailySummary();
    return structuredClone(mockState.dailyPlan);
  }
  return call<DesktopDailyPlan>("update_daily_plan", { taskIds, note });
}

export async function updateTask(taskId: string, input: DesktopTaskUpdate): Promise<DesktopTask> {
  if (!isTauri) {
    const task = mockState.tasks.find((item) => item.id === taskId);
    if (!task) throw new Error("任务不存在");
    if (task.revision !== input.expectedRevision) throw new Error("任务已更新，请重新打开后再保存");
    Object.assign(task, {
      title: input.title.trim(),
      description: input.description?.trim() || undefined,
      priority: input.priority,
      dueAt: input.dueAt,
      estimatedPomodoros: input.estimatedPomodoros,
      objectiveId: input.objectiveId,
      keyResultId: input.keyResultId,
      projectId: input.projectId,
      classificationStatus: input.keyResultId || input.projectId ? "classified" : "needs_confirmation",
      classificationConfidence: input.keyResultId || input.projectId ? 1 : undefined,
      classificationReason: "用户已人工确认目标路径",
      classificationLocked: true,
      revision: task.revision + 1,
      syncState: "pending" as const,
    });
    mockState.sync.pendingEvents += 1;
    return structuredClone(task);
  }
  return call<DesktopTask>("update_task", { taskId, input });
}

export function applyMockTaskDeleteScope(task: DesktopTask, scope?: TaskDeleteScope): boolean {
  if (!task.linkedProvider) return true;
  if (!scope) throw new Error("关联任务删除前必须选择仅本地、仅飞书或两端");
  if (scope === "all") return true;

  if (scope === "local") {
    task.provider = task.linkedProvider;
    task.originType = task.linkedProvider;
  } else {
    delete task.externalUrl;
  }
  delete task.linkedProvider;
  task.revision += 1;
  task.syncState = "pending";
  return false;
}

export async function deleteTask(taskId: string, scope?: TaskDeleteScope): Promise<void> {
  if (!isTauri) {
    if (mockState.focusSession.taskId === taskId && mockState.focusSession.status !== "idle") {
      throw new Error("请先结束该任务的专注会话");
    }
    const index = mockState.tasks.findIndex((item) => item.id === taskId);
    if (index < 0) throw new Error("任务不存在");
    if (!applyMockTaskDeleteScope(mockState.tasks[index], scope)) {
      mockState.sync.pendingEvents += 1;
      return;
    }
    mockState.tasks.splice(index, 1);
    mockState.recommendations = mockState.recommendations.filter((item) => item.taskId !== taskId);
    if (mockState.dailyPlan?.taskIds.includes(taskId)) {
      mockState.dailyPlan.taskIds = mockState.dailyPlan.taskIds.filter((plannedId) => plannedId !== taskId);
      mockState.dailyPlan.revision += 1;
      mockState.dailyPlan.syncState = "pending";
      mockState.sync.pendingEvents += 1;
    }
    if (mockState.focusSession.taskId === taskId) {
      delete mockState.focusSession.taskId;
      delete mockState.focusSession.taskTitle;
    }
    mockState.sync.pendingEvents += 1;
    return;
  }
  await call("delete_task", { taskId, scope });
}

export async function toggleTask(
  taskId: string,
  completed: boolean,
  expectedRevision: number,
  finishFocus = false,
): Promise<void> {
  if (!isTauri) {
    const task = mockState.tasks.find((item) => item.id === taskId);
    if (!task) throw new Error("任务不存在");
    if (task.revision !== expectedRevision) throw new Error("任务已更新，请刷新后重试");
    if (completed && task.codexThreadId && task.workflowState !== "accepted") {
      throw new Error("这个 Codex 任务还没有通过人工验收，请先返回原 Codex 任务验收");
    }
    task.status = completed ? "completed" : "todo";
    if (!completed && task.codexThreadId) task.workflowState = "changes_requested";
    else if (!completed && task.workflowState === "accepted") delete task.workflowState;
    task.revision += 1;
    if (finishFocus) await endFocusSession("completed");
    return;
  }
  await call("toggle_task", { taskId, completed, expectedRevision, finishFocus });
}

export async function acceptTask(
  taskId: string,
  acceptanceNote: string | undefined,
  manual: boolean,
  expectedRevision: number,
  finishFocus = false,
): Promise<DesktopTask> {
  if (!isTauri) {
    const task = mockState.tasks.find((item) => item.id === taskId);
    if (!task) throw new Error("任务不存在");
    if (task.status === "cancelled") throw new Error("已取消的任务不能直接验收通过；请先重开任务");
    if (task.workflowState === "accepted" && task.status === "completed") return structuredClone(task);
    if (task.revision !== expectedRevision) throw new Error("任务交付状态已更新，请重新检查后验收");
    if (!manual && task.workflowState !== "awaiting_acceptance" && task.workflowState !== "accepted") {
      throw new Error("只有待验收任务才能确认通过");
    }
    if (manual && ![undefined, "defining", "ready", "executing", "changes_requested", "awaiting_acceptance", "accepted"].includes(task.workflowState)) {
      throw new Error(`当前阶段 ${task.workflowState} 不能补录人工验收`);
    }
    const acceptedAt = new Date().toISOString();
    const note = acceptanceNote?.trim() || undefined;
    const alreadyAccepted = task.workflowState === "accepted";
    if (!alreadyAccepted) {
      task.acceptanceHistory = [
        ...(task.acceptanceHistory ?? []),
        {
          id: `acceptance_${crypto.randomUUID()}`,
          acceptedAt,
          acceptedBy: "desktop-user",
          source: manual ? "manual" : "workflow",
          previousWorkflowState: task.workflowState ?? "legacy",
          ...(note ? { note } : {}),
        },
      ];
    }
    task.status = "completed";
    task.workflowState = "accepted";
    task.completedAt = task.completedAt ?? task.acceptedAt ?? acceptedAt;
    task.acceptedAt = alreadyAccepted ? task.acceptedAt ?? acceptedAt : acceptedAt;
    task.acceptedBy = alreadyAccepted ? task.acceptedBy ?? "desktop-user" : "desktop-user";
    task.acceptanceSource = alreadyAccepted ? task.acceptanceSource ?? (manual ? "manual" : "workflow") : manual ? "manual" : "workflow";
    task.acceptanceNote = alreadyAccepted ? task.acceptanceNote ?? note : note;
    delete task.reviewNote;
    task.revision += 1;
    task.syncState = "pending";
    mockState.sync.pendingEvents += 1;
    refreshMockDailySummary();
    if (finishFocus) await endFocusSession("completed");
    return structuredClone(task);
  }
  return call<DesktopTask>("accept_task", {
    taskId, acceptanceNote, manual, confirmed: true, expectedRevision, finishFocus,
  });
}

export async function startFocusSession(taskId: string, replaceCurrent = false): Promise<void> {
  if (!isTauri) {
    const task = mockState.tasks.find((item) => item.id === taskId);
    if (!task) throw new Error("任务不存在");
    if (["completed", "cancelled"].includes(task.status)) throw new Error("请先重开任务再开始专注");
    if (mockState.focusSession.status !== "idle" && !replaceCurrent) {
      throw new Error("已有进行中的专注，切换任务前需要确认");
    }
    delete mockState.legacyTimeEntry;
    if (mockState.focusSession.status !== "idle") await endFocusSession("switched");
    const id = crypto.randomUUID();
    const startedAt = new Date().toISOString();
    mockState.focusSession = {
      id,
      phase: "focus",
      status: "running",
      remainingSeconds: 25 * 60,
      totalSeconds: 25 * 60,
      taskId,
      taskTitle: task.title,
      elapsedSeconds: 0,
      completedFocusSessions: mockState.focusSession.completedFocusSessions,
      supervisionStatus: mockState.supervision.enabled ? "active" : "disabled",
      nextCaptureAt: mockState.supervision.enabled
        ? new Date(Date.now() + mockState.supervision.captureIntervalMinutes * 60_000).toISOString()
        : undefined,
    };
    mockState.recentFocusSessions.unshift({
      id,
      taskId,
      taskTitle: task.title,
      startedAt,
      status: "running",
      accumulatedSeconds: 0,
      segments: [{ id: crypto.randomUUID(), startedAt, durationSeconds: 0 }],
      activitySummaries: [],
    });
    mockLastTick = Date.now();
    return;
  }
  await call("start_focus_session", { taskId, replaceCurrent });
}

export async function pauseFocusSession(): Promise<void> {
  if (!isTauri) {
    const session = mockState.recentFocusSessions.find((item) => item.id === mockState.focusSession.id);
    const segment = session?.segments.find((item) => !item.stoppedAt);
    if (segment) segment.stoppedAt = new Date().toISOString();
    mockState.focusSession.status = "paused";
    mockState.focusSession.supervisionStatus = mockState.supervision.enabled ? "paused" : "disabled";
    delete mockState.focusSession.nextCaptureAt;
    mockLastTick = Date.now();
    return;
  }
  await call("pause_focus_session");
}

export async function resumeFocusSession(): Promise<void> {
  if (!isTauri) {
    delete mockState.legacyTimeEntry;
    const session = mockState.recentFocusSessions.find((item) => item.id === mockState.focusSession.id);
    if (mockState.focusSession.phase === "focus") {
      session?.segments.push({ id: crypto.randomUUID(), startedAt: new Date().toISOString(), durationSeconds: 0 });
    }
    mockState.focusSession.status = "running";
    mockState.focusSession.supervisionStatus = mockState.supervision.enabled ? "active" : "disabled";
    mockState.focusSession.nextCaptureAt = mockState.supervision.enabled
      ? new Date(Date.now() + mockState.supervision.captureIntervalMinutes * 60_000).toISOString()
      : undefined;
    mockLastTick = Date.now();
    return;
  }
  await call("resume_focus_session");
}

export async function endFocusSession(outcome: "cancelled" | "completed" | "switched" = "cancelled"): Promise<void> {
  if (!isTauri) {
    const session = mockState.recentFocusSessions.find((item) => item.id === mockState.focusSession.id);
    const segment = session?.segments.find((item) => !item.stoppedAt);
    const endedAt = new Date().toISOString();
    if (segment) segment.stoppedAt = endedAt;
    if (session) {
      session.status = "completed";
      session.outcome = outcome;
      session.endedAt = endedAt;
    }
    mockState.focusSession = {
      phase: "focus",
      status: "idle",
      remainingSeconds: 25 * 60,
      totalSeconds: 25 * 60,
      elapsedSeconds: 0,
      completedFocusSessions: mockState.focusSession.completedFocusSessions,
      supervisionStatus: mockState.supervision.enabled ? "waiting" : "disabled",
    };
    return;
  }
  await call("end_focus_session", { outcome });
}

export async function endLegacyTimeEntry(): Promise<void> {
  if (!isTauri) {
    delete mockState.legacyTimeEntry;
    return;
  }
  await call("end_legacy_time_entry");
}

export async function convertLegacyTimeEntry(): Promise<void> {
  if (!isTauri) {
    const taskId = mockState.legacyTimeEntry?.taskId;
    if (!taskId) throw new Error("旧版时间记录没有关联任务，请先结束记录");
    delete mockState.legacyTimeEntry;
    await startFocusSession(taskId);
    return;
  }
  await call("convert_legacy_time_entry");
}

export async function updateSupervision(enabled: boolean, captureIntervalMinutes: number): Promise<void> {
  if (!isTauri) {
    mockState.supervision.enabled = enabled;
    mockState.supervision.captureIntervalMinutes = captureIntervalMinutes;
    mockState.focusSession.supervisionStatus = !enabled
      ? "disabled"
      : mockState.focusSession.status === "running" ? "active"
        : mockState.focusSession.status === "paused" ? "paused" : "waiting";
    return;
  }
  await call("update_supervision", { enabled, captureIntervalMinutes });
}

let mockPetEnabled = false;

export async function getPetEnabled(): Promise<boolean> {
  if (!isTauri) return mockPetEnabled;
  return call<boolean>("get_pet_enabled", {});
}

export async function setPetEnabled(enabled: boolean): Promise<void> {
  if (!isTauri) {
    mockPetEnabled = enabled;
    return;
  }
  await call("set_pet_enabled", { enabled });
}

export async function testCompanionChat(): Promise<CompanionChatTestResult> {
  if (!isTauri) return { generated: false };
  return call<CompanionChatTestResult>("test_companion_chat");
}

export async function publishCompanionTestMessage(message: DesktopCompanionMessage): Promise<void> {
  if (!isTauri) return;
  await emit("companion://test-message", message);
}

export async function testSupervisionCapture(): Promise<void> {
  if (!isTauri) return;
  await call("test_supervision_capture", { delaySeconds: 5 });
}

export async function getScreenCapturePermission(): Promise<boolean> {
  if (!isTauri) return true;
  return call("get_screen_capture_permission");
}

export async function requestScreenCapturePermission(): Promise<boolean> {
  if (!isTauri) return true;
  return call("request_screen_capture_permission");
}

export async function openScreenCaptureSettings(): Promise<void> {
  if (!isTauri) return;
  await call("open_screen_capture_settings");
}

export async function cancelCapture(): Promise<void> {
  if (!isTauri) return;
  await call("cancel_supervision_capture");
}

export async function updateSupervisionSchedule(
  input: SupervisionScheduleUpdate,
  confirmed: boolean,
) {
  const schedule = await updateSupervisionScheduleState(input, confirmed);
  if (!isTauri) {
    mockState.supervisionSchedule = schedule;
    mockState.sync.pendingEvents += 1;
  }
  return schedule;
}

export async function refreshSupervisionSchedule(): Promise<void> {
  await refreshSupervisionScheduleState();
  if (!isTauri) mockState.supervisionSchedule = getMockSupervisionSchedule();
}

export async function getSyncConfig(): Promise<SyncConfig> {
  if (!isTauri) return structuredClone(mockSyncConfig);
  return call<SyncConfig>("get_sync_config");
}

export async function saveSyncConfig(input: {
  enabled: boolean;
  gatewayUrl: string;
  agentId: string;
  deviceName: string;
  token?: string;
  clearToken?: boolean;
}): Promise<SyncConfig> {
  if (!isTauri) {
    mockSyncConfig = {
      ...mockSyncConfig,
      ...input,
      hasToken: input.clearToken ? false : Boolean(input.token) || mockSyncConfig.hasToken,
      tokenPreview: input.clearToken
        ? undefined
        : input.token ? tokenPreview(input.token) : mockSyncConfig.tokenPreview,
    };
    return structuredClone(mockSyncConfig);
  }
  return call<SyncConfig>("save_sync_config", {
    enabled: input.enabled,
    gatewayUrl: input.gatewayUrl,
    agentId: input.agentId,
    deviceName: input.deviceName,
    token: input.token,
    clearToken: input.clearToken ?? false,
  });
}

export async function syncNow(): Promise<void> {
  if (!isTauri) {
    mockState.sync.pendingEvents = 0;
    mockState.sync.lastSyncedAt = new Date().toISOString();
    mockSyncConfig.lastSyncedAt = mockState.sync.lastSyncedAt;
    mockState.supervisionSchedule = markMockSupervisionScheduleSynced();
    delete mockSyncConfig.lastError;
    return;
  }
  await call("sync_now");
}

export async function listSyncIssues(): Promise<SyncIssue[]> {
  if (!isTauri) return structuredClone(mockSyncIssues);
  return call<SyncIssue[]>("list_sync_issues");
}

export async function resolveSyncIssue(
  eventId: string,
  strategy: SyncIssueResolution,
): Promise<SyncIssueResolutionResult> {
  if (!isTauri) {
    const index = mockSyncIssues.findIndex((issue) => issue.eventId === eventId);
    if (index < 0) throw new Error("同步冲突不存在或已处理");
    const [issue] = mockSyncIssues.splice(index, 1);
    mockSyncRecovery.unshift({
      id: `recovery-${eventId}`,
      eventId,
      eventType: issue.eventType,
      entityId: issue.entityId,
      error: issue.error,
      resolution: strategy,
      archivedAt: new Date().toISOString(),
    });
    mockState.sync.conflictEvents = mockSyncIssues.length;
    if (strategy === "retry_local") mockState.sync.pendingEvents += 1;
    return {};
  }
  return call<SyncIssueResolutionResult>("resolve_sync_issue", { eventId, strategy });
}

export async function listSyncRecovery(): Promise<SyncRecoveryEntry[]> {
  if (!isTauri) return structuredClone(mockSyncRecovery);
  return call<SyncRecoveryEntry[]>("list_sync_recovery");
}

export async function getVisionConfig(): Promise<VisionConfig> {
  if (!isTauri) return structuredClone(mockVisionConfig);
  return call<VisionConfig>("get_vision_config");
}

export async function saveVisionConfig(input: {
  provider: VisionConfig["provider"];
  uploadScreenshots: boolean;
}): Promise<VisionConfig> {
  if (!isTauri) {
    mockVisionConfig = {
      ...mockVisionConfig,
      ...input,
      uploadScreenshots: input.provider === "openclaw" && input.uploadScreenshots,
    };
    return structuredClone(mockVisionConfig);
  }
  return call<VisionConfig>("save_vision_config", {
    provider: input.provider,
    uploadScreenshots: input.uploadScreenshots,
  });
}

export { isTauri };
