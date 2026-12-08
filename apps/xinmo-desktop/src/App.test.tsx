// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App, { ConfirmationDialog, DeviationAlertBanner, GoalsView, LegacyTimeEntryBanner, TaskRow, TodayView } from "./App";
import { DailyPlanEditor, TaskEditor } from "./components/TaskEditor";
import { ConfirmationContext } from "./components/Confirmation";
import { InboxView } from "./components/InboxDrawer";
import type { ConfirmationOptions } from "./components/Confirmation";
import * as backend from "./lib/backend";
import { endFocusSession, getDashboardState, toggleTask } from "./lib/backend";
import { FEISHU_OKR_HOME_URL } from "./lib/external-links";
import type { DesktopTask } from "./types";

beforeEach(() => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const task: DesktopTask = {
  id: "task-row-test",
  title: "完成交互重设计",
  status: "todo",
  priority: 2,
  tier: "frog",
  estimatedPomodoros: 1,
  completedPomodoros: 0,
  classificationStatus: "classified",
  classificationLocked: false,
  originType: "desktop",
  provider: "local",
  revision: 1,
  syncState: "synced",
};

describe("desktop interaction model", () => {
  it("uses an in-app confirmation dialog instead of window.confirm", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmationDialog
        options={{
          title: "切换专注任务？",
          message: "已经记录的时间会保留。",
          confirmLabel: "结束并开始",
          action: vi.fn(),
        }}
        busy={false}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByRole("alertdialog")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "结束并开始" }));
    expect(onConfirm).toHaveBeenCalledOnce();
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("does not pretend a removed focus task is today's first task", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const nextTask = dashboard.tasks.find((item) => item.status === "todo")!;
    dashboard.focusSession = {
      id: "focus-orphan",
      phase: "focus",
      status: "paused",
      remainingSeconds: 24 * 60 + 51,
      totalSeconds: 25 * 60,
      taskId: "removed-task",
      taskTitle: "完成报价列表",
      elapsedSeconds: 9,
      completedFocusSessions: 3,
      supervisionStatus: "paused",
    };
    dashboard.dailyPlan = {
      date: dashboard.dailySummary.date,
      taskIds: [nextTask.id],
      revision: 1,
      syncState: "synced",
    };
    const onStartTask = vi.fn();
    const onResume = vi.fn();

    render(
      <TodayView
        dashboard={dashboard}
        busy={false}
        run={async () => true}
        onOpenSettings={vi.fn()}
        onOpenTask={vi.fn()}
        onStartTask={onStartTask}
        onPause={vi.fn()}
        onResume={onResume}
        onEnd={vi.fn()}
      />,
    );

    expect(screen.getByText("完成报价列表")).toBeTruthy();
    expect(screen.getByText("原任务已从任务列表移除，可结束本轮或开始下一项")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "原任务已移除，开始推荐任务" }));
    expect(onStartTask).toHaveBeenCalledWith(nextTask);
    expect(onResume).not.toHaveBeenCalled();
  });

  it("keeps task management available when the task list is empty", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    dashboard.tasks = [];
    dashboard.dailyCandidates = [];
    dashboard.dailyPlan = {
      date: dashboard.dailySummary.date,
      taskIds: [],
      note: "先写下今天的意图",
      revision: 1,
      syncState: "synced",
    };
    dashboard.dailySummary = {
      ...dashboard.dailySummary,
      planned: 0,
      completed: 0,
      completionRate: 0,
      plannedTaskIds: [],
      completedTaskIds: [],
    };

    render(
      <TodayView
        dashboard={dashboard}
        busy={false}
        run={async () => true}
        onOpenSettings={vi.fn()}
        onOpenTask={vi.fn()}
        onStartTask={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onEnd={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "安排今天" }));
    expect(screen.getByRole("dialog", { name: "安排今天" })).toBeTruthy();
    expect(screen.getByDisplayValue("先写下今天的意图")).toBeTruthy();
  });

  it("explains a legacy timer conflict and offers an actionable continue button", async () => {
    const user = userEvent.setup();
    const onContinue = vi.fn();
    const onEnd = vi.fn();
    render(
      <LegacyTimeEntryBanner
        entry={{
          id: "legacy-1",
          taskId: "different-task",
          description: "整理另一份材料",
          startedAt: new Date().toISOString(),
          elapsedSeconds: 79 * 60,
        }}
        focus={{
          id: "focus-1",
          phase: "focus",
          status: "paused",
          remainingSeconds: 24 * 60,
          totalSeconds: 25 * 60,
          taskId: task.id,
          taskTitle: task.title,
          elapsedSeconds: 60,
          completedFocusSessions: 0,
          supervisionStatus: "paused",
        }}
        busy={false}
        onContinue={onContinue}
        onConvert={vi.fn()}
        onEnd={onEnd}
      />,
    );

    expect(screen.getByText("另一项任务仍在计时")).toBeTruthy();
    expect(screen.getByText(/继续当前专注前需要先处理/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "转为专注" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "保存旧计时并继续" }));
    expect(onContinue).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "仅结束旧计时" }));
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it("does not show a legacy conflict when the paused focus uses the same task", async () => {
    const dashboard = await getDashboardState();
    const focusTask = dashboard.tasks[0];
    dashboard.focusSession = {
      id: "focus-same-task",
      phase: "focus",
      status: "paused",
      remainingSeconds: 20 * 60,
      totalSeconds: 25 * 60,
      taskId: focusTask.id,
      taskTitle: focusTask.title,
      elapsedSeconds: 5 * 60,
      completedFocusSessions: 0,
      supervisionStatus: "paused",
    };
    dashboard.legacyTimeEntry = {
      id: "legacy-same-task",
      taskId: focusTask.id,
      description: focusTask.title,
      startedAt: new Date().toISOString(),
      elapsedSeconds: 9 * 60,
    };

    render(
      <TodayView dashboard={dashboard} busy={false} run={async () => true}
        onOpenSettings={vi.fn()} onOpenTask={vi.fn()} onStartTask={vi.fn()}
        onPause={vi.fn()} onResume={vi.fn()} onEnd={vi.fn()} />,
    );

    expect(screen.queryByText("另一项任务仍在计时")).toBeNull();
    expect(screen.queryByRole("button", { name: "保存旧计时并继续" })).toBeNull();
    expect(screen.getByText("专注已暂停")).toBeTruthy();
  });

  it("shows a non-blocking deviation warning with return and dismiss actions", async () => {
    const user = userEvent.setup();
    const onReturnToTask = vi.fn();
    const onDismiss = vi.fn();
    render(
      <DeviationAlertBanner
        alert={{
          activityId: "activity-1",
          focusSessionId: "focus-1",
          taskId: "task-row-test",
          taskTitle: "完成交互重设计",
          detectedAt: new Date().toISOString(),
          note: "当前活动与任务不一致 · 已删除原始截屏",
        }}
        onReturnToTask={onReturnToTask}
        onDismiss={onDismiss}
      />,
    );

    expect(screen.getByRole("alert").getAttribute("aria-live")).toBe("assertive");
    expect(screen.getByText("检测到可能偏离“完成交互重设计”")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "回到任务" }));
    expect(onReturnToTask).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "关闭偏离提醒" }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("uses the task body for details and the trailing control for focus", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onFocus = vi.fn();
    const onToggle = vi.fn();
    render(
      <TaskRow
        task={task}
        active={false}
        paused={false}
        planned
        busy={false}
        onOpen={onOpen}
        onFocus={onFocus}
        onToggle={onToggle}
      />,
    );

    await user.click(screen.getByRole("button", { name: "完成任务 完成交互重设计" }));
    expect(onToggle).toHaveBeenCalledWith(task);
    expect(onOpen).not.toHaveBeenCalled();
    expect(onFocus).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "打开任务 完成交互重设计" }));
    expect(onOpen).toHaveBeenCalledWith(task.id);
    expect(onFocus).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "开始专注 完成交互重设计" }));
    expect(onFocus).toHaveBeenCalledWith(task);

    onOpen.mockClear();
    screen.getByRole("button", { name: "打开任务 完成交互重设计" }).focus();
    await user.keyboard("{Enter}");
    expect(onOpen).toHaveBeenCalledWith(task.id);
  });

  it("shows frog and tadpole marks inline with task titles", () => {
    const props = {
      active: false,
      paused: false,
      planned: true,
      busy: false,
      onOpen: vi.fn(),
      onFocus: vi.fn(),
      onToggle: vi.fn(),
    };
    const { rerender } = render(<TaskRow {...props} task={{ ...task, tier: "frog" }} />);
    expect(screen.getByRole("button", { name: "打开任务 完成交互重设计" }).querySelector(".task-title")?.textContent)
      .toBe("🐸完成交互重设计");

    rerender(<TaskRow {...props} task={{ ...task, tier: "habit" }} />);
    expect(screen.getByRole("button", { name: "打开任务 完成交互重设计" }).querySelector(".task-title")?.textContent)
      .toBe("•〰完成交互重设计");
    expect(screen.getByText("•〰 蝌蚪")).toBeTruthy();
  });

  it("keeps internal task details separate from the Feishu link", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onFocus = vi.fn();
    const onOpenExternal = vi.fn();
    const feishuTask = {
      ...task,
      provider: "feishu",
      externalUrl: "https://applink.feishu.cn/client/todo/detail?guid=task-row-test",
    };
    render(
      <TaskRow
        task={feishuTask}
        active={false}
        paused={false}
        planned={false}
        busy={false}
        onOpen={onOpen}
        onFocus={onFocus}
        onOpenExternal={onOpenExternal}
        onToggle={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "在飞书中打开 完成交互重设计" }));
    expect(onOpenExternal).toHaveBeenCalledWith(feishuTask);
    expect(onOpen).not.toHaveBeenCalled();
    expect(onFocus).not.toHaveBeenCalled();
  });

  it("keeps a visible Feishu entry when a task has no direct URL", async () => {
    const user = userEvent.setup();
    const onOpenExternal = vi.fn();
    const feishuTask = { ...task, provider: "feishu" };
    render(
      <TaskRow
        task={feishuTask}
        active={false}
        paused={false}
        planned={false}
        busy={false}
        onOpen={vi.fn()}
        onFocus={vi.fn()}
        onOpenExternal={onOpenExternal}
        onToggle={vi.fn()}
      />,
    );

    expect(screen.getByText("飞书")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "在飞书中打开 完成交互重设计" }));
    expect(onOpenExternal).toHaveBeenCalledWith(feishuTask);
  });

  it("keeps the Feishu link on a logically merged local task", async () => {
    const user = userEvent.setup();
    const onOpenExternal = vi.fn();
    const mergedTask = {
      ...task,
      provider: "local",
      externalUrl: "https://applink.feishu.cn/client/todo/detail?guid=merged-task",
    };
    render(
      <TaskRow
        task={mergedTask}
        active={false}
        paused={false}
        planned={false}
        busy={false}
        onOpen={vi.fn()}
        onFocus={vi.fn()}
        onOpenExternal={onOpenExternal}
        onToggle={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "在飞书中打开 完成交互重设计" }));
    expect(onOpenExternal).toHaveBeenCalledWith(mergedTask);
  });

  it("shows a pending-acceptance Codex task without allowing direct completion", async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    const codexTask: DesktopTask = {
      ...task,
      codexThreadId: "019f7487-788d-71c1-b883-2a65c3c78274",
      workflowState: "awaiting_acceptance",
      acceptanceCriteria: ["从心魔返回原 Codex 主任务"],
      acceptanceEvidence: ["深链回归通过"],
    };
    render(
      <TaskRow
        task={codexTask}
        active={false}
        paused={false}
        planned
        busy={false}
        onOpen={vi.fn()}
        onFocus={vi.fn()}
        onToggle={onToggle}
      />,
    );

    expect(screen.getByText("待验收")).toBeTruthy();
    const completion = screen.getByRole("button", { name: /需要先完成人工验收/ });
    expect((completion as HTMLButtonElement).disabled).toBe(true);
    await user.click(completion);
    expect(onToggle).not.toHaveBeenCalled();
  });

  it("opens the bound Codex main task from task details and shows acceptance evidence", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const onOpenCodex = vi.fn();
    const codexTask: DesktopTask = {
      ...task,
      codexThreadId: "019f7487-788d-71c1-b883-2a65c3c78274",
      workflowState: "awaiting_acceptance",
      acceptanceCriteria: ["从心魔返回原 Codex 主任务"],
      acceptanceEvidence: ["深链回归通过"],
    };
    render(
      <TaskEditor
        task={codexTask}
        dashboard={dashboard}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
        onOpenExternal={vi.fn()}
        onOpenCodex={onOpenCodex}
      />,
    );

    expect(screen.getByText("等待人工验收")).toBeTruthy();
    expect(screen.getByText("从心魔返回原 Codex 主任务")).toBeTruthy();
    expect(screen.getByText("深链回归通过")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "返回 Codex" }));
    expect(onOpenCodex).toHaveBeenCalledWith(codexTask);
  });

  it("registers and selects a Codex project from the task editor before saving", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const project = {
      id: "codex-project-preview-test",
      name: "浏览器预览项目",
      workspacePath: "/preview/codex-project-test",
      createdAt: "2026-08-23T00:00:00.000Z",
      updatedAt: "2026-08-23T00:00:00.000Z",
    };
    const pick = vi.fn().mockResolvedValue(project);
    const update = vi.spyOn(backend, "updateTask").mockImplementation(async (_id, input) => ({
      ...task,
      codexProjectId: input.codexProjectId ?? undefined,
      revision: task.revision + 1,
    }));

    render(
      <TaskEditor
        task={task}
        dashboard={{ ...dashboard, codexProjects: [] }}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
        onOpenExternal={vi.fn()}
        onOpenCodex={vi.fn()}
        onPickCodexProject={pick}
      />,
    );

    expect(screen.getByText("未选择工作目录时仍可保存任务，但不能启动 Codex。")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "选择文件夹" }));
      await pick.mock.results[0]!.value;
    });
    expect(pick).toHaveBeenCalledOnce();
    expect(await screen.findByText(project.workspacePath)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(task.id, expect.objectContaining({
      codexProjectId: project.id,
    })));
  });

  it("creates a direct task only after the new-task editor is saved", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const draft = { ...task, id: "new-task-draft", title: "", revision: 0 };
    const created = { ...task, id: "direct-task", title: "直接创建的任务", revision: 1 };
    const create = vi.spyOn(backend, "createTask").mockResolvedValue(created);
    const update = vi.spyOn(backend, "updateTask").mockImplementation(async (_id, input) => {
      const { expectedRevision: _expectedRevision, codexProjectId, ...fields } = input;
      return {
        ...created,
        ...fields,
        codexProjectId: codexProjectId ?? undefined,
        revision: 2,
      };
    });
    const onSaved = vi.fn().mockResolvedValue(undefined);

    render(
      <TaskEditor
        task={draft}
        dashboard={dashboard}
        creating
        addToTodayOnCreate
        onClose={vi.fn()}
        onSaved={onSaved}
        onDeleted={vi.fn()}
        onOpenExternal={vi.fn()}
        onOpenCodex={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "新建任务" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "删除任务" })).toBeNull();
    expect(create).not.toHaveBeenCalled();
    await user.type(screen.getByRole("textbox", { name: "标题" }), "直接创建的任务");
    await user.click(screen.getByRole("button", { name: "创建任务" }));

    await waitFor(() => expect(create).toHaveBeenCalledWith("直接创建的任务", {
      projectId: undefined,
      keyResultId: undefined,
      addToToday: true,
    }));
    expect(update).toHaveBeenCalledWith("direct-task", expect.objectContaining({
      expectedRevision: 1,
      title: "直接创建的任务",
    }));
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: "direct-task" }));
  });

  it("uses AI to fill the execution definition and saves it as ready", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const project = dashboard.codexProjects?.[0];
    expect(project).toBeTruthy();
    const definingTask: DesktopTask = {
      ...task,
      workflowState: "defining",
      codexProjectId: project!.id,
    };
    const improve = vi.spyOn(backend, "improveTaskDraft").mockResolvedValue({
      title: "完成可跟踪的 Codex 任务规划",
      description: "在心魔中补齐任务定义，并复用同一条 Codex 主会话。",
      acceptanceCriteria: ["规划完成后仍停留在待定义", "确认后可保存为待执行"],
      suggestedSteps: [],
      analyzedBy: "openclaw",
    });
    vi.spyOn(backend, "updateTask").mockImplementation(async (_id, input) => ({
      ...definingTask,
      title: input.title,
      description: input.description,
      revision: 2,
    }));
    const saveDefinition = vi.spyOn(backend, "saveCodexTaskDefinition").mockImplementation(async (_id, _revision, criteria) => ({
      ...definingTask,
      title: "完成可跟踪的 Codex 任务规划",
      description: "在心魔中补齐任务定义，并复用同一条 Codex 主会话。",
      acceptanceCriteria: criteria,
      workflowState: "ready",
      revision: 3,
    }));

    render(
      <TaskEditor
        task={definingTask}
        dashboard={dashboard}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
        onOpenExternal={vi.fn()}
        onOpenCodex={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "AI 补齐" }));
    expect(improve).toHaveBeenCalledWith({
      title: definingTask.title,
      description: undefined,
      acceptanceCriteria: [],
    });
    expect((screen.getByLabelText("任务说明") as HTMLTextAreaElement).value).toBe("在心魔中补齐任务定义，并复用同一条 Codex 主会话。");
    expect((screen.getByLabelText("验收标准 1") as HTMLInputElement).value).toBe("规划完成后仍停留在待定义");
    expect((screen.getByLabelText("验收标准 2") as HTMLInputElement).value).toBe("确认后可保存为待执行");
    await user.click(screen.getByRole("button", { name: "保存为待执行" }));

    await waitFor(() => expect(saveDefinition).toHaveBeenCalledWith(
      definingTask.id,
      2,
      ["规划完成后仍停留在待定义", "确认后可保存为待执行"],
      true,
    ));
  });

  it("re-optimizes the edited definition through a preview before replacing it", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const definingTask: DesktopTask = {
      ...task,
      workflowState: "defining",
      description: "保留现有范围，只优化表达。",
      acceptanceCriteria: ["当前结果可以人工核对"],
    };
    const improve = vi.spyOn(backend, "improveTaskDraft").mockResolvedValue({
      title: "完成任务定义优化并确认可执行",
      description: "保留现有范围，并明确最终可交付结果。",
      acceptanceCriteria: ["任务范围与原意一致", "每条结果均可人工核对"],
      suggestedSteps: [],
      reason: "已基于当前说明和验收标准收敛表达。",
      analyzedBy: "openclaw",
    });

    render(
      <TaskEditor
        task={definingTask}
        dashboard={dashboard}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
        onOpenExternal={vi.fn()}
        onOpenCodex={vi.fn()}
      />,
    );

    const description = screen.getByLabelText("任务说明") as HTMLTextAreaElement;
    const criterion = screen.getByLabelText("验收标准 1") as HTMLInputElement;
    await user.clear(description);
    await user.type(description, "保留手工修改后的范围和约束。");
    await user.clear(criterion);
    await user.type(criterion, "手工修改后的结果可以核对");
    await user.click(screen.getByRole("button", { name: "AI 再优化" }));

    expect(improve).toHaveBeenCalledWith({
      title: definingTask.title,
      description: "保留手工修改后的范围和约束。",
      acceptanceCriteria: ["手工修改后的结果可以核对"],
    });
    expect(description.value).toBe("保留手工修改后的范围和约束。");
    expect(criterion.value).toBe("手工修改后的结果可以核对");
    expect(screen.getByRole("region", { name: "AI 优化预览" })).toBeTruthy();
    expect(screen.getByText("保留现有范围，并明确最终可交付结果。")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "暂不采用" }));
    expect(description.value).toBe("保留手工修改后的范围和约束。");
    expect(screen.queryByRole("region", { name: "AI 优化预览" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "AI 再优化" }));
    await user.click(await screen.findByRole("button", { name: "应用优化" }));
    expect((screen.getByLabelText("任务说明") as HTMLTextAreaElement).value).toBe("保留现有范围，并明确最终可交付结果。");
    expect((screen.getByLabelText("验收标准 1") as HTMLInputElement).value).toBe("任务范围与原意一致");
    expect((screen.getByLabelText("验收标准 2") as HTMLInputElement).value).toBe("每条结果均可人工核对");
  });

  it("opens Codex planning without requiring a completed definition", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const project = dashboard.codexProjects?.[0];
    expect(project).toBeTruthy();
    const roughTask: DesktopTask = {
      ...task,
      workflowState: "defining",
      codexProjectId: project!.id,
    };
    vi.spyOn(backend, "updateTask").mockResolvedValue({ ...roughTask, revision: 2 });
    const openPlanning = vi.spyOn(backend, "openCodexPlanning").mockResolvedValue();
    const onOpenCodex = vi.fn();

    render(
      <TaskEditor
        task={roughTask}
        dashboard={dashboard}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
        onOpenExternal={vi.fn()}
        onOpenCodex={onOpenCodex}
      />,
    );

    await user.click(screen.getByRole("button", { name: "去 Codex 规划" }));
    await waitFor(() => expect(openPlanning).toHaveBeenCalledWith(roughTask.id));
    expect(onOpenCodex).not.toHaveBeenCalled();
  });

  it("starts controller-owned execution without opening the same Codex task", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const project = dashboard.codexProjects?.[0];
    expect(project).toBeTruthy();
    const readyTask: DesktopTask = {
      ...task,
      workflowState: "ready",
      codexProjectId: project!.id,
      acceptanceCriteria: ["用户可以观察到执行结果"],
    };
    const updatedTask = { ...readyTask, revision: 2 };
    const definedTask = { ...updatedTask, revision: 3 };
    const executingTask: DesktopTask = {
      ...definedTask,
      codexThreadId: "019f7487-788d-71c1-b883-2a65c3c78274",
      workflowState: "executing",
      revision: 4,
    };
    vi.spyOn(backend, "updateTask").mockResolvedValue(updatedTask);
    vi.spyOn(backend, "saveCodexTaskDefinition").mockResolvedValue(definedTask);
    const start = vi.spyOn(backend, "startCodexTask").mockResolvedValue(executingTask);
    const onOpenCodex = vi.fn();
    const onSaved = vi.fn();

    render(
      <TaskEditor
        task={readyTask}
        dashboard={dashboard}
        onClose={vi.fn()}
        onSaved={onSaved}
        onDeleted={vi.fn()}
        onOpenExternal={vi.fn()}
        onOpenCodex={onOpenCodex}
      />,
    );

    await user.click(screen.getByRole("button", { name: "保存并开始 Codex" }));
    await waitFor(() => expect(start).toHaveBeenCalledWith(readyTask.id, definedTask.revision));
    expect(onOpenCodex).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledWith(executingTask);
  });

  it("locks the Codex project after a session is bound but lets legacy sessions choose once", async () => {
    const dashboard = await getDashboardState();
    const project = dashboard.codexProjects?.[0];
    expect(project).toBeTruthy();
    const lockedTask: DesktopTask = {
      ...task,
      codexThreadId: "019f7487-788d-71c1-b883-2a65c3c78274",
      codexProjectId: project!.id,
    };
    const view = render(
      <TaskEditor
        task={lockedTask}
        dashboard={dashboard}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
        onOpenExternal={vi.fn()}
        onOpenCodex={vi.fn()}
      />,
    );

    expect(screen.getByText(/工作目录已锁定/)).toBeTruthy();
    expect((screen.getByRole("combobox", { name: "Codex 工作目录" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "选择文件夹" }) as HTMLButtonElement).disabled).toBe(true);

    view.rerender(
      <TaskEditor
        task={{ ...lockedTask, codexProjectId: undefined }}
        dashboard={dashboard}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
        onOpenExternal={vi.fn()}
        onOpenCodex={vi.fn()}
      />,
    );
    expect(screen.getByText(/旧版已绑定会话/)).toBeTruthy();
    expect((screen.getByRole("combobox", { name: "Codex 工作目录" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("edits task priority and repairs an invalid legacy priority when saving", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const invalidPriorityTask: DesktopTask = { ...task, priority: -1 };
    const update = vi.spyOn(backend, "updateTask").mockImplementation(async (_id, input) => ({
      ...invalidPriorityTask,
      priority: input.priority,
      revision: invalidPriorityTask.revision + 1,
    }));

    render(
      <TaskEditor
        task={invalidPriorityTask}
        dashboard={dashboard}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
        onOpenExternal={vi.fn()}
        onOpenCodex={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "普通优先级" }).getAttribute("aria-pressed")).toBe("true");
    await user.click(screen.getByRole("button", { name: "高优先级" }));
    await user.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(update).toHaveBeenCalledWith(invalidPriorityTask.id, expect.objectContaining({
      priority: 3,
    })));
  });

  it("selects a project and its inherited target path through one task assignment control", async () => {
    const user = userEvent.setup();
    Object.defineProperties(HTMLElement.prototype, {
      hasPointerCapture: { configurable: true, value: () => false },
      setPointerCapture: { configurable: true, value: () => undefined },
      releasePointerCapture: { configurable: true, value: () => undefined },
      scrollIntoView: { configurable: true, value: () => undefined },
    });
    const dashboard = await getDashboardState();
    const project = dashboard.projects[0]!;
    const keyResult = dashboard.goals
      .flatMap((objective) => objective.keyResults)
      .find((item) => item.id === project.primaryKeyResultId)!;
    const update = vi.spyOn(backend, "updateTask").mockResolvedValue(task);

    render(
      <TaskEditor
        task={{ ...task, plannedStartAt: "2026-08-24T00:00:00.000Z" }}
        dashboard={dashboard}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
        onOpenExternal={vi.fn()}
        onOpenCodex={vi.fn()}
      />,
    );

    const assignment = screen.getByRole("combobox", { name: "任务归属" });
    await user.click(assignment);
    await user.click(screen.getByRole("option", { name: new RegExp(project.title) }));
    expect(assignment.textContent).toContain(project.title);
    expect(screen.getByText(new RegExp(`已选择项目“${project.title}”`))).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(update).toHaveBeenCalledWith(task.id, expect.objectContaining({
      projectId: project.id,
      keyResultId: keyResult.id,
      objectiveId: keyResult.objectiveId,
    })));
  });

  it("saves execution dates and task dependencies through the existing revisioned task update", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const dependency = dashboard.tasks.find((item) => item.id !== task.id && item.status !== "cancelled")!;
    const plannedTask: DesktopTask = {
      ...task,
      plannedStartAt: "2026-08-24T00:00:00.000Z",
      plannedEndAt: "2026-08-26T23:59:59.000Z",
      blockedByTaskIds: [],
      relatedTaskIds: [],
    };
    const update = vi.spyOn(backend, "updateTask").mockResolvedValue(plannedTask);

    render(
      <TaskEditor
        task={plannedTask}
        dashboard={dashboard}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
        onOpenExternal={vi.fn()}
        onOpenCodex={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "计划开始" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "计划完成" })).toBeTruthy();
    const dependencyGroup = screen.getByRole("group", { name: /前置任务/ });
    await user.click(within(dependencyGroup).getByRole("button", { name: "添加前置任务" }));
    await user.click(within(dependencyGroup).getByRole("checkbox", { name: dependency.title }));
    await user.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(update).toHaveBeenCalledWith(plannedTask.id, expect.objectContaining({
      expectedRevision: plannedTask.revision,
      plannedStartAt: expect.any(String),
      plannedEndAt: expect.any(String),
      blockedByTaskIds: [dependency.id],
      relatedTaskIds: [],
    })));
  });

  it("confirms manual acceptance with an optional note and completes the original task", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const onSaved = vi.fn().mockResolvedValue(undefined);
    const codexTask: DesktopTask = {
      ...task,
      codexThreadId: "019f7487-788d-71c1-b883-2a65c3c78274",
      workflowState: "defining",
    };
    const acceptedTask: DesktopTask = {
      ...codexTask,
      status: "completed",
      workflowState: "accepted",
      acceptanceSource: "manual",
    };
    const accept = vi.spyOn(backend, "acceptTask").mockResolvedValue(acceptedTask);
    let confirmation: ConfirmationOptions | undefined;

    render(
      <ConfirmationContext.Provider value={(options) => { confirmation = options; }}>
        <TaskEditor
          task={codexTask}
          dashboard={dashboard}
          onClose={vi.fn()}
          onSaved={onSaved}
          onDeleted={vi.fn()}
          onOpenExternal={vi.fn()}
          onOpenCodex={vi.fn()}
        />
      </ConfirmationContext.Provider>,
    );

    await user.type(screen.getByLabelText("验收说明（可选）"), "线下真实预览已确认");
    await user.click(screen.getByRole("button", { name: "确认人工验收并完成" }));
    expect(confirmation?.title).toBe("确认人工验收并完成？");
    expect(confirmation?.message).toMatch(/不会伪造 Codex 执行阶段或测试证据/);

    await act(async () => { await confirmation?.action(); });
    expect(accept).toHaveBeenCalledWith(
      codexTask.id,
      "线下真实预览已确认",
      true,
      codexTask.revision,
      false,
    );
    expect(onSaved).toHaveBeenCalledWith(acceptedTask);
  });

  it("asks for an explicit provider scope before deleting a linked task", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const linkedTask: DesktopTask = { ...task, linkedProvider: "feishu" };
    const remove = vi.spyOn(backend, "deleteTask").mockResolvedValue();
    const onDeleted = vi.fn().mockResolvedValue(undefined);
    let confirmation: ConfirmationOptions | undefined;
    render(
      <ConfirmationContext.Provider value={(options) => { confirmation = options; }}>
        <TaskEditor
          task={linkedTask}
          dashboard={dashboard}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          onDeleted={onDeleted}
          onOpenExternal={vi.fn()}
          onOpenCodex={vi.fn()}
        />
      </ConfirmationContext.Provider>,
    );

    await user.click(screen.getByRole("button", { name: "删除任务" }));
    expect(confirmation?.title).toBe("选择关联任务的删除范围");
    expect(confirmation?.choices?.map((choice) => choice.label)).toEqual([
      "仅删除心魔副本", "仅删除飞书副本", "两端都删除",
    ]);
    await act(async () => { await confirmation?.choices?.[1].action(); });
    expect(remove).toHaveBeenCalledWith(linkedTask.id, "feishu");
    expect(onDeleted).toHaveBeenCalledWith(linkedTask);
  });

  it("keeps acceptance available for a completed task that is still awaiting acceptance", async () => {
    const dashboard = await getDashboardState();
    const completedAwaiting: DesktopTask = {
      ...task,
      status: "completed",
      codexThreadId: "019f7487-788d-71c1-b883-2a65c3c78274",
      workflowState: "awaiting_acceptance",
    };
    render(
      <TaskEditor
        task={completedAwaiting}
        dashboard={dashboard}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
        onOpenExternal={vi.fn()}
        onOpenCodex={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "确认验收并完成" })).toBeTruthy();
  });

  it("offers manual acceptance for an unbound migrated legacy task", async () => {
    const dashboard = await getDashboardState();
    const legacy: DesktopTask = {
      ...task,
      originType: "migration",
      codexThreadId: undefined,
      workflowState: undefined,
    };
    render(
      <TaskEditor
        task={legacy}
        dashboard={dashboard}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
        onOpenExternal={vi.fn()}
        onOpenCodex={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "确认人工验收并完成" })).toBeTruthy();
  });

  it("repairs an unbound manual acceptance through the manual sync action", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const repair: DesktopTask = {
      ...task,
      status: "todo",
      workflowState: "accepted",
      acceptanceSource: "manual",
      codexThreadId: undefined,
    };
    const accept = vi.spyOn(backend, "acceptTask").mockResolvedValue({ ...repair, status: "completed" });
    let confirmation: ConfirmationOptions | undefined;
    render(
      <ConfirmationContext.Provider value={(options) => { confirmation = options; }}>
        <TaskEditor
          task={repair}
          dashboard={dashboard}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          onDeleted={vi.fn()}
          onOpenExternal={vi.fn()}
          onOpenCodex={vi.fn()}
        />
      </ConfirmationContext.Provider>,
    );
    await user.click(screen.getByRole("button", { name: "修复验收完成状态" }));
    await act(async () => { await confirmation?.action(); });
    expect(accept).toHaveBeenCalledWith(repair.id, "", true, repair.revision, false);
  });

  it("binds acceptance confirmation to the revision the user reviewed", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const onSaved = vi.fn();
    const initial: DesktopTask = {
      ...task,
      revision: 10,
      codexThreadId: "019f7487-788d-71c1-b883-2a65c3c78274",
      workflowState: "defining",
    };
    const accept = vi.spyOn(backend, "acceptTask").mockRejectedValue(
      new Error("任务交付状态已更新，请重新检查后验收"),
    );
    let confirmation: ConfirmationOptions | undefined;
    const renderEditor = (current: DesktopTask) => (
      <ConfirmationContext.Provider value={(options) => { confirmation = options; }}>
        <TaskEditor
          task={current}
          dashboard={dashboard}
          onClose={vi.fn()}
          onSaved={onSaved}
          onDeleted={vi.fn()}
          onOpenExternal={vi.fn()}
          onOpenCodex={vi.fn()}
        />
      </ConfirmationContext.Provider>
    );
    const view = render(renderEditor(initial));
    await user.click(screen.getByRole("button", { name: "确认人工验收并完成" }));
    view.rerender(renderEditor({ ...initial, revision: 11, workflowState: "awaiting_acceptance" }));

    await act(async () => { await confirmation?.action(); });
    expect(accept).toHaveBeenCalledWith(initial.id, "", true, 10, false);
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("任务交付状态已更新");
  });

  it("treats cancelled tasks as ended and gives them a reopen action", () => {
    render(
      <TaskRow
        task={{ ...task, status: "cancelled" }}
        active={false}
        paused={false}
        planned={false}
        busy={false}
        onOpen={vi.fn()}
        onFocus={vi.fn()}
        onToggle={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "重开任务 完成交互重设计" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /开始专注/ })).toBeNull();
    expect(screen.getByText("已取消")).toBeTruthy();
  });

  it("starts and pauses the unified focus session without a separate time button", async () => {
    const user = userEvent.setup();
    render(<App />);

    const start = (await screen.findAllByRole("button", { name: "开始专注 完成菜单栏番茄钟" }))
      .find((button) => button.classList.contains("task-focus"));
    expect(start).toBeTruthy();
    await user.click(start!);
    await screen.findByText("专注中");
    expect(screen.queryByText("开始记录时间")).toBeNull();

    const pause = (await screen.findAllByRole("button", { name: "暂停专注 完成菜单栏番茄钟" }))
      .find((button) => button.classList.contains("task-focus"));
    expect(pause).toBeTruthy();
    await user.click(pause!);
    await screen.findByText("专注已暂停");
    await endFocusSession("cancelled");
  });

  it("uses break copy when starting a Pomodoro rest period", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    dashboard.focusSession = {
      phase: "short_break",
      status: "idle",
      remainingSeconds: 5 * 60,
      totalSeconds: 5 * 60,
      elapsedSeconds: 0,
      completedFocusSessions: 1,
      supervisionStatus: "waiting",
    };
    vi.spyOn(backend, "getDashboardState").mockResolvedValue(dashboard);
    const resume = vi.spyOn(backend, "resumeFocusSession").mockResolvedValue();

    render(<App />);

    expect(await screen.findByText("准备休息")).toBeTruthy();
    expect(screen.getByText("准备好后开始休息")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "开始休息" }));

    expect(resume).toHaveBeenCalledOnce();
    expect(await screen.findByText("已开始休息")).toBeTruthy();
    expect(screen.queryByText("已继续专注")).toBeNull();
  });

  it("keeps advanced connection fields behind the settings accordion", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole("button", { name: "打开侧边栏" }));
    await user.click(screen.getByRole("button", { name: /^设置/ }));

    const focusGroup = await screen.findByRole("button", { name: /专注与监督/ });
    expect(focusGroup.getAttribute("aria-expanded")).toBe("true");
    expect(screen.queryByText("Gateway URL")).toBeNull();
    const interval = screen.getByRole("slider", { name: "截屏间隔" });
    expect(interval.getAttribute("min")).toBe("1");
    expect(interval.getAttribute("step")).toBe("1");
    const petScale = screen.getByRole("slider", { name: "桌宠缩放比例" });
    expect(petScale.getAttribute("min")).toBe("0.75");
    expect(petScale.getAttribute("max")).toBe("1.6");
    fireEvent.change(petScale, { target: { value: "1.25" } });
    expect(screen.getByText("125%")).toBeTruthy();
    const petCharacters = screen.getByRole("group", { name: "桌宠人物" });
    expect(within(petCharacters).getByRole("button", { name: "校园制服 H3" }).getAttribute("aria-pressed")).toBe("true");
    await user.click(within(petCharacters).getByRole("button", { name: "红发箍学姐" }));
    expect(within(petCharacters).getByRole("button", { name: "红发箍学姐" }).getAttribute("aria-pressed")).toBe("true");

    await user.click(focusGroup);
    expect(focusGroup.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("slider", { name: "截屏间隔" })).toBeNull();

    const syncGroup = screen.getByRole("button", { name: /同步与数据/ });
    await user.click(syncGroup);
    await waitFor(() => expect(screen.getByText("Gateway URL")).toBeTruthy());
    expect(focusGroup.getAttribute("aria-expanded")).toBe("false");

    await user.click(syncGroup);
    expect(syncGroup.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Gateway URL")).toBeNull();
  });

  it("runs a real OpenClaw random greeting to test the pet effect", async () => {
    const user = userEvent.setup();
    const loadDashboard = backend.getDashboardState;
    vi.spyOn(backend, "getDashboardState").mockImplementation(async () => {
      const dashboard = await loadDashboard();
      dashboard.supervisionSchedule.slots = dashboard.supervisionSchedule.slots.map((slot) => slot.id === "companion"
        ? { ...slot, enabled: true, jobId: "mock-companion", status: "idle" }
        : slot);
      return dashboard;
    });
    vi.spyOn(backend, "getPetEnabled").mockResolvedValue(true);
    vi.spyOn(backend, "getSyncConfig").mockResolvedValue({
      enabled: true,
      gatewayUrl: "http://127.0.0.1:18789",
      agentId: "main",
      deviceId: "desktop-test",
      deviceName: "Test Mac",
      workspaceId: "personal",
      hasToken: true,
    });
    const message = {
      id: "companion-test-message",
      source: "random" as const,
      text: "今天想从哪件小事开始？",
      createdAt: "2026-07-19T08:00:00.000Z",
    };
    const testCompanionChat = vi.spyOn(backend, "testCompanionChat").mockResolvedValue({
      generated: true,
      message,
    });
    const publishCompanionTestMessage = vi.spyOn(backend, "publishCompanionTestMessage")
      .mockRejectedValue(new Error("pet window event unavailable"));
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "打开侧边栏" }));
    await user.click(screen.getByRole("button", { name: /^设置/ }));
    await user.click(screen.getByRole("button", { name: /每日联系/ }));
    const testButton = await screen.findByRole("button", { name: "测试随机问候人物效果" });
    expect(testButton.closest(".schedule-slot")?.textContent).toContain("陪伴问候");
    expect(screen.queryByText("测试随机问候")).toBeNull();
    await waitFor(() => expect((testButton as HTMLButtonElement).disabled).toBe(false));
    await user.click(testButton);

    await waitFor(() => expect(testCompanionChat).toHaveBeenCalledOnce());
    expect(publishCompanionTestMessage).toHaveBeenCalledWith(message);
    expect(screen.getByText("OpenClaw 已生成问候：“今天想从哪件小事开始？”")).toBeTruthy();
    expect(screen.queryByText("直接调用 OpenClaw 测试，不处理其他待同步修改")).toBeNull();
  });

  it("configures local, Feishu replacement, and merged data sources in Settings", async () => {
    const user = userEvent.setup();
    const save = vi.spyOn(backend, "saveDataSources");
    render(<App />);
    await user.click(await screen.findByRole("button", { name: "打开侧边栏" }));
    await user.click(screen.getByRole("button", { name: /^设置/ }));
    expect(screen.getByText("本地控制 · 版本 0.1.30")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /目标与任务数据/ }));

    const okrModes = screen.getByRole("group", { name: "OKR 数据来源" });
    expect(within(okrModes).getByRole("button", { name: "合并" }).classList.contains("is-active")).toBe(true);
    await user.click(within(okrModes).getByRole("button", { name: "仅本地" }));
    await user.click(screen.getByRole("button", { name: "保存数据源设置" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ okrMode: "local" })));
  });

  it("shows recovery actions instead of starting a countdown when screen capture permission is missing", async () => {
    const user = userEvent.setup();
    vi.spyOn(backend, "getScreenCapturePermission").mockResolvedValue(false);
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "打开侧边栏" }));
    await user.click(screen.getByRole("button", { name: /^设置/ }));
    const permissionRow = (await screen.findByText("权限尚未生效；点击测试会重新检查")).closest<HTMLElement>(".setting-row");
    expect(permissionRow).toBeTruthy();
    expect(within(permissionRow!).getByRole("button", { name: "权限设置" })).toBeTruthy();
    expect(within(permissionRow!).getByRole("button", { name: "测试" })).toBeTruthy();
    expect(screen.queryByText("截屏测试已启动，可按 Esc 取消")).toBeNull();
  });

  it("keeps the screenshot countdown and latest supervision result visible on Today", async () => {
    const dashboard = await getDashboardState();
    dashboard.focusSession = {
      id: "focus-visible-supervision",
      phase: "focus",
      status: "running",
      remainingSeconds: 21 * 60,
      totalSeconds: 25 * 60,
      taskId: dashboard.tasks[0].id,
      taskTitle: dashboard.tasks[0].title,
      elapsedSeconds: 4 * 60,
      completedFocusSessions: 0,
      supervisionStatus: "active",
      nextCaptureAt: new Date(Date.now() + 3_000).toISOString(),
    };
    dashboard.supervision.countdownSeconds = 3;
    dashboard.activitySummaries.unshift({
      id: "activity-visible-supervision",
      focusSessionId: "focus-visible-supervision",
      taskId: dashboard.tasks[0].id,
      capturedAt: new Date().toISOString(),
      category: "other",
      applications: ["系统设置"],
      alignment: "misaligned",
      confidence: 0.78,
      note: "当前在系统设置中，没有进行任务相关操作 · 已删除原始截屏",
    });

    const renderToday = () => (
      <TodayView dashboard={dashboard} busy={false} run={async () => true}
        onOpenSettings={vi.fn()} onOpenTask={vi.fn()} onStartTask={vi.fn()}
        onPause={vi.fn()} onResume={vi.fn()} onEnd={vi.fn()} />
    );
    const { rerender } = render(renderToday());

    expect(screen.getByText("即将截屏")).toBeTruthy();
    expect(screen.getByText("3 秒后截屏，可按 Esc 取消")).toBeTruthy();
    expect(screen.getByText("可能已经偏离任务")).toBeTruthy();
    expect(screen.getByText(/当前在系统设置中/)).toBeTruthy();

    dashboard.supervision.countdownSeconds = 0;
    rerender(renderToday());
    expect(screen.getByText("正在分析截屏")).toBeTruthy();
  });

  it("expands objectives by their whole row and reuses interactive linked tasks", async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    render(<App />);

    await user.click(await screen.findByRole("button", { name: /^目标$/ }));
    const objective = (await screen.findAllByRole("button", { name: /发布心魔 Desktop MVP/ }))
      .find((button) => button.hasAttribute("aria-expanded"));
    expect(objective).toBeTruthy();
    expect(objective!.getAttribute("aria-expanded")).toBe("true");
    await user.click(objective!);
    expect(objective!.getAttribute("aria-expanded")).toBe("false");
    await user.click(objective!);

    await user.click(screen.getByRole("button", { name: "在飞书中打开目标 发布心魔 Desktop MVP" }));
    expect(open).toHaveBeenCalledWith(FEISHU_OKR_HOME_URL, "_blank", "noopener,noreferrer");

    await user.click(screen.getByRole("button", { name: "打开任务 完成菜单栏番茄钟" }));
    expect(await screen.findByRole("heading", { name: "编辑任务" })).toBeTruthy();
  });

  it("shows an OKR fallback entry when Feishu omits objective and key-result URLs", async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const dashboard = await getDashboardState();
    const withoutDirectUrls = {
      ...dashboard,
      goals: dashboard.goals.map((objective) => ({
        ...objective,
        externalUrl: undefined,
        keyResults: objective.keyResults.map((keyResult) => ({ ...keyResult, externalUrl: undefined })),
      })),
    };
    const run = async (_key: string, action: () => Promise<unknown>) => {
      await action();
      return true;
    };
    render(
      <GoalsView
        dashboard={withoutDirectUrls}
        busy={false}
        onOpenTask={vi.fn()}
        onStartTask={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        run={run}
      />,
    );

    const objective = withoutDirectUrls.goals[0];
    await user.click(screen.getByRole("button", { name: `在飞书中打开目标 ${objective.title}` }));
    expect(open).toHaveBeenLastCalledWith(FEISHU_OKR_HOME_URL, "_blank", "noopener,noreferrer");

    const keyResult = objective.keyResults[0];
    await user.click(screen.getByRole("button", { name: `在飞书中打开关键结果 ${keyResult.title}` }));
    expect(open).toHaveBeenLastCalledWith(FEISHU_OKR_HOME_URL, "_blank", "noopener,noreferrer");
  });

  it("opens browser-safe Feishu OKR links directly", async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const dashboard = await getDashboardState();
    const directUrl = "https://workspace.feishu.cn/okr/user/7657000000000000000/?from=app_center_landing&okrId=objective-xinmo&params=2";
    const withWebUrl = {
      ...dashboard,
      goals: dashboard.goals.map((objective, index) => index === 0
        ? { ...objective, externalUrl: directUrl }
        : objective),
    };
    render(
      <GoalsView
        dashboard={withWebUrl}
        busy={false}
        onOpenTask={vi.fn()}
        onStartTask={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        run={async (_key, action) => { await action(); return true; }}
      />,
    );

    const objective = withWebUrl.goals[0];
    await user.click(screen.getByRole("button", { name: `在飞书中打开目标 ${objective.title}` }));
    expect(open).toHaveBeenLastCalledWith(directUrl, "_blank", "noopener,noreferrer");
  });

  it("creates local objectives from the Goals view", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const create = vi.spyOn(backend, "createObjective");
    render(
      <GoalsView
        dashboard={{ ...dashboard, dataSources: { ...dashboard.dataSources, okrMode: "merge" } }}
        busy={false}
        onOpenTask={vi.fn()}
        onStartTask={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        run={async (_key, action) => { await action(); return true; }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "新建目标" }));
    await user.type(screen.getByPlaceholderText("目标名称"), "推进本地目标闭环");
    await user.click(screen.getByRole("button", { name: "创建" }));
    await waitFor(() => expect(create).toHaveBeenCalledWith("推进本地目标闭环"));
  });

  it("does not recommend ended tasks and directs an empty day to task creation", async () => {
    const user = userEvent.setup();
    const before = await getDashboardState();
    const activeTasks = before.tasks
      .filter((item) => item.status !== "completed" && item.status !== "cancelled" && !item.codexThreadId);

    try {
      await Promise.all(activeTasks.map((task) => toggleTask(task.id, true, task.revision)));
      render(<App />);

      expect(await screen.findByRole("button", { name: "添加任务" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "开始推荐任务" })).toBeNull();
      expect(screen.queryByText("建议下一步")).toBeNull();

      await user.click(screen.getByRole("button", { name: "添加任务" }));
      const input = await screen.findByRole("textbox", { name: "任务标题" });
      expect(document.activeElement).toBe(input);
    } finally {
      const current = await getDashboardState();
      await Promise.all(activeTasks.map((task) => {
        const latest = current.tasks.find((item) => item.id === task.id)!;
        return toggleTask(task.id, false, latest.revision);
      }));
    }
  });

  it("creates a formal task from the quick input and adds it to today", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const create = vi.spyOn(backend, "createTask").mockResolvedValue({ ...task, id: "quick-task", title: "整理发布说明" });
    const capture = vi.spyOn(backend, "captureInboxItem");
    const run = vi.fn(async (_key: string, action: () => Promise<unknown>) => {
      await action();
      return true;
    });
    render(
      <TodayView dashboard={dashboard} busy={false} run={run}
        onOpenSettings={vi.fn()} onOpenTask={vi.fn()} onStartTask={vi.fn()}
        onPause={vi.fn()} onResume={vi.fn()} onEnd={vi.fn()} />,
    );

    await user.type(screen.getByRole("textbox", { name: "任务标题" }), "整理发布说明");
    await user.click(screen.getByRole("button", { name: "添加今日任务" }));

    expect(run).toHaveBeenCalledWith(
      "create-task",
      expect.any(Function),
      "任务已加入今天，目标路径将在后台归类",
    );
    expect(create).toHaveBeenCalledWith("整理发布说明", { addToToday: true });
    expect(capture).not.toHaveBeenCalled();
  });

  it("keeps detailed task creation in the quick input's secondary actions", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const onCreateTask = vi.fn();
    render(
      <TodayView dashboard={dashboard} busy={false} run={async () => true}
        onOpenSettings={vi.fn()} onOpenTask={vi.fn()} onCreateTask={onCreateTask} onStartTask={vi.fn()}
        onPause={vi.fn()} onResume={vi.fn()} onEnd={vi.fn()} />,
    );

    const detailAction = screen.getByRole("button", { name: "填写完整任务" });
    expect(detailAction.closest(".quick-add__hover-actions")).toBeTruthy();
    await user.click(detailAction);
    expect(onCreateTask).toHaveBeenCalledOnce();
  });

  it("reveals AI improvement only after the quick input has content", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    render(
      <TodayView dashboard={dashboard} busy={false} run={async () => true}
        onOpenSettings={vi.fn()} onOpenTask={vi.fn()} onStartTask={vi.fn()}
        onPause={vi.fn()} onResume={vi.fn()} onEnd={vi.fn()} />,
    );

    const input = screen.getByRole("textbox", { name: "任务标题" });
    expect(screen.queryByRole("button", { name: "AI 完善任务" })).toBeNull();
    await user.type(input, "整理任务定义");
    expect(screen.getByRole("button", { name: "AI 完善任务" })).toBeTruthy();
    await user.clear(input);
    expect(screen.queryByRole("button", { name: "AI 完善任务" })).toBeNull();
  });

  it("creates a formal task immediately when Enter is pressed", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const create = vi.spyOn(backend, "createTask").mockResolvedValue({ ...task, id: "created-by-enter", title: "回车快速添加" });
    const run = vi.fn(async (_key: string, action: () => Promise<unknown>) => {
      await action();
      return true;
    });
    render(
      <TodayView dashboard={dashboard} busy={false} run={run}
        onOpenSettings={vi.fn()} onOpenTask={vi.fn()} onStartTask={vi.fn()}
        onPause={vi.fn()} onResume={vi.fn()} onEnd={vi.fn()} />,
    );

    const input = screen.getByRole("textbox", { name: "任务标题" });
    await user.type(input, "回车快速添加");
    fireEvent.keyDown(input, { key: "Enter", code: "Enter" });

    await waitFor(() => expect(create).toHaveBeenCalledWith("回车快速添加", { addToToday: true }));
    expect((input as HTMLInputElement).value).toBe("");
  });

  it("pastes a screenshot inline and uses Command plus Enter for direct Codex execution", async () => {
    const dashboard = await getDashboardState();
    const project = dashboard.codexProjects?.[0];
    expect(project).toBeTruthy();
    const createObjectUrl = vi.fn(() => "blob:xinmo-screenshot");
    const revokeObjectUrl = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectUrl });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revokeObjectUrl });
    const direct = vi.spyOn(backend, "createQuickCodexTask").mockResolvedValue({
      ...task,
      id: "quick-codex-image",
      codexProjectId: project!.id,
      workflowState: "executing",
    });
    const run = vi.fn(async (_key: string, action: () => Promise<unknown>) => {
      await action();
      return true;
    });
    render(
      <TodayView dashboard={dashboard} busy={false} run={run}
        onOpenSettings={vi.fn()} onOpenTask={vi.fn()} onStartTask={vi.fn()}
        onPause={vi.fn()} onResume={vi.fn()} onEnd={vi.fn()} />,
    );

    const bytes = new Uint8Array([137, 80, 78, 71]);
    const screenshot = new File([bytes], "spacing.png", { type: "image/png" });
    Object.defineProperty(screenshot, "arrayBuffer", { value: async () => bytes.buffer });
    const input = screen.getByRole("textbox", { name: "任务标题" });
    fireEvent.paste(input, {
      clipboardData: {
        items: [{ kind: "file", type: "image/png", getAsFile: () => screenshot }],
      },
    });

    expect(screen.getByRole("img", { name: "待添加截图 1" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "快速执行的 Codex 工作目录" }).textContent).toContain(project!.name);
    expect(screen.queryByText("直接执行")).toBeNull();
    expect(screen.getByLabelText("Command 加回车直接执行")).toBeTruthy();
    fireEvent.change(input, { target: { value: "修复截图里的边距" } });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter", metaKey: true });

    await waitFor(() => expect(direct).toHaveBeenCalledWith(
      "修复截图里的边距",
      project!.id,
      [{ fileName: "spacing.png", mimeType: "image/png", bytes: [137, 80, 78, 71], source: "clipboard" }],
    ));
    expect(run).toHaveBeenCalledWith(
      "create-quick-codex-task",
      expect.any(Function),
      "已创建今日任务，并把截图交给 Codex 执行",
    );
    expect((input as HTMLInputElement).value).toBe("");
    expect(revokeObjectUrl).toHaveBeenCalledWith("blob:xinmo-screenshot");
  });

  it("keeps the Today header plus as a one-click focus shortcut", async () => {
    const user = userEvent.setup();
    render(<App />);

    const input = await screen.findByRole("textbox", { name: "任务标题" });
    input.blur();
    await user.click(screen.getByRole("button", { name: "快速添加" }));

    await waitFor(() => expect(document.activeElement).toBe(input));
  });

  it("expands the same quick capture on non-Today views", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "执行" }));
    expect(screen.queryByRole("textbox", { name: "任务标题" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "快速添加" }));

    expect(await screen.findByRole("textbox", { name: "任务标题" })).toBeTruthy();
  });

  it("resets scrolling when opening the execution board", async () => {
    const user = userEvent.setup();
    render(<App />);
    const execution = await screen.findByRole("button", { name: /^执行$/ });
    vi.mocked(window.scrollTo).mockClear();
    await user.click(execution);
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, left: 0, behavior: "instant" });
  });

  it("keeps inbox and settings in the left drawer", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "打开侧边栏" }));
    const drawer = screen.getByRole("complementary", { name: "侧边栏" });
    await user.click(within(drawer).getByRole("button", { name: /^收件箱/ }));
    expect(await screen.findByRole("region", { name: "收件箱" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "打开侧边栏" }));
    await user.click(within(screen.getByRole("complementary", { name: "侧边栏" })).getByRole("button", { name: /^设置/ }));
    expect(await screen.findByRole("button", { name: /专注与监督/ })).toBeTruthy();
  });

  it("captures the current draft into the inbox with Option plus Enter", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const captured = { ...task, id: "captured-by-option-enter", lifecycleStage: "inbox" as const, capturedText: "以后再研究快捷操作" };
    const capture = vi.spyOn(backend, "captureInboxItem").mockResolvedValue(captured);
    const create = vi.spyOn(backend, "createTask");
    const run = vi.fn(async (_key: string, action: () => Promise<unknown>) => {
      await action();
      return true;
    });
    render(
      <TodayView dashboard={dashboard} busy={false} run={run}
        onOpenSettings={vi.fn()} onOpenTask={vi.fn()} onStartTask={vi.fn()}
        onPause={vi.fn()} onResume={vi.fn()} onEnd={vi.fn()} />,
    );

    const input = screen.getByRole("textbox", { name: "任务标题" });
    await user.type(input, "以后再研究快捷操作");
    fireEvent.keyDown(input, { key: "Enter", code: "Enter", altKey: true });

    await waitFor(() => expect(capture).toHaveBeenCalledWith("以后再研究快捷操作"));
    expect(create).not.toHaveBeenCalled();
    expect((input as HTMLInputElement).value).toBe("");
  });

  it("captures the current draft from the visible inbox action", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const captured = { ...task, id: "captured-by-button", lifecycleStage: "inbox" as const, capturedText: "先记录桌面端灵感" };
    const capture = vi.spyOn(backend, "captureInboxItem").mockResolvedValue(captured);
    const run = vi.fn(async (_key: string, action: () => Promise<unknown>) => {
      await action();
      return true;
    });
    render(
      <TodayView dashboard={dashboard} busy={false} run={run}
        onOpenSettings={vi.fn()} onOpenTask={vi.fn()} onStartTask={vi.fn()}
        onPause={vi.fn()} onResume={vi.fn()} onEnd={vi.fn()} />,
    );

    const input = screen.getByRole("textbox", { name: "任务标题" });
    await user.type(input, "先记录桌面端灵感");
    await user.click(screen.getByRole("button", { name: "存入收件箱" }));

    await waitFor(() => expect(capture).toHaveBeenCalledWith("先记录桌面端灵感"));
    expect((input as HTMLInputElement).value).toBe("");
  });

  it("uses AI to improve the quick task draft before creation", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const improve = vi.spyOn(backend, "improveTaskDraft").mockResolvedValue({
      title: "完成收件箱入口语义调整并通过测试",
      description: "恢复今天页的正式任务快速添加入口。",
      acceptanceCriteria: ["回车创建任务并加入今天"],
      suggestedSteps: ["恢复任务快速输入", "保留独立收件箱入口"],
      reason: "原描述包含两个可独立验证的动作。",
      analyzedBy: "openclaw",
    });
    const run = vi.fn(async (_key: string, action: () => Promise<unknown>) => {
      await action();
      return true;
    });
    render(
      <TodayView dashboard={dashboard} busy={false} run={run}
        onOpenSettings={vi.fn()} onOpenTask={vi.fn()} onStartTask={vi.fn()}
        onPause={vi.fn()} onResume={vi.fn()} onEnd={vi.fn()} />,
    );

    const input = screen.getByRole("textbox", { name: "任务标题" });
    await user.type(input, "改一下入口");
    await user.click(screen.getByRole("button", { name: "AI 完善任务" }));

    await waitFor(() => expect(improve).toHaveBeenCalledWith({ title: "改一下入口" }));
    expect((input as HTMLInputElement).value).toBe("完成收件箱入口语义调整并通过测试");
    expect(screen.getByText("这项任务值得拆开")).toBeTruthy();
    expect(screen.getByRole("button", { name: "拆成 2 项" })).toBeTruthy();
  });

  it("captures a separate inbox idea from inside the inbox", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const captured = { ...task, id: "captured-in-inbox", lifecycleStage: "inbox" as const, capturedText: "稍后研究新的交互方案" };
    const capture = vi.spyOn(backend, "captureInboxItem").mockResolvedValue(captured);
    const create = vi.spyOn(backend, "createTask");
    const run = vi.fn(async (_key: string, action: () => Promise<unknown>) => {
      await action();
      return true;
    });
    const onClose = vi.fn();
    render(<InboxView dashboard={dashboard} busy={false} run={run} onClose={onClose} onOpenTask={vi.fn()} />);

    expect(screen.queryByRole("dialog", { name: "收件箱" })).toBeNull();
    expect(screen.getByRole("region", { name: "收件箱" })).toBeTruthy();
    const input = screen.getByRole("textbox", { name: "记录收件箱想法" });
    await user.type(input, "稍后研究新的交互方案{enter}");

    await waitFor(() => expect(capture).toHaveBeenCalledWith("稍后研究新的交互方案"));
    expect(run).toHaveBeenCalledWith(
      "capture-inbox-item",
      expect.any(Function),
      "已记入收件箱，不会计入待办和逾期",
    );
    expect(create).not.toHaveBeenCalled();
    expect((input as HTMLInputElement).value).toBe("");

    await user.click(screen.getByRole("button", { name: "返回今天" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("makes unplanned work directly actionable from the empty state", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const activeCount = dashboard.tasks.filter((item) => item.status !== "completed" && item.status !== "cancelled").length;
    dashboard.dailyPlan = undefined;
    dashboard.dailySummary = {
      ...dashboard.dailySummary,
      planned: 0,
      completed: 0,
      completionRate: 0,
      unfinished: 0,
      plannedTaskIds: [],
      completedTaskIds: [],
    };

    render(
      <TodayView dashboard={dashboard} busy={false} run={async () => true}
        onOpenSettings={vi.fn()} onOpenTask={vi.fn()} onStartTask={vi.fn()}
        onPause={vi.fn()} onResume={vi.fn()} onEnd={vi.fn()} />,
    );

    expect(screen.getByText("今天还没安排任务")).toBeTruthy();
    expect(screen.getByText(`待办池还有 ${activeCount} 项未完成任务，选好后即可开始。`)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /等待确认目标路径/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "选择任务加入今天" }));
    expect(screen.getByRole("dialog", { name: "安排今天" })).toBeTruthy();
    expect(screen.getByText("在一处安排今天")).toBeTruthy();
    expect(screen.getByText("先看 AI 建议，再从待办池勾选加入今天；完成、目标归属和删除都在对应任务行内处理。")).toBeTruthy();
  });

  it("makes the header sync conflict status an explicit route to resolution", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    dashboard.sync.conflictEvents = 9;
    vi.spyOn(backend, "getDashboardState").mockResolvedValue(dashboard);
    vi.spyOn(backend, "listSyncIssues").mockResolvedValue([{
      eventId: "event-delete-1",
      eventType: "task.delete",
      entityId: "task-old",
      createdAt: "2026-07-20T07:20:00.000Z",
      error: "revision conflict",
    }]);
    vi.spyOn(backend, "listSyncRecovery").mockResolvedValue([]);

    render(<App />);

    const conflictStatus = await screen.findByRole("button", { name: /9 个同步冲突，打开同步设置处理/ });
    expect(screen.getByText("9 冲突 · 处理")).toBeTruthy();
    await user.click(conflictStatus);

    const syncGroup = await screen.findByRole("button", { name: /同步与数据/ });
    expect(syncGroup.getAttribute("aria-expanded")).toBe("true");
    expect(await screen.findByText("task.delete")).toBeTruthy();
    expect(screen.getByRole("button", { name: "重试本地修改" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "采用服务端" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "归档后采用" })).toBeTruthy();
    expect(screen.getByText("不会批量丢弃本地修改")).toBeTruthy();
  });

  it("separates plan selection from completion and folds completed history", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const completed = dashboard.tasks[0];
    const active = dashboard.tasks[1];
    completed.status = "completed";
    active.status = "todo";
    dashboard.tasks.push({
      ...task,
      id: "historical-completed",
      title: "很久以前已经完成的任务",
      status: "completed",
    });
    dashboard.dailyPlan = {
      date: dashboard.dailySummary.date,
      taskIds: [completed.id],
      revision: 3,
      syncState: "synced",
    };
    dashboard.dailySummary.plannedTaskIds = [completed.id];
    dashboard.dailySummary.completedTaskIds = [completed.id];
    const expectedTaskIds = dashboard.tasks
      .filter((item) => item.status !== "cancelled" && (item.id === completed.id || item.status !== "completed"))
      .map((item) => item.id);
    const save = vi.spyOn(backend, "updateDailyPlan").mockResolvedValue(dashboard.dailyPlan);

    render(<DailyPlanEditor dashboard={dashboard} onClose={vi.fn()} onSaved={vi.fn().mockResolvedValue(undefined)} onDeleted={vi.fn().mockResolvedValue(undefined)} onStatusChanged={vi.fn().mockResolvedValue(undefined)} />);

    const completedSelection = screen.getByRole("checkbox", { name: `从今日移除 ${completed.title}` });
    const completedRow = completedSelection.closest(".plan-task-option");
    expect(completedRow).toBeTruthy();
    expect(within(completedRow as HTMLElement).getAllByText("已完成").length).toBeGreaterThan(0);
    await user.click(screen.getByText("历史已完成"));
    expect(screen.getByText("很久以前已经完成的任务")).toBeTruthy();

    const activeSelection = screen.getByRole("checkbox", { name: `加入今日 ${active.title}` });
    const activeRow = activeSelection.closest(".plan-task-option");
    expect(activeRow).toBeTruthy();
    expect(within(activeRow as HTMLElement).getByText("待办")).toBeTruthy();
    expect(within(activeRow as HTMLElement).getByText("未加入")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "全部加入" }));
    expect(screen.getByRole("checkbox", { name: `从今日移除 ${active.title}` })).toBeTruthy();
    expect(within(activeRow as HTMLElement).getByText("已加入今日")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "保存更改" }));
    expect(save).toHaveBeenCalledWith(expectedTaskIds, dashboard.dailyPlan.note);
  });

  it("uses AI to organize an inbox idea and waits for confirmation before promoting it", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const improve = vi.spyOn(backend, "improveTaskDraft").mockResolvedValue({
      title: "完成桌面端 AI 任务优化并通过验证",
      description: "补齐桌面端任务定义并接通 OpenClaw。",
      acceptanceCriteria: ["可以确认优化后的任务定义"],
      suggestedSteps: [],
      reason: "原任务包含多个可独立验收的交付物。",
      analyzedBy: "openclaw",
    });
    const inboxItem = {
      ...task,
      id: "inbox-ai-test",
      title: "做一下 AI 功能",
      lifecycleStage: "inbox" as const,
      capturedText: "做一下 AI 功能",
      capturedAt: new Date().toISOString(),
    };
    dashboard.inboxItems = [inboxItem];
    const promote = vi.spyOn(backend, "promoteInboxItem").mockResolvedValue({ ...task, id: inboxItem.id });
    const run = vi.fn(async (_key: string, action: () => Promise<unknown>) => {
      await action();
      return true;
    });
    render(<InboxView dashboard={dashboard} busy={false} run={run} onClose={vi.fn()} onOpenTask={vi.fn()} />);

    const original = screen.getByText("做一下 AI 功能");
    const row = original.closest("article");
    expect(row).toBeTruthy();
    expect(within(row!).queryByRole("button", { name: "AI 整理" })).toBeNull();
    await user.click(within(row!).getByRole("button", { name: /做一下 AI 功能/ }));
    await user.click(within(row!).getByRole("button", { name: "AI 整理" }));

    await screen.findByText("完成桌面端 AI 任务优化并通过验证");
    expect(improve).toHaveBeenCalledWith({ title: "做一下 AI 功能" });
    expect(promote).not.toHaveBeenCalled();
    expect(screen.getByText("原始想法会保留，确认后只改变任务展示内容。")).toBeTruthy();

    await user.click(within(row!).getByRole("button", { name: "加入今天" }));
    expect(promote).toHaveBeenCalledWith(inboxItem.id, expect.objectContaining({
      expectedRevision: inboxItem.revision,
      title: "完成桌面端 AI 任务优化并通过验证",
      description: "补齐桌面端任务定义并接通 OpenClaw。",
      acceptanceCriteria: ["可以确认优化后的任务定义"],
      addToToday: true,
    }));
  });

  it("preselects a single AI candidate before adding it to today", async () => {
    const user = userEvent.setup();
    const accept = vi.spyOn(backend, "acceptDailyCandidates").mockResolvedValue();
    render(<App />);
    // Suggestions moved off the home surface into the plan drawer.
    await user.click(await screen.findByRole("button", { name: /安排今天|选择任务加入今天/ }));
    expect(await screen.findByRole("region", { name: /AI 建议/ })).toBeTruthy();
    const candidate = await screen.findByText(/同步闭环仍有缺口/);
    const row = candidate.closest("label");
    expect(row).toBeTruthy();
    expect((within(row!).getByRole("checkbox") as HTMLInputElement).checked).toBe(true);
    expect(within(row!).getByText("已在今日")).toBeTruthy();
    expect(screen.getByText("已选 1 项")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "确认建议" }));
    expect(accept).toHaveBeenCalledWith(["candidate-provider"]);
  });

  it("explains that a candidate must be selected after the default is cleared", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole("button", { name: /安排今天|选择任务加入今天/ }));
    const candidate = await screen.findByText(/同步闭环仍有缺口/);
    const row = candidate.closest("label");
    expect(row).toBeTruthy();
    await user.click(within(row!).getByRole("checkbox"));
    expect((screen.getByRole("button", { name: "先选择建议" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("creates projects from a KR and inherits context when adding an action", async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(backend, "createProject").mockResolvedValue({
      id: "project-new", title: "新项目", status: "active", primaryKeyResultId: "kr-sync",
      supportingKeyResultIds: [], revision: 1, syncState: "pending",
    });
    render(<App />);
    await user.click(await screen.findByRole("button", { name: /^目标$/ }));
    await user.click((await screen.findAllByRole("button", { name: "新建项目" }))[0]);
    await user.type(screen.getByPlaceholderText("项目名称"), "新项目");
    await user.click(screen.getByRole("button", { name: "创建" }));
    expect(create).toHaveBeenCalledWith("新项目", "kr-sync");
  });

  it("confirms a task path from the unified task manager", async () => {
    const user = userEvent.setup();
    const update = vi.spyOn(backend, "updateTask").mockImplementation(async (_id, input) => ({
      ...task,
      ...input,
      codexProjectId: input.codexProjectId === null ? undefined : input.codexProjectId ?? task.codexProjectId,
    }));
    render(<App />);
    await user.click(await screen.findByRole("button", { name: "安排今天" }));
    const dialog = await screen.findByRole("dialog", { name: "安排今天" });
    const select = within(dialog).getByRole("combobox");
    await user.selectOptions(select, "project:project-desktop");
    await user.click(within(dialog).getByRole("button", { name: "保存更改" }));
    expect(update).toHaveBeenCalledWith("task-privacy", expect.objectContaining({ projectId: "project-desktop", keyResultId: "kr-native" }));
  });

  it("keeps earlier tasks removed while deleting more tasks from the manager", async () => {
    const user = userEvent.setup();
    const remove = vi.spyOn(backend, "deleteTask").mockResolvedValue();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "安排今天" }));
    const dialog = await screen.findByRole("dialog", { name: "安排今天" });
    await user.click(within(dialog).getByRole("button", { name: "删除任务 补齐截图隐私设置" }));
    await user.click(await screen.findByRole("button", { name: /^删除任务$/ }));

    expect(remove).toHaveBeenCalledWith("task-privacy", "local");
    await waitFor(() => expect(within(dialog).queryByText("补齐截图隐私设置")).toBeNull());

    await user.click(within(dialog).getByRole("button", { name: "删除任务 完成菜单栏番茄钟" }));
    await user.click(await screen.findByRole("button", { name: /^删除任务$/ }));

    expect(remove).toHaveBeenNthCalledWith(2, "task-desktop", "local");
    await waitFor(() => expect(within(dialog).queryByText("完成菜单栏番茄钟")).toBeNull());
    expect(within(dialog).queryByText("补齐截图隐私设置")).toBeNull();
  });

  it("manually completes a task from the unified task manager", async () => {
    const user = userEvent.setup();
    const toggle = vi.spyOn(backend, "toggleTask").mockResolvedValue();
    const privacyRevision = (await getDashboardState()).tasks.find((item) => item.id === "task-privacy")!.revision;
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "安排今天" }));
    const dialog = await screen.findByRole("dialog", { name: "安排今天" });
    await user.click(within(dialog).getByRole("button", { name: "标记任务已完成 补齐截图隐私设置" }));

    expect(toggle).toHaveBeenCalledWith("task-privacy", true, privacyRevision, false);
    const activePool = within(dialog).getByLabelText("未完成任务待办池");
    await waitFor(() => expect(within(activePool).queryByText("补齐截图隐私设置")).toBeNull());
    await user.click(within(dialog).getByText("历史已完成"));
    expect(within(dialog).getByRole("button", { name: "重新打开任务 补齐截图隐私设置" })).toBeTruthy();
  });

  it("permanently deletes a Feishu task after explicit confirmation and syncs immediately", async () => {
    const user = userEvent.setup();
    const remove = vi.spyOn(backend, "deleteTask").mockResolvedValue();
    const sync = vi.spyOn(backend, "syncNow").mockResolvedValue();
    render(<App />);

    await user.click((await screen.findAllByRole("button", { name: "打开任务 验证飞书任务同步" }))[0]);
    await user.click(await screen.findByRole("button", { name: "删除飞书任务" }));

    const confirmation = await screen.findByRole("alertdialog");
    expect(within(confirmation).getByText(/从飞书和心魔中永久删除，此操作不可撤销/)).toBeTruthy();
    await user.click(within(confirmation).getByRole("button", { name: "删除飞书任务" }));

    expect(remove).toHaveBeenCalledWith("task-provider", "feishu");
    await waitFor(() => expect(sync).toHaveBeenCalledOnce());
  });

  it("allows a conflicted task to be deleted while keeping ownership editing locked", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const conflictedTask: DesktopTask = {
      ...dashboard.tasks[0],
      id: "task-conflict",
      title: "同步冲突任务",
      provider: "feishu",
      classificationStatus: "needs_confirmation",
      syncState: "conflict",
    };
    dashboard.tasks = [conflictedTask];
    dashboard.dailyPlan = {
      date: dashboard.dailySummary.date,
      taskIds: [conflictedTask.id],
      revision: 4,
      syncState: "conflict",
    };
    const remove = vi.spyOn(backend, "deleteTask").mockResolvedValue();
    const onDeleted = vi.fn().mockResolvedValue(undefined);
    let confirmAction: (() => void | Promise<void>) | undefined;
    render(
      <ConfirmationContext.Provider value={(options) => { confirmAction = options.action; }}>
        <DailyPlanEditor
          dashboard={dashboard}
          onClose={vi.fn()}
          onSaved={vi.fn().mockResolvedValue(undefined)}
          onDeleted={onDeleted}
          onStatusChanged={vi.fn().mockResolvedValue(undefined)}
        />
      </ConfirmationContext.Provider>,
    );

    expect(screen.getByText("同步冲突，目标归属暂不可修改；仍可删除任务")).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "目标归属 同步冲突任务" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "删除飞书任务 同步冲突任务" }));
    expect(confirmAction).toBeTypeOf("function");
    await act(async () => { await confirmAction?.(); });

    expect(remove).toHaveBeenCalledWith("task-conflict", "feishu");
    expect(onDeleted).toHaveBeenCalledWith(conflictedTask);
    await waitFor(() => expect(screen.queryByText("同步冲突任务")).toBeNull());
  });

  it("keeps a task visible after adding it to Today and marking it complete", async () => {
    const user = userEvent.setup();
    const created = await backend.createTask("完成心魔应用");
    try {
      render(<App />);

      await user.click(await screen.findByRole("button", { name: "安排今天" }));
      const manager = await screen.findByRole("dialog", { name: "安排今天" });
      await user.click(within(manager).getByRole("checkbox", { name: "加入今日 完成心魔应用" }));
      await user.click(within(manager).getByRole("button", { name: "保存更改" }));

      const taskButton = await screen.findByRole("button", { name: "打开任务 完成心魔应用" });
      const taskRow = taskButton.closest(".task-row");
      expect(taskRow).toBeTruthy();
      await user.click(within(taskRow as HTMLElement).getByRole("button", { name: "完成任务 完成心魔应用" }));

      await waitFor(() => {
        const completedGroup = document.querySelector("details.completed-group") as HTMLDetailsElement | null;
        expect(completedGroup?.open).toBe(true);
        expect(within(completedGroup as HTMLElement).getByRole("button", { name: "打开任务 完成心魔应用" })).toBeTruthy();
      });
      const completedGroup = document.querySelector("details.completed-group") as HTMLDetailsElement;
      expect(within(completedGroup).getByText("今日已完成 1")).toBeTruthy();
    } finally {
      await backend.deleteTask(created.id);
    }
  });
});
