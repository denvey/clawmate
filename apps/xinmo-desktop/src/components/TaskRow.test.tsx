// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { TaskRow } from "./TaskRow";
import type { DesktopTask } from "../types";

afterEach(cleanup);

describe("TaskRow focus state", () => {
  it("labels the current paused task and exposes a clear continue action", () => {
    const task = {
      id: "task-1",
      title: "验证飞书任务同步",
      status: "todo",
      priority: 2,
      classificationStatus: "classified",
    } as DesktopTask;

    render(
      <TaskRow
        task={task}
        active
        paused
        planned
        busy={false}
        onOpen={vi.fn()}
        onFocus={vi.fn()}
        onToggle={vi.fn()}
      />,
    );

    expect(screen.getByText("专注暂停中")).toBeTruthy();
    const continueButton = screen.getByRole("button", { name: "继续专注 验证飞书任务同步" });
    expect(continueButton.textContent).toBe("");
    expect(continueButton.querySelector("svg")).toBeTruthy();
  });
});
