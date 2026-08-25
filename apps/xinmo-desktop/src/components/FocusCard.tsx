import type { ReactNode } from "react";
import { Pause, Play, Plus, Square } from "lucide-react";
import { FOCUS_INTENT_COPY, focusIntent, type FocusIntent } from "../lib/focus-intent";
import { formatTimer, formatTrackedTime } from "../lib/format";
import type { DesktopTask, FocusSessionState } from "../types";

const ICONS = { play: Play, pause: Pause, add: Plus } as const;

export interface FocusCardProps {
  focus: FocusSessionState;
  busy: boolean;
  fallbackTask?: DesktopTask;
  focusTaskMissing: boolean;
  onStartTask: (task: DesktopTask) => void;
  onPause: () => void;
  onResume: () => void;
  onEnd: () => void;
  /** Nothing is startable yet — hand focus back to the quick-add input. */
  onNeedTask: () => void;
  /** During a live focus session, supervision belongs to the same work context. */
  supervisionSlot?: ReactNode;
}

type Handlers = Pick<FocusCardProps, "onStartTask" | "onPause" | "onResume" | "onNeedTask">;

function runIntent(intent: FocusIntent, handlers: Handlers) {
  switch (intent.kind) {
    case "pause":
      return handlers.onPause();
    case "resume":
    case "startBreak":
      return handlers.onResume();
    case "start":
    case "restartAfterTaskRemoved":
      return handlers.onStartTask(intent.task);
    case "addTask":
    case "addTaskAfterTaskRemoved":
      return handlers.onNeedTask();
  }
}

/**
 * The single transport control. Label, icon, and action all come from one
 * `FocusIntent`, so they cannot disagree.
 */
function FocusControl({ intent, busy, handlers, size, accessibleLabel }: {
  intent: FocusIntent;
  busy: boolean;
  handlers: Handlers;
  size: number;
  accessibleLabel?: string;
}) {
  const copy = FOCUS_INTENT_COPY[intent.kind];
  const Icon = ICONS[copy.icon];
  return (
    <button
      className="primary-icon focus-control"
      disabled={busy}
      onClick={() => runIntent(intent, handlers)}
      aria-label={accessibleLabel ?? copy.label}
    >
      <Icon size={size} {...(copy.icon === "add" ? {} : { fill: "currentColor" })} />
    </button>
  );
}

function statusLabel(focus: FocusSessionState, isBreak: boolean) {
  if (isBreak) {
    if (focus.status === "running") return "休息中";
    return focus.status === "paused" ? "休息已暂停" : "准备休息";
  }
  return focus.status === "running" ? "专注中" : focus.status === "paused" ? "专注已暂停" : "准备专注";
}

function controlLabel(intent: FocusIntent, isBreak: boolean) {
  if (intent.kind === "pause") return isBreak ? "暂停休息" : "暂停专注";
  if (intent.kind === "resume") return isBreak ? "继续休息" : "继续专注";
  return FOCUS_INTENT_COPY[intent.kind].label;
}

export function FocusCard(props: FocusCardProps) {
  const { focus, busy, fallbackTask, focusTaskMissing, onEnd, supervisionSlot } = props;
  const handlers: Handlers = props;
  const isBreak = focus.phase !== "focus";
  const intent = focusIntent(focus, fallbackTask, focusTaskMissing);

  // A stopped clock is the largest thing on the screen for no reason, and the
  // tray already carries a live countdown. Collapse to one row until a session
  // actually exists. Break phases stay expanded — they are always in progress.
  if (focus.status === "idle" && !isBreak) {
    return (
      <section className="card focus-card is-idle" aria-labelledby="focus-heading">
        <div className="focus-idle-row">
          <FocusControl intent={intent} busy={busy} handlers={handlers} size={18} />
          <div className="focus-idle-copy">
            <strong id="focus-heading">{fallbackTask?.title ?? "添加一项任务开始"}</strong>
            <span>{focus.completedFocusSessions > 0
              ? `准备专注 · 今日已完成 ${focus.completedFocusSessions} 个番茄`
              : "准备专注"}</span>
          </div>
        </div>
      </section>
    );
  }

  const sessionProgress = focus.totalSeconds > 0
    ? Math.round((1 - focus.remainingSeconds / focus.totalSeconds) * 100)
    : 0;

  return (
    <section className={`card focus-card status-${focus.status} ${isBreak ? "is-break" : ""}`} aria-labelledby="focus-heading">
      <div className="focus-status">
        <span id="focus-heading">{statusLabel(focus, isBreak)}</span>
        <i aria-hidden="true" />
        <span className={`phase phase-${focus.phase}`}>{isBreak ? (focus.phase === "long_break" ? "长休息" : "短休息") : "专注"}</span>
      </div>
      <div className="timer-line">
        <div className="focus-timer">
          <time>{formatTimer(focus.remainingSeconds)}</time>
          <span className="focus-timer__progress" aria-hidden="true">
            <i style={{ width: `${sessionProgress}%` }} />
          </span>
        </div>
        <FocusControl
          intent={intent}
          busy={busy}
          handlers={handlers}
          size={18}
          accessibleLabel={controlLabel(intent, isBreak)}
        />
      </div>
      <div className="focus-task">
        <strong>{isBreak
          ? "离开屏幕，活动一下"
          : focus.taskTitle ?? "原专注任务已移除"}</strong>
        <span>{isBreak
          ? focus.status === "idle"
            ? "准备好后开始休息"
            : `本轮已休息 ${formatTrackedTime(focus.totalSeconds - focus.remainingSeconds)}`
          : focusTaskMissing
            ? "原任务已从任务列表移除，可结束本轮或开始下一项"
            : `本轮已专注 ${formatTrackedTime(focus.elapsedSeconds)}`}</span>
      </div>
      {supervisionSlot}
      <div className="focus-actions">
        <button className="focus-end-action" onClick={onEnd} disabled={busy}>
          <Square size={13} fill="currentColor" />
          <span>{isBreak ? "跳过休息" : "结束本轮"}</span>
        </button>
      </div>
    </section>
  );
}
