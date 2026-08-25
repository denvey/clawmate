// @vitest-environment jsdom

import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMPANION_FIXTURES } from "../mock/companion-fixtures";
import type { FocusSessionState } from "../types";
import { appendPetDialogMessage, bottomAnchoredWindowY, clampPetScale, CompanionPet, companionActionDurationMs, companionAnimation, directInteractionActionForCharacter, dragAnimationForHorizontalDelta, dragAnimationForWindowMove, dragMoveEventBelongsToGesture, idleActionForSequence, idleGestureDelayMs, idleGestureForSequence, notificationActionForAnimation, notificationActionForMessage, PET_DIALOG_MESSAGE_ENTER_DURATION_MS, PET_DIALOG_MESSAGE_EXIT_DURATION_MS, PetWindow, petDialogReservedSpace, petDragGestureMoved, petDragTargetIsAllowed, petFigureStageHeight, petHitTestPollDelay, petWindowPointIsInteractive, petWindowSizeForMode, pomodoroCompletionCue, rewardActionForSequence, rightAnchoredWindowX, singleInteractionActionForCharacter, type PetDialogMessage } from "./PetWindow";
import { H3_PET_LIFE_ACTIONS } from "./PetLifeActions";
import { H3_PET_REWARD_ACTIONS } from "./PetRewardActions";
import { H3_PET_VIDEO_ACTIONS, PET_VIDEO_ACTION_NAMES, PET_VIDEO_ACTIONS } from "./PetVideoActions";

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  if (typeof localStorage !== "undefined" && typeof localStorage.clear === "function") localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("CompanionPet", () => {
  it("keeps the transparent pet surface free of inline resize controls", () => {
    render(<PetWindow />);

    expect(screen.queryByRole("button", { name: "调整桌宠大小" })).toBeNull();
    expect(screen.queryByRole("slider", { name: "桌宠缩放比例" })).toBeNull();
    expect(screen.getByRole("button", { name: "与桌宠互动" })).toBeTruthy();
  });

  it("keeps single click compact and maps H3 double click onto the long playful interaction", () => {
    vi.useFakeTimers();
    const { container } = render(<PetWindow />);
    const pet = screen.getByRole("button", { name: "与桌宠互动" });

    fireEvent.click(pet);
    act(() => vi.advanceTimersByTime(220));

    expect(container.querySelector(".pet-presence")?.getAttribute("data-video-stage")).toBe("action");
    expect(container.querySelector(".pet-figure-motion")?.getAttribute("data-video-action")).toBe("pat-shy");
    expect(container.querySelector(".pet-video__source")?.getAttribute("src")).toContain("/video/pat-shy.mp4");

    fireEvent.doubleClick(pet);

    expect(container.querySelector(".pet-presence")?.getAttribute("data-video-stage")).toBe("action");
    expect(container.querySelector(".pet-figure-motion")?.getAttribute("data-video-action")).toBe("flirt-close");
    expect(container.querySelector(".pet-video__source")?.getAttribute("src")).toContain("/video/playful-show.mp4");
  });

  it("plays a life scene from the separate H3 catalog and returns to idle on media end", () => {
    const videoActions = { ...H3_PET_VIDEO_ACTIONS, ...H3_PET_LIFE_ACTIONS };
    const { container } = render(
      <CompanionPet
        companion={COMPANION_FIXTURES.neutral}
        characterId="campus-h3"
        actionOverride="life-reading"
        actionImmediate
        videoActions={videoActions}
      />,
    );

    expect(container.querySelector(".pet-figure-motion")?.getAttribute("data-video-action"))
      .toBe("life-reading");
    expect(container.querySelector(".pet-video__source")?.getAttribute("src"))
      .toContain("/video/life/life-reading.mp4");

    fireEvent.ended(container.querySelector(".pet-video__source") as HTMLVideoElement);

    expect(container.querySelector(".pet-figure-motion")?.getAttribute("data-video-action")).toBe("idle");
    expect(container.querySelector(".pet-video__source")?.getAttribute("src")).toContain("/video/idle.mp4");
  });

  it("plays an additional random reward from the separate H3 catalog", () => {
    const videoActions = { ...H3_PET_VIDEO_ACTIONS, ...H3_PET_REWARD_ACTIONS };
    const { container } = render(
      <CompanionPet
        companion={COMPANION_FIXTURES.neutral}
        characterId="campus-h3"
        actionOverride="reward-extra-18"
        actionImmediate
        animationOverride="jumping"
        videoActions={videoActions}
      />,
    );

    expect(container.querySelector(".pet-figure-motion")?.getAttribute("data-video-action"))
      .toBe("reward-extra-18");
    expect(container.querySelector(".pet-video__source")?.getAttribute("src"))
      .toContain("/video/reward/reward-extra-18.mp4");
  });

  it("uses a looping pre-cut animation instead of the runtime video/Canvas pipeline", () => {
    const { container } = render(<CompanionPet companion={COMPANION_FIXTURES.push} />);

    expect(screen.getByLabelText(/心魔 · 盯着你/)).toBeTruthy();
    expect(container.querySelector(".pet-video__precut")?.getAttribute("src"))
      .toContain("/motion/idle-live-24fps.webp");
    expect(container.querySelector(".pet-video")?.getAttribute("data-renderer"))
      .toBe("precut-animation");
    expect(container.querySelector(".pet-video__source")).toBeNull();
    expect(container.querySelector(".pet-video__canvas")).toBeNull();
    expect(container.querySelector(".pet-sprite")).toBeNull();
    expect(container.querySelector(".pet-presence.has-notification")).toBeNull();
    expect(container.querySelector(".pet-status")).toBeNull();
    expect(container.querySelector(".companion-card")).toBeNull();
  });

  it("renders the complete H3 character catalog when that character is selected", () => {
    const { container } = render(
      <CompanionPet
        companion={COMPANION_FIXTURES.push}
        characterId="campus-h3"
        videoActions={H3_PET_VIDEO_ACTIONS}
      />,
    );

    expect(container.querySelector(".pet-presence")?.getAttribute("data-pet-character")).toBe("campus-h3");
    expect(container.querySelector(".pet-video__source")?.getAttribute("src")).toContain("/pets/yunji-campus-h3/video/idle.mp4");
    expect(container.querySelector(".pet-video")?.getAttribute("data-presentation")).toBe("portrait");
    expect(screen.getByRole("button", { name: "与桌宠互动" })).toBeTruthy();
  });

  it("queues H3 actions until the moving idle reaches its natural loop boundary", () => {
    const { container, rerender } = render(
      <CompanionPet
        companion={COMPANION_FIXTURES.push}
        characterId="campus-h3"
        videoActions={H3_PET_VIDEO_ACTIONS}
      />,
    );
    const canvas = container.querySelector(".pet-video__canvas");

    rerender(
      <CompanionPet
        companion={COMPANION_FIXTURES.push}
        characterId="campus-h3"
        videoActions={H3_PET_VIDEO_ACTIONS}
        actionOverride="attention"
      />,
    );

    expect(container.querySelector(".pet-video__canvas")).toBe(canvas);
    expect(container.querySelector(".pet-presence")?.getAttribute("data-video-stage")).toBe("queued");
    expect(container.querySelector(".pet-figure-motion")?.getAttribute("data-video-action")).toBe("idle");

    const video = container.querySelector(".pet-video__source") as HTMLVideoElement;
    video.currentTime = 4.3;
    fireEvent.timeUpdate(video);
    video.currentTime = 0.05;
    fireEvent.timeUpdate(video);

    expect(container.querySelector(".pet-presence")?.getAttribute("data-video-stage")).toBe("action");
    expect(container.querySelector(".pet-figure-motion")?.getAttribute("data-video-action")).toBe("attention");
    expect(container.querySelector(".pet-video__source")?.getAttribute("src")).toContain("/video/attention.mp4");
  });

  it("plays trimmed H3 click interactions immediately instead of queueing them behind idle", () => {
    const { container, rerender } = render(
      <CompanionPet
        companion={COMPANION_FIXTURES.push}
        characterId="campus-h3"
        videoActions={H3_PET_VIDEO_ACTIONS}
        actionOverride="pat-shy"
      />,
    );

    expect(container.querySelector(".pet-presence")?.getAttribute("data-video-stage")).toBe("action");
    expect(container.querySelector(".pet-figure-motion")?.getAttribute("data-video-action")).toBe("pat-shy");
    expect(container.querySelector(".pet-video__source")?.getAttribute("src")).toContain("/video/pat-shy.mp4");

    rerender(
      <CompanionPet
        companion={COMPANION_FIXTURES.push}
        characterId="campus-h3"
        videoActions={H3_PET_VIDEO_ACTIONS}
        actionOverride="flirt-close"
      />,
    );

    expect(container.querySelector(".pet-presence")?.getAttribute("data-video-stage")).toBe("action");
    expect(container.querySelector(".pet-figure-motion")?.getAttribute("data-video-action")).toBe("flirt-close");
    expect(container.querySelector(".pet-video__source")?.getAttribute("src")).toContain("/video/playful-show.mp4");
  });

  it("maps a direct feedback action onto its matching pre-cut animation", () => {
    const { container } = render(
      <CompanionPet companion={COMPANION_FIXTURES.push} actionOverride="encourage" animationOverride="jumping" />,
    );

    expect(container.querySelector(".pet-figure-motion")?.getAttribute("data-video-action")).toBe("encourage");
    expect(container.querySelector(".pet-video__precut")?.getAttribute("src"))
      .toContain("/motion/encourage-live-24fps.webp");
    expect(container.querySelector(".pet-video")?.getAttribute("data-loop")).toBe("false");
  });

  it("returns one-shot videos to the looping idle video when playback ends", () => {
    vi.useFakeTimers();
    const { container } = render(
      <CompanionPet
        companion={COMPANION_FIXTURES.push}
        characterId="campus-h3"
        videoActions={H3_PET_VIDEO_ACTIONS}
        actionOverride="pat-shy"
        animationOverride="waiting"
      />,
    );

    act(() => vi.advanceTimersByTime(H3_PET_VIDEO_ACTIONS["pat-shy"].durationMs));

    expect(container.querySelector(".pet-figure-motion")?.getAttribute("data-video-action")).toBe("pat-shy");
    fireEvent.ended(container.querySelector(".pet-video__source") as HTMLVideoElement);

    expect(container.querySelector(".pet-figure-motion")?.getAttribute("data-video-action")).toBe("idle");
    expect(container.querySelector(".pet-video__source")?.getAttribute("src")).toContain("/video/idle.mp4");
    expect((container.querySelector(".pet-video__source") as HTMLVideoElement).loop).toBe(true);
    expect(container.querySelector(".pet-video")?.getAttribute("data-handoff-duration-ms")).toBe("220");
  });

  it("uses a delayed watchdog without a reward cover when the complete interaction never reports ended", () => {
    vi.useFakeTimers();
    const { container } = render(
      <CompanionPet
        companion={COMPANION_FIXTURES.push}
        characterId="campus-h3"
        videoActions={H3_PET_VIDEO_ACTIONS}
        actionOverride="flirt-close"
        animationOverride="review"
      />,
    );

    act(() => vi.advanceTimersByTime(H3_PET_VIDEO_ACTIONS["flirt-close"].durationMs + 999));
    expect(container.querySelector(".pet-figure-motion")?.getAttribute("data-video-action")).toBe("flirt-close");

    act(() => vi.advanceTimersByTime(1));
    expect(container.querySelector(".pet-figure-motion")?.getAttribute("data-video-action")).toBe("idle");
  });

  it("returns the Latin reward directly to idle without a decorative cover", () => {
    const { container } = render(
      <CompanionPet
        companion={COMPANION_FIXTURES.push}
        characterId="campus-h3"
        videoActions={H3_PET_VIDEO_ACTIONS}
        actionOverride="success"
        animationOverride="jumping"
      />,
    );

    fireEvent.ended(container.querySelector(".pet-video__source") as HTMLVideoElement);

    expect(container.querySelector(".pet-figure-motion")?.getAttribute("data-video-action")).toBe("idle");
    expect(container.querySelector(".pet-video__source")?.getAttribute("src")).toContain("/video/idle.mp4");
  });

  it("returns a WebP compatibility action to idle after its one-shot duration", () => {
    vi.useFakeTimers();
    const { container } = render(
      <CompanionPet companion={COMPANION_FIXTURES.push} actionOverride="success" animationOverride="jumping" />,
    );

    expect(container.querySelector(".pet-figure-motion")?.getAttribute("data-video-action")).toBe("success");
    const precut = container.querySelector(".pet-video__precut") as HTMLImageElement;
    expect(precut.getAttribute("src")).toContain("encourage-live-24fps.webp");
    fireEvent.load(precut);

    act(() => vi.advanceTimersByTime(PET_VIDEO_ACTIONS.success.durationMs));

    expect(container.querySelector(".pet-figure-motion")?.getAttribute("data-video-action")).toBe("idle");
    expect(container.querySelector(".pet-video__precut")?.getAttribute("src"))
      .toContain("idle-live-24fps.webp");
  });

  it("adds directional body feedback while the window is being dragged", () => {
    const { container, rerender } = render(
      <CompanionPet companion={COMPANION_FIXTURES.push} animationOverride="running-left" />,
    );
    expect(container.querySelector(".pet-presence")?.classList.contains("is-moving-left")).toBe(true);
    expect(container.querySelector(".pet-figure-motion")?.getAttribute("data-video-action")).toBe("idle");
    expect(container.querySelector(".pet-video__precut")?.getAttribute("src"))
      .toContain("idle-live-24fps.webp");

    rerender(<CompanionPet companion={COMPANION_FIXTURES.push} animationOverride="running-right" />);
    expect(container.querySelector(".pet-presence")?.classList.contains("is-moving-right")).toBe(true);
    expect(container.querySelector(".pet-figure-motion")?.getAttribute("data-video-action")).toBe("idle");
    expect(container.querySelector(".pet-video")?.classList.contains("is-mirrored")).toBe(false);
  });

  it("keeps one H3 idle canvas visible while directional drag feedback changes", () => {
    const { container, rerender } = render(
      <CompanionPet
        companion={COMPANION_FIXTURES.push}
        characterId="campus-h3"
        videoActions={H3_PET_VIDEO_ACTIONS}
      />,
    );
    const canvas = container.querySelector(".pet-video__canvas");

    rerender(
      <CompanionPet
        companion={COMPANION_FIXTURES.push}
        characterId="campus-h3"
        videoActions={H3_PET_VIDEO_ACTIONS}
        animationOverride="running-left"
      />,
    );

    expect(container.querySelector(".pet-video__canvas")).toBe(canvas);
    expect(container.querySelector(".pet-video__source")?.getAttribute("src")).toContain("/video/idle.mp4");
    expect(container.querySelector(".pet-video__transition")?.getAttribute("src")).toContain("idle-poster.webp");

    rerender(
      <CompanionPet
        companion={COMPANION_FIXTURES.push}
        characterId="campus-h3"
        videoActions={H3_PET_VIDEO_ACTIONS}
      />,
    );

    expect(container.querySelector(".pet-video__canvas")).toBe(canvas);
    expect(container.querySelector(".pet-video__source")?.getAttribute("src")).toContain("/video/idle.mp4");
  });

  it("dismisses H3 notifications without jumping into the incompatible side-facing exit clip", () => {
    const event: PetDialogMessage = {
      id: "h3-notification",
      source: "supervision",
      label: "监督提醒",
      text: "先回到当前任务吧。",
      dismissible: true,
    };
    function H3NotificationHarness() {
      const [messages, setMessages] = useState([event]);
      return (
        <CompanionPet
          companion={COMPANION_FIXTURES.neutral}
          characterId="campus-h3"
          videoActions={H3_PET_VIDEO_ACTIONS}
          dialogMessages={messages}
          onDismissDialogMessage={() => setMessages([])}
        />
      );
    }

    const { container } = render(<H3NotificationHarness />);
    fireEvent.click(screen.getByRole("button", { name: "关闭当前桌宠消息" }));

    expect(container.querySelector(".pet-presence.is-exiting-notification")).toBeNull();
    expect(container.querySelector("[data-video-action='exit-left']")).toBeNull();
    expect(screen.queryByText("先回到当前任务吧。")).toBeNull();
  });

  it("falls back to the legacy video only when the pre-cut animation is unavailable", () => {
    const { container } = render(<CompanionPet companion={COMPANION_FIXTURES.care} />);
    fireEvent.error(container.querySelector(".pet-video__precut") as HTMLImageElement);

    expect(container.querySelector(".pet-video__source")?.getAttribute("src"))
      .toContain("/video/idle.mp4");
  });

  it("uses a static WebP poster instead of creating a video under reduced motion", () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));

    const { container } = render(<CompanionPet companion={COMPANION_FIXTURES.care} />);

    expect(container.querySelector(".pet-video__source")).toBeNull();
    expect(container.querySelector(".pet-video")?.getAttribute("data-renderer")).toBe("fallback-image");
    expect(container.querySelector(".pet-video__fallback")?.getAttribute("src")).toContain("idle-live-poster.webp");
  });

  it("shows a close control for a single status message and hides it instead of collapsing it", () => {
    const { container } = render(<CompanionPet companion={COMPANION_FIXTURES.neutral} />);
    const presence = container.querySelector(".pet-presence") as HTMLElement;

    const closeButton = screen.getByRole("button", { name: "关闭当前桌宠消息" });
    expect(closeButton.textContent).toBe("");
    expect(closeButton.querySelector("svg")).toBeTruthy();
    expect(screen.getByRole("button", { name: "隐藏桌宠消息" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "展开桌宠对话，1 条消息" })).toBeNull();
    expect(presence.style.getPropertyValue("--pet-dialog-reserved-space")).toBe("134px");
    expect(presence.style.getPropertyValue("--pet-figure-stage-height")).toBe("290px");

    fireEvent.click(screen.getByRole("button", { name: "隐藏桌宠消息" }));
    expect(screen.queryByText(COMPANION_FIXTURES.neutral.message)).toBeNull();
    expect(screen.queryByRole("button", { name: "隐藏桌宠消息" })).toBeNull();
    expect(presence.classList.contains("has-dialog")).toBe(false);
    expect(presence.style.getPropertyValue("--pet-dialog-reserved-space")).toBe("0px");
  });

  it("keeps event messages collapsed until opened and advances to the status line when dismissed", () => {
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
    expect(screen.getByRole("button", { name: "展开桌宠对话，2 条消息" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "关闭当前桌宠消息" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "查看下一条桌宠消息" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "展开桌宠对话，2 条消息" }));
    expect(screen.getByRole("button", { name: "关闭当前桌宠消息" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "查看下一条桌宠消息" })).toBeNull();
    expect(screen.queryByText(/点击查看下一条/)).toBeNull();
    expect(screen.getByText("做得很好，这一轮专注稳稳完成了。先放松一下吧。")).toBeTruthy();
    expect(container.querySelector(".pet-figure-motion.is-approaching")?.getAttribute("data-notification-message-id")).toBe("focus-finished");
    expect(container.querySelector(".pet-figure-motion")?.getAttribute("data-video-action")).toBe("success");
    expect(container.querySelector(".pet-video__precut")?.getAttribute("src"))
      .toContain("encourage-live-24fps.webp");

    fireEvent.click(screen.getByRole("button", { name: "关闭当前桌宠消息" }));
    expect(container.querySelector(".pet-presence.is-switching-message")).toBeTruthy();
    expect(container.querySelector(".pet-presence.is-exiting-notification")).toBeNull();
    act(() => vi.advanceTimersByTime(PET_DIALOG_MESSAGE_EXIT_DURATION_MS));
    expect(screen.getByRole("button", { name: "隐藏桌宠消息" })).toBeTruthy();
    expect(screen.getByText("还差 2 件，节奏别断。")).toBeTruthy();
    expect(container.querySelector(".pet-figure-motion.is-approaching")).toBeNull();
    expect(container.querySelector(".pet-presence.is-entering-message")).toBeTruthy();
    act(() => vi.advanceTimersByTime(PET_DIALOG_MESSAGE_ENTER_DURATION_MS));
    expect(container.querySelector(".pet-presence")?.getAttribute("data-message-transition")).toBe("idle");
  });

  it("layers queued messages while keeping only the front card interactive", () => {
    const messages: PetDialogMessage[] = [
      { id: "briefing", source: "pomodoro", label: "每日简报", text: "第一条消息", dismissible: true },
      { id: "audit", source: "supervision", label: "代码审计", text: "第二条消息", dismissible: true },
      { id: "review", source: "break", label: "晚间复盘", text: "第三条消息", dismissible: true },
      { id: "extra", source: "random", label: "额外问候", text: "第四条消息", dismissible: true },
    ];

    const { container } = render(
      <CompanionPet companion={COMPANION_FIXTURES.neutral} dialogMessages={messages} onDismissDialogMessage={vi.fn()} />,
    );

    const collapsedStack = container.querySelector(".pet-bubble-stack-toggle.has-queued-messages");
    const presence = container.querySelector(".pet-presence") as HTMLElement;
    expect(collapsedStack).toBeTruthy();
    expect(collapsedStack?.querySelectorAll(".pet-bubble-stack-toggle__sheet")).toHaveLength(2);
    expect(presence.classList.contains("has-dialog")).toBe(true);
    expect(presence.style.getPropertyValue("--pet-dialog-reserved-space")).toBe("138px");
    fireEvent.click(screen.getByRole("button", { name: "展开桌宠对话，4 条消息" }));
    const stack = container.querySelector(".pet-bubble-stack.is-stacked");
    const cards = Array.from(container.querySelectorAll(".pet-bubble"));
    expect(stack?.getAttribute("data-visible-message-count")).toBe("4");
    expect(cards.map((card) => card.getAttribute("data-message-id"))).toEqual(["briefing", "audit", "review", "extra"]);
    expect(cards[0]?.classList.contains("is-active")).toBe(true);
    expect(cards[1]?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getAllByRole("button", { name: "关闭当前桌宠消息" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "查看下一条桌宠消息" })).toBeNull();
    expect(screen.queryByText(/点击查看下一条/)).toBeNull();
    expect(screen.getByText("第二条消息")).toBeTruthy();
    expect(screen.getByText("第三条消息")).toBeTruthy();
    expect(screen.getByText("第四条消息")).toBeTruthy();
    expect(presence.style.getPropertyValue("--pet-dialog-reserved-space")).toBe("320px");

    fireEvent.click(screen.getByRole("button", { name: "收起全部桌宠消息" }));
    expect(screen.getByRole("button", { name: "展开桌宠对话，4 条消息" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "查看下一条桌宠消息" })).toBeTruthy();
    expect(presence.style.getPropertyValue("--pet-dialog-reserved-space")).toBe("138px");
  });

  it("keeps collapsed text to two lines and renders the full message after expansion", () => {
    const longText = "这是一条很长的桌宠消息，用来确认折叠状态保持紧凑，展开后不会再被单行省略截断。";
    const messages: PetDialogMessage[] = [
      { id: "long-front", source: "random", label: "心魔来信", text: longText, dismissible: true },
      { id: "queued", source: "break", label: "休息问候", text: "下一条消息", dismissible: true },
    ];
    const { container } = render(
      <CompanionPet companion={COMPANION_FIXTURES.neutral} dialogMessages={messages} onDismissDialogMessage={vi.fn()} />,
    );

    const collapsedText = container.querySelector(".pet-bubble-stack-toggle__expand > .pet-bubble span");
    expect(collapsedText?.textContent).toBe(longText);
    expect(container.querySelector(".pet-bubble-stack-toggle")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "展开桌宠对话，2 条消息" }));

    const expandedText = container.querySelector(".pet-bubble-stack .pet-bubble.is-active span");
    expect(expandedText?.textContent).toBe(longText);
    expect(container.querySelector(".pet-bubble-stack")?.getAttribute("data-visible-message-count")).toBe("2");
  });

  it("uses measured dialog height when ResizeObserver is available and keeps the fallback otherwise", () => {
    const observers: Array<{ emit: (height: number) => void }> = [];
    vi.stubGlobal("ResizeObserver", class MockResizeObserver {
      private readonly callback: ResizeObserverCallback;

      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
        observers.push({
          emit: (height) => this.callback(
            [{ contentRect: { height } } as ResizeObserverEntry],
            this as unknown as ResizeObserver,
          ),
        });
      }

      observe() {}

      disconnect() {}
    });

    const messages: PetDialogMessage[] = [
      { id: "measured-front", source: "random", label: "心魔来信", text: "当前消息", dismissible: true },
      { id: "measured-next", source: "break", label: "休息问候", text: "下一条消息", dismissible: true },
    ];
    const { container } = render(
      <CompanionPet companion={COMPANION_FIXTURES.neutral} dialogMessages={messages} onDismissDialogMessage={vi.fn()} />,
    );
    const presence = container.querySelector(".pet-presence") as HTMLElement;

    expect(presence.style.getPropertyValue("--pet-dialog-reserved-space")).toBe("138px");
    expect(observers).toHaveLength(1);

    act(() => observers[0]?.emit(220));

    expect(presence.style.getPropertyValue("--pet-dialog-reserved-space")).toBe("242px");
  });

  it("closes the front message from the collapsed stack without expanding the remaining queue", () => {
    vi.useFakeTimers();
    const first: PetDialogMessage = {
      id: "first",
      source: "random",
      label: "第一条",
      text: "可以单独关闭的消息",
      dismissible: true,
    };
    const second: PetDialogMessage = {
      id: "second",
      source: "break",
      label: "第二条",
      text: "关闭后仍保持收起",
      dismissible: true,
    };
    function CollapsedQueueHarness() {
      const [messages, setMessages] = useState([first, second]);
      return (
        <CompanionPet
          companion={COMPANION_FIXTURES.neutral}
          dialogMessages={messages}
          onDismissDialogMessage={(message) => setMessages((current) => current.filter((item) => item.id !== message.id))}
        />
      );
    }

    const { container } = render(<CollapsedQueueHarness />);
    fireEvent.click(screen.getByRole("button", { name: "关闭当前桌宠消息" }));
    expect(container.querySelector(".pet-presence.is-switching-message")).toBeTruthy();
    expect(container.querySelector(".pet-presence.is-exiting-notification")).toBeNull();

    act(() => vi.advanceTimersByTime(PET_DIALOG_MESSAGE_EXIT_DURATION_MS));

    expect(screen.getByRole("button", { name: "隐藏桌宠消息" })).toBeTruthy();
    expect(screen.getByText("关闭后仍保持收起")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "展开桌宠对话，1 条消息" })).toBeNull();
    expect(container.querySelector(".pet-presence.is-entering-message")).toBeTruthy();
    act(() => vi.advanceTimersByTime(PET_DIALOG_MESSAGE_ENTER_DURATION_MS));
    expect(container.querySelector(".pet-presence")?.getAttribute("data-message-transition")).toBe("idle");
  });

  it("slides the collapsed stack left before showing the next message", () => {
    vi.useFakeTimers();
    const messages: PetDialogMessage[] = [
      { id: "first", source: "random", label: "第一条", text: "当前消息", dismissible: true },
      { id: "second", source: "break", label: "第二条", text: "下一条消息", dismissible: true },
      { id: "third", source: "pomodoro", label: "第三条", text: "最后一条消息", dismissible: true },
    ];
    function NextQueueHarness() {
      const [queue, setQueue] = useState(messages);
      return (
        <CompanionPet
          companion={COMPANION_FIXTURES.neutral}
          dialogMessages={queue}
          onDismissDialogMessage={(message) => setQueue((current) => current.filter((item) => item.id !== message.id))}
        />
      );
    }

    const { container } = render(<NextQueueHarness />);
    fireEvent.click(screen.getByRole("button", { name: "查看下一条桌宠消息" }));
    expect(container.querySelector(".pet-presence.is-switching-message")).toBeTruthy();
    expect(screen.getByText("当前消息")).toBeTruthy();

    act(() => vi.advanceTimersByTime(PET_DIALOG_MESSAGE_EXIT_DURATION_MS));
    expect(screen.getByText("下一条消息")).toBeTruthy();
    expect(screen.getByRole("button", { name: "展开桌宠对话，2 条消息" })).toBeTruthy();
    expect(container.querySelector(".pet-presence.is-entering-message")).toBeTruthy();

    act(() => vi.advanceTimersByTime(PET_DIALOG_MESSAGE_ENTER_DURATION_MS));
    expect(container.querySelector(".pet-presence")?.getAttribute("data-message-transition")).toBe("idle");
  });

  it("reserves the message stack height before sizing the bottom-anchored character", () => {
    expect(petDialogReservedSpace(0, false)).toBe(0);
    expect(petDialogReservedSpace(2, false)).toBe(138);
    expect(petDialogReservedSpace(1, true)).toBe(134);
    expect(petDialogReservedSpace(2, true)).toBe(200);
    expect(petDialogReservedSpace(4, true)).toBe(320);
    expect(petDialogReservedSpace(8, true)).toBe(320);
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

    fireEvent.click(screen.getByRole("button", { name: "展开桌宠对话，2 条消息" }));
    fireEvent.click(screen.getByRole("button", { name: "关闭当前桌宠消息" }));
    act(() => vi.advanceTimersByTime(PET_DIALOG_MESSAGE_EXIT_DURATION_MS));
    const secondMotion = container.querySelector(".pet-figure-motion.is-approaching");
    expect(secondMotion?.getAttribute("data-notification-message-id")).toBe("notification-2");
    expect(secondMotion?.getAttribute("data-video-action")).toBe("remind");
    expect(secondMotion).toBe(firstMotion);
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
    fireEvent.click(screen.getByRole("button", { name: "关闭当前桌宠消息" }));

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
    expect(notificationActionForMessage(message("pomodoro"))).toBe("success");
    expect(notificationActionForMessage(message("break"))).toBe("stretch");
    expect(notificationActionForMessage(message("random"))).toBe("wave");
    expect(notificationActionForMessage(message("status", false))).toBeUndefined();
    expect(notificationActionForMessage({ ...message("break"), action: "confirm" })).toBe("confirm");
    expect(notificationActionForAnimation("jumping")).toBe("success");
    expect(notificationActionForAnimation("waving")).toBe("wave");
    expect(notificationActionForAnimation("review")).toBe("attention");
    expect(notificationActionForAnimation("failed")).toBe("remind");
    expect(notificationActionForAnimation("waiting")).toBe("sleepy");
    expect(notificationActionForAnimation("running-left")).toBeUndefined();
    expect(notificationActionForAnimation("running-right")).toBeUndefined();
    expect(notificationActionForAnimation("running")).toBeUndefined();
    expect(notificationActionForAnimation("idle")).toBeUndefined();
    expect(companionActionDurationMs("review")).toBe(4_050);
    expect(companionActionDurationMs("jumping")).toBe(4_500);
    expect(singleInteractionActionForCharacter("classic")).toBe("attention");
    expect(singleInteractionActionForCharacter("campus-h3")).toBe("pat-shy");
    expect(directInteractionActionForCharacter("classic")).toBe("encourage");
    expect(directInteractionActionForCharacter("campus-h3")).toBe("flirt-close");
    expect(rewardActionForSequence(1, "campus-h3", 0)).toBe("success");
    expect(rewardActionForSequence(2, "campus-h3", 0.05)).toBe("dunhuang-reward");
    expect(rewardActionForSequence(3, "campus-h3", 0.999_999)).toBe("reward-extra-18");
    expect(rewardActionForSequence(2, "classic", 0.999_999)).toBe("success");
  });

  it("spaces out restrained idle gestures instead of looping them constantly", () => {
    expect(idleGestureDelayMs(0)).toBe(22_000);
    expect(idleGestureDelayMs(0.5)).toBe(30_000);
    expect(idleGestureDelayMs(1)).toBe(38_000);
    expect(idleGestureForSequence(1)).toBe("idle-look");
    expect(idleGestureForSequence(2)).toBe("idle-sway");
    expect(idleGestureForSequence(5)).toBe("stretch");
    expect(idleGestureForSequence(9)).toBe("sleepy");
    expect(idleGestureForSequence(1, "campus-h3")).toBe("miss-you");
    expect(idleGestureForSequence(2, "campus-h3")).toBe("idle-sway");
    expect(idleGestureForSequence(7, "campus-h3")).toBe("miss-you");
    expect(idleActionForSequence(5, "classic", 8)).toBe("stretch");
    expect(idleActionForSequence(5, "campus-h3", 8)).toBe("life-morning-wake");
    expect(idleActionForSequence(45, "campus-h3", 8)).toBe("life-playful-kiss");
  });

  it("maps focus and break completion onto different half-body cues", () => {
    expect(pomodoroCompletionCue("focus")).toEqual({
      source: "pomodoro",
      label: "专注完成",
      text: "做得很好，这一轮专注稳稳完成了。先放松一下吧。",
      animation: "jumping",
      action: "success",
    });
    expect(pomodoroCompletionCue("focus", "dunhuang-reward").action).toBe("dunhuang-reward");
    expect(pomodoroCompletionCue("short_break")).toEqual({
      source: "break",
      label: "休息完成",
      text: "休息好了，状态收回来。开始下一轮专注吧。",
      animation: "waving",
      action: "confirm",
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
      action: "confirm",
    };
    const { container } = render(
      <CompanionPet companion={COMPANION_FIXTURES.neutral} dialogMessages={[message]} />,
    );

    expect(screen.getByRole("button", { name: "关闭当前桌宠消息" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "隐藏桌宠消息" })).toBeTruthy();
    expect(screen.getByText("休息好了，状态收回来。开始下一轮专注吧。")).toBeTruthy();
    expect(container.querySelector(".pet-figure-motion.is-approaching")?.getAttribute("data-video-action")).toBe("confirm");
    expect(container.querySelector(".pet-video")?.getAttribute("data-renderer")).toBe("precut-animation");
    expect(container.querySelector(".pet-video__precut")?.getAttribute("src"))
      .toContain("attention-live-24fps.webp");
  });

  it("uses a wave for a random companion greeting", () => {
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

    expect(screen.getByRole("button", { name: "关闭当前桌宠消息" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "隐藏桌宠消息" })).toBeTruthy();
    expect(screen.getByText("今天进展得怎么样？")).toBeTruthy();
    expect(container.querySelector(".pet-presence.has-notification")).toBeTruthy();
    expect(container.querySelector(".pet-figure-motion.is-approaching.has-video")?.getAttribute("data-video-action")).toBe("wave");
    expect(container.querySelector(".pet-video")?.getAttribute("data-renderer")).toBe("precut-animation");
    expect(container.querySelector(".pet-video__precut")?.getAttribute("src"))
      .toContain("break-live-24fps.webp");
  });

  it("defines all seventeen stable actions while only looping idle and walking", () => {
    expect(Object.keys(PET_VIDEO_ACTIONS)).toEqual([...PET_VIDEO_ACTION_NAMES]);
    expect(PET_VIDEO_ACTION_NAMES).toHaveLength(17);
    expect(PET_VIDEO_ACTION_NAMES.filter((action) => PET_VIDEO_ACTIONS[action].loop)).toEqual(["idle", "walk-loop"]);
    expect(PET_VIDEO_ACTIONS.wave.videoPath).toContain("/video/wave.mp4");
    expect(PET_VIDEO_ACTIONS["flirt-close"].installed).toBe(false);
    expect(PET_VIDEO_ACTIONS["pat-shy"].installed).toBe(false);
    expect(PET_VIDEO_ACTIONS["miss-you"].installed).toBe(false);
    expect(PET_VIDEO_ACTIONS["exit-left"].videoPath).toContain("/video/exit-left.mp4");
    expect(PET_VIDEO_ACTIONS["exit-left"].installed).toBe(false);
  });

  it("keeps a transparent animated fallback visible when a notification video fails to load", () => {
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

    fireEvent.error(container.querySelector(".pet-video__precut") as HTMLImageElement);
    fireEvent.error(container.querySelector(".pet-video__source") as HTMLVideoElement);

    expect(container.querySelector(".pet-video__fallback")?.getAttribute("src")).toContain("remind-live-24fps.webp");
    expect(container.querySelector(".pet-sprite")).toBeNull();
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
    expect(screen.queryByRole("button", { name: "收起全部桌宠消息" })).toBeNull();
    expect(screen.queryByRole("button", { name: "隐藏桌宠消息" })).toBeNull();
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

  it("suppresses a click only after the pointer or window actually moved", () => {
    expect(petDragGestureMoved({ x: 100, y: 100 }, { x: 102, y: 102 })).toBe(false);
    expect(petDragGestureMoved({ x: 100, y: 100 }, { x: 104, y: 100 })).toBe(true);
    expect(petDragGestureMoved(undefined, undefined, true)).toBe(true);
  });

  it("allows dragging from the character and dialog body without stealing control clicks", () => {
    const figure = document.createElement("div");
    figure.className = "pet-figure";
    const bubbleStack = document.createElement("div");
    bubbleStack.className = "pet-bubble-stack";
    const bubbleBody = document.createElement("span");
    const closeButton = document.createElement("button");
    closeButton.dataset.petInteractive = "true";
    bubbleStack.append(bubbleBody, closeButton);

    expect(petDragTargetIsAllowed(figure)).toBe(true);
    expect(petDragTargetIsAllowed(bubbleBody)).toBe(true);
    expect(petDragTargetIsAllowed(closeButton)).toBe(false);
    expect(petDragTargetIsAllowed(document.createElement("div"))).toBe(false);
  });

  it("polls quickly only while the cursor is near the ignored pet window", () => {
    expect(petHitTestPollDelay(false)).toBe(40);
    expect(petHitTestPollDelay(true)).toBe(8);
  });

  it("keeps the pet bottom edge fixed when the conversation changes window height", () => {
    expect(bottomAnchoredWindowY(500, 440, 600)).toBe(340);
    expect(bottomAnchoredWindowY(340, 600, 440)).toBe(500);
    expect(rightAnchoredWindowX(800, 352, 440)).toBe(712);
    expect(rightAnchoredWindowX(712, 440, 352)).toBe(800);
  });

  it("passes transparent figure space through while keeping the rendered video interactive", () => {
    const { container } = render(
      <CompanionPet companion={{ ...COMPANION_FIXTURES.neutral, message: "" }} />,
    );
    const figure = container.querySelector(".pet-figure") as HTMLElement;
    const precut = container.querySelector(".pet-video__precut") as HTMLImageElement;
    const elementsFromPointDescriptor = Object.getOwnPropertyDescriptor(document, "elementsFromPoint");
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: vi.fn(() => [figure]),
    });
    vi.spyOn(precut, "getBoundingClientRect").mockReturnValue({
      left: 60,
      right: 144,
      top: 96,
      bottom: 300,
      width: 84,
      height: 204,
      x: 60,
      y: 96,
      toJSON: () => ({}),
    });

    try {
      expect(petWindowPointIsInteractive(20, 20)).toBe(false);
      expect(petWindowPointIsInteractive(100, 180)).toBe(true);
      expect(petWindowPointIsInteractive(52, 180)).toBe(true);
      expect(petWindowPointIsInteractive(43, 180, true)).toBe(false);
      expect(petWindowPointIsInteractive(44, 180, true)).toBe(true);
    } finally {
      if (elementsFromPointDescriptor) {
        Object.defineProperty(document, "elementsFromPoint", elementsFromPointDescriptor);
      } else {
        Reflect.deleteProperty(document, "elementsFromPoint");
      }
    }
  });

  it("adds forgiving enter and retain margins around dialog hit targets", () => {
    const bubble = document.createElement("div");
    bubble.className = "pet-bubble-stack";
    document.body.append(bubble);
    vi.spyOn(bubble, "getBoundingClientRect").mockReturnValue({
      left: 60,
      right: 180,
      top: 40,
      bottom: 100,
      width: 120,
      height: 60,
      x: 60,
      y: 40,
      toJSON: () => ({}),
    });
    const elementsFromPointDescriptor = Object.getOwnPropertyDescriptor(document, "elementsFromPoint");
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: vi.fn(() => []),
    });

    try {
      expect(petWindowPointIsInteractive(52, 70)).toBe(true);
      expect(petWindowPointIsInteractive(44, 70)).toBe(false);
      expect(petWindowPointIsInteractive(44, 70, true)).toBe(true);
    } finally {
      bubble.remove();
      if (elementsFromPointDescriptor) {
        Object.defineProperty(document, "elementsFromPoint", elementsFromPointDescriptor);
      } else {
        Reflect.deleteProperty(document, "elementsFromPoint");
      }
    }
  });

  it("uses the native alpha frame instead of the video rectangle for hit testing", async () => {
    const motion = document.createElement("div");
    motion.className = "pet-figure-motion";
    motion.setAttribute("data-video-action", "idle");
    const video = document.createElement("video");
    video.className = "pet-video__native-alpha pet-video__native-alpha--active";
    video.setAttribute("src", "/pets/yunji-campus-h3/motion/macos-alpha/test-hit-mask.mov");
    motion.append(video);
    document.body.append(motion);
    Object.defineProperties(video, {
      currentTime: { configurable: true, value: 0 },
    });
    vi.spyOn(video, "getBoundingClientRect").mockReturnValue({
      left: 60,
      right: 156,
      top: 96,
      bottom: 224,
      width: 96,
      height: 128,
      x: 60,
      y: 96,
      toJSON: () => ({}),
    });
    const width = 48;
    const height = 64;
    const bytesPerFrame = width * height / 8;
    const buffer = new ArrayBuffer(20 + bytesPerFrame);
    const bytes = new Uint8Array(buffer);
    bytes.set(Array.from("H3MASK1").map((character) => character.charCodeAt(0)));
    const view = new DataView(buffer);
    view.setUint16(8, width, true);
    view.setUint16(10, height, true);
    view.setUint16(12, 2_400, true);
    view.setUint32(16, 1, true);
    const subjectPixel = 32 * width + 30;
    bytes[20 + (subjectPixel >> 3)] |= 1 << (subjectPixel & 7);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => buffer,
    }));
    const elementsFromPointDescriptor = Object.getOwnPropertyDescriptor(document, "elementsFromPoint");
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: vi.fn(() => [video]),
    });

    try {
      expect(petWindowPointIsInteractive(80, 160)).toBe(false);
      expect(petWindowPointIsInteractive(120, 160)).toBe(true);
      expect(petWindowPointIsInteractive(148, 160)).toBe(false);
      await act(async () => Promise.resolve());
      expect(petWindowPointIsInteractive(80, 160)).toBe(false);
      expect(petWindowPointIsInteractive(120, 160)).toBe(true);
      expect(petWindowPointIsInteractive(148, 160)).toBe(false);
      motion.setAttribute("data-video-action", "attention");
      expect(petWindowPointIsInteractive(120, 160)).toBe(false);
    } finally {
      motion.remove();
      if (elementsFromPointDescriptor) {
        Object.defineProperty(document, "elementsFromPoint", elementsFromPointDescriptor);
      } else {
        Reflect.deleteProperty(document, "elementsFromPoint");
      }
    }
  });

  it("uses a narrow compact viewport and scales every mode consistently", () => {
    expect(petWindowSizeForMode("compact")).toEqual({ width: 260, height: 310 });
    expect(petWindowSizeForMode("dialog")).toEqual({ width: 260, height: 420 });
    expect(petWindowSizeForMode("notification")).toEqual({ width: 300, height: 520 });
    expect(petWindowSizeForMode("dialog", 1, 179)).toEqual({ width: 260, height: 489 });
    expect(petWindowSizeForMode("notification", 1, 320)).toEqual({ width: 300, height: 630 });
    expect(petWindowSizeForMode("compact", 1.5)).toEqual({ width: 390, height: 465 });
    expect(petWindowSizeForMode("dialog", 1.5, 179)).toEqual({ width: 390, height: 644 });
    expect(petFigureStageHeight()).toBe(290);
    expect(petFigureStageHeight(1.5)).toBe(445);
    expect(clampPetScale(0.2)).toBe(0.75);
    expect(clampPetScale(2)).toBe(1.6);
  });
});
