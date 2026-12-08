import type { AiSessionBinding, CodexProject, DesktopAiSessionRuntime, DesktopTask, DesktopTaskRuntime } from "../types";

export function taskAiSession(task: DesktopTask): AiSessionBinding | undefined {
  return task.aiSession ?? (task.codexThreadId ? { provider: "codex", sessionId: task.codexThreadId } : undefined);
}
export function aiProviderLabel(task: DesktopTask): string {
  return taskAiSession(task)?.provider === "claude-code" ? "Claude Code" : "Codex";
}

export type ExecutionColumnId = "defining" | "ready" | "executing" | "waiting_user" | "changes_requested" | "completed";

export interface ExecutionColumn {
  id: ExecutionColumnId;
  label: string;
  description: string;
}

export const EXECUTION_COLUMNS: ExecutionColumn[] = [
  { id: "defining", label: "需补充要求", description: "还需要补齐目标或执行要求" },
  { id: "ready", label: "可以开始", description: "已经准备好，可以开始" },
  { id: "executing", label: "进行中", description: "AI 正在排队或执行" },
  { id: "waiting_user", label: "需要你处理", description: "等待输入、审批、确认结果或人工验收" },
  { id: "changes_requested", label: "需修改", description: "人工验收退回，需要修改" },
  { id: "completed", label: "已完成", description: "已经完成并通过必要验收" },
];

export const EXECUTION_DISPLAY_COLUMNS: Array<{
  id: "unstarted" | "executing" | "waiting_user" | "completed";
  label: string;
  description: string;
  stages: ExecutionColumnId[];
  dropTarget: ExecutionColumnId;
}> = [
  { id: "unstarted", label: "未开始", description: "补充要求、开始执行或修改后重试", stages: ["defining", "ready", "changes_requested"], dropTarget: "ready" },
  { id: "executing", label: "进行中", description: "AI 正在排队或执行", stages: ["executing"], dropTarget: "executing" },
  { id: "waiting_user", label: "需要你处理", description: "等待输入、审批、确认结果或人工验收", stages: ["waiting_user"], dropTarget: "waiting_user" },
  { id: "completed", label: "已完成", description: "已经完成并通过必要验收", stages: ["completed"], dropTarget: "completed" },
];

export interface ExecutionFilters {
  codexProjectId?: string;
  projectId?: string;
  keyResultId?: string;
}

export type BoardDropAction = "start" | "interrupt" | "request_changes";

export type BoardDropDecision =
  | { action: BoardDropAction }
  | { reason: string };

export function runtimeForTask(taskId: string, runtimes: DesktopTaskRuntime[] | undefined): DesktopTaskRuntime | undefined {
  return runtimes?.find((runtime) => runtime.taskId === taskId);
}

export function executionColumnForTask(task: DesktopTask, runtime?: DesktopTaskRuntime): ExecutionColumnId {
  if (task.workflowState === "accepted") return "completed";
  if (taskAiSession(task) && task.status === "completed") return "waiting_user";
  if (task.status === "completed") return "completed";
  if (task.workflowState === "awaiting_acceptance") return "waiting_user";
  if (task.workflowState === "changes_requested") return "changes_requested";

  if (runtime) {
    if (runtime.mode === "planning") {
      if (runtime.state === "waiting_approval" || runtime.state === "waiting_input") return "waiting_user";
      if (runtime.state === "queued" || runtime.state === "running") return "executing";
      if ((runtime.state === "idle" || runtime.state === "completed") && task.workflowState === "defining") return "waiting_user";
    }
    if (runtime.state === "queued" || runtime.state === "running") return "executing";
    if (runtime.state === "waiting_approval" || runtime.state === "waiting_input") return "waiting_user";
    if (runtime.state === "failed") return "waiting_user";
    if (runtime.state === "interrupted") return "ready";
    if (["completed", "idle", "unknown"].includes(runtime.state) && task.workflowState === "executing") return "waiting_user";
  }

  if (task.workflowState === "defining") return "defining";
  if (task.workflowState === "ready") return "ready";
  if (task.workflowState === "executing") return "executing";
  if (task.workflowState === "awaiting_acceptance") return "waiting_user";
  if (task.workflowState === "changes_requested") return "changes_requested";
  if (task.status === "cancelled") return "changes_requested";
  if (["unclassified", "classifying", "needs_confirmation", "failed"].includes(task.classificationStatus)) {
    return "defining";
  }
  if (task.status === "in_progress") return taskAiSession(task) ? "executing" : "waiting_user";
  return "ready";
}

export function runtimeLabel(runtime: Pick<DesktopTaskRuntime, "state" | "mode"> | undefined): string | undefined {
  if (!runtime) return undefined;
  if (runtime.mode === "planning") {
    const planningLabels: Record<DesktopTaskRuntime["state"], string> = {
      queued: "等待规划",
      running: "正在规划",
      waiting_approval: "规划等待审批",
      waiting_input: "规划等待输入",
      interrupted: "规划已中断",
      failed: "规划失败",
      completed: "待确定",
      idle: "待确定",
      unknown: "状态未确认",
    };
    return planningLabels[runtime.state];
  }
  const labels: Record<DesktopTaskRuntime["state"], string> = {
    queued: "等待执行",
    running: "正在执行",
    waiting_approval: "等待审批",
    waiting_input: "等待输入",
    interrupted: "已中断",
    failed: "执行失败",
    completed: "待确定",
    idle: "待确定",
    unknown: "状态未确认",
  };
  return labels[runtime.state];
}

export function aiSessionKey(session: AiSessionBinding): string {
  return `${session.provider}:${session.sessionId}`;
}

export function tasksForAiSession(session: AiSessionBinding, tasks: DesktopTask[]): DesktopTask[] {
  return tasks.filter((task) => {
    const binding = taskAiSession(task);
    return binding && aiSessionKey(binding) === aiSessionKey(session);
  });
}

export function executionColumnForSession(session: Pick<DesktopAiSessionRuntime, "state" | "confirmedAt">): "executing" | "waiting_user" | "completed" | undefined {
  if (session.state === "running" || session.state === "queued") return "executing";
  if (session.confirmedAt && ["idle", "completed"].includes(session.state)) return "completed";
  if (["waiting_input", "waiting_approval", "failed", "idle", "completed"].includes(session.state)) return "waiting_user";
}

export function canConfirmAiSession(session: DesktopAiSessionRuntime, tasks: DesktopTask[]): boolean {
  return executionColumnForSession(session) === "waiting_user" && ["idle", "completed"].includes(session.state)
    && !tasksForAiSession(session, tasks).some((task) => task.status !== "cancelled");
}

export function canStartTaskExecution(task: DesktopTask, runtime: DesktopTaskRuntime | undefined): boolean {
  const column = executionColumnForTask(task, runtime);
  return taskAiSession(task)?.provider !== "claude-code" && runtime?.source !== "hooks"
    && !["completed", "cancelled"].includes(task.status)
    && !["queued", "running", "waiting_approval", "waiting_input"].includes(runtime?.state ?? "")
    && (column === "ready" || column === "changes_requested"
      || (task.workflowState === "executing" && !!runtime && ["idle", "completed", "failed", "interrupted"].includes(runtime.state)));
}

export function aiSessionTitle(session: DesktopAiSessionRuntime): string {
  const provider = session.provider === "claude-code" ? "Claude Code" : "Codex";
  const directory = session.cwd?.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "未知目录";
  const rawTitle = session.title ?? "";
  const requestIndex = rawTitle.startsWith("# Files mentioned by the user:") ? rawTitle.indexOf("## My request:") : -1;
  const title = (requestIndex >= 0 ? rawTitle.slice(requestIndex + "## My request:".length) : rawTitle)
    .replace(/\[([^\]]*)\]\s*\(\s*https?:\/\/[^\s)]+\s*\)/gi, "$1")
    .replace(/https?:\/\/[^\s<>\]]+/gi, (value) => {
      try {
        const url = new URL(value);
        const pull = url.hostname === "github.com" && url.pathname.match(/^\/[^/]+\/([^/]+)\/pull\/(\d+)\/?$/);
        if (pull) return `${pull[1]} #${pull[2]}`;
        const path = url.pathname.replace(/\/$/, "");
        return `${url.hostname}${path}`.slice(0, 48);
      } catch {
        return value;
      }
    }).replace(/\s+/g, " ").trim();
  return title || `${provider} · ${directory} · ${session.sessionId.slice(-8)}`;
}

export function visibleExecutionSessions(
  sessions: DesktopAiSessionRuntime[] | undefined,
  tasks: DesktopTask[],
  runtimes: DesktopTaskRuntime[] | undefined,
  filters: ExecutionFilters,
  codexProjects: CodexProject[] | undefined,
): DesktopAiSessionRuntime[] {
  const unique = new Map<string, DesktopAiSessionRuntime>();
  for (const session of sessions ?? []) {
    const previous = unique.get(aiSessionKey(session));
    if (!previous || session.updatedAt > previous.updatedAt) unique.set(aiSessionKey(session), session);
  }
  return [...unique.values()].filter((session) => {
    const column = executionColumnForSession(session);
    if (!column) return false;
    const owners = tasksForAiSession(session, tasks);
    const represented = owners.some((task) => {
      if (task.status === "cancelled") return false;
      if (task.workflowState === "accepted") {
        const acceptedAt = Date.parse(task.acceptedAt ?? "");
        const observedAt = Date.parse(session.updatedAt);
        return (session.state === "idle" || session.state === "completed")
          && Number.isFinite(acceptedAt) && Number.isFinite(observedAt) && acceptedAt >= observedAt;
      }
      const runtime = runtimeForTask(task.id, runtimes);
      if (!runtime || runtime.state !== session.state || runtime.threadId !== session.sessionId
        || (runtime.provider ?? "codex") !== session.provider) return false;
      const taskColumn = executionColumnForTask(task, runtime);
      return taskColumn === column
        || (task.status === "completed" && taskColumn === "waiting_user");
    });
    if (represented) return false;
    if (filters.projectId || filters.keyResultId) {
      if (filterExecutionTasks(owners, { projectId: filters.projectId, keyResultId: filters.keyResultId }).length === 0) return false;
    }
    if (filters.codexProjectId) {
      const workspace = codexProjects?.find((project) => project.id === filters.codexProjectId)?.workspacePath;
      const normalize = (path: string) => path.replace(/[\\/]+$/, "") || "/";
      if (!workspace || !session.cwd || normalize(session.cwd) !== normalize(workspace)) return false;
    }
    return true;
  }).sort((left, right) => aiSessionKey(left).localeCompare(aiSessionKey(right)));
}

export function boardDropDecision(
  task: DesktopTask,
  runtime: DesktopTaskRuntime | undefined,
  target: ExecutionColumnId,
): BoardDropDecision {
  const source = executionColumnForTask(task, runtime);
  if ((runtime?.source === "hooks" || taskAiSession(task)?.provider === "claude-code") && target === "executing") return { reason: "请打开关联的 AI 会话继续执行" };
  if ((runtime?.source === "hooks" || taskAiSession(task)?.provider === "claude-code") && source === "executing") return { reason: "请在原 AI 会话中中断或继续" };
  if (target === "completed") {
    return { reason: "不能通过拖拽制造完成或验收；请完成真实人工验收" };
  }
  if (source === target) return { reason: "任务已经在这一列" };
  if (target === "executing" && canStartTaskExecution(task, runtime)) return { action: "start" };
  if (source === "executing" && target === "ready") return { action: "interrupt" };
  if (source === "waiting_user" && (target === "changes_requested" || target === "ready")) {
    if (runtime?.state === "waiting_approval" || runtime?.state === "waiting_input") {
      return { reason: "请先处理 AI 的审批或输入请求，再决定是否退回修改" };
    }
    if (task.workflowState !== "awaiting_acceptance") return { reason: "任务尚未明确提交验收，请先在原会话继续或提交交付结果" };
    return { action: "request_changes" };
  }
  return { reason: `不支持从“${EXECUTION_COLUMNS.find((item) => item.id === source)?.label}”拖到“${EXECUTION_COLUMNS.find((item) => item.id === target)?.label}”` };
}

export function filterExecutionTasks(tasks: DesktopTask[], filters: ExecutionFilters): DesktopTask[] {
  return tasks.filter((task) => {
    if (task.status === "cancelled") return false;
    if (filters.codexProjectId && task.codexProjectId !== filters.codexProjectId) return false;
    if (filters.projectId && task.projectId !== filters.projectId) return false;
    if (filters.keyResultId && task.keyResultId !== filters.keyResultId) return false;
    return true;
  });
}

function executionTaskSort(left: DesktopTask, right: DesktopTask): number {
  if (left.priority !== right.priority) return right.priority - left.priority;
  const leftPlan = left.plannedStartAt ? Date.parse(left.plannedStartAt) : Number.POSITIVE_INFINITY;
  const rightPlan = right.plannedStartAt ? Date.parse(right.plannedStartAt) : Number.POSITIVE_INFINITY;
  if (leftPlan !== rightPlan) return leftPlan - rightPlan;
  const leftDue = left.dueAt ? Date.parse(left.dueAt) : Number.POSITIVE_INFINITY;
  const rightDue = right.dueAt ? Date.parse(right.dueAt) : Number.POSITIVE_INFINITY;
  if (leftDue !== rightDue) return leftDue - rightDue;
  return left.title.localeCompare(right.title, "zh-CN");
}

export function groupExecutionTasks(
  tasks: DesktopTask[],
  runtimes: DesktopTaskRuntime[] | undefined,
): Record<ExecutionColumnId, DesktopTask[]> {
  const grouped: Record<ExecutionColumnId, DesktopTask[]> = {
    defining: [],
    ready: [],
    executing: [],
    waiting_user: [],
    changes_requested: [],
    completed: [],
  };
  for (const task of tasks) grouped[executionColumnForTask(task, runtimeForTask(task.id, runtimes))].push(task);
  for (const column of EXECUTION_COLUMNS) grouped[column.id].sort(executionTaskSort);
  return grouped;
}
