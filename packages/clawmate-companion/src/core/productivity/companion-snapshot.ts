import type { DailyCompletionSummary, Task } from "./types";
import type { ObserverCompanionMessage, ObserverCompanionMode, ObserverCompanionSnapshot } from "./protocol";

export interface CompanionSnapshotInput {
  /** 关系阶段名（初识/破冰/熟络/亲近/知己），来自 CompanionStateService。 */
  stage: string;
  /** 意志等级名，来自 gamification snapshot.level。 */
  willpowerLevel: string;
  /** 当日心情基调一句话，来自 dailyMood。 */
  moodLine: string;
  /** 当日完成度摘要，用于判定 push/care 与素材。 */
  summary: DailyCompletionSummary;
  /** 对话中最近生成的一张 selfie 本地路径（可选）。 */
  selfiePath?: string;
  /** 随机问候/休息问候真正发出的正文。 */
  messages?: ObserverCompanionMessage[];
  /** 当日逾期任务，与 summary.overdueByTier 同源，用于 push 时锚定具体青蛙。 */
  overdueTasks?: Task[];
  /** 工作区任务，用于把 summary.completedTaskIds 解析成 care 模式的锚点。 */
  tasks?: Task[];
}

/** 角色这句话指向的任务。标题只用于拼文案，不参与任何判定。 */
export interface CompanionAnchor {
  taskId: string;
  title: string;
}

/** 卡片一行放不下整个标题，超长时截断，避免长任务名撑破角色卡。 */
const MAX_ANCHOR_TITLE = 14;

function quoteTitle(title: string): string {
  const trimmed = title.trim();
  const shown = trimmed.length > MAX_ANCHOR_TITLE ? `${trimmed.slice(0, MAX_ANCHOR_TITLE)}…` : trimmed;
  return `「${shown}」`;
}

/**
 * 双面态判定（确定性）：逾期青蛙或整体逾期 → push；达标且完成青蛙 → care；否则 neutral。
 * 与 daily-review 工具里的 companionMode 判定同源，保持桌面与对话一致。
 */
export function resolveCompanionMode(summary: DailyCompletionSummary): ObserverCompanionMode {
  const overdueFrogs = summary.overdueByTier?.frog ?? 0;
  if (overdueFrogs > 0 || summary.overdue > 0) return "push";
  const completedFrogs = summary.completedByTier?.frog ?? 0;
  if (completedFrogs > 0 && summary.completionRate >= 0.6) return "care";
  return "neutral";
}

/**
 * 挑出角色这句话具体指向的那条任务，全程确定性、无模型参与：
 * push 取最早逾期的青蛙（没有青蛙就取最早逾期的任意任务），care 取最近吃掉的青蛙。
 * 同 dueAt/completedAt 时按 id 兜底排序，保证同一份数据永远得到同一个锚点。
 */
export function resolveCompanionAnchor(
  mode: ObserverCompanionMode,
  input: CompanionSnapshotInput,
): CompanionAnchor | undefined {
  if (mode === "push") {
    const overdue = input.overdueTasks ?? [];
    const byDue = (left: Task, right: Task) => {
      const delta = Date.parse(left.dueAt ?? "") - Date.parse(right.dueAt ?? "");
      return delta !== 0 ? delta : left.id.localeCompare(right.id);
    };
    const frogs = overdue.filter((task) => task.tier === "frog").sort(byDue);
    const chosen = frogs[0] ?? [...overdue].sort(byDue)[0];
    return chosen ? { taskId: chosen.id, title: chosen.title } : undefined;
  }
  if (mode === "care") {
    const completedIds = new Set(input.summary.completedTaskIds ?? []);
    const chosen = (input.tasks ?? [])
      .filter((task) => completedIds.has(task.id) && task.tier === "frog")
      .sort((left, right) => {
        const delta = Date.parse(right.completedAt ?? "") - Date.parse(left.completedAt ?? "");
        return delta !== 0 ? delta : left.id.localeCompare(right.id);
      })[0];
    return chosen ? { taskId: chosen.id, title: chosen.title } : undefined;
  }
  return undefined;
}

/**
 * 桌面常驻角色卡的一句心里话（确定性模板）。插件无法调 LLM，真实语气发生在对话里；
 * 这里给桌面一个稳定、随状态变化的陪伴短句，绝不播报原始数值。
 * 有锚点时点名那条任务——角色说「它」却不说是哪只，等于没说。
 */
export function buildCompanionMessage(
  mode: ObserverCompanionMode,
  summary: DailyCompletionSummary,
  anchor?: CompanionAnchor,
): string {
  const overdueFrogs = summary.overdueByTier?.frog ?? 0;
  const remaining = Math.max(0, summary.planned - summary.completed);
  if (mode === "push") {
    if (overdueFrogs > 0) {
      if (overdueFrogs === 1) {
        return anchor
          ? `${quoteTitle(anchor.title)}这只青蛙被你躲了太久，今天先解决它。`
          : "有只青蛙被你躲了太久，今天先解决它。";
      }
      return anchor
        ? `有 ${overdueFrogs} 只青蛙一直没动，从${quoteTitle(anchor.title)}开始。`
        : `有 ${overdueFrogs} 只青蛙一直没动，别再拖，挑最重的先开始。`;
    }
    return anchor
      ? `有逾期的事在等你，先从${quoteTitle(anchor.title)}开始。`
      : "有逾期的事在等你，先处理最关键的一件。";
  }
  if (mode === "care") {
    return anchor
      ? `${quoteTitle(anchor.title)}啃下来了，意志在往上走——先稳住这个节奏。`
      : "今天的青蛙有进展，意志在往上走——先稳住这个节奏。";
  }
  if (summary.planned === 0) return "还没定今天要吃的青蛙，先挑最重要的三件。";
  if (remaining === 0) return "今天计划都完成了，剩下的时间是你的。";
  return `还差 ${remaining} 件，节奏别断。`;
}

export function buildCompanionSnapshot(input: CompanionSnapshotInput): ObserverCompanionSnapshot {
  const mode = resolveCompanionMode(input.summary);
  const anchor = resolveCompanionAnchor(mode, input);
  return {
    stage: input.stage,
    willpowerLevel: input.willpowerLevel,
    mode,
    moodLine: input.moodLine,
    message: buildCompanionMessage(mode, input.summary, anchor),
    messages: input.messages ?? [],
    selfiePath: input.selfiePath,
    overdueFrogs: input.summary.overdueByTier?.frog ?? 0,
    ...(anchor ? { anchorTaskId: anchor.taskId } : {}),
  };
}
