// @vitest-environment jsdom

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { directionToSpriteFrame, PetSprite, pointerToLookDirection } from "./PetSprite";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("PetSprite", () => {
  it("maps the sixteen clockwise look directions onto rows 9 and 10", () => {
    expect(directionToSpriteFrame(0)).toEqual({ row: 9, column: 0 });
    expect(directionToSpriteFrame(90)).toEqual({ row: 9, column: 4 });
    expect(directionToSpriteFrame(180)).toEqual({ row: 10, column: 0 });
    expect(directionToSpriteFrame(270)).toEqual({ row: 10, column: 4 });
    expect(directionToSpriteFrame(337.5)).toEqual({ row: 10, column: 7 });
  });

  it("uses viewer coordinates when deriving look direction", () => {
    const bounds = { left: 0, top: 0, width: 100, height: 100 };
    expect(pointerToLookDirection(50, 0, bounds)).toBeCloseTo(0);
    expect(pointerToLookDirection(100, 50, bounds)).toBeCloseTo(90);
    expect(pointerToLookDirection(50, 100, bounds)).toBeCloseTo(180);
    expect(pointerToLookDirection(0, 50, bounds)).toBeCloseTo(270);
    expect(pointerToLookDirection(50, 50, bounds)).toBeUndefined();
  });

  it("advances through the configured animation frames", () => {
    vi.useFakeTimers();
    const { container } = render(
      <PetSprite sheetSrc="/pet.webp" animation="waving" label="挥手" />,
    );
    const sprite = container.querySelector(".pet-sprite");
    expect(sprite?.getAttribute("data-frame")).toBe("3:0");

    act(() => vi.advanceTimersByTime(190));
    expect(sprite?.getAttribute("data-frame")).toBe("3:1");
  });
});
