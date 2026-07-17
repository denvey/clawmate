import type { KeyResult, Task, TaskRecommendation } from "./types";

export interface RankTaskRecommendationsOptions {
  tasks: Task[];
  keyResults?: KeyResult[];
  now?: Date;
  availableMinutes?: number;
  currentTaskId?: string;
  limit?: number;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function deadlineUrgency(task: Task, now: Date): number {
  if (!task.dueAt) return 0.15;
  const days = (Date.parse(task.dueAt) - now.getTime()) / 86_400_000;
  if (days <= 0) return 1;
  if (days <= 1) return 0.9;
  if (days <= 3) return 0.72;
  if (days <= 7) return 0.48;
  if (days <= 14) return 0.28;
  return 0.12;
}

function timeFit(task: Task, availableMinutes: number): number {
  const estimate = Math.max(1, task.estimatedPomodoros ?? 1) * 25;
  if (estimate <= availableMinutes) return 1;
  return clamp01(availableMinutes / estimate);
}

export function rankTaskRecommendations(options: RankTaskRecommendationsOptions): TaskRecommendation[] {
  const now = options.now ?? new Date();
  const availableMinutes = Math.max(5, options.availableMinutes ?? 25);
  const keyResults = new Map((options.keyResults ?? []).map((item) => [item.id, item]));

  const ranked = options.tasks
    .filter((task) => task.status !== "completed" && task.status !== "cancelled")
    .map((task): TaskRecommendation => {
      const keyResult = task.keyResultId ? keyResults.get(task.keyResultId) : undefined;
      const normalizedWeight = keyResult ? clamp01(keyResult.weight / 100) : task.objectiveId ? 0.5 : 0.15;
      const incompleteRatio = keyResult ? clamp01(1 - keyResult.progress / 100) : 0.35;
      const krImpact = clamp01(normalizedWeight * 0.7 + incompleteRatio * 0.3);
      const urgency = deadlineUrgency(task, now);
      const progressRisk = keyResult ? clamp01(incompleteRatio * (0.5 + urgency * 0.5)) : 0.2;
      const continuity = task.id === options.currentTaskId ? 1 : task.status === "in_progress" ? 0.85 : task.completedPomodoros > 0 ? 0.62 : 0.25;
      const fit = timeFit(task, availableMinutes);
      const contextFit = clamp01(0.3 + task.priority * 0.2);
      // 分层权重：青蛙是当日主线要务，优先推；支线最轻。
      const tierBoost = task.tier === "frog" ? 0.1 : task.tier === "habit" ? 0.03 : 0;
      const total = clamp01(
        krImpact * 0.3 +
        urgency * 0.25 +
        progressRisk * 0.15 +
        continuity * 0.15 +
        fit * 0.1 +
        contextFit * 0.05 +
        tierBoost,
      );

      const reasons: string[] = [];
      if (task.tier === "frog") reasons.push("今日青蛙（主线要务），越早吃掉越好");
      if (keyResult) reasons.push(`关联关键结果“${keyResult.title}”（当前 ${Math.round(keyResult.progress)}%）`);
      if (urgency >= 0.9) reasons.push(task.dueAt && Date.parse(task.dueAt) < now.getTime() ? "已经逾期" : "截止时间临近");
      if (task.status === "in_progress") reasons.push("已经开始，继续完成的切换成本较低");
      if (fit >= 0.95) reasons.push(`适合当前约 ${availableMinutes} 分钟的可用时间`);
      if (reasons.length === 0) reasons.push("当前优先级和执行成本较合适");

      return {
        task,
        score: {
          krImpact,
          deadlineUrgency: urgency,
          progressRisk,
          continuity,
          timeFit: fit,
          contextFit,
          total,
        },
        reasons,
        suggestedPomodoros: Math.max(1, Math.min(task.estimatedPomodoros ?? 1, Math.floor(availableMinutes / 25) || 1)),
      };
    })
    .sort((a, b) => b.score.total - a.score.total || a.task.title.localeCompare(b.task.title));

  return ranked.slice(0, Math.max(1, options.limit ?? 3));
}
