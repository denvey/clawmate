import { Clock3 } from "lucide-react";
import { formatElapsed } from "../lib/format";
import type { DesktopTimeEntry, FocusSessionState } from "../types";

export function isDuplicateLegacyTimer(entry: DesktopTimeEntry | undefined, focus: FocusSessionState): boolean {
  return Boolean(entry?.taskId && focus.taskId && entry.taskId === focus.taskId && focus.phase === "focus");
}

export function LegacyTimeEntryBanner({ entry, focus, busy, onContinue, onConvert, onEnd }: {
  entry: DesktopTimeEntry;
  focus: FocusSessionState;
  busy: boolean;
  onContinue: () => void;
  onConvert: () => void;
  onEnd: () => void;
}) {
  const hasPausedFocus = focus.phase === "focus" && focus.status === "paused";
  const hasCurrentFocus = focus.phase === "focus" && focus.status !== "idle";
  return (
    <section className="legacy-banner" aria-label="独立计时仍在运行">
      <Clock3 size={18} />
      <div>
        <strong>{hasCurrentFocus ? "另一项任务仍在计时" : "发现一条旧计时未结束"}</strong>
        <span>
          “{entry.description}”已记录 {formatElapsed(entry.elapsedSeconds)}
          {hasPausedFocus ? "；继续当前专注前需要先处理" : ""}
        </span>
      </div>
      <div className="legacy-actions">
        {hasPausedFocus
          ? <button className="text-button" onClick={onContinue} disabled={busy}>保存旧计时并继续</button>
          : !hasCurrentFocus && <button className="text-button" onClick={onConvert} disabled={busy}>转为专注</button>}
        <button className="text-button is-secondary" onClick={onEnd} disabled={busy}>{hasCurrentFocus ? "仅结束旧计时" : "保存并结束"}</button>
      </div>
    </section>
  );
}
