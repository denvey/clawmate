// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import {
  createTask,
  deleteTask,
  getDashboardState,
  getSyncConfig,
  getVisionConfig,
  openExternalUrl,
  endFocusSession,
  pauseFocusSession,
  resumeFocusSession,
  startFocusSession,
  saveSyncConfig,
  saveVisionConfig,
  syncNow,
  toggleTask,
  updateDailyPlan,
  updateSupervisionSchedule,
  updateTask,
} from "./backend";

describe("browser fallback state", () => {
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

    const plan = await updateDailyPlan([created.id], "Complete the focused task");
    expect(plan.taskIds).toEqual([created.id]);
    await toggleTask(created.id, true);
    dashboard = await getDashboardState();
    expect(dashboard.dailySummary.planned).toBe(1);
    expect(dashboard.dailySummary.completed).toBe(1);
    expect(dashboard.dailySummary.completionRate).toBe(1);

    const disposable = await createTask("Delete offline task");
    await deleteTask(disposable.id);
    dashboard = await getDashboardState();
    expect(dashboard.tasks.some((task) => task.id === disposable.id)).toBe(false);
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
  });
});
