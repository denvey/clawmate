import type { FocusSessionState } from "../types";

/**
 * Which situation the user is in. Today renders one layout per state instead of
 * stacking every module unconditionally, so the first screen belongs to
 * whatever currently matters.
 */
export type HomeState = "planning" | "focusing" | "break";

export function homeState(focus: FocusSessionState): HomeState {
  if (focus.phase !== "focus") return "break";
  return focus.status === "idle" ? "planning" : "focusing";
}

/**
 * Supervision only ever runs inside an active focus session: breaks and pauses
 * are never captured. Outside one it is configuration, not status, so Today
 * shows the settings strip without a result block.
 */
export function showsSupervisionResult(state: HomeState): boolean {
  return state === "focusing";
}
