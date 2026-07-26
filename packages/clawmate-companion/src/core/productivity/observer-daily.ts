import { ClawMateError } from "../errors";
import { summarizeDailyAccountability } from "./daily-review";
import type { ProductivityRuntime } from "./runtime";
import type { ObserverAction } from "./protocol";
import type { ActivitySummary, DailyPlan, KeyResult, Task, TimeReport } from "./types";

export interface ObserverDailyStateInput {
  date: string;
  range: { since: string; until: string };
  dailyPlan: DailyPlan | null;
  tasks: Task[];
  keyResults: KeyResult[];
  timeReport: TimeReport;
  storedActivities: ActivitySummary[];
}

export function buildObserverDailyState(input: ObserverDailyStateInput) {
  const daily = summarizeDailyAccountability({
    date: input.date,
    range: input.range,
    plan: input.dailyPlan,
    tasks: input.tasks,
    keyResults: input.keyResults,
    timeReport: input.timeReport,
    recommendationLimit: 5,
  });
  const sinceMs = Date.parse(input.range.since);
  const untilMs = Date.parse(input.range.until);
  const activitySummaries = input.storedActivities
    .filter((activity) => {
      const capturedAt = Date.parse(activity.capturedAt);
      return capturedAt >= sinceMs && capturedAt < untilMs;
    })
    .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt))
    .slice(0, 50);
  // `overdueTasks` is the exact list that produced `summary.overdueByTier`.
  // Passing it on lets the companion anchor to a real task without repeating
  // the overdue predicate, which would be free to drift from this one.
  return { summary: daily.summary, overdueTasks: daily.overdueTasks, activitySummaries };
}

export async function applyObserverDailyPlanAction(
  runtime: ProductivityRuntime,
  action: ObserverAction,
): Promise<boolean> {
  if (action.type !== "daily_plan.update") return false;
  const current = await runtime.dailyPlans.getPlan(action.date);
  const note = action.note?.trim() || undefined;
  if (current
    && current.note === note
    && current.taskIds.length === action.taskIds.length
    && current.taskIds.every((taskId, index) => taskId === action.taskIds[index])) {
    return true;
  }
  const availableTaskIds = new Set((await runtime.tasks.listTasks()).map((task) => task.id));
  const missingTaskId = action.taskIds.find((taskId) => !availableTaskIds.has(taskId));
  if (missingTaskId) {
    throw new ClawMateError(`任务不存在: ${missingTaskId}`, {
      code: "XINMO_ENTITY_NOT_FOUND",
    });
  }
  await runtime.dailyPlans.setPlan({
    date: action.date,
    taskIds: action.taskIds,
    note: action.note,
    expectedRevision: action.expectedRevision,
  });
  return true;
}
