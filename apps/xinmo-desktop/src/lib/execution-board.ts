import type { AiSessionBinding, DesktopTask, DesktopTaskRuntime } from "../types";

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
  { id: "defining", label: "待定义", description: "还需要补齐目标或执行要求" },
  { id: "ready", label: "待执行", description: "已经准备好，可以开始" },
  { id: "executing", label: "AI 处理中", description: "AI 正在排队或执行" },
  { id: "waiting_user", label: "等你处理", description: "等待输入、审批或人工验收" },
  { id: "changes_requested", label: "待返工", description: "人工验收退回，需要修改" },
  { id: "completed", label: "已完成", description: "已经完成并通过必要验收" },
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
      if (runtime.state === "queued" || runtime.state === "running") return "defining";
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

export function runtimeLabel(runtime: DesktopTaskRuntime | undefined): string | undefined {
  if (!runtime) return undefined;
  if (runtime.mode === "planning") {
    const planningLabels: Record<DesktopTaskRuntime["state"], string> = {
      queued: "等待规划",
      running: "正在规划",
      waiting_approval: "规划等待审批",
      waiting_input: "规划等待输入",
      interrupted: "规划已中断",
      failed: "规划失败",
      completed: "规划待确认",
      idle: "规划本轮结束",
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
    completed: "本轮结束",
    idle: "本轮结束",
    unknown: "状态未确认",
  };
  return labels[runtime.state];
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
  if (source === "ready" && target === "executing") return { action: "start" };
  if (source === "executing" && target === "ready") return { action: "interrupt" };
  if (source === "waiting_user" && target === "changes_requested") {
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
