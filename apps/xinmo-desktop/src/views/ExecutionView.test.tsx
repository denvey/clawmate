// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExecutionView } from "./ExecutionView";
import * as backend from "../lib/backend";
import type { DashboardState, DesktopTask } from "../types";

function task(overrides: Partial<DesktopTask> = {}): DesktopTask {
  return {
    id: "task-board",
    title: "实现执行看板",
    status: "todo",
    priority: 3,
    tier: "frog",
    completedPomodoros: 0,
    projectId: "project-desktop",
    keyResultId: "kr-desktop",
    classificationStatus: "classified",
    classificationLocked: true,
    originType: "desktop",
    provider: "local",
    revision: 1,
    syncState: "synced",
    ...overrides,
  };
}

const dashboard = {
  tasks: [
    task({
      codexProjectId: "codex-clawmate",
      plannedStartAt: "2026-08-24T00:00:00.000Z",
      plannedEndAt: "2026-08-26T23:59:59.000Z",
      blockedByTaskIds: [],
      relatedTaskIds: [],
    }),
    task({ id: "task-unscheduled", title: "补齐验收文档", priority: 1, plannedStartAt: undefined, plannedEndAt: undefined }),
  ],
  taskRuntimes: [{ taskId: "task-board", state: "running", updatedAt: "2026-08-23T08:00:00.000Z" }],
  projects: [{ id: "project-desktop", title: "桌面执行中心", primaryKeyResultId: "kr-desktop", supportingKeyResultIds: [], status: "active", revision: 1, syncState: "synced" }],
  codexProjects: [{ id: "codex-clawmate", name: "ClawMate", path: "/Users/denvey/Workspace/Coding/Personal/clawmate", revision: 1 }],
  goals: [{
    id: "objective-desktop",
    title: "发布心魔桌面端",
    status: "active",
    weight: 100,
    provider: "local",
    revision: 1,
    keyResults: [{ id: "kr-desktop", objectiveId: "objective-desktop", title: "完成执行编排", status: "active", progress: 50, weight: 100, provider: "local", revision: 1 }],
  }],
} as unknown as DashboardState;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ExecutionView", () => {
  it("opens tasks from the derived board and switches to the timeline", () => {
    const onOpenTask = vi.fn();
    render(<ExecutionView dashboard={dashboard} run={async (_key, action) => { await action(); return true; }} onOpenTask={onOpenTask} />);

    expect(screen.getByText("AI 处理中")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "打开任务 实现执行看板" }));
    expect(onOpenTask).toHaveBeenCalledWith("task-board");

    fireEvent.click(screen.getByRole("button", { name: /时间线/ }));
    expect(screen.getByLabelText("甘特图时间轴，可水平滚动")).toBeTruthy();
    expect(screen.getAllByText("未排期")).toHaveLength(2);
  });

  it("shows only controller connection controls and no global Codex workspace input", () => {
    render(<ExecutionView dashboard={dashboard} run={async (_key, action) => { await action(); return true; }} onOpenTask={vi.fn()} />);

    expect(screen.getByRole("region", { name: "Codex 本地会话控制器" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "连接 Codex" })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: /工作区|目录/ })).toBeNull();
  });

  it("uses one task-assignment filter and filters by the registered Codex workspace", async () => {
    const user = userEvent.setup();
    Object.defineProperties(HTMLElement.prototype, {
      hasPointerCapture: { configurable: true, value: () => false },
      setPointerCapture: { configurable: true, value: () => undefined },
      releasePointerCapture: { configurable: true, value: () => undefined },
      scrollIntoView: { configurable: true, value: () => undefined },
    });
    render(<ExecutionView dashboard={dashboard} run={async (_key, action) => { await action(); return true; }} onOpenTask={vi.fn()} />);

    const assignmentSelect = screen.getByRole("combobox", { name: "任务归属" });
    expect(assignmentSelect.tagName).toBe("BUTTON");
    expect(screen.queryByRole("combobox", { name: "关键结果" })).toBeNull();

    await user.click(assignmentSelect);
    const assignmentList = screen.getByRole("listbox");
    expect(within(assignmentList).getByText("Codex 工作目录").getAttribute("title")).toBe("Codex 工作目录");
    expect(within(assignmentList).getByRole("option", { name: "ClawMate" }).getAttribute("title")).toBe("ClawMate");
    expect(within(assignmentList).getByText("项目")).toBeTruthy();
    expect(within(assignmentList).getByText("目标 · 发布心魔桌面端")).toBeTruthy();
    await user.click(within(assignmentList).getByRole("option", { name: "ClawMate" }));

    expect(assignmentSelect.getAttribute("title")).toBe("ClawMate");
    expect(screen.getByRole("button", { name: "打开任务 实现执行看板" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "打开任务 补齐验收文档" })).toBeNull();
    expect(screen.getByRole("button", { name: "清除筛选" })).toBeTruthy();
  });

  it("collapses a healthy controller into the heading and keeps reconnect available", async () => {
    const connect = vi.spyOn(backend, "connectCodexController").mockResolvedValue({
      status: "connected",
      detail: "控制器已连接",
      runtimes: [],
      pendingRequests: [],
    });
    const connectedDashboard = {
      ...dashboard,
      codexController: { status: "connected" as const, detail: "控制器已连接", runtimes: [], pendingRequests: [] },
    };
    render(<ExecutionView dashboard={connectedDashboard} run={async (_key, action) => { await action(); return true; }} onOpenTask={vi.fn()} />);

    expect(screen.queryByRole("region", { name: "Codex 本地会话控制器" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重新连接 Codex" }));
    await waitFor(() => expect(connect).toHaveBeenCalledOnce());
  });

  it("shows a clear next action for tasks that still need definition", () => {
    const onOpenTask = vi.fn();
    const definingDashboard = {
      ...dashboard,
      tasks: [task({ id: "task-defining", title: "补齐执行要求", classificationStatus: "needs_confirmation" })],
      taskRuntimes: [],
    };
    render(<ExecutionView dashboard={definingDashboard} run={async (_key, action) => { await action(); return true; }} onOpenTask={onOpenTask} />);

    fireEvent.click(screen.getByRole("button", { name: "补齐定义" }));
    expect(onOpenTask).toHaveBeenCalledWith("task-defining");
  });

  it("keeps active progress inside Xinmo and command approval explicit", async () => {
    const open = vi.spyOn(backend, "openCodexThread").mockResolvedValue();
    const respond = vi.spyOn(backend, "respondCodexRequest").mockResolvedValue();
    const onOpenTask = vi.fn();
    const codexDashboard = {
      ...dashboard,
      tasks: dashboard.tasks.map((item) => item.id === "task-board" ? {
        ...item,
        codexThreadId: "019f7487-788d-71c1-b883-2a65c3c78274",
        workflowState: "executing" as const,
      } : item),
      taskRuntimes: [{
        taskId: "task-board",
        state: "waiting_approval" as const,
        updatedAt: "2026-08-23T08:00:00.000Z",
        threadId: "019f7487-788d-71c1-b883-2a65c3c78274",
        turnId: "019f7487-788d-71c1-b883-2a65c3c78275",
      }],
      codexController: {
        status: "connected" as const,
        runtimes: [],
        pendingRequests: [{
          id: "17",
          taskId: "task-board",
          threadId: "019f7487-788d-71c1-b883-2a65c3c78274",
          turnId: "019f7487-788d-71c1-b883-2a65c3c78275",
          kind: "command" as const,
          summary: "npm test",
          questions: [],
        }],
      },
    };
    render(<ExecutionView dashboard={codexDashboard} run={async (_key, action) => { await action(); return true; }} onOpenTask={onOpenTask} />);

    fireEvent.click(screen.getByRole("button", { name: "查看任务进度 实现执行看板" }));
    expect(onOpenTask).toHaveBeenCalledWith("task-board");
    expect(open).not.toHaveBeenCalled();
    expect(screen.getByText("npm test")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /批准一次/ }));
    await waitFor(() => expect(respond).toHaveBeenCalledWith("17", "accept"));
  });

  it("uses safe board drops for start and rejects direct drag-to-complete", async () => {
    const start = vi.spyOn(backend, "startCodexTask").mockResolvedValue(dashboard.tasks[1]);
    const errors: string[] = [];
    const run = async (_key: string, action: () => Promise<unknown>) => {
      try { await action(); return true; }
      catch (reason) { errors.push(reason instanceof Error ? reason.message : String(reason)); return false; }
    };
    render(<ExecutionView dashboard={dashboard} run={run} onOpenTask={vi.fn()} />);
    const card = screen.getByRole("button", { name: /补齐验收文档/ }).closest("article")!;
    const executing = screen.getByText("AI 处理中").closest("section")!;
    const completed = screen.getByText("已完成").closest("section")!;
    const values = new Map<string, string>();
    const dataTransfer = {
      effectAllowed: "move",
      dropEffect: "move",
      setData: (type: string, value: string) => values.set(type, value),
      getData: (type: string) => values.get(type) ?? "",
    } as unknown as DataTransfer;

    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.dragOver(executing, { dataTransfer });
    fireEvent.drop(executing, { dataTransfer });
    await waitFor(() => expect(start).toHaveBeenCalledWith("task-unscheduled", 1));

    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.dragOver(completed, { dataTransfer });
    fireEvent.drop(completed, { dataTransfer });
    await waitFor(() => expect(errors).toContain("不能通过拖拽制造完成或验收；请完成真实人工验收"));
  });

  it("persists a timeline pointer drag through the revisioned task update", async () => {
    const update = vi.spyOn(backend, "updateTask").mockResolvedValue(dashboard.tasks[0]);
    render(<ExecutionView dashboard={dashboard} run={async (_key, action) => { await action(); return true; }} onOpenTask={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /时间线/ }));
    const bar = screen.getByRole("button", { name: /打开或拖动任务 实现执行看板/ });
    fireEvent.pointerDown(bar, { pointerId: 1, button: 0, clientX: 100 });
    fireEvent.pointerMove(bar, { pointerId: 1, clientX: 150 });
    fireEvent.pointerUp(bar, { pointerId: 1, clientX: 150 });

    await waitFor(() => expect(update).toHaveBeenCalledWith("task-board", expect.objectContaining({
      expectedRevision: 1,
      plannedStartAt: "2026-08-25T00:00:00.000Z",
      plannedEndAt: "2026-08-27T23:59:59.000Z",
    })));
  });
});
