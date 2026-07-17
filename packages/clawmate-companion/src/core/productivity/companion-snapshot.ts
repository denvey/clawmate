import type { DailyCompletionSummary } from "./types";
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
 * 桌面常驻角色卡的一句心里话（确定性模板）。插件无法调 LLM，真实语气发生在对话里；
 * 这里给桌面一个稳定、随状态变化的陪伴短句，绝不播报原始数值。
 */
export function buildCompanionMessage(
  mode: ObserverCompanionMode,
  summary: DailyCompletionSummary,
): string {
  const overdueFrogs = summary.overdueByTier?.frog ?? 0;
  const remaining = Math.max(0, summary.planned - summary.completed);
  if (mode === "push") {
    if (overdueFrogs > 0) {
      return overdueFrogs === 1
        ? "有只青蛙被你躲了太久，今天先解决它。"
        : `有 ${overdueFrogs} 只青蛙一直没动，别再拖，挑最重的先开始。`;
    }
    return "有逾期的事在等你，先处理最关键的一件。";
  }
  if (mode === "care") {
    return "今天的青蛙有进展，意志在往上走——先稳住这个节奏。";
  }
  if (summary.planned === 0) return "还没定今天要吃的青蛙，先挑最重要的三件。";
  if (remaining === 0) return "今天计划都完成了，剩下的时间是你的。";
  return `还差 ${remaining} 件，节奏别断。`;
}

export function buildCompanionSnapshot(input: CompanionSnapshotInput): ObserverCompanionSnapshot {
  const mode = resolveCompanionMode(input.summary);
  return {
    stage: input.stage,
    willpowerLevel: input.willpowerLevel,
    mode,
    moodLine: input.moodLine,
    message: buildCompanionMessage(mode, input.summary),
    messages: input.messages ?? [],
    selfiePath: input.selfiePath,
    overdueFrogs: input.summary.overdueByTier?.frog ?? 0,
  };
}
