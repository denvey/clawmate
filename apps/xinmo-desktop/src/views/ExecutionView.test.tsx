// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExecutionView } from "./ExecutionView";
import * as backend from "../lib/backend";
import type { DashboardState, DesktopAiSessionRuntime, DesktopTask } from "../types";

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
  codexProjects: [{ id: "codex-clawmate", name: "ClawMate", workspacePath: "/Users/denvey/Workspace/Coding/Personal/clawmate", createdAt: "", updatedAt: "" }],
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

Object.defineProperties(HTMLElement.prototype, {
  hasPointerCapture: { configurable: true, value: () => false },
  setPointerCapture: { configurable: true, value: () => undefined },
  releasePointerCapture: { configurable: true, value: () => undefined },
  scrollIntoView: { configurable: true, value: () => undefined },
});

describe("ExecutionView", () => {
  const external: DesktopAiSessionRuntime = {
    provider: "codex", sessionId: "019f7487-788d-71c1-b883-2a65c3c78276", title: "外部会话等待确认",
    state: "waiting_input", updatedAt: "2026-10-09T08:00:00Z", questions: ["确认下一步范围？"],
    cwd: "/Users/denvey/Workspace/Coding/Personal/clawmate", source: "hooks",
  };

  it("counts external sessions in active columns and opens the exact session without task actions", async () => {
    const open = vi.spyOn(backend, "openAiSession").mockResolvedValue(undefined);
    const onOpenTask = vi.fn();
    const sessionDashboard = { ...dashboard, tasks: [], taskRuntimes: [], aiSessions: [external, { ...external, sessionId: "failed-claude", title: "Claude 失败会话", provider: "claude-code" as const, state: "failed" as const, questions: [] }] };
    render(<ExecutionView dashboard={sessionDashboard} run={async (_key, action) => { await action(); return true; }} onOpenTask={onOpenTask} />);
    expect(screen.getByText("0 项任务 · 2 个 AI 会话 · 2 项需要你处理 · 0 项任务已排期")).toBeTruthy();
    const waiting = screen.getByText("需要你处理").closest("section")!;
    expect(within(waiting).getByText("2")).toBeTruthy();
    expect(within(waiting).queryByText("拖到这里或等待任务进入")).toBeNull();
    expect(screen.getByText("确认下一步范围？")).toBeTruthy();
    expect(screen.getByText("执行失败")).toBeTruthy();
    const card = screen.getByRole("button", { name: "展开 AI 会话 外部会话等待确认" }).closest("article")!;
    expect(card.querySelector<HTMLElement>(".execution-card__content")?.hidden).toBe(true);
    fireEvent.click(within(card).getByRole("button", { name: "展开 AI 会话 外部会话等待确认" }));
    expect(card.querySelector<HTMLElement>(".execution-card__content")?.hidden).toBe(false);
    expect(within(card).getByRole("button", { name: "展开 AI 会话 外部会话等待确认" }).getAttribute("title")).toBe(`codex:${external.sessionId}`);
    expect(card.getAttribute("draggable")).toBe("false");
    expect(within(card).queryByText(/最后观测|最新观测/)).toBeNull();
    expect(within(card).getByTitle(new Date(external.updatedAt).toLocaleString("zh-CN"))).toBeTruthy();
    expect(within(card).queryByRole("button", { name: /中断|处理任务|开始/ })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "回原会话处理" }));
    await waitFor(() => expect(open).toHaveBeenCalledWith(external));
    expect(onOpenTask).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /时间线/ }));
    expect(screen.getByText("2 个 AI 会话未计入任务排期，其中 2 个需要你处理。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "查看 AI 会话看板" }));
    expect(screen.getByRole("button", { name: "展开 AI 会话 外部会话等待确认" })).toBeTruthy();
  });

  it("preserves title and detail slots across observation updates", () => {
    const url = "https://github.com/denvey/wordrhyme/pull/324";
    const session = { ...external, title: `[${url}](${url}) 评审一下这个 pr`, detail: undefined, questions: [] };
    const props = { run: async (_key: string, action: () => Promise<unknown>) => { await action(); return true; }, onOpenTask: vi.fn() };
    const { rerender } = render(<ExecutionView dashboard={{ ...dashboard, tasks: [], taskRuntimes: [], aiSessions: [session] }} {...props} />);
    const card = screen.getByRole("button", { name: "展开 AI 会话 wordrhyme #324 评审一下这个 pr" }).closest("article")!;
    expect(within(card).getByText("wordrhyme #324 评审一下这个 pr").getAttribute("title")).toBe(session.title);
    const slot = card.querySelector(".execution-session-card__detail");
    expect(slot).not.toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "展开 AI 会话 wordrhyme #324 评审一下这个 pr" }));
    rerender(<ExecutionView dashboard={{ ...dashboard, tasks: [], taskRuntimes: [], aiSessions: [{ ...session, detail: "已继续执行", questions: ["确认范围？"] }] }} {...props} />);
    expect(card.querySelector(".execution-session-card__detail")).toBe(slot);
    expect(slot?.getAttribute("title")).toBe("已继续执行\n确认范围？");
    expect(within(card).getByRole("button", { name: "展开 AI 会话 wordrhyme #324 评审一下这个 pr" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("groups preparation stages and keeps ended sessions waiting without review actions", () => {
    const groupedDashboard = {
      ...dashboard,
      tasks: [
        task({ id: "define", title: "准备要求", workflowState: "defining" as const }),
        task({ id: "ready", title: "准备执行", workflowState: "ready" as const }),
        task({ id: "changes", title: "修改要求", workflowState: "changes_requested" as const }),
        task({ id: "cancelled", title: "取消任务", status: "cancelled" as const }),
      ],
      taskRuntimes: [],
      aiSessions: [{ ...external, state: "idle" as const, questions: [] }, { ...external, sessionId: "completed-session", state: "completed" as const, title: "本轮已结束", questions: [] }],
    };
    render(<ExecutionView dashboard={groupedDashboard} run={async (_key, action) => { await action(); return true; }} onOpenTask={vi.fn()} />);
    expect(screen.getByText("3 项任务 · 2 个 AI 会话 · 2 项需要你处理 · 0 项任务已排期")).toBeTruthy();
    expect(document.querySelectorAll(".execution-column")).toHaveLength(4);
    const unstarted = screen.getByText("未开始").closest("section")!;
    expect(within(unstarted).getByText("3")).toBeTruthy();
    for (const text of ["需补充要求", "可以开始", "需修改"]) expect(within(unstarted).getByText(text)).toBeTruthy();
    expect(within(unstarted).getByRole("button", { name: "完善要求" })).toBeTruthy();
    expect(within(unstarted).getAllByRole("button", { name: "开始执行" })).toHaveLength(2);
    const waiting = screen.getByText("需要你处理").closest("section")!;
    expect(within(waiting).getAllByText("待确定")).toHaveLength(2);
    expect(within(waiting).getAllByRole("button", { name: "确认完成" })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "已核对" })).toBeNull();
    expect(screen.queryByText("取消任务")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /时间线/ }));
    expect(screen.queryByText("取消任务")).toBeNull();
    expect(screen.getByText("2 个 AI 会话未计入任务排期，其中 2 个需要你处理。")).toBeTruthy();
  });

  it("shows live planning in progress without changing task workflow or duplicating its session", () => {
    const planningTask = task({ title: "正在规划任务", workflowState: "defining", aiSession: external });
    const planningDashboard = {
      ...dashboard, tasks: [planningTask],
      taskRuntimes: [{ taskId: planningTask.id, provider: "codex" as const, threadId: external.sessionId, mode: "planning" as const, state: "running" as const, source: "hooks" as const, updatedAt: external.updatedAt }],
      aiSessions: [{ ...external, mode: "planning" as const, state: "running" as const }],
    };
    const props = { run: async (_key: string, action: () => Promise<unknown>) => { await action(); return true; }, onOpenTask: vi.fn() };
    const { rerender } = render(<ExecutionView dashboard={planningDashboard} {...props} />);
    const inProgress = screen.getByText("进行中").closest("section")!;
    expect(within(inProgress).getByRole("button", { name: "展开任务 正在规划任务" })).toBeTruthy();
    expect(within(inProgress).getByText("正在规划")).toBeTruthy();
    expect(within(inProgress).getByText("1")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "展开 AI 会话 外部会话等待确认" })).toBeNull();
    expect(planningTask.workflowState).toBe("defining");
    rerender(<ExecutionView dashboard={{ ...planningDashboard, taskRuntimes: planningDashboard.taskRuntimes.map((runtime) => ({ ...runtime, state: "idle" })), aiSessions: planningDashboard.aiSessions.map((session) => ({ ...session, state: "idle" })) }} {...props} />);
    const needsUser = screen.getByText("需要你处理").closest("section")!;
    expect(within(needsUser).getByRole("button", { name: "展开任务 正在规划任务" })).toBeTruthy();
    expect(within(needsUser).getByText("待确定")).toBeTruthy();
    expect(within(needsUser).getByText("1")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "展开 AI 会话 外部会话等待确认" })).toBeNull();
    expect(planningTask.workflowState).toBe("defining");
  });

  it("includes standalone Claude sessions in workspace filters and explains business filter scope", async () => {
    const user = userEvent.setup();
    render(<ExecutionView dashboard={{ ...dashboard, aiSessions: [external, { ...external, provider: "claude-code", sessionId: "claude-same-directory", title: "同目录 Claude 会话" }] }} run={async (_key, action) => { await action(); return true; }} onOpenTask={vi.fn()} />);
    await user.click(screen.getByRole("combobox", { name: "任务归属" }));
    await user.click(screen.getByRole("option", { name: "ClawMate" }));
    expect(screen.getByRole("button", { name: "展开 AI 会话 同目录 Claude 会话" })).toBeTruthy();
    expect(screen.getByText("1 项任务 · 2 个 AI 会话 · 2 项需要你处理 · 1 项任务已排期")).toBeTruthy();
    await user.click(screen.getByRole("combobox", { name: "任务归属" }));
    await user.click(screen.getByRole("option", { name: "桌面执行中心" }));
    expect(screen.queryByRole("button", { name: "展开 AI 会话 外部会话等待确认" })).toBeNull();
    expect(screen.getByText(/业务归属筛选仅显示任务/)).toBeTruthy();
  });

  it("opens tasks from the derived board and switches to the timeline", () => {
    const onOpenTask = vi.fn();
    render(<ExecutionView dashboard={dashboard} run={async (_key, action) => { await action(); return true; }} onOpenTask={onOpenTask} />);

    expect(screen.getByText("进行中")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "展开任务 实现执行看板" }));
    expect(onOpenTask).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "展开任务 实现执行看板" }).getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "查看任务进度 实现执行看板" }));
    expect(onOpenTask).toHaveBeenCalledWith("task-board");

    fireEvent.click(screen.getByRole("button", { name: /时间线/ }));
    expect(screen.getByLabelText("甘特图时间轴，可水平滚动")).toBeTruthy();
    expect(screen.getByText("未排期")).toBeTruthy();
    expect(screen.getByRole("button", { name: "展开任务 补齐验收文档" })).toBeTruthy();
  });

  it("shows only controller connection controls and no global Codex workspace input", () => {
    render(<ExecutionView dashboard={dashboard} run={async (_key, action) => { await action(); return true; }} onOpenTask={vi.fn()} />);

    expect(screen.getByRole("region", { name: "Codex 本地会话控制器" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "连接 Codex" })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: /工作区|目录/ })).toBeNull();
  });

  it("uses one task-assignment filter and filters by the registered Codex workspace", async () => {
    const user = userEvent.setup();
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
    expect(screen.getByRole("button", { name: "展开任务 实现执行看板" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "展开任务 补齐验收文档" })).toBeNull();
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

    fireEvent.click(screen.getByRole("button", { name: "完善要求" }));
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
        source: "controller" as const,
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
    fireEvent.click(screen.getByRole("button", { name: "展开任务 实现执行看板" }));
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
    const card = screen.getByRole("button", { name: "展开任务 补齐验收文档" }).closest("article")!;
    const executing = screen.getByText("进行中").closest("section")!;
    const unstarted = screen.getByText("未开始").closest("section")!;
    const completed = screen.getByText("已完成").closest("section")!;
    const values = new Map<string, string>();
    const dataTransfer = {
      effectAllowed: "move",
      dropEffect: "move",
      setData: (type: string, value: string) => values.set(type, value),
      getData: (type: string) => values.get(type) ?? "",
    } as unknown as DataTransfer;

    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.drop(unstarted, { dataTransfer });
    await waitFor(() => expect(errors).toContain("任务已经在这一列"));
    expect(start).not.toHaveBeenCalled();

    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.dragOver(executing, { dataTransfer });
    expect(dataTransfer.dropEffect).toBe("move");
    fireEvent.drop(executing, { dataTransfer });
    await waitFor(() => expect(start).toHaveBeenCalledWith("task-unscheduled", 1));

    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.dragOver(completed, { dataTransfer });
    expect(dataTransfer.dropEffect).toBe("none");
    fireEvent.drop(completed, { dataTransfer });
    await waitFor(() => expect(errors).toContain("不能通过拖拽制造完成或验收；请完成真实人工验收"));
  });

  it("confirms only ended standalone sessions and returns resumed sessions to progress", async () => {
    const confirm = vi.spyOn(backend, "confirmAiSession").mockResolvedValue();
    const open = vi.spyOn(backend, "openAiSession").mockResolvedValue(undefined);
    const session = { ...external, state: "idle" as const, questions: [] };
    const props = { run: async (_key: string, action: () => Promise<unknown>) => { await action(); return true; }, onOpenTask: vi.fn() };
    const current = { ...dashboard, tasks: [], taskRuntimes: [], aiSessions: [session] };
    const { rerender } = render(<ExecutionView dashboard={current} {...props} />);
    const card = screen.getByRole("button", { name: `展开 AI 会话 ${session.title}` }).closest("article")!;
    expect(card.getAttribute("draggable")).toBe("true");
    expect(within(card).getByRole("button", { name: `展开 AI 会话 ${session.title}` }).getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(within(card).getByRole("button", { name: "打开原会话" }));
    await waitFor(() => expect(open).toHaveBeenCalledWith(session));
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.click(within(card).getByRole("button", { name: "确认完成" }));
    await waitFor(() => expect(confirm).toHaveBeenCalledWith(session));
    rerender(<ExecutionView dashboard={{ ...current, aiSessions: [{ ...session, confirmedAt: "2026-10-09T09:00:00Z" }] }} {...props} />);
    const completed = document.querySelector(".column-completed")! as HTMLElement;
    expect(within(completed).getByRole("button", { name: `展开 AI 会话 ${session.title}` })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "确认完成" })).toBeNull();
    rerender(<ExecutionView dashboard={{ ...current, aiSessions: [{ ...session, state: "running", confirmedAt: undefined }] }} {...props} />);
    expect(within(document.querySelector(".column-executing")! as HTMLElement).getByText(session.title!)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "确认完成" })).toBeNull();
  });

  it("returns an awaiting-acceptance business task to preparation through the existing revisioned action", async () => {
    const awaiting = task({ workflowState: "awaiting_acceptance" });
    const changes = vi.spyOn(backend, "requestCodexChanges").mockResolvedValue(awaiting);
    render(<ExecutionView dashboard={{ ...dashboard, tasks: [awaiting], taskRuntimes: [] }} run={async (_key, action) => { await action(); return true; }} onOpenTask={vi.fn()} />);
    const values = new Map<string, string>();
    const dataTransfer = { effectAllowed: "move", dropEffect: "move", setData: (type: string, value: string) => values.set(type, value), getData: (type: string) => values.get(type) ?? "" } as unknown as DataTransfer;
    const card = screen.getByRole("button", { name: `展开任务 ${awaiting.title}` }).closest("article")!;
    expect(card.getAttribute("draggable")).toBe("true");
    fireEvent.dragStart(card, { dataTransfer });
    const unstarted = document.querySelector(".column-unstarted")!;
    fireEvent.dragOver(unstarted, { dataTransfer });
    expect(dataTransfer.dropEffect).toBe("move");
    fireEvent.drop(unstarted, { dataTransfer });
    await waitFor(() => expect(changes).toHaveBeenCalledWith(awaiting.id, "用户从执行看板将任务退回修改", awaiting.revision));
  });

  it("confirms a standalone ended session through drag but blocks active and owned sessions", async () => {
    const confirm = vi.spyOn(backend, "confirmAiSession").mockResolvedValue();
    const session = { ...external, state: "idle" as const, questions: [] };
    const errors: string[] = [];
    const run = async (_key: string, action: () => Promise<unknown>) => {
      try { await action(); return true; } catch (error) { errors.push(String(error)); return false; }
    };
    const props = { run, onOpenTask: vi.fn() };
    const current = { ...dashboard, tasks: [], taskRuntimes: [], aiSessions: [session] };
    const { rerender } = render(<ExecutionView dashboard={current} {...props} />);
    const values = new Map<string, string>();
    const dataTransfer = { effectAllowed: "move", dropEffect: "move", setData: (type: string, value: string) => values.set(type, value), getData: (type: string) => values.get(type) ?? "" } as unknown as DataTransfer;
    let card = screen.getByRole("button", { name: `展开 AI 会话 ${session.title}` }).closest("article")!;
    const completed = document.querySelector(".column-completed")!;
    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.dragEnter(completed, { dataTransfer });
    expect(completed.classList.contains("is-drop-target")).toBe(true);
    fireEvent.dragOver(completed, { dataTransfer });
    expect(dataTransfer.dropEffect).toBe("move");
    fireEvent.drop(completed, { dataTransfer });
    await waitFor(() => expect(confirm).toHaveBeenCalledWith(session));
    confirm.mockClear();
    for (const update of [
      { ...current, aiSessions: [{ ...session, state: "running" as const }] },
      { ...current, tasks: [task({ aiSession: session, workflowState: "awaiting_acceptance" })] },
    ]) {
      rerender(<ExecutionView dashboard={update} {...props} />);
      card = screen.getByRole("button", { name: `展开 AI 会话 ${session.title}` }).closest("article")!;
      expect(card.getAttribute("draggable")).toBe("false");
      expect(screen.queryByRole("button", { name: "确认完成" })).toBeNull();
      fireEvent.dragStart(card, { dataTransfer });
      fireEvent.dragOver(completed, { dataTransfer });
      expect(dataTransfer.dropEffect).toBe("none");
      fireEvent.drop(completed, { dataTransfer });
    }
    await waitFor(() => expect(errors).toHaveLength(2));
    expect(confirm).not.toHaveBeenCalled();
  });

  it("shows the latest five completed tasks and sessions together and expands history", () => {
    const tasks = Array.from({ length: 4 }, (_, index) => task({
      id: `done-${index}`, title: `完成任务 ${index}`, status: "completed", priority: 4 - index,
      completedAt: `2026-10-0${index + 5}T08:00:00Z`,
    }));
    const aiSessions = Array.from({ length: 3 }, (_, index) => ({
      ...external, sessionId: `done-session-${index}`, title: `完成会话 ${index}`, state: "idle" as const,
      confirmedAt: `2026-10-${index + 10}T08:00:00Z`,
    }));
    render(<ExecutionView dashboard={{ ...dashboard, tasks, aiSessions, taskRuntimes: [] }} run={async () => true} onOpenTask={vi.fn()} />);
    const completed = document.querySelector(".column-completed")! as HTMLElement;
    expect(completed.querySelectorAll("article")).toHaveLength(5);
    expect(within(completed).queryByText("完成任务 0")).toBeNull();
    expect(within(completed).queryByText("完成任务 1")).toBeNull();
    expect([...completed.querySelectorAll(".execution-card__summary strong")].map((node) => node.textContent)).toEqual([
      "完成会话 2", "完成会话 1", "完成会话 0", "完成任务 3", "完成任务 2",
    ]);
    fireEvent.click(within(completed).getByRole("button", { name: "查看完成历史（7 项）" }));
    expect(completed.querySelectorAll("article")).toHaveLength(7);
    fireEvent.click(within(completed).getByRole("button", { name: "收起完成历史" }));
    expect(completed.querySelectorAll("article")).toHaveLength(5);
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
