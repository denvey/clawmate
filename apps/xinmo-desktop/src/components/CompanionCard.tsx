import { Flame, Heart, Sparkles } from "lucide-react";
import type { DesktopCompanion } from "../types";

const MODE_LABEL: Record<DesktopCompanion["mode"], string> = {
  push: "盯着你",
  care: "陪着你",
  neutral: "在这儿",
};

/**
 * 心魔角色卡：selfie/立绘 + 意志等级 + 当日心里话 + push/care 双面态。
 * 轻档（常驻卡）与桌宠窗共用此组件；`compact` 用于桌宠窗的精简版。
 */
export function CompanionCard({ companion, compact }: { companion: DesktopCompanion; compact?: boolean }) {
  const ModeIcon = companion.mode === "push" ? Flame : companion.mode === "care" ? Heart : Sparkles;
  return (
    <section
      className={`companion-card mode-${companion.mode} ${compact ? "is-compact" : ""}`}
      data-companion-mode={companion.mode}
      aria-label={`心魔 · ${MODE_LABEL[companion.mode]}`}
    >
      <div className="companion-avatar" aria-hidden="true">
        {companion.selfiePath
          ? <img src={companion.selfiePath} alt="" />
          : <span className="companion-avatar__fallback">心魔</span>}
        <span className={`companion-mode-badge mode-${companion.mode}`}><ModeIcon size={compact ? 11 : 13} /></span>
      </div>
      <div className="companion-body">
        <div className="companion-heading">
          <strong>{companion.willpowerLevel}</strong>
          {!compact && <span className="companion-stage">{companion.stage}</span>}
        </div>
        <p className="companion-message">{companion.message}</p>
        {!compact && <span className="companion-mood">{companion.moodLine}</span>}
      </div>
    </section>
  );
}
