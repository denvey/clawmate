import { describe, expect, it } from "vitest";
import { EXECUTION_WINDOW_PREFERRED_SIZE, executionWindowSize } from "./window-layout";

describe("execution window layout", () => {
  it("uses the full-board size when the display has enough room", () => {
    expect(executionWindowSize(2880, 1800, 2)).toEqual(EXECUTION_WINDOW_PREFERRED_SIZE);
  });

  it("keeps the window inside a smaller display work area", () => {
    expect(executionWindowSize(1280, 800, 1)).toEqual({ width: 1232, height: 752 });
  });
});
