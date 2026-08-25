import type { Task, UpdateTaskInput } from "./types";
import type { TaskMutationContext } from "./ports";

export function assertTaskUpdateAllowed(current: Task, input: UpdateTaskInput): void {
  const nextStatus = input.status ?? current.status;
  const nextWorkflowState = input.workflowState === undefined
    ? current.workflowState
    : input.workflowState ?? undefined;
  const nextCodexThreadId = input.codexThreadId === undefined
    ? current.codexThreadId
    : input.codexThreadId ?? undefined;
  const nextCodexProjectId = input.codexProjectId === undefined
    ? current.codexProjectId
    : input.codexProjectId ?? undefined;
  if (current.codexThreadId && current.codexProjectId && nextCodexProjectId !== current.codexProjectId) {
    throw new Error("已绑定 Codex 会话的任务不能切换项目；请保留原项目或新建会话");
  }
  const workflowChanged = input.status !== undefined
    || input.workflowState !== undefined
    || input.codexThreadId !== undefined;
  if (workflowChanged && nextCodexThreadId) {
    const validWorkflowStatus = (nextStatus === "completed" && nextWorkflowState === "accepted")
      || (nextStatus === "in_progress" && (
        nextWorkflowState === "executing"
        || nextWorkflowState === "awaiting_acceptance"
        || nextWorkflowState === "changes_requested"
      ))
      || (nextStatus === "todo" && (nextWorkflowState === "defining" || nextWorkflowState === "ready"));
    const validTerminalCancellation = nextStatus === "cancelled" && nextWorkflowState !== "accepted";
    if (!validWorkflowStatus && !validTerminalCancellation) {
      throw new Error("已绑定 Codex 的任务状态必须由匹配的工作流动作更新，不能直接改写");
    }
  }
}

export function assertTaskClassificationUpdateAllowed(
  current: Task,
  input: UpdateTaskInput,
  context?: TaskMutationContext,
): void {
  if (!current.classification.locked) return;
  const pathChanged = (input.objectiveId !== undefined && (input.objectiveId ?? undefined) !== current.objectiveId)
    || (input.keyResultId !== undefined && (input.keyResultId ?? undefined) !== current.keyResultId)
    || (input.projectId !== undefined && (input.projectId ?? undefined) !== current.projectId);
  const classificationChanged = input.classification !== undefined && Object.entries(input.classification)
    .some(([key, value]) => value !== current.classification[key as keyof Task["classification"]]);
  if (!pathChanged && !classificationChanged) return;
  if (context?.classificationAuthority === "human") return;
  throw new Error("该任务的目标路径已由用户锁定，不能被未确认的分类更新覆盖");
}

export function assertTaskPomodoroUpdateAllowed(
  current: Task,
  input: UpdateTaskInput,
  context?: TaskMutationContext,
): void {
  if (input.completedPomodoros === undefined || input.completedPomodoros === current.completedPomodoros) return;
  if (context?.pomodoroAuthority === "event") return;
  throw new Error("已完成番茄数只能由带幂等事件 ID 的番茄结算更新");
}

export function assertWorkflowTaskIsActive(task: Task): void {
  if (task.status === "cancelled") throw new Error("已取消的任务不能推进 Codex 工作流；请先重开任务");
  if (task.status === "completed" && task.workflowState !== "accepted") {
    throw new Error("已完成但未验收的历史任务不能推进 Codex 工作流；请补录人工验收或先重开任务");
  }
}
