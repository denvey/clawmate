// @vitest-environment jsdom

import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COMPANION_FIXTURES } from "../mock/companion-fixtures";
import type { FocusSessionState } from "../types";
import { appendPetDialogMessage, bottomAnchoredWindowY, CompanionPet, companionAnimation, dragAnimationForHorizontalDelta, dragAnimationForWindowMove, dragMoveEventBelongsToGesture, notificationActionForMessage, PET_NOTIFICATION_EXIT_DURATION_MS, petWindowSizeForMode, pomodoroCompletionCue, rightAnchoredWindowX, type PetDialogMessage } from "./PetWindow";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("CompanionPet", () => {
  it("uses the Codex-compatible sprite instead of a compact rectangular companion card", () => {
    const { container } = render(<CompanionPet companion={COMPANION_FIXTURES.push} />);

    expect(screen.getByLabelText(/心魔 · 盯着你/)).toBeTruthy();
    expect(container.querySelector(".pet-sprite")).toBeTruthy();
    expect(container.querySelector(".pet-presence.has-notification")).toBeNull();
    expect(container.querySelector(".pet-status")).toBeNull();
    expect(container.querySelector(".companion-card")).toBeNull();
  });

  it("tracks the pointer even while the companion is waiting", () => {
    const { container } = render(<CompanionPet companion={COMPANION_FIXTURES.push} />);
    const presence = container.querySelector(".pet-presence") as HTMLElement;
    Object.defineProperty(presence, "getBoundingClientRect", {
      value: () => ({ left: 0, top: 0, width: 220, height: 220 }),
    });

    fireEvent.mouseMove(presence, { clientX: 170, clientY: 110 });

    expect(container.querySelector(".pet-sprite")?.getAttribute("data-animation")).toBe("look");
    expect(container.querySelector(".pet-sprite")?.getAttribute("data-frame")).toBe("9:4");

    fireEvent.mouseOut(window, { relatedTarget: null });
    expect(container.querySelector(".pet-sprite")?.getAttribute("data-animation")).toBe("idle");
    expect(container.querySelector(".pet-sprite")?.getAttribute("data-frame")).toBe("0:6");
  });

  it("falls back to a complete portrait when the sprite is unavailable", () => {
    const companion = { ...COMPANION_FIXTURES.care, selfiePath: "data:image/png;base64,portrait" };
    const { container } = render(<CompanionPet companion={companion} spriteSheetSrc="" />);

    expect(container.querySelector(".pet-portrait")).toBeTruthy();
    expect(container.querySelector(".pet-glyph")).toBeNull();
  });

  it("expands and collapses the conversation from the compact message counter", () => {
    render(<CompanionPet companion={COMPANION_FIXTURES.neutral} />);

    fireEvent.click(screen.getByRole("button", { name: "展开桌宠对话，1 条消息" }));
    expect(screen.getByRole("button", { name: "收起桌宠对话" })).toBeTruthy();
    expect(screen.getByText(COMPANION_FIXTURES.neutral.message)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "收起桌宠对话" }));
    expect(screen.getByRole("button", { name: "展开桌宠对话，1 条消息" })).toBeTruthy();
  });

  it("auto-expands event messages and advances to the status line when dismissed", () => {
    vi.useFakeTimers();
    const status: PetDialogMessage = {
      id: "status",
      source: "status",
      label: "伙伴",
      text: "还差 2 件，节奏别断。",
      dismissible: false,
    };
    const event: PetDialogMessage = {
      id: "focus-finished",
      source: "pomodoro",
      label: "专注完成",
      text: "做得很好，这一轮专注稳稳完成了。先放松一下吧。",
      dismissible: true,
    };
    function QueueHarness() {
      const [messages, setMessages] = useState([event, status]);
      return (
        <CompanionPet
          companion={COMPANION_FIXTURES.neutral}
          dialogMessages={messages}
          onDismissDialogMessage={(message) => setMessages((current) => current.filter((item) => item.id !== message.id))}
        />
      );
    }

    const { container } = render(<QueueHarness />);
    expect(screen.getByRole("button", { name: "查看下一条桌宠消息" })).toBeTruthy();
    expect(screen.getByText("做得很好，这一轮专注稳稳完成了。先放松一下吧。")).toBeTruthy();
    expect(container.querySelector(".pet-figure-motion.is-approaching")?.getAttribute("data-notification-message-id")).toBe("focus-finished");
    expect(container.querySelector(".pet-notification-closeup.action-encourage .pet-notification-sheet")?.getAttribute("src")).toContain("encourage.webp");

    fireEvent.click(screen.getByRole("button", { name: "查看下一条桌宠消息" }));
    expect(container.querySelector(".pet-presence.is-exiting-notification")).toBeTruthy();
    expect(container.querySelector(".pet-notification-motion")?.getAttribute("src")).toContain("exit-live-24fps.webp");
    act(() => vi.advanceTimersByTime(PET_NOTIFICATION_EXIT_DURATION_MS));
    expect(screen.getByRole("button", { name: "收起桌宠对话" })).toBeTruthy();
    expect(screen.getByText("还差 2 件，节奏别断。")).toBeTruthy();
    expect(container.querySelector(".pet-figure-motion.is-approaching")).toBeNull();
  });

  it("replays the approach motion for every queued notification", () => {
    vi.useFakeTimers();
    const first: PetDialogMessage = {
      id: "notification-1",
      source: "pomodoro",
      label: "专注完成",
      text: "第一条通知",
      dismissible: true,
    };
    const second: PetDialogMessage = {
      id: "notification-2",
      source: "supervision",
      label: "监督提醒",
      text: "第二条通知",
      dismissible: true,
    };
    function QueueHarness() {
      const [messages, setMessages] = useState([first, second]);
      return (
        <CompanionPet
          companion={COMPANION_FIXTURES.neutral}
          dialogMessages={messages}
          onDismissDialogMessage={(message) => setMessages((current) => current.filter((item) => item.id !== message.id))}
        />
      );
    }

    const { container } = render(<QueueHarness />);
    const firstMotion = container.querySelector(".pet-figure-motion.is-approaching");
    expect(firstMotion?.getAttribute("data-notification-message-id")).toBe("notification-1");

    fireEvent.click(screen.getByRole("button", { name: "查看下一条桌宠消息" }));
    act(() => vi.advanceTimersByTime(PET_NOTIFICATION_EXIT_DURATION_MS));
    const secondMotion = container.querySelector(".pet-figure-motion.is-approaching");
    expect(secondMotion?.getAttribute("data-notification-message-id")).toBe("notification-2");
    expect(secondMotion?.getAttribute("data-closeup-action")).toBe("remind");
    expect(secondMotion).not.toBe(firstMotion);
  });

  it("dismisses immediately without an exit animation when reduced motion is requested", () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const event: PetDialogMessage = {
      id: "reduced-motion-notification",
      source: "break",
      label: "休息提醒",
      text: "起来活动一下。",
      dismissible: true,
    };
    function ReducedMotionHarness() {
      const [messages, setMessages] = useState([event]);
      return (
        <CompanionPet
          companion={COMPANION_FIXTURES.neutral}
          dialogMessages={messages}
          onDismissDialogMessage={() => setMessages([])}
        />
      );
    }

    const { container } = render(<ReducedMotionHarness />);
    fireEvent.click(screen.getByRole("button", { name: "查看下一条桌宠消息" }));

    expect(container.querySelector(".pet-presence.is-exiting-notification")).toBeNull();
    expect(screen.queryByText("起来活动一下。")).toBeNull();
  });

  it("maps notification sources onto restrained close-up actions", () => {
    const message = (source: PetDialogMessage["source"], dismissible = true): PetDialogMessage => ({
      id: source,
      source,
      label: source,
      text: source,
      dismissible,
    });

    expect(notificationActionForMessage(message("supervision"))).toBe("remind");
    expect(notificationActionForMessage(message("pomodoro"))).toBe("encourage");
    expect(notificationActionForMessage(message("break"))).toBe("wave");
    expect(notificationActionForMessage(message("random"))).toBe("attention");
    expect(notificationActionForMessage(message("status", false))).toBeUndefined();
  });

  it("maps focus and break completion onto different half-body cues", () => {
    expect(pomodoroCompletionCue("focus")).toEqual({
      source: "pomodoro",
      label: "专注完成",
      text: "做得很好，这一轮专注稳稳完成了。先放松一下吧。",
      animation: "jumping",
    });
    expect(pomodoroCompletionCue("short_break")).toEqual({
      source: "break",
      label: "休息完成",
      text: "休息好了，状态收回来。开始下一轮专注吧。",
      animation: "waving",
    });
    expect(pomodoroCompletionCue("long_break")).toEqual(pomodoroCompletionCue("short_break"));
  });

  it("renders break completion with the half-body return motion", () => {
    const message: PetDialogMessage = {
      id: "break-finished",
      source: "break",
      label: "休息完成",
      text: "休息好了，状态收回来。开始下一轮专注吧。",
      dismissible: true,
    };
    const { container } = render(
      <CompanionPet companion={COMPANION_FIXTURES.neutral} dialogMessages={[message]} />,
    );

    expect(screen.getByText("休息好了，状态收回来。开始下一轮专注吧。")).toBeTruthy();
    expect(container.querySelector(".pet-figure-motion.is-approaching")?.getAttribute("data-closeup-action")).toBe("wave");
    expect(container.querySelector(".pet-notification-motion")?.getAttribute("src")).toContain("break-live-24fps.webp");
  });

  it("uses the close-up attention effect for a random companion greeting", () => {
    const greeting: PetDialogMessage = {
      id: "random-greeting",
      source: "random",
      label: "随机问候",
      text: "今天进展得怎么样？",
      dismissible: true,
    };
    const { container } = render(
      <CompanionPet companion={COMPANION_FIXTURES.neutral} dialogMessages={[greeting]} />,
    );

    expect(screen.getByText("今天进展得怎么样？")).toBeTruthy();
    expect(container.querySelector(".pet-presence.has-notification")).toBeTruthy();
    expect(container.querySelector(".pet-figure-motion.is-approaching.has-live-motion")?.getAttribute("data-closeup-action")).toBe("attention");
    expect(container.querySelector(".pet-notification-closeup.action-attention")?.getAttribute("data-frame-rate")).toBe("24");
    expect(container.querySelector(".pet-notification-motion")?.getAttribute("src")).toContain("attention-live-24fps.webp");
  });

  it("keeps the sprite visible when a notification close-up fails to load", () => {
    const event: PetDialogMessage = {
      id: "broken-closeup",
      source: "supervision",
      label: "监督提醒",
      text: "先回到当前任务吧。",
      dismissible: true,
    };
    const { container } = render(
      <CompanionPet companion={COMPANION_FIXTURES.push} dialogMessages={[event]} />,
    );

    const closeupSheet = container.querySelector(".pet-notification-sheet") as HTMLImageElement;
    fireEvent.error(closeupSheet);

    expect(container.querySelector(".pet-notification-closeup")).toBeNull();
    expect(container.querySelector(".pet-figure-motion.has-closeup")).toBeNull();
    expect(container.querySelector(".pet-sprite")).toBeTruthy();
  });

  it("deduplicates repeated event messages", () => {
    const message: PetDialogMessage = {
      id: "supervision-1",
      source: "supervision",
      label: "监督异常",
      text: "这次监督检查没完成，请打开主窗口查看原因。",
      dismissible: true,
    };
    const once = appendPetDialogMessage([], message);
    const twice = appendPetDialogMessage(once, { ...message, id: "supervision-2" });
    expect(twice).toHaveLength(1);
  });

  it("does not show conversation controls when there is no message", () => {
    render(<CompanionPet companion={{ ...COMPANION_FIXTURES.neutral, message: "   " }} />);

    expect(screen.queryByRole("button", { name: "展开桌宠对话，1 条消息" })).toBeNull();
    expect(screen.queryByRole("button", { name: "收起桌宠对话" })).toBeNull();
  });

  it("maps focus and companion state onto Codex animation rows", () => {
    const running: FocusSessionState = {
      phase: "focus",
      status: "running",
      remainingSeconds: 1200,
      totalSeconds: 1500,
      elapsedSeconds: 300,
      completedFocusSessions: 0,
      supervisionStatus: "active",
    };

    expect(companionAnimation(COMPANION_FIXTURES.neutral, running)).toBe("running");
    expect(companionAnimation(COMPANION_FIXTURES.push, { ...running, status: "paused" })).toBe("waiting");
    expect(companionAnimation(COMPANION_FIXTURES.push)).toBe("idle");
    expect(companionAnimation(COMPANION_FIXTURES.care)).toBe("idle");
  });

  it("maps desktop dragging direction onto the Codex directional running rows", () => {
    expect(dragAnimationForHorizontalDelta(12, "running-left")).toBe("running-right");
    expect(dragAnimationForHorizontalDelta(-8, "running-right")).toBe("running-left");
    expect(dragAnimationForHorizontalDelta(0, "running-left")).toBe("running-left");
    expect(dragAnimationForWindowMove(false, 80, "running-right")).toBeUndefined();
    expect(dragAnimationForWindowMove(true, -10, "running-right")).toBe("running-left");
  });

  it("accepts native move events that arrive just after dragging resolves", () => {
    expect(dragMoveEventBelongsToGesture(true, 0, 1_000)).toBe(true);
    expect(dragMoveEventBelongsToGesture(false, 1_250, 1_200)).toBe(true);
    expect(dragMoveEventBelongsToGesture(false, 1_250, 1_251)).toBe(false);
  });

  it("keeps the pet bottom edge fixed when the conversation changes window height", () => {
    expect(bottomAnchoredWindowY(500, 440, 600)).toBe(340);
    expect(bottomAnchoredWindowY(340, 600, 440)).toBe(500);
    expect(rightAnchoredWindowX(800, 352, 440)).toBe(712);
    expect(rightAnchoredWindowX(712, 440, 352)).toBe(800);
  });

  it("uses a compact idle viewport and reserves the large canvas for notifications", () => {
    expect(petWindowSizeForMode("compact")).toEqual({ width: 176, height: 220 });
    expect(petWindowSizeForMode("dialog")).toEqual({ width: 176, height: 300 });
    expect(petWindowSizeForMode("notification")).toEqual({ width: 220, height: 400 });
  });
});
