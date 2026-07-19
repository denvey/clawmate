// @vitest-environment jsdom

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { notificationFrameToCell, PET_NOTIFICATION_START_DELAY_MS, PetNotificationSprite } from "./PetNotificationSprite";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("PetNotificationSprite", () => {
  it("maps the four frames onto a two-by-two sheet", () => {
    expect(notificationFrameToCell(0)).toEqual({ row: 0, column: 0 });
    expect(notificationFrameToCell(1)).toEqual({ row: 0, column: 1 });
    expect(notificationFrameToCell(2)).toEqual({ row: 1, column: 0 });
    expect(notificationFrameToCell(3)).toEqual({ row: 1, column: 1 });
  });

  it("plays a fallback reminder once and holds its returned pose", () => {
    vi.useFakeTimers();
    const { container } = render(
      <PetNotificationSprite action="remind" sheetSrc="/remind.webp" />,
    );
    const sprite = container.querySelector(".pet-notification-closeup");
    expect(sprite?.getAttribute("data-frame")).toBe("0:0");

    act(() => vi.advanceTimersByTime(PET_NOTIFICATION_START_DELAY_MS + 180 * 5));
    expect(sprite?.getAttribute("data-frame")).toBe("1:1");

    act(() => vi.advanceTimersByTime(180 * 11));
    expect(sprite?.getAttribute("data-frame")).toBe("0:0");

    act(() => vi.advanceTimersByTime(180 * 3));
    expect(sprite?.getAttribute("data-frame")).toBe("0:0");
  });

  it("plays the wave as a multi-step return sequence", () => {
    vi.useFakeTimers();
    const { container } = render(
      <PetNotificationSprite action="wave" sheetSrc="/wave.webp" />,
    );
    const sprite = container.querySelector(".pet-notification-closeup");

    act(() => vi.advanceTimersByTime(PET_NOTIFICATION_START_DELAY_MS + 150 * 3));
    expect(sprite?.getAttribute("data-frame")).toBe("1:1");

    act(() => vi.advanceTimersByTime(150 * 3));
    expect(sprite?.getAttribute("data-frame")).toBe("0:0");
  });

  it("plays the generated attention motion at 24fps without layered sprite flashes", () => {
    const { container } = render(
      <PetNotificationSprite
        action="attention"
        sheetSrc="/attention.webp"
        motionSrc="/attention-24fps.webp"
        posterSrc="/attention-poster.webp"
      />,
    );
    const sprite = container.querySelector(".pet-notification-closeup");
    const motion = container.querySelector(".pet-notification-motion") as HTMLImageElement;
    expect(sprite?.getAttribute("data-renderer")).toBe("motion");
    expect(sprite?.getAttribute("data-frame-rate")).toBe("24");
    expect(motion.src).toContain("/attention-24fps.webp");
    expect(container.querySelectorAll(".pet-notification-frame")).toHaveLength(0);
  });

  it("crossfades from the one-shot gesture into the seamless idle loop", () => {
    vi.useFakeTimers();
    const { container } = render(
      <PetNotificationSprite
        action="remind"
        sheetSrc="/remind.webp"
        motionSrc="/remind-24fps.webp"
        posterSrc="/remind-poster.webp"
        idleSrc="/idle-24fps.webp"
        entryDurationMs={1_000}
      />,
    );
    const sprite = container.querySelector(".pet-notification-closeup");
    expect(sprite?.getAttribute("data-motion-stage")).toBe("entry");

    act(() => vi.advanceTimersByTime(1_000));
    expect(sprite?.getAttribute("data-motion-stage")).toBe("idle");
    expect(container.querySelector(".pet-notification-motion.is-entering")?.getAttribute("src")).toContain("/idle-24fps.webp");
    expect(container.querySelector(".pet-notification-motion.is-leaving")?.getAttribute("src")).toContain("/remind-24fps.webp");

    act(() => vi.advanceTimersByTime(240));
    expect(container.querySelector(".pet-notification-motion.is-leaving")).toBeNull();
  });

  it("falls back to the single-layer sprite player if the motion asset fails", () => {
    const { container } = render(
      <PetNotificationSprite
        action="attention"
        sheetSrc="/attention.webp"
        motionSrc="/attention-24fps.webp"
        posterSrc="/attention-poster.webp"
      />,
    );
    fireEvent.error(container.querySelector(".pet-notification-motion") as HTMLImageElement);
    expect(container.querySelector(".pet-notification-closeup")?.getAttribute("data-renderer")).toBe("sheet");
    expect(container.querySelectorAll(".pet-notification-frame")).toHaveLength(1);
  });

  it("holds a meaningful static frame when reduced motion is requested", () => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const { container } = render(
      <PetNotificationSprite action="encourage" sheetSrc="/encourage.webp" />,
    );
    const sprite = container.querySelector(".pet-notification-closeup");
    expect(sprite?.getAttribute("data-frame")).toBe("1:1");

    act(() => vi.advanceTimersByTime(PET_NOTIFICATION_START_DELAY_MS + 2_000));
    expect(sprite?.getAttribute("data-frame")).toBe("1:1");
  });

  it("uses the static poster instead of the 24fps asset for reduced motion", () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const { container } = render(
      <PetNotificationSprite
        action="attention"
        sheetSrc="/attention.webp"
        motionSrc="/attention-24fps.webp"
        posterSrc="/attention-poster.webp"
      />,
    );
    const motion = container.querySelector(".pet-notification-motion") as HTMLImageElement;
    expect(motion.src).toContain("/attention-poster.webp");
    expect(container.querySelector(".pet-notification-closeup")?.getAttribute("data-frame-rate")).toBeNull();
  });
});
