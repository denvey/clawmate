// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import {
  acceptDailyCandidates,
  applyMockTaskDeleteScope,
  connectCodexController,
  confirmAiSession,
  captureInboxItem,
  createQuickCodexTask,
  createKeyResult,
  createObjective,
  createTask,
  deleteTask,
  deleteKeyResult,
  deleteObjective,
  getDashboardState,
  getSyncConfig,
  getVisionConfig,
  improveTaskDraft,
  interruptCodexTask,
  listSyncIssues,
  listSyncRecovery,
  openCodexPlanning,
  openCodexThread,
  openAiSession,
  openExternalUrl,
  endFocusSession,
  pauseFocusSession,
  promoteInboxItem,
  pickAndRegisterCodexProject,
  resumeFocusSession,
  saveCodexTaskDefinition,
  startFocusSession,
  startCodexPlanning,
  startCodexTask,
  taskAttachmentPreviewUrl,
  steerCodexTask,
  saveSyncConfig,
  saveDataSources,
  saveVisionConfig,
  syncNow,
  toggleTask,
  updateDailyPlan,
  updateSupervisionSchedule,
  updateTask,
  archiveInboxItem,
  restoreInboxItem,
} from "./backend";

describe("browser fallback state", () => {
  it("preserves the other provider copy when deleting one side of a linked task", () => {
    const linkedTask = {
      id: "linked-local",
      title: "Linked task",
      status: "todo" as const,
      priority: 1,
      tier: "side" as const,
      completedPomodoros: 0,
      classificationStatus: "unclassified" as const,
      classificationLocked: false,
      originType: "desktop",
      provider: "local",
      linkedProvider: "feishu",
      externalUrl: "https://applink.feishu.cn/client/todo/detail?guid=linked-remote",
      revision: 1,
      syncState: "synced" as const,
    };

    expect(() => applyMockTaskDeleteScope({ ...linkedTask })).toThrow(/必须选择/);
    expect(applyMockTaskDeleteScope(linkedTask, "feishu")).toBe(false);
    expect(linkedTask.provider).toBe("local");
    expect(linkedTask.linkedProvider).toBeUndefined();
    expect(linkedTask.externalUrl).toBeUndefined();
    expect(linkedTask.syncState).toBe("pending");
    expect(linkedTask.revision).toBe(2);

    const localDeletion = {
      ...linkedTask,
      linkedProvider: "feishu",
      externalUrl: "https://applink.feishu.cn/client/todo/detail?guid=linked-remote",
    };
    expect(applyMockTaskDeleteScope(localDeletion, "local")).toBe(false);
    expect(localDeletion.provider).toBe("feishu");
    expect(localDeletion.linkedProvider).toBeUndefined();
    expect(localDeletion.externalUrl).toBeDefined();

    expect(applyMockTaskDeleteScope({ ...localDeletion, linkedProvider: "feishu" }, "all")).toBe(true);
  });

  it("keeps AI task improvement behind the backend facade", async () => {
    const result = await improveTaskDraft({
      title: "  完成 AI 任务优化  ",
      description: "  基于当前任务说明继续优化  ",
      acceptanceCriteria: ["  可以确认优化结果  ", "可以确认优化结果"],
    });
    expect(result.title).toBe("完成 AI 任务优化");
    expect(result.description).toBe("基于当前任务说明继续优化");
    expect(result.acceptanceCriteria).toEqual(["可以确认优化结果"]);
    expect(result.suggestedSteps).toEqual([]);
    expect(result.analyzedBy).toBe("openclaw");
  });

  it("keeps inbox captures out of task statistics until the same item is promoted", async () => {
    const before = await getDashboardState();
    const unfinishedBefore = before.dailySummary.unfinished;
    const captured = await captureInboxItem("先记下这个发布想法");
    let dashboard = await getDashboardState();
    expect(dashboard.inboxItems?.some((item) => item.id === captured.id)).toBe(true);
    expect(dashboard.tasks.some((item) => item.id === captured.id)).toBe(false);
    expect(dashboard.dailySummary.unfinished).toBe(unfinishedBefore);

    const archived = await archiveInboxItem(captured.id, captured.revision);
    dashboard = await getDashboardState();
    expect(dashboard.archivedInboxItems?.some((item) => item.id === captured.id)).toBe(true);
    const restored = await restoreInboxItem(archived.id, archived.revision);
    const promoted = await promoteInboxItem(restored.id, {
      expectedRevision: restored.revision,
      title: "验证发布想法",
      acceptanceCriteria: ["可以确认发布流程结果"],
      addToToday: false,
    });
    dashboard = await getDashboardState();
    expect(promoted.id).toBe(captured.id);
    expect(promoted.capturedText).toBe("先记下这个发布想法");
    expect(dashboard.tasks.some((item) => item.id === captured.id)).toBe(true);
    expect(dashboard.inboxItems?.some((item) => item.id === captured.id)).toBe(false);
    await deleteTask(captured.id);
  });

  it("opens only allowlisted Feishu HTTPS links", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    await openExternalUrl("https://applink.feishu.cn/client/todo/detail?guid=task-1");
    expect(open).toHaveBeenCalledWith(
      "https://applink.feishu.cn/client/todo/detail?guid=task-1",
      "_blank",
      "noopener,noreferrer",
    );
    await expect(openExternalUrl("https://feishu.cn.evil.example/task/1")).rejects.toThrow(/无法安全打开/);
  });

  it("opens only validated Codex technical thread deep links", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    await openCodexThread("019f7487-788d-71c1-b883-2a65c3c78274");
    expect(open).toHaveBeenCalledWith(
      "codex://threads/019f7487-788d-71c1-b883-2a65c3c78274",
      "_blank",
      "noopener,noreferrer",
    );
    await expect(openCodexThread("../../settings")).rejects.toThrow(/ID 无效/);
  });

  it("opens an unbound observed Codex session without creating or updating a business task", async () => {
    const before = await getDashboardState();
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const sessionId = "019f7487-788d-71c1-b883-2a65c3c78276";
    await openAiSession({ provider: "codex", sessionId });
    expect(open).toHaveBeenCalledWith(`codex://threads/${sessionId}`, "_blank", "noopener,noreferrer");
    const after = await getDashboardState();
    expect(after.tasks).toEqual(before.tasks);
    expect(after.sync.pendingEvents).toBe(before.sync.pendingEvents);
    await expect(openAiSession({ provider: "claude-code", sessionId: "session;pwd" })).rejects.toThrow("AI 会话标识无效");
    await expect(openAiSession({ provider: "claude-code", sessionId: "valid-session" })).rejects.toThrow(/桌面应用/);
  });

  it("confirms the current standalone result idempotently without accepting business tasks", async () => {
    const before = await getDashboardState();
    const session = before.aiSessions!.find((item) => item.sessionId === "019f7487-788d-71c1-b883-2a65c3c78278")!;
    await expect(confirmAiSession({ ...session, updatedAt: "stale" })).rejects.toThrow(/状态已更新/);
    await expect(confirmAiSession(before.aiSessions!.find((item) => item.state === "running")!)).rejects.toThrow(/原会话|验收/);
    await confirmAiSession(session);
    const after = await getDashboardState();
    const confirmedAt = after.aiSessions!.find((item) => item.sessionId === session.sessionId)!.confirmedAt;
    expect(confirmedAt).toBeTruthy();
    await confirmAiSession(session);
    expect((await getDashboardState()).aiSessions!.find((item) => item.sessionId === session.sessionId)!.confirmedAt).toBe(confirmedAt);
    expect(after.tasks).toEqual(before.tasks);
    expect(after.sync.pendingEvents).toBe(before.sync.pendingEvents);
  });

  it("opens new Codex planning with the task context without starting a controller turn", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const created = await createTask("Plan from Codex Desktop");
    const project = await pickAndRegisterCodexProject();
    const bound = await updateTask(created.id, {
      expectedRevision: created.revision,
      title: created.title,
      priority: created.priority,
      codexProjectId: project!.id,
    });

    await openCodexPlanning(bound.id);

    const [target, windowName, features] = open.mock.calls.at(-1)!;
    const url = new URL(String(target));
    expect(`${url.protocol}//${url.host}`).toBe("codex://new");
    expect(url.searchParams.get("path")).toBe(project!.workspacePath);
    expect(url.searchParams.get("prompt")).toContain(bound.id);
    expect(url.searchParams.get("prompt")).toContain("bind_codex");
    expect(windowName).toBe("_blank");
    expect(features).toBe("noopener,noreferrer");
    const runtime = (await getDashboardState()).taskRuntimes?.find((item) => item.taskId === bound.id);
    expect(runtime).toBeUndefined();
  });

  it("simulates controller-owned Codex start, steer, and interrupt without spawning a browser process", async () => {
    const controller = await connectCodexController();
    expect(controller.status).toBe("connected");

    const created = await createTask("Controller browser fallback");
    await expect(startCodexTask(created.id, created.revision)).rejects.toThrow(/选择 Codex 项目/);
    const project = await pickAndRegisterCodexProject();
    expect(project?.workspacePath).toMatch(/^\/preview\/codex-project-/);
    const bound = await updateTask(created.id, {
      expectedRevision: created.revision,
      title: created.title,
      priority: created.priority,
      codexProjectId: project!.id,
    });
    const planning = await startCodexPlanning(bound.id, bound.revision);
    expect(planning.workflowState).toBe("defining");
    let runtime = (await getDashboardState()).taskRuntimes?.find((item) => item.taskId === created.id);
    expect(runtime?.mode).toBe("planning");
    const stoppedPlanning = await interruptCodexTask(planning.id, planning.revision);
    expect(stoppedPlanning.workflowState).toBe("defining");

    const ready = await saveCodexTaskDefinition(
      stoppedPlanning.id,
      stoppedPlanning.revision,
      ["浏览器预览可以启动并跟踪 Codex"],
      true,
    );
    const started = await startCodexTask(ready.id, ready.revision);
    expect(started.workflowState).toBe("executing");
    expect(started.codexThreadId).toMatch(/^[0-9a-f-]{36}$/);
    expect("workspacePath" in started).toBe(false);
    runtime = (await getDashboardState()).taskRuntimes?.find((item) => item.taskId === created.id);
    expect(runtime?.state).toBe("running");
    expect(runtime?.mode).toBe("execution");
    expect(runtime?.turnId).toBeTruthy();
    expect((await getDashboardState()).aiSessions?.find((session) => session.sessionId === started.codexThreadId)?.state).toBe("running");

    const anotherProject = (await getDashboardState()).codexProjects?.find((item) => item.id !== project!.id);
    expect(anotherProject).toBeTruthy();
    await expect(updateTask(started.id, {
      expectedRevision: started.revision,
      title: started.title,
      priority: started.priority,
      codexProjectId: anotherProject!.id,
    })).rejects.toThrow(/不能切换项目/);
    await expect(updateTask(started.id, {
      expectedRevision: started.revision,
      title: started.title,
      priority: started.priority,
      codexProjectId: null,
    })).rejects.toThrow(/不能切换项目/);

    await expect(startCodexTask(created.id, started.revision)).rejects.toThrow(/已有正在运行/);
    await steerCodexTask(created.id, "先补齐回归测试");
    runtime = (await getDashboardState()).taskRuntimes?.find((item) => item.taskId === created.id);
    expect(runtime?.detail).toContain("先补齐回归测试");

    const interrupted = await interruptCodexTask(created.id, started.revision);
    expect(interrupted.workflowState).toBe("executing");
    expect(interrupted.status).toBe("in_progress");
    runtime = (await getDashboardState()).taskRuntimes?.find((item) => item.taskId === created.id);
    expect(runtime?.state).toBe("interrupted");
    expect((await getDashboardState()).aiSessions?.some((session) => session.sessionId === started.codexThreadId)).toBe(false);
  });

  it("persists pasted images on the same task and starts Codex with a ready definition", async () => {
    const dashboard = await getDashboardState();
    const project = dashboard.codexProjects?.[0];
    expect(project).toBeTruthy();

    const executing = await createQuickCodexTask("修复截图中的卡片边距", project!.id, [{
      fileName: "spacing.png",
      mimeType: "image/png",
      bytes: [137, 80, 78, 71],
      source: "clipboard",
    }]);

    expect(executing.workflowState).toBe("executing");
    expect(executing.acceptanceCriteria).toHaveLength(2);
    expect(executing.attachments).toHaveLength(1);
    expect(executing.attachments?.[0].fileName).toBe("spacing.png");
    expect(taskAttachmentPreviewUrl(executing.attachments![0])).toMatch(/^data:image\/png;base64,/);
    const runtime = (await getDashboardState()).taskRuntimes?.find((item) => item.taskId === executing.id);
    expect(runtime?.state).toBe("running");

    const interrupted = await interruptCodexTask(executing.id, executing.revision);
    await deleteTask(interrupted.id, "local");
  });

  it("supports an atomic offline focus session flow", async () => {
    const created = await createTask("Offline integration test");
    expect(created.syncState).toBe("pending");

    await startFocusSession(created.id);
    let dashboard = await getDashboardState();
    expect(dashboard.focusSession.status).toBe("running");
    expect(dashboard.focusSession.taskId).toBe(created.id);
    expect(dashboard.focusSession.supervisionStatus).toBe("active");
    expect(dashboard.recentFocusSessions[0]?.taskId).toBe(created.id);

    await pauseFocusSession();
    dashboard = await getDashboardState();
    expect(dashboard.focusSession.status).toBe("paused");
    expect(dashboard.focusSession.supervisionStatus).toBe("paused");
    expect(dashboard.recentFocusSessions[0]?.segments).toHaveLength(1);

    await resumeFocusSession();
    dashboard = await getDashboardState();
    expect(dashboard.focusSession.status).toBe("running");
    expect(dashboard.recentFocusSessions[0]?.segments).toHaveLength(2);

    await endFocusSession("cancelled");
    dashboard = await getDashboardState();
    expect(dashboard.focusSession.status).toBe("idle");
    expect(dashboard.recentFocusSessions[0]?.outcome).toBe("cancelled");
    expect(dashboard.tasks.some((task) => task.id === created.id)).toBe(true);

    const updatedDueAt = "2026-07-20T15:59:59.000Z";
    const updated = await updateTask(created.id, {
      expectedRevision: created.revision,
      title: "Updated offline task",
      description: "Edited in the desktop task dialog",
      priority: 3,
      dueAt: updatedDueAt,
      estimatedPomodoros: 4,
    });
    expect(updated.title).toBe("Updated offline task");
    expect(updated.priority).toBe(3);
    expect(updated.dueAt).toBe(updatedDueAt);
    expect(updated.syncState).toBe("pending");
    await expect(updateTask(created.id, {
      expectedRevision: created.revision,
      title: "Stale overwrite",
      priority: 1,
    })).rejects.toThrow("任务已更新");

    const plan = await updateDailyPlan([created.id], "Complete the focused task");
    expect(plan.taskIds).toEqual([created.id]);
    await toggleTask(created.id, true, updated.revision);
    dashboard = await getDashboardState();
    expect(dashboard.dailySummary.planned).toBe(1);
    expect(dashboard.dailySummary.completed).toBe(1);
    expect(dashboard.dailySummary.completionRate).toBe(1);

    const disposable = await createTask("Delete offline task");
    await deleteTask(disposable.id);
    dashboard = await getDashboardState();
    expect(dashboard.tasks.some((task) => task.id === disposable.id)).toBe(false);
  });

  it("does not advance task workflow state when starting a Pomodoro", async () => {
    const created = await createTask("Pomodoro workflow separation");
    const before = (await getDashboardState()).tasks.find((item) => item.id === created.id);
    expect(before?.workflowState).toBeUndefined();

    await startFocusSession(created.id);
    const after = (await getDashboardState()).tasks.find((item) => item.id === created.id);
    expect(after?.workflowState).toBeUndefined();
    await endFocusSession("cancelled");
  });

  it("adds a Today quick capture to the daily plan immediately", async () => {
    const created = await createTask("Today quick capture", { addToToday: true });
    const dashboard = await getDashboardState();
    expect(dashboard.dailyPlan?.taskIds).toContain(created.id);
    expect(dashboard.dailySummary.plannedTaskIds).toContain(created.id);
  });

  it("removes an accepted candidate from the visible dashboard immediately", async () => {
    const before = await getDashboardState();
    expect(before.dailyCandidates.map((candidate) => candidate.id)).toContain("candidate-provider");

    await acceptDailyCandidates(["candidate-provider"]);

    const after = await getDashboardState();
    expect(after.dailyCandidates).toHaveLength(0);
    expect(after.dailyPlan?.taskIds).toContain("task-provider");
  });

  it("configures data sources and manages unlinked local goals", async () => {
    const before = await getDashboardState();
    const dataSources = await saveDataSources({
      revision: before.dataSources.revision,
      okrMode: "merge",
      taskMode: "merge",
      taskScope: "related",
    });
    expect(dataSources.okrMode).toBe("merge");
    expect(dataSources.taskScope).toBe("related");

    const objective = await createObjective("本地测试目标");
    const keyResult = await createKeyResult(objective.id, "本地测试关键结果");
    let dashboard = await getDashboardState();
    expect(dashboard.goals.find((item) => item.id === objective.id)?.keyResults[0]?.id).toBe(keyResult.id);

    await deleteKeyResult(keyResult.id);
    await deleteObjective(objective.id);
    dashboard = await getDashboardState();
    expect(dashboard.goals.some((item) => item.id === objective.id)).toBe(false);
  });

  it("keeps Gateway and screenshot-upload consent explicit", async () => {
    let sync = await getSyncConfig();
    expect(sync.enabled).toBe(false);
    sync = await saveSyncConfig({
      enabled: true,
      gatewayUrl: "http://127.0.0.1:18789",
      agentId: "main",
      deviceName: "Preview Mac",
      token: "preview-token",
    });
    expect(sync.hasToken).toBe(true);
    expect(sync.tokenPreview).toBe("prev••••••••oken");

    let vision = await getVisionConfig();
    expect(vision.provider).toBe("app-only");
    expect(vision.uploadScreenshots).toBe(false);
    vision = await saveVisionConfig({
      provider: "openclaw",
      uploadScreenshots: true,
    });
    expect(vision.uploadScreenshots).toBe(true);

    const dashboardBeforeScheduleUpdate = await getDashboardState();
    const schedule = dashboardBeforeScheduleUpdate.supervisionSchedule;
    await expect(updateSupervisionSchedule({
      timezone: schedule.timezone,
      agentId: schedule.agentId,
      channel: schedule.channel,
      slots: schedule.slots.map(({ id, enabled, cron }) => ({ id, enabled, cron })),
    }, false)).rejects.toThrow(/明确确认/);
    const queuedSchedule = await updateSupervisionSchedule({
      timezone: schedule.timezone,
      agentId: schedule.agentId,
      channel: schedule.channel,
      slots: schedule.slots.map(({ id, enabled, cron }) => ({ id, enabled, cron })),
    }, true);
    expect(queuedSchedule.syncState).toBe("pending");
    const queuedDashboard = await getDashboardState();
    expect(queuedDashboard.sync.pendingEvents).toBe(
      dashboardBeforeScheduleUpdate.sync.pendingEvents + 1,
    );
    expect(queuedDashboard.supervisionSchedule).toEqual(queuedSchedule);

    await syncNow();
    const syncedDashboard = await getDashboardState();
    expect(syncedDashboard.sync.pendingEvents).toBe(0);
    expect(syncedDashboard.supervisionSchedule.syncState).toBe("synced");
    expect(await listSyncIssues()).toEqual([]);
    expect(await listSyncRecovery()).toEqual([]);
  });
});
