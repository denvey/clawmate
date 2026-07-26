import { describe, expect, it } from "vitest";
import { FOCUS_INTENT_COPY, focusIntent, isFocusTaskMissing } from "./focus-intent";
import type { DesktopTask, FocusSessionState } from "../types";

function focus(overrides: Partial<FocusSessionState> = {}): FocusSessionState {
  return {
    phase: "focus",
    status: "idle",
    remainingSeconds: 1500,
    totalSeconds: 1500,
    elapsedSeconds: 0,
    completedFocusSessions: 0,
    supervisionStatus: "off",
    ...overrides,
  } as FocusSessionState;
}

const task = { id: "task-1", title: "写方案" } as DesktopTask;

describe("focusIntent", () => {
  it("pauses a running session in either phase", () => {
    expect(focusIntent(focus({ status: "running" }), task, false)).toEqual({ kind: "pause" });
    expect(focusIntent(focus({ status: "running", phase: "short_break" }), task, false))
      .toEqual({ kind: "pause" });
  });

  it("resumes a paused session whose task still exists", () => {
    expect(focusIntent(focus({ status: "paused" }), task, false)).toEqual({ kind: "resume" });
  });

  it("resumes a paused break", () => {
    expect(focusIntent(focus({ status: "paused", phase: "long_break" }), task, false))
      .toEqual({ kind: "resume" });
  });

  it("restarts on a fallback task when the paused session's task was removed", () => {
    expect(focusIntent(focus({ status: "paused" }), task, true))
      .toEqual({ kind: "restartAfterTaskRemoved", task });
  });

  it("asks for a task when the paused session's task was removed and nothing remains", () => {
    expect(focusIntent(focus({ status: "paused" }), undefined, true))
      .toEqual({ kind: "addTaskAfterTaskRemoved" });
  });

  it("starts a pending break", () => {
    expect(focusIntent(focus({ phase: "short_break" }), task, false)).toEqual({ kind: "startBreak" });
  });

  it("starts the fallback task from idle", () => {
    expect(focusIntent(focus(), task, false)).toEqual({ kind: "start", task });
  });

  it("asks for a task from idle when there is nothing to start", () => {
    expect(focusIntent(focus(), undefined, false)).toEqual({ kind: "addTask" });
  });

  it("gives every intent copy, and shows an add icon exactly when a task is needed", () => {
    const kinds = Object.keys(FOCUS_INTENT_COPY) as Array<keyof typeof FOCUS_INTENT_COPY>;
    for (const kind of kinds) expect(FOCUS_INTENT_COPY[kind].label).toBeTruthy();
    const addIcons = kinds.filter((kind) => FOCUS_INTENT_COPY[kind].icon === "add");
    expect(addIcons.sort()).toEqual(["addTask", "addTaskAfterTaskRemoved"]);
    expect(FOCUS_INTENT_COPY.pause.icon).toBe("pause");
  });
});

describe("isFocusTaskMissing", () => {
  it("is false during a break, which is never task-bound", () => {
    expect(isFocusTaskMissing(focus({ status: "paused", phase: "short_break", taskId: "gone" }), []))
      .toBe(false);
  });

  it("is false while idle", () => {
    expect(isFocusTaskMissing(focus({ taskId: "gone" }), [])).toBe(false);
  });

  it("is false when the session carries no task", () => {
    expect(isFocusTaskMissing(focus({ status: "paused" }), [])).toBe(false);
  });

  it("is true when the bound task is gone from the list", () => {
    expect(isFocusTaskMissing(focus({ status: "paused", taskId: "gone" }), [task])).toBe(true);
  });

  it("is false when the bound task is still present", () => {
    expect(isFocusTaskMissing(focus({ status: "paused", taskId: task.id }), [task])).toBe(false);
  });
});
