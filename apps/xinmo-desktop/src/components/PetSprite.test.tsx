// @vitest-environment jsdom

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CODEX_PET_ANIMATIONS, directionToSpriteFrame, PetSprite, pointerToLookDirection } from "./PetSprite";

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

  it("uses a slow idle cycle with a long neutral hold", () => {
    vi.useFakeTimers();
    const { container } = render(
      <PetSprite sheetSrc="/pet.webp" animation="idle" label="待机" />,
    );
    const sprite = container.querySelector(".pet-sprite");
    expect(sprite?.getAttribute("data-frame")).toBe("0:6");

    act(() => vi.advanceTimersByTime(2_160));
    expect(sprite?.getAttribute("data-frame")).toBe("0:0");
  });

  it.each(["waving", "jumping", "failed", "waiting", "running", "review"] as const)("plays the %s action once and holds its final pose", (animation) => {
    vi.useFakeTimers();
    const definition = CODEX_PET_ANIMATIONS[animation];
    const { container } = render(
      <PetSprite sheetSrc="/pet.webp" animation={animation} label="番茄状态" />,
    );
    const sprite = container.querySelector(".pet-sprite");

    act(() => vi.advanceTimersByTime(definition.frameDurationMs * (definition.frames.length - 1)));
    expect(sprite?.getAttribute("data-frame")).toBe(
      `${definition.row}:${definition.frames.at(-1)}`,
    );

    act(() => vi.advanceTimersByTime(definition.frameDurationMs * definition.frames.length * 2));
    expect(sprite?.getAttribute("data-frame")).toBe(
      `${definition.row}:${definition.frames.at(-1)}`,
    );
  });

  it("does not replay a completed paused-state action after looking toward the pointer", () => {
    vi.useFakeTimers();
    const definition = CODEX_PET_ANIMATIONS.waiting;
    const { container, rerender } = render(
      <PetSprite sheetSrc="/pet.webp" animation="waiting" label="暂停" />,
    );
    const sprite = container.querySelector(".pet-sprite");

    act(() => vi.advanceTimersByTime(definition.frameDurationMs * (definition.frames.length - 1)));
    const finalFrame = `${definition.row}:${definition.frames.at(-1)}`;
    expect(sprite?.getAttribute("data-frame")).toBe(finalFrame);

    rerender(<PetSprite sheetSrc="/pet.webp" animation="waiting" lookDirection={90} label="暂停" />);
    expect(sprite?.getAttribute("data-animation")).toBe("look");

    rerender(<PetSprite sheetSrc="/pet.webp" animation="waiting" label="暂停" />);
    act(() => vi.advanceTimersByTime(definition.frameDurationMs * definition.frames.length * 2));
    expect(sprite?.getAttribute("data-frame")).toBe(finalFrame);
  });

  it("mirrors one clean running cycle instead of using the artifacted left row", () => {
    vi.useFakeTimers();
    const { container } = render(
      <PetSprite sheetSrc="/pet.webp" animation="running-left" label="向左跑" />,
    );
    const sprite = container.querySelector(".pet-sprite");

    expect(CODEX_PET_ANIMATIONS["running-left"].frames).toEqual([0, 1, 2, 3, 4, 3, 2, 1]);
    expect(sprite?.classList.contains("is-mirrored")).toBe(true);
    expect(sprite?.getAttribute("data-frame")).toBe("1:0");

    act(() => vi.advanceTimersByTime(110));
    expect(sprite?.getAttribute("data-frame")).toBe("1:1");

    act(() => vi.advanceTimersByTime(330));
    expect(sprite?.getAttribute("data-frame")).toBe("1:4");

    act(() => vi.advanceTimersByTime(110));
    expect(sprite?.getAttribute("data-frame")).toBe("1:3");
  });
});
