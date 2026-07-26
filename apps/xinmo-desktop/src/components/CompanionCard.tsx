import { Flame, Heart, Sparkles } from "lucide-react";
import type { DesktopCompanion } from "../types";

const MODE_LABEL: Record<DesktopCompanion["mode"], string> = {
  push: "盯着你",
  care: "陪着你",
  neutral: "在这儿",
};

/** 角色这句话指向的任务，由调用方解析后传入；解析不到就不传。 */
export interface CompanionAnchor {
  title: string;
  onOpen: () => void;
}

/**
 * 心魔角色卡：selfie/立绘 + 意志等级 + 当日心里话 + push/care 双面态。
 * 轻档（常驻卡）与桌宠窗共用此组件；`compact` 用于桌宠窗的精简版。
 *
 * 有 anchor 时整张卡可点，直接打开角色点名的那条任务——否则角色说「先解决它」
 * 却指不出是哪只，卡片就只是一条可以忽略的横幅。
 */
export function CompanionCard({ companion, compact, anchor }: {
  companion: DesktopCompanion;
  compact?: boolean;
  anchor?: CompanionAnchor;
}) {
  const ModeIcon = companion.mode === "push" ? Flame : companion.mode === "care" ? Heart : Sparkles;
  return (
    <section
      className={`companion-card mode-${companion.mode} ${compact ? "is-compact" : ""} ${anchor ? "has-anchor" : ""}`}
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
      {/* Stretched link: a real button covering the card, so the whole surface is
          clickable without nesting flow content inside a <button>. */}
      {anchor && (
        <button
          type="button"
          className="companion-anchor"
          onClick={anchor.onOpen}
          aria-label={`打开 ${anchor.title}`}
        />
      )}
    </section>
  );
}
