import { ClawMateError } from "../errors";
import type { CreateTaskInput, Task, UpdateTaskInput } from "./types";

type TaskPlanningInput = Pick<
  CreateTaskInput | UpdateTaskInput,
  "plannedStartAt" | "plannedEndAt" | "blockedByTaskIds" | "relatedTaskIds"
>;

function normalizedInstant(value: string | null | undefined, label: string): string | undefined {
  if (value === undefined || value === null || !value.trim()) return undefined;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    throw new ClawMateError(`${label}必须是有效的 ISO 8601 时间`, { code: "XINMO_TASK_PLAN_INVALID_DATE" });
  }
  return new Date(timestamp).toISOString();
}

function normalizedIds(values: string[] | undefined, taskId: string | undefined, label: string): string[] {
  const normalized = (values ?? []).map((value) => value.trim()).filter(Boolean);
  if (new Set(normalized).size !== normalized.length) {
    throw new ClawMateError(`${label}不能包含重复任务`, { code: "XINMO_TASK_PLAN_DUPLICATE_LINK" });
  }
  if (taskId && normalized.includes(taskId)) {
    throw new ClawMateError(`任务不能把自己设为${label}`, { code: "XINMO_TASK_PLAN_SELF_LINK" });
  }
  if (normalized.length > 100) {
    throw new ClawMateError(`${label}不能超过 100 项`, { code: "XINMO_TASK_PLAN_TOO_MANY_LINKS" });
  }
  return normalized;
}

export function resolveTaskPlanning(
  input: TaskPlanningInput,
  current?: Pick<Task, "id" | "plannedStartAt" | "plannedEndAt" | "blockedByTaskIds" | "relatedTaskIds">,
  taskId = current?.id,
): Pick<Task, "plannedStartAt" | "plannedEndAt" | "blockedByTaskIds" | "relatedTaskIds"> {
  const plannedStartAt = input.plannedStartAt === undefined
    ? current?.plannedStartAt
    : normalizedInstant(input.plannedStartAt, "计划开始时间");
  const plannedEndAt = input.plannedEndAt === undefined
    ? current?.plannedEndAt
    : normalizedInstant(input.plannedEndAt, "计划完成时间");
  if (plannedStartAt && plannedEndAt && Date.parse(plannedEndAt) < Date.parse(plannedStartAt)) {
    throw new ClawMateError("计划完成时间不能早于计划开始时间", { code: "XINMO_TASK_PLAN_INVALID_RANGE" });
  }

  const blockedByTaskIds = input.blockedByTaskIds === undefined
    ? [...(current?.blockedByTaskIds ?? [])]
    : normalizedIds(input.blockedByTaskIds, taskId, "前置任务");
  const relatedTaskIds = input.relatedTaskIds === undefined
    ? [...(current?.relatedTaskIds ?? [])]
    : normalizedIds(input.relatedTaskIds, taskId, "关联任务");
  const duplicateKinds = blockedByTaskIds.filter((id) => relatedTaskIds.includes(id));
  if (duplicateKinds.length > 0) {
    throw new ClawMateError("同一任务不能同时是前置任务和普通关联任务", {
      code: "XINMO_TASK_PLAN_DUPLICATE_LINK",
      details: { taskIds: duplicateKinds },
    });
  }
  return { plannedStartAt, plannedEndAt, blockedByTaskIds, relatedTaskIds };
}
