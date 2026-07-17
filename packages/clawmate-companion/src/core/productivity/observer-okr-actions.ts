import { ClawMateError } from "../errors";
import type { ObserverAction } from "./protocol";
import type { ProductivityRuntime } from "./runtime";

async function assertLocalObjectiveCanBeDeleted(runtime: ProductivityRuntime, objectiveId: string): Promise<void> {
  const keyResults = (await runtime.localOkr.listKeyResults()).filter((item) => item.objectiveId === objectiveId);
  const keyResultIds = new Set(keyResults.map((item) => item.id));
  const [tasks, projects] = await Promise.all([runtime.tasks.listTasks(), runtime.projects.list()]);
  const taskCount = tasks.filter((item) => item.objectiveId === objectiveId
    || Boolean(item.keyResultId && keyResultIds.has(item.keyResultId))).length;
  const projectCount = projects.filter((item) => keyResultIds.has(item.primaryKeyResultId)
    || item.supportingKeyResultIds.some((id) => keyResultIds.has(id))).length;
  if (taskCount > 0 || projectCount > 0) {
    throw new ClawMateError("目标仍关联项目或任务，请先解除关联后再删除", {
      code: "XINMO_ENTITY_IN_USE",
      details: { objectiveId, taskCount, projectCount },
    });
  }
}

async function assertLocalKeyResultCanBeDeleted(runtime: ProductivityRuntime, keyResultId: string): Promise<void> {
  const [tasks, projects] = await Promise.all([runtime.tasks.listTasks(), runtime.projects.list()]);
  const taskCount = tasks.filter((item) => item.keyResultId === keyResultId).length;
  const projectCount = projects.filter((item) => item.primaryKeyResultId === keyResultId
    || item.supportingKeyResultIds.includes(keyResultId)).length;
  if (taskCount > 0 || projectCount > 0) {
    throw new ClawMateError("关键结果仍关联项目或任务，请先解除关联后再删除", {
      code: "XINMO_ENTITY_IN_USE",
      details: { keyResultId, taskCount, projectCount },
    });
  }
}

export async function applyObserverOkrAction(runtime: ProductivityRuntime, action: ObserverAction): Promise<boolean> {
  switch (action.type) {
    case "data_sources.update":
      await runtime.dataSources.update({
        okrMode: action.okrMode,
        taskMode: action.taskMode,
        taskScope: action.taskScope,
        expectedRevision: action.expectedRevision,
      });
      return true;
    case "objective.create":
      await runtime.localOkr.createObjective({
        clientId: action.clientObjectiveId,
        title: action.title,
        description: action.description,
        weight: action.weight,
      });
      return true;
    case "key_result.create":
      await runtime.localOkr.createKeyResult({
        clientId: action.clientKeyResultId,
        objectiveId: action.objectiveId,
        title: action.title,
        description: action.description,
        weight: action.weight,
        progress: action.progress,
        dueAt: action.dueAt,
      });
      return true;
    case "objective.delete":
      await assertLocalObjectiveCanBeDeleted(runtime, action.objectiveId);
      await runtime.localOkr.deleteObjective(action.objectiveId, action.expectedRevision);
      return true;
    case "key_result.delete":
      await assertLocalKeyResultCanBeDeleted(runtime, action.keyResultId);
      await runtime.localOkr.deleteKeyResult(action.keyResultId, action.expectedRevision);
      return true;
    default:
      return false;
  }
}
