import { ClawMateError } from "../errors";
import { localDateKey } from "./daily-plan";
import type { ObserverAction } from "./protocol";
import type { ProductivityRuntime } from "./runtime";
import type { Project, Task } from "./types";

export interface ObserverExecutionActionResult {
  clientProjectId?: string;
  project?: Project;
  taskAliases?: Array<{ clientTaskId: string; task: Task }>;
}

async function validatedContext(runtime: ProductivityRuntime, input: {
  objectiveId?: string | null;
  keyResultId?: string | null;
  projectId?: string | null;
}): Promise<{ objectiveId?: string; keyResultId?: string; projectId?: string; listId?: string }> {
  const [keyResults, project] = await Promise.all([
    runtime.okr.listKeyResults(),
    input.projectId ? runtime.projects.get(input.projectId) : Promise.resolve(null),
  ]);
  if (input.projectId && !project) throw new ClawMateError("项目不存在", { code: "XINMO_INVALID_ENTITY_ID" });
  const keyResultId = input.keyResultId ?? project?.primaryKeyResultId ?? undefined;
  const keyResult = keyResultId ? keyResults.find((item) => item.id === keyResultId) : undefined;
  if (keyResultId && !keyResult) throw new ClawMateError("KR 不存在", { code: "XINMO_INVALID_ENTITY_ID" });
  if (project && keyResultId && keyResultId !== project.primaryKeyResultId && !project.supportingKeyResultIds.includes(keyResultId)) {
    throw new ClawMateError("该 KR 不属于所选项目", { code: "XINMO_INVALID_PROJECT_PATH" });
  }
  const objectiveId = keyResult?.objectiveId ?? input.objectiveId ?? undefined;
  if (input.objectiveId && keyResult && input.objectiveId !== keyResult.objectiveId) {
    throw new ClawMateError("Objective 与 KR 不匹配", { code: "XINMO_INVALID_PROJECT_PATH" });
  }
  return { objectiveId, keyResultId, projectId: project?.id, listId: project?.feishuTaskListId };
}

export async function applyObserverExecutionAction(
  runtime: ProductivityRuntime,
  action: ObserverAction,
): Promise<ObserverExecutionActionResult | null> {
  if (action.type === "project.create") {
    const context = await validatedContext(runtime, { keyResultId: action.primaryKeyResultId });
    const supporting = action.supportingKeyResultIds ?? [];
    for (const krId of supporting) await validatedContext(runtime, { keyResultId: krId });
    const project = await runtime.projects.create({
      title: action.title,
      description: action.description,
      primaryKeyResultId: context.keyResultId!,
      supportingKeyResultIds: supporting,
      dueAt: action.dueAt,
      feishuTaskListId: action.feishuTaskListId,
    });
    return { clientProjectId: action.clientProjectId || project.id, project };
  }
  if (action.type === "project.update") {
    if (action.primaryKeyResultId) await validatedContext(runtime, { keyResultId: action.primaryKeyResultId });
    for (const krId of action.supportingKeyResultIds ?? []) await validatedContext(runtime, { keyResultId: krId });
    const before = await runtime.projects.get(action.projectId);
    if (!before) throw new ClawMateError("项目不存在", { code: "XINMO_ENTITY_NOT_FOUND" });
    const project = await runtime.projects.update(action.projectId, action);
    if (project.feishuTaskListId !== before.feishuTaskListId) {
      const tasks = await runtime.tasks.listTasks({ projectId: project.id });
      await Promise.all(tasks.map((task) => runtime.tasks.updateTask(task.id, { listId: project.feishuTaskListId })));
    }
    return {};
  }
  if (action.type === "project.delete") {
    const activeTasks = (await runtime.tasks.listTasks({ projectId: action.projectId }))
      .filter((task) => task.status !== "completed" && task.status !== "cancelled");
    if (activeTasks.length) throw new ClawMateError("项目还有未完成任务，不能删除", { code: "XINMO_PROJECT_NOT_EMPTY" });
    await runtime.projects.delete(action.projectId, action.expectedRevision);
    return {};
  }
  if (action.type === "classification.correct") {
    const current = await runtime.tasks.getTask(action.taskId);
    if (!current) throw new ClawMateError("任务不存在", { code: "XINMO_ENTITY_NOT_FOUND" });
    const context = await validatedContext(runtime, action);
    await runtime.tasks.updateTask(action.taskId, {
      objectiveId: action.objectiveId === null ? null : context.objectiveId,
      keyResultId: action.keyResultId === null && !context.projectId ? null : context.keyResultId,
      projectId: action.projectId === null ? null : context.projectId,
      listId: action.projectId === null ? null : context.listId,
      classification: {
        status: context.keyResultId ? "classified" : "needs_confirmation",
        confidence: context.keyResultId ? 1 : undefined,
        reason: action.reason?.trim() || "用户已人工确认目标路径",
        locked: true,
        classifiedAt: new Date().toISOString(),
      },
      expectedRevision: action.expectedRevision,
    }, { classificationAuthority: "human" });
    await runtime.classificationQueue.completeForTask(action.taskId);
    return {};
  }
  if (action.type === "daily_candidates.dismiss") {
    await runtime.dailyCandidates.setStatus(action.candidateIds, "dismissed");
    return {};
  }
  if (action.type === "daily_candidates.refresh") {
    return {};
  }
  if (action.type === "daily_candidates.accept") {
    const date = action.date ?? localDateKey();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new ClawMateError("候选计划日期无效", { code: "XINMO_OBSERVER_INVALID_DATE" });
    }
    const candidates = await runtime.dailyCandidates.list(date);
    const selected = action.candidateIds.map((id) => candidates.find((candidate) => candidate.id === id));
    if (selected.some((candidate) => !candidate || candidate.status === "dismissed")) {
      throw new ClawMateError("候选已更新，请刷新后重试", { code: "XINMO_CANDIDATE_STALE" });
    }
    const concrete = selected.filter((candidate): candidate is NonNullable<typeof candidate> => Boolean(candidate));
    const plan = await runtime.dailyPlans.getPlan(date);
    const planRevision = plan?.revision ?? 0;
    const expectedRevision = action.expectedPlanRevision;
    const exactRevision = expectedRevision === undefined || expectedRevision === planRevision;
    const recoverablePlanWrite = expectedRevision !== undefined && planRevision === expectedRevision + 1;
    const taskAliases: Array<{ clientTaskId: string; task: Task }> = [];
    const boundTaskIds = concrete.map((candidate) => candidate.taskId).filter((id): id is string => Boolean(id));

    if (concrete.every((candidate) => candidate.status === "accepted")) {
      for (const candidate of concrete.filter((item) => item.kind === "new_action")) {
        const task = candidate.taskId ? await runtime.tasks.getTask(candidate.taskId) : null;
        if (!task) throw new ClawMateError("候选物化任务不存在", { code: "XINMO_CANDIDATE_STALE" });
        taskAliases.push({ clientTaskId: `candidate-task-${candidate.id}`, task });
      }
      return { taskAliases };
    }

    if (recoverablePlanWrite && boundTaskIds.length === concrete.length && boundTaskIds.every((id) => plan?.taskIds.includes(id))) {
      for (const candidate of concrete.filter((item) => item.kind === "new_action")) {
        const task = candidate.taskId ? await runtime.tasks.getTask(candidate.taskId) : null;
        if (!task) throw new ClawMateError("候选物化任务不存在", { code: "XINMO_CANDIDATE_STALE" });
        taskAliases.push({ clientTaskId: `candidate-task-${candidate.id}`, task });
      }
      await runtime.dailyCandidates.setStatus(
        concrete.filter((candidate) => candidate.status === "pending").map((candidate) => candidate.id),
        "accepted",
      );
      return { taskAliases };
    }

    if (!exactRevision) {
      throw new ClawMateError("今日计划已更新，请刷新后重试", { code: "XINMO_REVISION_CONFLICT" });
    }
    const taskIds: string[] = [];
    const materialized = new Map<string, string>();
    for (const candidate of concrete) {
      if (candidate.kind === "existing_task") {
        const task = candidate.taskId ? await runtime.tasks.getTask(candidate.taskId) : null;
        if (!task || task.status === "completed" || task.status === "cancelled") throw new ClawMateError("候选任务已不可用", { code: "XINMO_CANDIDATE_STALE" });
        taskIds.push(task.id);
        continue;
      }
      let task = candidate.taskId ? await runtime.tasks.getTask(candidate.taskId) : null;
      if (candidate.taskId && !task) {
        throw new ClawMateError("候选物化任务不存在", { code: "XINMO_CANDIDATE_STALE" });
      }
      if (!task) {
        const context = await validatedContext(runtime, candidate);
        task = await runtime.tasks.createTask({
          title: candidate.proposedTitle!,
          idempotencyKey: `candidate:${candidate.id}`,
          objectiveId: context.objectiveId,
          keyResultId: context.keyResultId,
          projectId: context.projectId,
          listId: context.listId,
          estimatedPomodoros: candidate.estimatedPomodoros,
          origin: { type: "agent", agentId: candidate.generatedByAgentId, channel: "daily_candidate" },
          classification: {
            status: context.keyResultId ? "classified" : "needs_confirmation",
            confidence: context.keyResultId ? 1 : undefined,
            reason: candidate.reason,
            locked: false,
            classifiedByAgentId: candidate.generatedByAgentId,
            classifiedAt: new Date().toISOString(),
          },
        });
      }
      taskIds.push(task.id);
      materialized.set(candidate.id, task.id);
      taskAliases.push({ clientTaskId: `candidate-task-${candidate.id}`, task });
    }
    await runtime.dailyCandidates.bindTaskIds(materialized);
    await runtime.dailyPlans.setPlan({
      date,
      taskIds: [...new Set([...(plan?.taskIds ?? []), ...taskIds])],
      note: plan?.note,
      expectedRevision: plan?.revision ?? 0,
    });
    await runtime.dailyCandidates.setStatus(
      concrete.filter((candidate) => candidate.status === "pending").map((candidate) => candidate.id),
      "accepted",
    );
    return { taskAliases };
  }
  return null;
}

export async function prepareObserverTaskCreate(runtime: ProductivityRuntime, action: Extract<ObserverAction, { type: "task.create" }>): Promise<Extract<ObserverAction, { type: "task.create" }>> {
  const context = await validatedContext(runtime, action);
  return {
    ...action,
    objectiveId: context.objectiveId,
    keyResultId: context.keyResultId,
    projectId: context.projectId,
    listId: action.listId ?? context.listId,
    origin: { type: "desktop", createdAt: new Date().toISOString() },
    classification: action.classification ?? {
      status: context.keyResultId ? "classified" : "unclassified",
      confidence: context.keyResultId ? 1 : undefined,
      reason: context.keyResultId ? "从目标或项目内创建" : "等待 AI 归类",
      locked: Boolean(context.keyResultId),
    },
  };
}
