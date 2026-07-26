import { describe, expect, it } from "vitest";
import { homeState, showsSupervisionResult } from "./home-state";
import type { FocusSessionState } from "../types";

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

describe("homeState", () => {
  it("plans while idle in the focus phase", () => {
    expect(homeState(focus())).toBe("planning");
  });

  it("focuses while a session is running or paused", () => {
    expect(homeState(focus({ status: "running" }))).toBe("focusing");
    expect(homeState(focus({ status: "paused" }))).toBe("focusing");
  });

  it("treats every break phase as a break, including one not yet started", () => {
    expect(homeState(focus({ phase: "short_break" }))).toBe("break");
    expect(homeState(focus({ phase: "long_break", status: "running" }))).toBe("break");
  });
});

describe("showsSupervisionResult", () => {
  it("shows a result only while focusing, since breaks and pauses are never captured", () => {
    expect(showsSupervisionResult("focusing")).toBe(true);
    expect(showsSupervisionResult("planning")).toBe(false);
    expect(showsSupervisionResult("break")).toBe(false);
  });
});
