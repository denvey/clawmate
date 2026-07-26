import type { DesktopTask, FocusSessionState } from "../types";

/**
 * What the focus control will do when pressed. The control renders label, icon,
 * and handler from this one value, so the button can no longer say one thing
 * and do another — the previous implementation evaluated the same conditions
 * separately for the icon, the `aria-label`, and the click handler.
 */
export type FocusIntent =
  | { kind: "pause" }
  | { kind: "resume" }
  | { kind: "startBreak" }
  | { kind: "start"; task: DesktopTask }
  | { kind: "restartAfterTaskRemoved"; task: DesktopTask }
  | { kind: "addTask" }
  | { kind: "addTaskAfterTaskRemoved" };

/**
 * Whether the session is attached to a task that no longer exists — a task
 * deleted while its focus session was paused. Breaks are never task-bound.
 */
export function isFocusTaskMissing(focus: FocusSessionState, tasks: DesktopTask[]): boolean {
  if (focus.phase !== "focus") return false;
  if (focus.status === "idle") return false;
  if (!focus.taskId) return false;
  return !tasks.some((task) => task.id === focus.taskId);
}

export function focusIntent(
  focus: FocusSessionState,
  fallbackTask: DesktopTask | undefined,
  focusTaskMissing: boolean,
): FocusIntent {
  if (focus.status === "running") return { kind: "pause" };
  if (focus.status === "paused") {
    if (focusTaskMissing) {
      return fallbackTask
        ? { kind: "restartAfterTaskRemoved", task: fallbackTask }
        : { kind: "addTaskAfterTaskRemoved" };
    }
    return { kind: "resume" };
  }
  // Idle. A break waiting to start resumes into the break phase; a focus phase
  // needs a task before it can start at all.
  if (focus.phase !== "focus") return { kind: "startBreak" };
  return fallbackTask ? { kind: "start", task: fallbackTask } : { kind: "addTask" };
}

export interface FocusIntentCopy {
  label: string;
  /** `play` and `pause` are transport controls; `add` means "no task yet". */
  icon: "play" | "pause" | "add";
}

export const FOCUS_INTENT_COPY: Record<FocusIntent["kind"], FocusIntentCopy> = {
  pause: { label: "暂停", icon: "pause" },
  resume: { label: "继续", icon: "play" },
  startBreak: { label: "开始休息", icon: "play" },
  start: { label: "开始推荐任务", icon: "play" },
  restartAfterTaskRemoved: { label: "原任务已移除，开始推荐任务", icon: "play" },
  addTask: { label: "添加任务", icon: "add" },
  // Previously rendered a play icon while the press only focused the task input.
  addTaskAfterTaskRemoved: { label: "原任务已移除，添加任务", icon: "add" },
};
