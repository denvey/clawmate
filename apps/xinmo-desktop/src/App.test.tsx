// @vitest-environment jsdom

import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App, { ConfirmationDialog, DeviationAlertBanner, GoalsView, LegacyTimeEntryBanner, TaskRow, TodayView } from "./App";
import * as backend from "./lib/backend";
import { endFocusSession, getDashboardState, toggleTask } from "./lib/backend";
import { FEISHU_OKR_HOME_URL } from "./lib/external-links";
import type { DesktopTask } from "./types";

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

    await user.click(screen.getByRole("button", { name: "完成任务" }));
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

    expect(screen.getByRole("button", { name: "重开任务" })).toBeTruthy();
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

  it("keeps advanced connection fields behind the settings accordion", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole("button", { name: "打开设置" }));

    expect((await screen.findByRole("button", { name: /专注与监督/ })).getAttribute("aria-expanded")).toBe("true");
    expect(screen.queryByText("Gateway URL")).toBeNull();
    const interval = screen.getByRole("slider", { name: "截屏间隔" });
    expect(interval.getAttribute("min")).toBe("1");
    expect(interval.getAttribute("step")).toBe("1");

    await user.click(screen.getByRole("button", { name: /同步与数据/ }));
    await waitFor(() => expect(screen.getByText("Gateway URL")).toBeTruthy());
    expect(screen.getByRole("button", { name: /专注与监督/ }).getAttribute("aria-expanded")).toBe("false");
  });

  it("configures local, Feishu replacement, and merged data sources in Settings", async () => {
    const user = userEvent.setup();
    const save = vi.spyOn(backend, "saveDataSources");
    render(<App />);
    await user.click(await screen.findByRole("button", { name: "打开设置" }));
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

    await user.click(await screen.findByRole("button", { name: "打开设置" }));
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
    const activeTaskIds = before.tasks
      .filter((item) => item.status !== "completed" && item.status !== "cancelled")
      .map((item) => item.id);

    try {
      await Promise.all(activeTaskIds.map((id) => toggleTask(id, true)));
      render(<App />);

      expect(await screen.findByRole("button", { name: "添加任务" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "开始推荐任务" })).toBeNull();
      expect(screen.queryByText("建议下一步")).toBeNull();

      await user.click(screen.getByRole("button", { name: "添加任务" }));
      expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "任务标题" }));
    } finally {
      await Promise.all(activeTaskIds.map((id) => toggleTask(id, false)));
    }
  });

  it("adds Today quick captures to the plan while classification runs in the background", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const create = vi.spyOn(backend, "createTask").mockResolvedValue(task);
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
    await user.click(screen.getByRole("button", { name: "添加" }));

    expect(run).toHaveBeenCalledWith(
      "create-task",
      expect.any(Function),
      "任务已加入今日，目标路径将在后台归类",
    );
    expect(create).toHaveBeenCalledWith("整理发布说明", { addToToday: true });
  });

  it("uses AI to polish the draft and waits for confirmation before creating a breakdown", async () => {
    const user = userEvent.setup();
    const dashboard = await getDashboardState();
    const improve = vi.spyOn(backend, "improveTaskDraft").mockResolvedValue({
      title: "完成桌面端 AI 任务优化并通过验证",
      suggestedSteps: [
        "定义任务优化 Gateway 协议",
        "接入快速录入 AI 按钮",
        "补齐任务优化自动化测试",
      ],
      reason: "原任务包含多个可独立验收的交付物。",
      analyzedBy: "openclaw",
    });
    const create = vi.spyOn(backend, "createTask").mockResolvedValue(task);
    const run = vi.fn(async (_key: string, action: () => Promise<unknown>) => {
      await action();
      return true;
    });
    render(
      <TodayView dashboard={dashboard} busy={false} run={run}
        onOpenSettings={vi.fn()} onOpenTask={vi.fn()} onStartTask={vi.fn()}
        onPause={vi.fn()} onResume={vi.fn()} onEnd={vi.fn()} />,
    );

    const input = screen.getByRole("textbox", { name: "任务标题" }) as HTMLInputElement;
    await user.type(input, "做一下 AI 功能");
    await user.click(screen.getByRole("button", { name: "AI 完善任务" }));

    await waitFor(() => expect(input.value).toBe("完成桌面端 AI 任务优化并通过验证"));
    expect(improve).toHaveBeenCalledWith("做一下 AI 功能");
    expect(create).not.toHaveBeenCalled();
    expect(screen.getByText("这项任务值得拆开")).toBeTruthy();
    expect(screen.getByText("定义任务优化 Gateway 协议")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "拆成 3 项" }));
    expect(create).toHaveBeenCalledTimes(3);
    expect(create).toHaveBeenNthCalledWith(1, "定义任务优化 Gateway 协议", { addToToday: true });
    expect(create).toHaveBeenNthCalledWith(3, "补齐任务优化自动化测试", { addToToday: true });
  });

  it("preselects a single AI candidate before adding it to today", async () => {
    const user = userEvent.setup();
    const accept = vi.spyOn(backend, "acceptDailyCandidates").mockResolvedValue();
    render(<App />);
    expect(await screen.findByRole("heading", { name: "AI 今日候选" })).toBeTruthy();
    const candidate = await screen.findByText(/同步闭环仍有缺口/);
    const row = candidate.closest("label");
    expect(row).toBeTruthy();
    expect((within(row!).getByRole("checkbox") as HTMLInputElement).checked).toBe(true);
    await user.click(screen.getByRole("button", { name: "加入今日" }));
    expect(accept).toHaveBeenCalledWith(["candidate-provider"]);
  });

  it("explains that a candidate must be selected after the default is cleared", async () => {
    const user = userEvent.setup();
    render(<App />);
    const candidate = await screen.findByText(/同步闭环仍有缺口/);
    const row = candidate.closest("label");
    expect(row).toBeTruthy();
    await user.click(within(row!).getByRole("checkbox"));
    expect((screen.getByRole("button", { name: "先选择候选" }) as HTMLButtonElement).disabled).toBe(true);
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

  it("opens one compact classification entry and confirms selected paths in a batch", async () => {
    const user = userEvent.setup();
    const update = vi.spyOn(backend, "updateTask").mockImplementation(async (_id, input) => ({ ...task, ...input }));
    render(<App />);
    await user.click(await screen.findByRole("button", { name: /等待确认目标路径/ }));
    const dialog = await screen.findByRole("dialog", { name: "确认任务归属" });
    const select = within(dialog).getByRole("combobox");
    await user.selectOptions(select, "project:project-desktop");
    await user.click(within(dialog).getByRole("button", { name: "确认所选" }));
    expect(update).toHaveBeenCalledWith("task-privacy", expect.objectContaining({ projectId: "project-desktop", keyResultId: "kr-native" }));
  });
});
