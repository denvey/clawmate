import { useState } from "react";
import { CompanionCard } from "./CompanionCard";
import { CompanionPet, type PetDialogMessage } from "./PetWindow";
import { COMPANION_FIXTURES } from "../mock/companion-fixtures";
import type { CompanionMode } from "../types";

const MODES: CompanionMode[] = ["push", "care", "neutral"];
const NOTIFICATION_PREVIEW: PetDialogMessage[] = [
  {
    id: "draft-daily-briefing",
    source: "pomodoro",
    label: "心魔来信",
    text: "晚上啦，我这会儿元气还挺满的，像刚把电量充到 90%。你现在是在收尾，还是准备换个轻松点的状态？",
    dismissible: true,
  },
  {
    id: "draft-code-audit",
    source: "supervision",
    label: "心魔来信",
    text: "傍晚啦，我这会儿状态还挺亮的，像刚把一小段代码跑通那种清爽感～你现在是在继续推进吗？",
    dismissible: true,
  },
  {
    id: "draft-evening-review",
    source: "break",
    label: "心魔来信",
    text: "傍晚了，我这会儿是认真但不紧绷的状态，像把桌面收干净准备继续写下去。",
    dismissible: true,
  },
];

/**
 * 阶段0 静态草稿画廊（纯前端 mock，不接真实数据）。
 * 通过 ?draft=1 进入，用于对比两个视觉基调 × 两档角色露面 + 桌宠窗，供选型。
 */
export function DraftGallery() {
  const [notificationPreview, setNotificationPreview] = useState(NOTIFICATION_PREVIEW);

  return (
    <div className="draft-gallery">
      <h1>心魔角色露面 · 静态草稿对比</h1>
      <p>两个视觉基调（A 克制原生 + 角色点睛 / B 双面明暗主题）× 两档露面（轻档常驻卡 / 重档 Today 中心）+ 桌宠窗。选定后进入阶段4 落地。</p>

      <div className="draft-grid">
        {/* 基调 A：克制原生，角色卡是唯一暖色焦点 */}
        <div className="draft-cell">
          <h2>基调 A · 轻档常驻卡</h2>
          <small>沿用现有石墨青，角色卡挂在四 tab 之上，push 态转石墨红</small>
          {MODES.map((mode) => <CompanionCard key={mode} companion={COMPANION_FIXTURES[mode]} />)}
        </div>

        <div className="draft-cell">
          <h2>基调 A · 重档 Today 中心</h2>
          <small>角色卡放大占主视觉，任务是「心魔邀你做的事」</small>
          <div style={{ display: "grid", gap: "8px" }}>
            <CompanionCard companion={COMPANION_FIXTURES.push} />
            <div style={{ padding: "8px 12px", border: "0.5px solid var(--line)", borderRadius: "12px", background: "var(--surface)" }}>
              <strong style={{ fontSize: "13px" }}>🐸 今天的 3 只青蛙</strong>
              <div style={{ color: "var(--faint)", fontSize: "11px", marginTop: "4px" }}>写发布流程 · 修同步冲突 ✓ · 补测试</div>
            </div>
          </div>
        </div>

        {/* 基调 B：双面明暗主题，整窗氛围随 mode 切换 */}
        {MODES.map((mode) => (
          <div className="draft-cell" key={`toneB-${mode}`}>
            <h2>基调 B · {mode === "push" ? "push 施压" : mode === "care" ? "care 关怀" : "neutral 中性"}</h2>
            <small>整窗氛围随 mode 切换：push 冷峻暗红 / care 温柔暖青</small>
            <div className={`draft-toned tone-b mode-${mode}`}>
              <CompanionCard companion={COMPANION_FIXTURES[mode]} />
            </div>
          </div>
        ))}

        {/* 桌宠悬浮窗草稿 */}
        <div className="draft-cell">
          <h2>桌宠悬浮窗（可选）</h2>
          <small>透明置顶小窗，人物或圆形状态 icon 常驻，悬停时显示短气泡</small>
          <div className="draft-pet">
            <CompanionPet companion={COMPANION_FIXTURES.push} />
          </div>
          <div className="draft-pet">
            <CompanionPet companion={COMPANION_FIXTURES.care} />
          </div>
          <small>监督通知 · 走近后切换高清半身提醒动作</small>
          <div className="draft-pet is-notification-preview">
            <CompanionPet
              companion={COMPANION_FIXTURES.push}
              dialogMessages={notificationPreview}
              onDismissDialogMessage={(message) => {
                setNotificationPreview((current) => current.filter((candidate) => candidate.id !== message.id));
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
