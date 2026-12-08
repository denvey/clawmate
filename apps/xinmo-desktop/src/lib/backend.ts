import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { canConfirmAiSession, taskAiSession } from "./execution-board";
import type {
  AiProvider,
  AiLaunchResult,
  AiSessionBinding,
  AiSessionLaunchResult,
  DashboardState,
  CodexProject,
  CodexControllerSnapshot,
  DesktopCompanionMessage,
  DesktopDailyPlan,
  DesktopKeyResult,
  DesktopObjective,
  DesktopProject,
  DesktopTask,
  DesktopTaskUpdate,
  DesktopTaskRuntime,
  DesktopAiSessionRuntime,
  DesktopTrendPoint,
  InboxPromotionInput,
  ProductivityDataSources,
  SupervisionScheduleUpdate,
  SyncConfig,
  SyncIssue,
  SyncIssueResolution,
  SyncIssueResolutionResult,
  SyncRecoveryEntry,
  TaskDeleteScope,
  TaskDraftInput,
  TaskDraftImprovement,
  TaskAttachment,
  TaskImageAttachmentInput,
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
      plannedStartAt: new Date().toISOString(),
      plannedEndAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
      blockedByTaskIds: [],
      relatedTaskIds: ["task-provider"],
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
      codexProjectId: "codex-project-clawmate",
      codexThreadId: "019f7487-788d-71c1-b883-2a65c3c78274",
      workflowState: "executing",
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
      plannedStartAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
      plannedEndAt: new Date(Date.now() + 4 * 86_400_000).toISOString(),
      blockedByTaskIds: ["task-desktop"],
      relatedTaskIds: [],
      estimatedPomodoros: 2,
      completedPomodoros: 0,
      objectiveId: "objective-xinmo",
      keyResultId: "kr-sync",
      classificationStatus: "classified",
      classificationConfidence: 0.91,
      classificationReason: "任务内容与同步闭环直接相关",
      classificationLocked: false,
      originType: "feishu",
      codexProjectId: "codex-project-provider",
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
      blockedByTaskIds: [],
      relatedTaskIds: [],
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
  inboxItems: [
    {
      id: "inbox-preview-idea",
      title: "给任务执行增加一个更清楚的等待状态",
      lifecycleStage: "inbox",
      capturedText: "给任务执行增加一个更清楚的等待状态",
      capturedAt: new Date(Date.now() - 18 * 60_000).toISOString(),
      status: "todo",
      priority: 1,
      tier: "side",
      completedPomodoros: 0,
      classificationStatus: "unclassified",
      classificationLocked: false,
      originType: "desktop",
      originChannel: "inbox_capture",
      provider: "local",
      revision: 1,
      syncState: "synced",
    },
    {
      id: "inbox-preview-note",
      title: "研究一下发布前自动检查能不能更简单",
      lifecycleStage: "inbox",
      capturedText: "研究一下发布前自动检查能不能更简单",
      capturedAt: new Date(Date.now() - 2 * 60 * 60_000).toISOString(),
      status: "todo",
      priority: 1,
      tier: "side",
      completedPomodoros: 0,
      classificationStatus: "unclassified",
      classificationLocked: false,
      originType: "desktop",
      originChannel: "inbox_capture",
      provider: "local",
      revision: 1,
      syncState: "synced",
    },
  ],
  archivedInboxItems: [],
  taskRuntimes: [{
    taskId: "task-desktop",
    state: "running",
    updatedAt: new Date().toISOString(),
    detail: "浏览器预览：Codex 正在执行",
    threadId: "019f7487-788d-71c1-b883-2a65c3c78274",
    turnId: "019f7487-788d-71c1-b883-2a65c3c78275",
  }],
  aiSessions: [{
    provider: "codex",
    sessionId: "019f7487-788d-71c1-b883-2a65c3c78274",
    state: "running",
    updatedAt: new Date().toISOString(),
    source: "controller",
    cwd: "/Users/denvey/Workspace/Coding/Personal/clawmate",
  }, {
    provider: "codex",
    sessionId: "019f7487-788d-71c1-b883-2a65c3c78276",
    title: "外部会话等待确认",
    state: "waiting_input",
    updatedAt: new Date().toISOString(),
    questions: ["请确认下一步范围"],
    source: "hooks",
    cwd: "/Users/denvey/Workspace/Coding/Personal/clawmate",
  }, {
    provider: "codex", sessionId: "019f7487-788d-71c1-b883-2a65c3c78278", title: "整理开发文档",
    state: "idle", updatedAt: new Date().toISOString(), detail: "文档整理已完成，等待你确认结果", source: "hooks",
    cwd: "/Users/denvey/Workspace/Coding/Personal/clawmate",
  }, ...["更新接口说明", "调整任务卡片", "整理项目目录", "修复导入提示", "完善快捷操作", "同步会话标题"].map((title, index) => ({
    provider: "codex" as const, sessionId: `019f7487-788d-71c1-b883-2a65c3c7828${index}`,
    title, state: "idle" as const, source: "hooks" as const,
    updatedAt: new Date(Date.now() - (index + 1) * 86400000).toISOString(),
    confirmedAt: new Date(Date.now() - (index + 1) * 86400000).toISOString(),
    cwd: "/Users/denvey/Workspace/Coding/Personal/clawmate",
  }))],
  codexController: {
    status: "connected",
    detail: "浏览器预览使用确定性模拟控制器，不会启动本地进程",
    runtimes: [{
      taskId: "task-desktop",
      state: "running",
      updatedAt: new Date().toISOString(),
      detail: "浏览器预览：Codex 正在执行",
      threadId: "019f7487-788d-71c1-b883-2a65c3c78274",
      turnId: "019f7487-788d-71c1-b883-2a65c3c78275",
    }],
    pendingRequests: [],
  },
  codexProjects: [
    {
      id: "codex-project-clawmate",
      name: "ClawMate",
      workspacePath: "/Users/denvey/Workspace/Coding/Personal/clawmate",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    {
      id: "codex-project-provider",
      name: "Provider Playground",
      workspacePath: "/Users/denvey/Workspace/Coding/Personal/provider-playground",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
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
const mockAttachmentData = new Map<string, string>();
let mockLastTick = Date.now();
let previewCodexProjectsLoaded = false;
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

function mockTaskPlanning(task: DesktopTask, input: DesktopTaskUpdate) {
  const normalizeDate = (value: string | undefined, current: string | undefined, label: string) => {
    if (value === undefined) return current;
    if (!value.trim()) return undefined;
    const timestamp = Date.parse(value);
    if (!Number.isFinite(timestamp)) throw new Error(`${label}必须是有效的 ISO 8601 时间`);
    return new Date(timestamp).toISOString();
  };
  const normalizeLinks = (values: string[] | undefined, current: string[] | undefined, label: string) => {
    if (values === undefined) return [...(current ?? [])];
    const normalized = values.map((value) => value.trim()).filter(Boolean);
    if (new Set(normalized).size !== normalized.length) throw new Error(`${label}不能包含重复任务`);
    if (normalized.includes(task.id)) throw new Error(`任务不能把自己设为${label}`);
    if (normalized.length > 100) throw new Error(`${label}不能超过 100 项`);
    const missing = normalized.find((taskId) => !mockState.tasks.some((item) => item.id === taskId));
    if (missing) throw new Error(`${label}不存在: ${missing}`);
    return normalized;
  };

  const plannedStartAt = normalizeDate(input.plannedStartAt, task.plannedStartAt, "计划开始时间");
  const plannedEndAt = normalizeDate(input.plannedEndAt, task.plannedEndAt, "计划完成时间");
  if (plannedStartAt && plannedEndAt && Date.parse(plannedEndAt) < Date.parse(plannedStartAt)) {
    throw new Error("计划完成时间不能早于计划开始时间");
  }
  const blockedByTaskIds = normalizeLinks(input.blockedByTaskIds, task.blockedByTaskIds, "前置任务");
  const relatedTaskIds = normalizeLinks(input.relatedTaskIds, task.relatedTaskIds, "关联任务");
  if (blockedByTaskIds.some((id) => relatedTaskIds.includes(id))) {
    throw new Error("同一任务不能同时是前置任务和普通关联任务");
  }
  return { plannedStartAt, plannedEndAt, blockedByTaskIds, relatedTaskIds };
}

function setMockRuntime(runtime: DesktopTaskRuntime | undefined, taskId: string): void {
  const previous = mockState.taskRuntimes?.find((item) => item.taskId === taskId);
  mockState.aiSessions = (mockState.aiSessions ?? []).filter((session) => session.source !== "controller"
    || session.provider !== "codex" || ![previous?.threadId, runtime?.threadId].includes(session.sessionId));
  if (runtime?.threadId && ["queued", "running", "waiting_approval", "waiting_input", "failed"].includes(runtime.state)) {
    const task = mockState.tasks.find((item) => item.id === taskId);
    mockState.aiSessions.push({
      provider: "codex", sessionId: runtime.threadId, state: runtime.state, mode: runtime.mode,
      updatedAt: runtime.updatedAt, detail: runtime.detail, source: "controller",
      cwd: mockState.codexProjects?.find((project) => project.id === task?.codexProjectId)?.workspacePath,
    });
  }
  mockState.taskRuntimes = (mockState.taskRuntimes ?? []).filter((item) => item.taskId !== taskId);
  if (runtime) mockState.taskRuntimes.push(runtime);
  if (!mockState.codexController) return;
  mockState.codexController.runtimes = (mockState.codexController.runtimes ?? [])
    .filter((item) => item.taskId !== taskId);
  if (runtime) mockState.codexController.runtimes.push(runtime);
}

function mockCodexProjects(): CodexProject[] {
  return mockState.codexProjects ??= [];
}

async function refreshPreviewCodexProjects(): Promise<void> {
  if (isTauri || previewCodexProjectsLoaded || typeof window === "undefined") return;
  previewCodexProjectsLoaded = true;
  try {
    const response = await fetch("/__xinmo/codex-projects", { cache: "no-store" });
    if (!response.ok) return;
    const value: unknown = await response.json();
    if (!Array.isArray(value)) return;
    const projects = value.filter((item): item is CodexProject => {
      if (!item || typeof item !== "object") return false;
      const project = item as Partial<CodexProject>;
      return typeof project.id === "string"
        && typeof project.name === "string"
        && typeof project.workspacePath === "string"
        && typeof project.createdAt === "string"
        && typeof project.updatedAt === "string";
    });
    if (projects.length === 0) return;

    const previousProjects = mockCodexProjects();
    const previousPathById = new Map(previousProjects.map((project) => [project.id, project.workspacePath]));
    const nextProjectByPath = new Map(projects.map((project) => [project.workspacePath, project]));
    for (const task of mockState.tasks) {
      if (!task.codexProjectId) continue;
      const previousPath = previousPathById.get(task.codexProjectId);
      task.codexProjectId = previousPath ? nextProjectByPath.get(previousPath)?.id : undefined;
    }
    mockState.codexProjects = projects;
  } catch {
    // Unit tests and static previews may not provide the local-only Vite endpoint.
  }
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

export async function installAiHooks(provider: AiProvider): Promise<void> {
  if (!isTauri) throw new Error("AI 钩子需要在心魔桌面应用中安装");
  await call("install_ai_hooks", { provider });
}

export async function openClaudeTask(task: DesktopTask, intent: "open" | "planning" | "execution" = "open"): Promise<AiLaunchResult> {
  if (!isTauri) throw new Error("Claude Code 会话需要在心魔桌面应用中打开");
  return call<AiLaunchResult>("open_claude_task", {
    taskId: task.id, expectedRevision: task.revision, intent,
  });
}

export async function openAiTask(task: DesktopTask): Promise<AiLaunchResult | undefined> {
  const binding = taskAiSession(task);
  if (!binding) throw new Error("任务尚未关联 AI 会话");
  if (binding.provider === "claude-code") return openClaudeTask(task);
  await openCodexThread(binding.sessionId);
}

export async function openAiSession(binding: AiSessionBinding): Promise<AiSessionLaunchResult | undefined> {
  if (binding.provider === "codex") {
    await openCodexThread(binding.sessionId);
    return;
  }
  if (binding.provider !== "claude-code" || !/^[A-Za-z0-9._-]{1,200}$/.test(binding.sessionId)) {
    throw new Error("AI 会话标识无效");
  }
  if (!isTauri) throw new Error("Claude Code 会话需要在心魔桌面应用中打开");
  return call<AiSessionLaunchResult>("open_claude_session", { sessionId: binding.sessionId });
}

export async function confirmAiSession(session: DesktopAiSessionRuntime): Promise<void> {
  if (!isTauri) {
    const current = mockState.aiSessions?.find((item) => item.provider === session.provider && item.sessionId === session.sessionId);
    if (!current || current.updatedAt !== session.updatedAt) throw new Error("会话状态已更新，请查看最新结果后再确认");
    if (!canConfirmAiSession({ ...current, confirmedAt: undefined }, mockState.tasks)) throw new Error("请先处理原会话或关联任务的验收");
    current.confirmedAt ??= new Date().toISOString();
    return;
  }
  await call("confirm_ai_session", {
    provider: session.provider, sessionId: session.sessionId, expectedUpdatedAt: session.updatedAt,
  });
}

function mockCodexPlanningPrompt(task: DesktopTask): string {
  const sections = [
    `请先规划这条心魔任务，不要开始实现：${task.title}`,
    `心魔 taskId：${task.id}`,
  ];
  if (task.description) sections.push(`当前任务说明：${task.description}`);
  if ((task.acceptanceCriteria ?? []).length > 0) {
    sections.push(`当前验收标准：\n- ${task.acceptanceCriteria!.join("\n- ")}`);
  }
  sections.push(
    "进入会话后，使用 Hooks 提供的当前主会话来源和 session_id，通过 clawmate_task.bind_ai 绑定这个心魔 taskId。旧 Codex 客户端可用 bind_codex；不要猜测 ID 或创建重复任务。",
    "请与用户澄清范围、约束和可观察的验收标准。规划阶段只讨论和整理，不修改代码、不执行实现。用户确认后，通过 clawmate_task 的 set_ready 动作写入最终验收标准；只有用户随后明确要求执行时，才开始实现。",
  );
  return sections.join("\n\n");
}

export async function openCodexPlanning(taskId: string): Promise<void> {
  if (!isTauri) {
    const task = mockState.tasks.find((item) => item.id === taskId);
    if (!task) throw new Error("任务不存在");
    if (["completed", "cancelled"].includes(task.status)) throw new Error("已结束的任务不能进入 Codex 规划");
    const active = mockState.taskRuntimes?.find((runtime) => runtime.taskId === taskId
      && ["queued", "running", "waiting_approval", "waiting_input"].includes(runtime.state));
    if (active) throw new Error("这个任务正由心魔控制 Codex，请先中断或等待当前 turn 结束");
    if (task.codexThreadId) {
      await openCodexThread(task.codexThreadId);
      return;
    }
    if (!task.codexProjectId) throw new Error("请先在任务详情中选择 Codex 项目");
    const project = mockCodexProjects().find((item) => item.id === task.codexProjectId);
    if (!project) throw new Error("这个任务绑定的 Codex 项目在本机不存在，请重新选择项目");
    const params = new URLSearchParams({
      prompt: mockCodexPlanningPrompt(task),
      path: project.workspacePath,
    });
    window.open(`codex://new?${params.toString()}`, "_blank", "noopener,noreferrer");
    return;
  }
  await call("open_codex_planning", { taskId });
}

export async function connectCodexController(): Promise<CodexControllerSnapshot> {
  if (!isTauri) {
    mockState.codexController = {
      ...(mockState.codexController ?? { runtimes: [], pendingRequests: [] }),
      status: "connected",
      detail: "浏览器预览使用确定性模拟控制器，不会启动本地进程",
      runtimes: [...(mockState.taskRuntimes ?? [])],
      pendingRequests: [...(mockState.codexController?.pendingRequests ?? [])],
    };
    return structuredClone(mockState.codexController);
  }
  return call<CodexControllerSnapshot>("connect_codex_controller");
}

export async function pickAndRegisterCodexProject(): Promise<CodexProject | undefined> {
  if (!isTauri) {
    const projects = mockCodexProjects();
    const index = projects.length + 1;
    const workspacePath = `/preview/codex-project-${index}`;
    const existing = projects.find((project) => project.workspacePath === workspacePath);
    if (existing) return structuredClone(existing);
    const timestamp = new Date().toISOString();
    const project: CodexProject = {
      id: `codex-project-preview-${index}`,
      name: `浏览器预览项目 ${index}`,
      workspacePath,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    projects.push(project);
    return structuredClone(project);
  }
  const selected = await open({
    directory: true,
    multiple: false,
    title: "选择 Codex 项目目录",
  });
  if (typeof selected !== "string") return undefined;
  return call<CodexProject>("register_codex_project", { path: selected });
}

export async function startCodexTask(taskId: string, expectedRevision: number): Promise<DesktopTask> {
  if (!isTauri) {
    const task = mockState.tasks.find((item) => item.id === taskId);
    if (!task) throw new Error("任务不存在");
    if (task.revision !== expectedRevision) throw new Error("任务已更新，请刷新后重试");
    if (["completed", "cancelled"].includes(task.status)) throw new Error("已结束的任务不能启动 Codex；请先重开任务");
    if (!task.codexProjectId) throw new Error("请先在任务详情中选择 Codex 项目");
    if (!(task.acceptanceCriteria ?? []).length) throw new Error("开始执行前请先补齐验收标准，或去 Codex 规划");
    const codexProject = mockCodexProjects().find((project) => project.id === task.codexProjectId);
    if (!codexProject) throw new Error("这个任务绑定的 Codex 项目在本机不存在，请重新选择项目");
    const active = mockState.taskRuntimes?.find((runtime) => runtime.taskId === taskId
      && ["queued", "running", "waiting_approval", "waiting_input"].includes(runtime.state));
    if (active) throw new Error("这个任务已有正在运行或等待处理的 Codex turn");
    if (task.workflowState && !["ready", "changes_requested"].includes(task.workflowState)) {
      throw new Error("只有待执行或待返工的任务才能启动 Codex");
    }
    if (taskAiSession(task)?.provider === "claude-code") throw new Error("请继续原 Claude Code 会话");
    task.codexThreadId ??= crypto.randomUUID();
    task.aiSession = { provider: "codex", sessionId: task.codexThreadId };
    task.status = "in_progress";
    task.workflowState = "executing";
    delete task.reviewNote;
    task.revision += 1;
    task.syncState = "pending";
    mockState.sync.pendingEvents += 1;
    setMockRuntime({
      taskId,
      state: "running",
      mode: "execution",
      updatedAt: new Date().toISOString(),
      detail: `浏览器预览：Codex 正在 ${codexProject.name} 执行`,
      threadId: task.codexThreadId,
      turnId: crypto.randomUUID(),
    }, taskId);
    return structuredClone(task);
  }
  return call<DesktopTask>("start_codex_task", { taskId, expectedRevision });
}

export async function startCodexPlanning(taskId: string, expectedRevision: number): Promise<DesktopTask> {
  if (!isTauri) {
    const task = mockState.tasks.find((item) => item.id === taskId);
    if (!task) throw new Error("任务不存在");
    if (task.revision !== expectedRevision) throw new Error("任务已更新，请刷新后重试");
    if (["completed", "cancelled"].includes(task.status)) throw new Error("已结束的任务不能进入 Codex 规划");
    if (!task.codexProjectId) throw new Error("请先在任务详情中选择 Codex 项目");
    const codexProject = mockCodexProjects().find((project) => project.id === task.codexProjectId);
    if (!codexProject) throw new Error("这个任务绑定的 Codex 项目在本机不存在，请重新选择项目");
    const active = mockState.taskRuntimes?.find((runtime) => runtime.taskId === taskId
      && ["queued", "running", "waiting_approval", "waiting_input"].includes(runtime.state));
    if (active) throw new Error("这个任务已有正在运行或等待处理的 Codex turn");
    if (taskAiSession(task)?.provider === "claude-code") throw new Error("请继续原 Claude Code 会话");
    task.codexThreadId ??= crypto.randomUUID();
    task.aiSession = { provider: "codex", sessionId: task.codexThreadId };
    task.status = "todo";
    task.workflowState = "defining";
    delete task.reviewNote;
    task.revision += 1;
    task.syncState = "pending";
    mockState.sync.pendingEvents += 1;
    setMockRuntime({
      taskId,
      state: "running",
      mode: "planning",
      updatedAt: new Date().toISOString(),
      detail: `浏览器预览：Codex 正在 ${codexProject.name} 规划任务`,
      threadId: task.codexThreadId,
      turnId: crypto.randomUUID(),
    }, taskId);
    return structuredClone(task);
  }
  return call<DesktopTask>("start_codex_planning", { taskId, expectedRevision });
}

export async function saveCodexTaskDefinition(
  taskId: string,
  expectedRevision: number,
  acceptanceCriteria: string[],
  ready = false,
): Promise<DesktopTask> {
  const normalized = [...new Set(acceptanceCriteria.map((item) => item.trim()).filter(Boolean))];
  if (ready && normalized.length === 0) throw new Error("保存为待执行前，至少添加一条验收标准");
  if (!isTauri) {
    const task = mockState.tasks.find((item) => item.id === taskId);
    if (!task) throw new Error("任务不存在");
    if (task.revision !== expectedRevision) throw new Error("任务已更新，请刷新后重试");
    const previous = task.acceptanceCriteria ?? [];
    const nextWorkflow = ready ? "ready" : task.workflowState === "ready" && normalized.length === 0 ? "defining" : task.workflowState;
    if (JSON.stringify(previous) === JSON.stringify(normalized) && nextWorkflow === task.workflowState && (!ready || task.status === "todo")) {
      return structuredClone(task);
    }
    task.acceptanceCriteria = normalized;
    task.workflowState = nextWorkflow;
    if (ready) {
      task.status = "todo";
      task.acceptanceEvidence = [];
      delete task.reviewNote;
    }
    task.revision += 1;
    task.syncState = "pending";
    mockState.sync.pendingEvents += 1;
    return structuredClone(task);
  }
  return call<DesktopTask>("save_codex_task_definition", {
    taskId,
    expectedRevision,
    acceptanceCriteria: normalized,
    ready,
  });
}

export async function steerCodexTask(taskId: string, prompt: string): Promise<void> {
  const normalized = prompt.trim();
  if (!normalized) throw new Error("请输入要追加给 Codex 的要求");
  if (!isTauri) {
    const runtime = mockState.taskRuntimes?.find((item) => item.taskId === taskId);
    if (!runtime?.turnId) throw new Error("这个任务当前没有可追加要求的 Codex turn");
    runtime.state = "running";
    runtime.updatedAt = new Date().toISOString();
    runtime.detail = `已追加要求：${normalized}`;
    setMockRuntime(runtime, taskId);
    return;
  }
  await call("steer_codex_task", { taskId, prompt: normalized });
}

export async function interruptCodexTask(taskId: string, expectedRevision: number): Promise<DesktopTask> {
  if (!isTauri) {
    const task = mockState.tasks.find((item) => item.id === taskId);
    if (!task) throw new Error("任务不存在");
    if (task.revision !== expectedRevision) throw new Error("任务已更新，请刷新后重试");
    const runtime = mockState.taskRuntimes?.find((item) => item.taskId === taskId);
    if (!runtime?.turnId) throw new Error("这个任务当前没有可中断的 Codex turn");
    setMockRuntime({
      ...runtime,
      state: "interrupted",
      updatedAt: new Date().toISOString(),
      detail: runtime.mode === "planning" ? "Codex 规划已由你中断，可稍后继续" : "Codex 已由你中断，可稍后继续",
    }, taskId);
    return structuredClone(task);
  }
  return call<DesktopTask>("interrupt_codex_task", { taskId, expectedRevision });
}

export async function requestCodexChanges(
  taskId: string,
  reviewNote: string,
  expectedRevision: number,
): Promise<DesktopTask> {
  const normalized = reviewNote.trim();
  if (!normalized) throw new Error("请说明需要 Codex 修改的内容");
  if (!isTauri) {
    const task = mockState.tasks.find((item) => item.id === taskId);
    if (!task) throw new Error("任务不存在");
    if (task.revision !== expectedRevision) throw new Error("任务已更新，请刷新后重试");
    if (task.workflowState !== "awaiting_acceptance") {
      throw new Error("只有明确提交待验收的任务才能退回修改");
    }
    task.status = "in_progress";
    task.workflowState = "changes_requested";
    task.reviewNote = normalized;
    task.revision += 1;
    task.syncState = "pending";
    mockState.sync.pendingEvents += 1;
    setMockRuntime(undefined, taskId);
    return structuredClone(task);
  }
  return call<DesktopTask>("request_codex_changes", { taskId, reviewNote: normalized, expectedRevision });
}

export async function respondCodexRequest(
  requestId: string,
  decision?: "accept" | "acceptForSession" | "decline" | "cancel",
  answers: Record<string, string[]> = {},
): Promise<void> {
  if (!isTauri) {
    const controller = mockState.codexController;
    const request = controller?.pendingRequests.find((item) => item.id === requestId);
    if (!request) throw new Error("这条 Codex 请求已经处理或失效");
    if (!controller) throw new Error("Codex 控制器状态不可用");
    if (request.kind !== "user_input" && !decision) throw new Error("请选择批准或拒绝");
    if (request.kind === "user_input" && Object.keys(answers).length === 0) throw new Error("请输入给 Codex 的回答");
    controller.pendingRequests = controller.pendingRequests.filter((item) => item.id !== requestId);
    const runtime = mockState.taskRuntimes?.find((item) => item.taskId === request.taskId);
    if (runtime) setMockRuntime({ ...runtime, state: "running", updatedAt: new Date().toISOString(), detail: "请求已处理，Codex 继续执行" }, request.taskId);
    return;
  }
  await call("respond_codex_request", { requestId, decision, answers });
}

export async function getDashboardState(): Promise<DashboardState> {
  if (!isTauri) {
    await refreshPreviewCodexProjects();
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

function bytesToDataUrl(bytes: number[], mimeType: string): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.slice(offset, offset + chunkSize));
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

export function taskAttachmentPreviewUrl(attachment: TaskAttachment): string {
  if (!isTauri) return mockAttachmentData.get(attachment.id) ?? "";
  return convertFileSrc(attachment.localPath);
}

export async function saveTaskImageAttachment(
  taskId: string,
  input: TaskImageAttachmentInput,
): Promise<TaskAttachment> {
  if (!input.mimeType.startsWith("image/")) throw new Error("只能添加图片附件");
  if (input.bytes.length === 0) throw new Error("图片内容为空，请重新粘贴");
  if (!isTauri) {
    const task = [...mockState.tasks, ...(mockState.inboxItems ?? [])].find((item) => item.id === taskId);
    if (!task) throw new Error("任务不存在");
    const attachment: TaskAttachment = {
      id: crypto.randomUUID(),
      taskId,
      kind: "image",
      mimeType: input.mimeType,
      fileName: input.fileName,
      localPath: `preview://task-attachments/${taskId}/${crypto.randomUUID()}`,
      sha256: "browser-preview",
      width: 0,
      height: 0,
      source: input.source,
      createdAt: new Date().toISOString(),
    };
    (task.attachments ??= []).push(attachment);
    mockAttachmentData.set(attachment.id, bytesToDataUrl(input.bytes, input.mimeType));
    return structuredClone(attachment);
  }
  return call<TaskAttachment>("save_task_image_attachment", { taskId, ...input });
}

export async function createQuickCodexTask(
  title: string,
  codexProjectId: string,
  attachments: TaskImageAttachmentInput[],
): Promise<DesktopTask> {
  const normalizedTitle = title.trim();
  if (!normalizedTitle) throw new Error("请先说明希望 Codex 处理什么");
  if (!codexProjectId) throw new Error("请选择 Codex 工作目录");
  if (attachments.length === 0) throw new Error("请先粘贴至少一张截图");
  if (attachments.length > 4) throw new Error("单个任务最多添加 4 张截图");

  let task = await createTask(normalizedTitle, { addToToday: true });
  task = await updateTask(task.id, {
    expectedRevision: task.revision,
    title: normalizedTitle,
    description: `参考任务附件中的截图处理：${normalizedTitle}`,
    priority: task.priority,
    codexProjectId,
  });
  for (const attachment of attachments) {
    await saveTaskImageAttachment(task.id, attachment);
  }
  task = await saveCodexTaskDefinition(task.id, task.revision, [
    `在对应界面复核时，“${normalizedTitle}”所描述的问题已按附件截图完成处理。`,
    "相关界面和交互仍可正常使用，没有出现明显回归。",
  ], true);
  return startCodexTask(task.id, task.revision);
}

export async function captureInboxItem(text: string): Promise<DesktopTask> {
  const capturedText = text.trim();
  if (!capturedText) throw new Error("先记下一句话再保存");
  if (!isTauri) {
    const capturedAt = new Date().toISOString();
    const item: DesktopTask = {
      id: crypto.randomUUID(),
      title: capturedText,
      lifecycleStage: "inbox",
      capturedText,
      capturedAt,
      status: "todo",
      priority: 1,
      tier: "side",
      completedPomodoros: 0,
      classificationStatus: "unclassified",
      classificationReason: "仍在收件箱，转为任务后再确认归属",
      classificationLocked: false,
      originType: "desktop",
      originChannel: "inbox_capture",
      provider: "local",
      revision: 1,
      syncState: "pending",
    };
    (mockState.inboxItems ??= []).unshift(item);
    mockState.sync.pendingEvents += 1;
    return structuredClone(item);
  }
  return call<DesktopTask>("capture_inbox_item", { text: capturedText });
}

export async function promoteInboxItem(itemId: string, input: InboxPromotionInput): Promise<DesktopTask> {
  const title = input.title.trim();
  if (!title) throw new Error("转为任务前需要一个标题");
  const acceptanceCriteria = [...new Set((input.acceptanceCriteria ?? []).map((item) => item.trim()).filter(Boolean))];
  if (!isTauri) {
    const inbox = mockState.inboxItems ?? [];
    const index = inbox.findIndex((item) => item.id === itemId);
    if (index < 0) throw new Error("这条想法已不在收件箱中");
    const current = inbox[index];
    if (current.revision !== input.expectedRevision) throw new Error("这条想法已更新，请刷新后重试");
    const task: DesktopTask = {
      ...current,
      title,
      description: input.description?.trim() || undefined,
      lifecycleStage: "task",
      archivedAt: undefined,
      acceptanceCriteria,
      classificationReason: "从收件箱转为任务，等待确认目标路径",
      revision: current.revision + 1,
      syncState: "pending",
    };
    inbox.splice(index, 1);
    mockState.tasks.push(task);
    mockState.sync.pendingEvents += 1;
    if (input.addToToday) {
      await updateDailyPlan(
        [...new Set([...(mockState.dailyPlan?.taskIds ?? []), task.id])],
        mockState.dailyPlan?.note,
      );
    }
    return structuredClone(task);
  }
  return call<DesktopTask>("promote_inbox_item", { itemId, input: { ...input, title, acceptanceCriteria } });
}

export async function archiveInboxItem(itemId: string, expectedRevision: number): Promise<DesktopTask> {
  if (!isTauri) {
    const inbox = mockState.inboxItems ?? [];
    const index = inbox.findIndex((item) => item.id === itemId);
    if (index < 0) throw new Error("这条想法已不在收件箱中");
    const current = inbox[index];
    if (current.revision !== expectedRevision) throw new Error("这条想法已更新，请刷新后重试");
    const archived = {
      ...current,
      lifecycleStage: "archived" as const,
      archivedAt: new Date().toISOString(),
      revision: current.revision + 1,
      syncState: "pending" as const,
    };
    inbox.splice(index, 1);
    (mockState.archivedInboxItems ??= []).unshift(archived);
    mockState.sync.pendingEvents += 1;
    return structuredClone(archived);
  }
  return call<DesktopTask>("archive_inbox_item", { itemId, expectedRevision });
}

export async function restoreInboxItem(itemId: string, expectedRevision: number): Promise<DesktopTask> {
  if (!isTauri) {
    const archivedItems = mockState.archivedInboxItems ?? [];
    const index = archivedItems.findIndex((item) => item.id === itemId);
    if (index < 0) throw new Error("这条想法不在已归档列表中");
    const current = archivedItems[index];
    if (current.revision !== expectedRevision) throw new Error("这条想法已更新，请刷新后重试");
    const restored = {
      ...current,
      lifecycleStage: "inbox" as const,
      archivedAt: undefined,
      revision: current.revision + 1,
      syncState: "pending" as const,
    };
    archivedItems.splice(index, 1);
    (mockState.inboxItems ??= []).unshift(restored);
    mockState.sync.pendingEvents += 1;
    return structuredClone(restored);
  }
  return call<DesktopTask>("restore_inbox_item", { itemId, expectedRevision });
}

export async function improveTaskDraft(draft: TaskDraftInput): Promise<TaskDraftImprovement> {
  const normalizedTitle = draft.title.trim();
  if (!normalizedTitle) throw new Error("请先输入任务，再使用 AI 完善");
  const normalizedDescription = draft.description?.trim() || undefined;
  const normalizedCriteria = [...new Set((draft.acceptanceCriteria ?? [])
    .map((criterion) => criterion.trim())
    .filter(Boolean))];
  if (!isTauri) {
    return {
      title: normalizedTitle,
      description: normalizedDescription ?? `明确“${normalizedTitle}”的实施范围、关键约束与预期结果。`,
      acceptanceCriteria: normalizedCriteria.length > 0 ? normalizedCriteria : [
        "主要目标已完成，并能在实际界面或流程中验证",
        "相关自动化检查通过，且没有新增明显回归",
      ],
      suggestedSteps: [],
      reason: normalizedDescription || normalizedCriteria.length > 0
        ? "浏览器预览不会调用 OpenClaw，已根据当前任务定义生成可确认的优化稿。"
        : "浏览器预览不会调用 OpenClaw，已补齐可确认的任务定义。",
      analyzedBy: "openclaw",
    };
  }
  return call<TaskDraftImprovement>("improve_task_draft", {
    draft: {
      title: normalizedTitle,
      description: normalizedDescription,
      acceptanceCriteria: normalizedCriteria,
    },
  });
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
    const planning = mockTaskPlanning(task, input);
    const nextCodexProjectId = input.codexProjectId === undefined
      ? task.codexProjectId
      : input.codexProjectId?.trim() || undefined;
    if (taskAiSession(task)?.provider === "codex" && task.codexProjectId && nextCodexProjectId !== task.codexProjectId) {
      throw new Error("已绑定 Codex 会话的任务不能切换项目；请保留原项目或新建会话");
    }
    if (nextCodexProjectId && !mockCodexProjects().some((project) => project.id === nextCodexProjectId)) {
      throw new Error("选择的 Codex 项目在本机不存在，请重新选择");
    }
    Object.assign(task, {
      title: input.title.trim(),
      description: input.description?.trim() || undefined,
      priority: input.priority,
      dueAt: input.dueAt,
      ...planning,
      estimatedPomodoros: input.estimatedPomodoros,
      objectiveId: input.objectiveId,
      keyResultId: input.keyResultId,
      projectId: input.projectId,
      codexProjectId: nextCodexProjectId,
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
    for (const attachment of mockState.tasks[index].attachments ?? []) {
      mockAttachmentData.delete(attachment.id);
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
    if (completed && taskAiSession(task) && task.workflowState !== "accepted") {
      throw new Error("这个 Codex 任务还没有通过人工验收，请先返回原 Codex 任务验收");
    }
    task.status = completed ? "completed" : "todo";
    if (!completed && taskAiSession(task)) task.workflowState = "changes_requested";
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

export async function setPetTemporarilyHidden(hidden: boolean): Promise<void> {
  if (!isTauri) return;
  await call("set_pet_temporarily_hidden", { hidden });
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
