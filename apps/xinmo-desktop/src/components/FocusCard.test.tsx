// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FocusCard, type FocusCardProps } from "./FocusCard";
import type { DesktopTask, FocusSessionState } from "../types";

const task = { id: "task-1", title: "写方案" } as DesktopTask;

function session(overrides: Partial<FocusSessionState> = {}): FocusSessionState {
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

function setup(overrides: Partial<FocusCardProps> = {}) {
  const props: FocusCardProps = {
    focus: session(),
    busy: false,
    fallbackTask: task,
    focusTaskMissing: false,
    onStartTask: vi.fn(),
    onPause: vi.fn(),
    onResume: vi.fn(),
    onEnd: vi.fn(),
    onNeedTask: vi.fn(),
    ...overrides,
  };
  render(<FocusCard {...props} />);
  return props;
}

afterEach(cleanup);

describe("FocusCard", () => {
  it("collapses to one row while idle, with no timer and no end action", () => {
    setup();
    expect(screen.queryByText("25:00")).toBeNull();
    expect(screen.queryByRole("button", { name: "结束本轮" })).toBeNull();
    expect(screen.getByText("写方案")).toBeTruthy();
    expect(screen.getByText("准备专注")).toBeTruthy();
  });

  it("mentions completed pomodoros only once there are any", () => {
    setup({ focus: session({ completedFocusSessions: 2 }) });
    expect(screen.getByText("准备专注 · 今日已完成 2 个番茄")).toBeTruthy();
  });

  it("expands the timer once a session is running", () => {
    setup({ focus: session({ status: "running", remainingSeconds: 900, taskTitle: "写方案" }) });
    expect(screen.getByText("15:00")).toBeTruthy();
    expect(screen.getByRole("button", { name: "暂停专注" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "结束本轮" })).toBeTruthy();
  });

  it("makes continuing a paused session the explicit primary action", () => {
    setup({ focus: session({ status: "paused", remainingSeconds: 1499, taskTitle: "写方案" }) });
    expect(screen.getByText("专注已暂停")).toBeTruthy();
    const continueButton = screen.getByRole("button", { name: "继续专注" });
    expect(continueButton.textContent).toBe("");
    expect(continueButton.querySelector("svg")).toBeTruthy();
  });

  it("keeps supervision inside an active focus card", () => {
    setup({
      focus: session({ status: "paused", taskTitle: "写方案" }),
      supervisionSlot: <button type="button">监督已随专注暂停</button>,
    });
    expect(screen.getByRole("button", { name: "监督已随专注暂停" })).toBeTruthy();
  });

  it("stays expanded during a break, which is always in progress", () => {
    setup({ focus: session({ phase: "short_break", status: "idle", remainingSeconds: 300 }) });
    expect(screen.getByText("05:00")).toBeTruthy();
    expect(screen.getByRole("button", { name: "开始休息" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "跳过休息" })).toBeTruthy();
  });

  it("prompts for a task when idle with nothing startable", () => {
    setup({ fallbackTask: undefined });
    expect(screen.getByText("添加一项任务开始")).toBeTruthy();
    expect(screen.getByRole("button", { name: "添加任务" })).toBeTruthy();
  });

  it("routes each intent to its own handler", async () => {
    const user = userEvent.setup();
    const props = setup();
    await user.click(screen.getByRole("button", { name: "开始推荐任务" }));
    expect(props.onStartTask).toHaveBeenCalledWith(task);
  });

  it("asks for a task instead of pretending to play when the paused task is gone", async () => {
    const user = userEvent.setup();
    const props = setup({
      focus: session({ status: "paused", taskId: "gone" }),
      fallbackTask: undefined,
      focusTaskMissing: true,
    });
    const control = screen.getByRole("button", { name: "原任务已移除，添加任务" });
    await user.click(control);
    expect(props.onNeedTask).toHaveBeenCalled();
    expect(props.onResume).not.toHaveBeenCalled();
  });
});
