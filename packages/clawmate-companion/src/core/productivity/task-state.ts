import type { AiSessionBinding, Task, UpdateTaskInput } from "./types";
import type { TaskMutationContext } from "./ports";

export function taskAiSession(task: Pick<Task, "aiSession" | "codexThreadId">): AiSessionBinding | undefined {
  if (task.aiSession && task.codexThreadId && (task.aiSession.provider !== "codex" || task.aiSession.sessionId !== task.codexThreadId)) throw new Error("保存的 AI 会话与旧 Codex 标识不一致，请修复绑定");
  return task.aiSession ?? (task.codexThreadId ? { provider: "codex", sessionId: task.codexThreadId } : undefined);
}

export function validateAiSession(value: AiSessionBinding): AiSessionBinding {
  if (!value || (value.provider !== "codex" && value.provider !== "claude-code")
    || typeof value.sessionId !== "string" || !/^[a-zA-Z0-9._-]{1,200}$/.test(value.sessionId)) {
    throw new Error("AI 会话标识无效");
  }
  if (value.provider === "codex" && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.sessionId)) {
    throw new Error("sessionId 不是有效的 Codex 技术任务 ID");
  }
  return { provider: value.provider, sessionId: value.provider === "codex" ? value.sessionId.toLowerCase() : value.sessionId };
}

/** Keep the published Codex field as a mirror, including writes from older clients. */
export function resolveTaskAiBinding(
  input: { aiSession?: AiSessionBinding | null; codexThreadId?: string | null },
  current?: Pick<Task, "aiSession" | "codexThreadId">,
): Pick<Task, "aiSession" | "codexThreadId"> {
  let aiSession = taskAiSession(current ?? {});
  if (input.aiSession !== undefined) {
    aiSession = input.aiSession === null ? undefined : validateAiSession(input.aiSession);
    if (input.codexThreadId !== undefined && (input.codexThreadId ?? undefined)
      !== (aiSession?.provider === "codex" ? aiSession.sessionId : undefined)) {
      throw new Error("aiSession 与 codexThreadId 不一致");
    }
  } else if (input.codexThreadId !== undefined) {
    aiSession = input.codexThreadId ? { provider: "codex", sessionId: input.codexThreadId } : undefined;
  }
  return { aiSession, codexThreadId: aiSession?.provider === "codex" ? aiSession.sessionId : undefined };
}

export function assertUniqueAiSession(tasks: Task[], taskId: string, binding: AiSessionBinding | undefined): void {
  if (!binding) return;
  if (tasks.some((task) => task.id !== taskId && task.status !== "cancelled" && (() => {
    const other = taskAiSession(task);
    return other?.provider === binding.provider && other.sessionId === binding.sessionId;
  })())) throw new Error("该 AI 主会话已经绑定其他任务；请使用原任务");
}

export function assertTaskUpdateAllowed(current: Task, input: UpdateTaskInput): void {
  const nextStatus = input.status ?? current.status;
  const nextWorkflowState = input.workflowState === undefined
    ? current.workflowState
    : input.workflowState ?? undefined;
  const nextAiSession = resolveTaskAiBinding(input, current).aiSession;
  const nextCodexProjectId = input.codexProjectId === undefined
    ? current.codexProjectId
    : input.codexProjectId ?? undefined;
  if (taskAiSession(current)?.provider === "codex" && nextAiSession?.provider !== "claude-code" && current.codexProjectId && nextCodexProjectId !== current.codexProjectId) {
    throw new Error("已绑定 AI 会话的任务不能切换工作目录；请保留原项目或新建会话");
  }
  const workflowChanged = input.status !== undefined
    || input.workflowState !== undefined
    || input.codexThreadId !== undefined || input.aiSession !== undefined;
  if (workflowChanged && nextAiSession) {
    const validWorkflowStatus = (nextStatus === "completed" && nextWorkflowState === "accepted")
      || (nextStatus === "in_progress" && (
        nextWorkflowState === "executing"
        || nextWorkflowState === "awaiting_acceptance"
        || nextWorkflowState === "changes_requested"
      ))
      || (nextStatus === "todo" && (nextWorkflowState === "defining" || nextWorkflowState === "ready"));
    const validTerminalCancellation = nextStatus === "cancelled" && nextWorkflowState !== "accepted";
    if (!validWorkflowStatus && !validTerminalCancellation) {
      throw new Error("已绑定 AI 的任务状态必须由匹配的工作流动作更新，不能直接改写");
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
  if (task.status === "cancelled") throw new Error("已取消的任务不能推进 AI 工作流；请先重开任务");
  if (task.status === "completed" && task.workflowState !== "accepted") {
    throw new Error("已完成但未验收的历史任务不能推进 AI 工作流；请补录人工验收或先重开任务");
  }
}
