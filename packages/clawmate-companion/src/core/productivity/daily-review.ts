import { rankTaskRecommendations } from "./recommendation";
import { localDateKey, localDayRange } from "./daily-plan";
import type { ProductivityRuntime } from "./runtime";
import type {
  DailyCompletionSummary,
  DailyPlan,
  KeyResult,
  Task,
  TaskTier,
  TimeReport,
} from "./types";

function emptyTierCounts(): Record<TaskTier, number> {
  return { frog: 0, habit: 0, side: 0 };
}

function countByTier(tasks: Task[]): Record<TaskTier, number> {
  const counts = emptyTierCounts();
  for (const task of tasks) counts[task.tier] += 1;
  return counts;
}

export interface DailyAccountabilityOptions {
  date?: string;
  since?: string;
  until?: string;
  availableMinutes?: number;
  recommendationLimit?: number;
}

export interface DailyAccountabilityData {
  date: string;
  range: { since: string; until: string };
  plan: DailyPlan | null;
  tasks: Task[];
  keyResults: KeyResult[];
  timeReport: TimeReport;
  availableMinutes?: number;
  recommendationLimit?: number;
}

export function summarizeDailyAccountability(data: DailyAccountabilityData) {
  const { date, range, plan, tasks, keyResults, timeReport } = data;
  const sinceMs = Date.parse(range.since);
  const untilMs = Date.parse(range.until);
  const completedToday = tasks.filter((task) => task.completedAt
    && Date.parse(task.completedAt) >= sinceMs
    && Date.parse(task.completedAt) < untilMs);
  const dueToday = tasks.filter((task) => task.dueAt
    && Date.parse(task.dueAt) >= sinceMs
    && Date.parse(task.dueAt) < untilMs);
  const overdue = tasks.filter((task) => task.status !== "completed"
    && task.status !== "cancelled"
    && task.dueAt
    && Date.parse(task.dueAt) < sinceMs);
  const unfinished = tasks.filter((task) => task.status !== "completed" && task.status !== "cancelled");
  const existingTaskIds = new Set(tasks.map((task) => task.id));
  const fallbackPlanIds = [...new Set([...dueToday, ...completedToday].map((task) => task.id))];
  const plannedTaskIds = (plan?.taskIds.length ? plan.taskIds : fallbackPlanIds)
    .filter((taskId) => existingTaskIds.has(taskId));
  const plannedIds = new Set(plannedTaskIds);
  const completedPlannedTasks = tasks
    .filter((task) => plannedIds.has(task.id) && task.status === "completed");
  const completedTaskIds = completedPlannedTasks.map((task) => task.id);
  const summary: DailyCompletionSummary = {
    date,
    planned: plannedTaskIds.length,
    completed: completedTaskIds.length,
    completionRate: plannedTaskIds.length > 0 ? completedTaskIds.length / plannedTaskIds.length : 0,
    overdue: overdue.length,
    unfinished: unfinished.length,
    trackedSeconds: timeReport.totalSeconds,
    plannedTaskIds,
    completedTaskIds,
    overdueByTier: countByTier(overdue),
    completedByTier: countByTier(completedPlannedTasks),
  };
  const recommendations = rankTaskRecommendations({
    tasks: unfinished,
    keyResults,
    availableMinutes: data.availableMinutes ?? 25,
    limit: data.recommendationLimit ?? 3,
  });
  return {
    date,
    range,
    plan,
    summary,
    completedTasks: completedToday,
    dueTasks: dueToday,
    overdueTasks: overdue,
    recommendations,
    timeReport,
  };
}

export async function buildDailyAccountability(
  runtime: ProductivityRuntime,
  options: DailyAccountabilityOptions = {},
) {
  const hasCustomRange = options.since !== undefined || options.until !== undefined;
  const customSinceMs = options.since ? Date.parse(options.since) : Number.NaN;
  const customUntilMs = options.until ? Date.parse(options.until) : Number.NaN;
  if (hasCustomRange && (!Number.isFinite(customSinceMs)
    || !Number.isFinite(customUntilMs)
    || customSinceMs >= customUntilMs)) {
    throw new Error("每日复盘时间范围无效");
  }
  const date = options.date ?? (hasCustomRange ? localDateKey(new Date(customSinceMs)) : localDateKey());
  const range = hasCustomRange
    ? { since: options.since!, until: options.until! }
    : localDayRange(date);
  const sinceMs = Date.parse(range.since);
  const untilMs = Date.parse(range.until);
  if (!Number.isFinite(sinceMs) || !Number.isFinite(untilMs) || sinceMs >= untilMs) {
    throw new Error("每日复盘时间范围无效");
  }
  const [plan, tasks, keyResults, timeReport] = await Promise.all([
    runtime.dailyPlans.getPlan(date),
    runtime.tasks.listTasks(),
    runtime.okr.listKeyResults(),
    runtime.time.report(range),
  ]);
  return summarizeDailyAccountability({
    date,
    range,
    plan,
    tasks,
    keyResults,
    timeReport,
    availableMinutes: options.availableMinutes,
    recommendationLimit: options.recommendationLimit,
  });
}
