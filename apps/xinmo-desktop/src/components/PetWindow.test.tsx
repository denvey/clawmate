// @vitest-environment jsdom

import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { COMPANION_FIXTURES } from "../mock/companion-fixtures";
import type { FocusSessionState } from "../types";
import { appendPetDialogMessage, bottomAnchoredWindowY, CompanionPet, companionAnimation, dragAnimationForHorizontalDelta, dragAnimationForWindowMove, type PetDialogMessage } from "./PetWindow";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("CompanionPet", () => {
  it("uses the Codex-compatible sprite instead of a compact rectangular companion card", () => {
    const { container } = render(<CompanionPet companion={COMPANION_FIXTURES.push} />);

    expect(screen.getByLabelText(/心魔 · 盯着你/)).toBeTruthy();
    expect(container.querySelector(".pet-sprite")).toBeTruthy();
    expect(container.querySelector(".pet-status")).toBeNull();
    expect(container.querySelector(".companion-card")).toBeNull();
  });

  it("tracks the pointer even while the companion is waiting", () => {
    const { container } = render(<CompanionPet companion={COMPANION_FIXTURES.push} />);
    const presence = container.querySelector(".pet-presence") as HTMLElement;
    Object.defineProperty(presence, "getBoundingClientRect", {
      value: () => ({ left: 0, top: 0, width: 176, height: 220 }),
    });

    fireEvent.mouseMove(presence, { clientX: 170, clientY: 110 });

    expect(container.querySelector(".pet-sprite")?.getAttribute("data-animation")).toBe("look");
    expect(container.querySelector(".pet-sprite")?.getAttribute("data-frame")).toBe("9:4");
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
      text: "本轮专注结束，起来活动一下。",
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

    render(<QueueHarness />);
    expect(screen.getByRole("button", { name: "查看下一条桌宠消息" })).toBeTruthy();
    expect(screen.getByText("本轮专注结束，起来活动一下。")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "查看下一条桌宠消息" }));
    expect(screen.getByRole("button", { name: "收起桌宠对话" })).toBeTruthy();
    expect(screen.getByText("还差 2 件，节奏别断。")).toBeTruthy();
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
    expect(companionAnimation(COMPANION_FIXTURES.care)).toBe("waving");
  });

  it("maps desktop dragging direction onto the Codex directional running rows", () => {
    expect(dragAnimationForHorizontalDelta(12, "running-left")).toBe("running-right");
    expect(dragAnimationForHorizontalDelta(-8, "running-right")).toBe("running-left");
    expect(dragAnimationForHorizontalDelta(0, "running-left")).toBe("running-left");
    expect(dragAnimationForWindowMove(false, 80, "running-right")).toBeUndefined();
    expect(dragAnimationForWindowMove(true, -10, "running-right")).toBe("running-left");
  });

  it("keeps the pet bottom edge fixed when the conversation changes window height", () => {
    expect(bottomAnchoredWindowY(500, 440, 600)).toBe(340);
    expect(bottomAnchoredWindowY(340, 600, 440)).toBe(500);
  });
});
