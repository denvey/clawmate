import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createProductivityRuntime } from "./runtime";
import { ObserverSyncService } from "./observer-sync";
import { XINMO_OBSERVER_PROTOCOL_VERSION, type ObserverDeviceInfo } from "./protocol";
import type { SupervisionScheduleService } from "./supervision-schedule";
import type { ApplySupervisionScheduleInput, SupervisionScheduleState } from "./types";

const device: ObserverDeviceInfo = {
  deviceId: "device-test",
  name: "Test Mac",
  platform: "macos",
  appVersion: "0.1.0",
  protocolVersion: XINMO_OBSERVER_PROTOCOL_VERSION,
};

test("observer sync applies ordered actions, deduplicates events, and reports conflicts", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-observer-"));
  const runtime = createProductivityRuntime({ agentId: "observer-agent", rootDir });
  const service = new ObserverSyncService({ agentId: "observer-agent", rootDir, runtime });
  const initial = await service.getSnapshot(device);
  assert.equal(initial.revision, 1);

  const createEvent = {
    eventId: "event-create",
    deviceId: device.deviceId,
    baseRevision: initial.revision,
    createdAt: new Date().toISOString(),
    action: {
      type: "task.create" as const,
      clientTaskId: "desktop-task-1",
      title: "完成同步闭环",
      priority: 3 as const,
    },
  };
  const created = await service.pushActions(device, [createEvent]);
  assert.equal(created.acknowledgements[0].status, "applied");
  assert.equal(created.acknowledgements[0].clientTaskId, "desktop-task-1");
  assert.equal(created.snapshot.tasks.length, 1);
  const task = created.snapshot.tasks[0];

  const duplicate = await service.pushActions(device, [createEvent]);
  assert.equal(duplicate.acknowledgements[0].status, "duplicate");
  assert.equal(duplicate.snapshot.tasks.length, 1);

  const conflict = await service.pushActions(device, [{
    eventId: "event-conflict",
    deviceId: device.deviceId,
    baseRevision: 999,
    createdAt: new Date().toISOString(),
    action: { type: "task.complete", taskId: task.id, expectedRevision: task.revision },
  }]);
  assert.equal(conflict.acknowledgements[0].status, "conflict");
  assert.equal(conflict.acknowledgements[0].error?.code, "XINMO_REVISION_CONFLICT");

  const completed = await service.pushActions(device, [{
    eventId: "event-complete",
    deviceId: device.deviceId,
    baseRevision: created.snapshot.revision,
    createdAt: new Date().toISOString(),
    action: { type: "task.complete", taskId: task.id, expectedRevision: task.revision },
  }]);
  assert.equal(completed.acknowledgements[0].status, "applied");
  assert.equal(completed.snapshot.tasks[0].status, "completed");
});

test("observer activity upload is append-only and idempotent", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-activity-"));
  const runtime = createProductivityRuntime({ agentId: "activity-agent", rootDir });
  const service = new ObserverSyncService({ agentId: "activity-agent", rootDir, runtime });
  const snapshot = await service.getSnapshot(device);
  const timestamp = new Date().toISOString();
  const event = {
    eventId: "activity-event-1",
    deviceId: device.deviceId,
    baseRevision: snapshot.revision,
    createdAt: timestamp,
    activity: {
      id: "activity-1",
      revision: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
      capturedAt: timestamp,
      category: "development",
      applications: ["Code"],
      alignment: "uncertain" as const,
      confidence: 0.55,
    },
  };
  const first = await service.uploadActivity(device, [event]);
  const second = await service.uploadActivity(device, [event]);
  assert.equal(first.acknowledgements[0].status, "applied");
  assert.equal(second.acknowledgements[0].status, "duplicate");
});

test("observer accepts stale task creates and adds Today captures to the requested plan", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-stale-create-"));
  const runtime = createProductivityRuntime({ agentId: "stale-create-agent", rootDir });
  const service = new ObserverSyncService({ agentId: "stale-create-agent", rootDir, runtime });
  const stale = await service.getSnapshot(device);
  await runtime.tasks.createTask({ title: "服务端后来创建的任务" });
  assert.notEqual((await service.getSnapshot(device)).revision, stale.revision);

  const date = "2026-07-17";
  const response = await service.pushActions(device, [{
    eventId: "stale-task-create",
    deviceId: device.deviceId,
    baseRevision: stale.revision,
    createdAt: new Date().toISOString(),
    action: {
      type: "task.create",
      clientTaskId: "desktop-stale-task",
      title: "今日捕获任务",
      addToDate: date,
    },
  }]);

  assert.equal(response.acknowledgements[0].status, "applied");
  const created = response.acknowledgements[0].task;
  assert.ok(created);
  assert.equal((await runtime.dailyPlans.getPlan(date))?.taskIds.includes(created.id), true);
});

test("observer accepts a stale timer stop so an old timer cannot reappear", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-stale-time-stop-"));
  const runtime = createProductivityRuntime({ agentId: "stale-time-stop-agent", rootDir });
  const service = new ObserverSyncService({ agentId: "stale-time-stop-agent", rootDir, runtime });
  await runtime.time.start({ description: "已经结束的旧计时" });
  const stale = await service.getSnapshot(device);

  await runtime.tasks.createTask({ title: "无关的服务端变化" });
  const current = await service.getSnapshot(device);
  assert.notEqual(current.revision, stale.revision);

  const response = await service.pushActions(device, [{
    eventId: "stale-time-stop",
    deviceId: device.deviceId,
    baseRevision: stale.revision,
    createdAt: new Date().toISOString(),
    action: { type: "time.stop" },
  }]);

  assert.equal(response.acknowledgements[0].status, "applied");
  assert.equal(response.snapshot.currentTimeEntry, null);
  assert.equal(await runtime.time.getCurrent(), null);
});

test("observer resolves temporary desktop task ids within an offline batch", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-alias-"));
  const runtime = createProductivityRuntime({ agentId: "alias-agent", rootDir });
  const service = new ObserverSyncService({ agentId: "alias-agent", rootDir, runtime });
  const snapshot = await service.getSnapshot(device);
  const createdAt = new Date().toISOString();
  const events = [
    {
      eventId: "alias-create",
      deviceId: device.deviceId,
      baseRevision: snapshot.revision,
      createdAt,
      action: { type: "task.create" as const, clientTaskId: "temporary-task", title: "离线任务" },
    },
    {
      eventId: "alias-complete",
      deviceId: device.deviceId,
      baseRevision: snapshot.revision,
      createdAt,
      action: { type: "task.complete" as const, taskId: "temporary-task", expectedRevision: 1 },
    },
  ];
  const result = await service.pushActions(device, events);
  assert.deepEqual(result.acknowledgements.map((item) => item.status), ["applied", "applied"]);
  assert.equal(result.snapshot.tasks[0].status, "completed");

  const replay = await service.pushActions(device, events);
  assert.deepEqual(replay.acknowledgements.map((item) => item.status), ["duplicate", "duplicate"]);
  assert.equal(replay.snapshot.tasks.length, 1);
});

test("observer task creates stay idempotent when conflict recovery uses a new event ID", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-create-retry-"));
  const runtime = createProductivityRuntime({ agentId: "create-retry-agent", rootDir });
  const service = new ObserverSyncService({ agentId: "create-retry-agent", rootDir, runtime });
  const snapshot = await service.getSnapshot(device);
  const action = { type: "task.create" as const, clientTaskId: "stable-desktop-id", title: "只创建一次" };

  const first = await service.pushActions(device, [{
    eventId: "create-attempt-1",
    deviceId: device.deviceId,
    baseRevision: snapshot.revision,
    createdAt: new Date().toISOString(),
    action,
  }]);
  const second = await service.pushActions(device, [{
    eventId: "create-attempt-2",
    deviceId: device.deviceId,
    baseRevision: first.snapshot.revision,
    createdAt: new Date().toISOString(),
    action,
  }]);

  assert.equal(first.acknowledgements[0].status, "applied");
  assert.equal(second.acknowledgements[0].status, "applied");
  assert.equal(second.snapshot.tasks.filter((item) => item.title === "只创建一次").length, 1);
});

test("observer snapshots include authoritative objectives and key results", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-okr-snapshot-"));
  const runtime = createProductivityRuntime({ agentId: "okr-agent", rootDir });
  const objective = await runtime.okr.createObjective({ title: "发布心魔" });
  await runtime.okr.createKeyResult({
    objectiveId: objective.id,
    title: "完成 Desktop MVP",
    progress: 35,
    weight: 80,
  });
  const service = new ObserverSyncService({ agentId: "okr-agent", rootDir, runtime });

  const snapshot = await service.getSnapshot(device);
  assert.equal(snapshot.objectives.length, 1);
  assert.equal(snapshot.objectives[0].title, "发布心魔");
  assert.equal(snapshot.keyResults.length, 1);
  assert.equal(snapshot.keyResults[0].progress, 35);
  assert.equal(snapshot.keyResults[0].objectiveId, objective.id);
  assert.equal(snapshot.dataSources.okrMode, "local");
});

test("observer updates data-source settings and manages local goals", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-data-sources-"));
  const runtime = createProductivityRuntime({ agentId: "data-source-agent", rootDir });
  const service = new ObserverSyncService({ agentId: "data-source-agent", rootDir, runtime });
  const initial = await service.getSnapshot(device);
  const created = await service.pushActions(device, [
    {
      eventId: "data-sources-update",
      deviceId: device.deviceId,
      baseRevision: initial.revision,
      createdAt: new Date().toISOString(),
      action: {
        type: "data_sources.update",
        okrMode: "local",
        taskMode: "local",
        taskScope: "assigned",
        expectedRevision: initial.dataSources.revision,
      },
    },
    {
      eventId: "objective-create",
      deviceId: device.deviceId,
      baseRevision: initial.revision,
      createdAt: new Date().toISOString(),
      action: { type: "objective.create", clientObjectiveId: "objective_desktop", title: "本地年度目标" },
    },
    {
      eventId: "kr-create",
      deviceId: device.deviceId,
      baseRevision: initial.revision,
      createdAt: new Date().toISOString(),
      action: { type: "key_result.create", clientKeyResultId: "kr_desktop", objectiveId: "objective_desktop", title: "完成第一阶段" },
    },
  ]);
  assert.deepEqual(created.acknowledgements.map((item) => item.status), ["applied", "applied", "applied"]);
  assert.equal(created.snapshot.dataSources.taskScope, "assigned");
  assert.equal(created.snapshot.objectives[0].id, "objective_desktop");
  assert.equal(created.snapshot.keyResults[0].id, "kr_desktop");

  const removed = await service.pushActions(device, [
    {
      eventId: "kr-delete",
      deviceId: device.deviceId,
      baseRevision: created.snapshot.revision,
      createdAt: new Date().toISOString(),
      action: { type: "key_result.delete", keyResultId: "kr_desktop", expectedRevision: 1 },
    },
    {
      eventId: "objective-delete",
      deviceId: device.deviceId,
      baseRevision: created.snapshot.revision,
      createdAt: new Date().toISOString(),
      action: { type: "objective.delete", objectiveId: "objective_desktop", expectedRevision: 1 },
    },
  ]);
  assert.deepEqual(removed.acknowledgements.map((item) => item.status), ["applied", "applied"]);
  assert.equal(removed.snapshot.objectives.length, 0);
  assert.equal(removed.snapshot.keyResults.length, 0);
});

test("observer updates task details, clears optional fields, and deletes idempotently", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-task-edit-"));
  const runtime = createProductivityRuntime({ agentId: "task-edit-agent", rootDir });
  const service = new ObserverSyncService({ agentId: "task-edit-agent", rootDir, runtime });
  const objective = await runtime.okr.createObjective({ title: "发布心魔" });
  const keyResult = await runtime.okr.createKeyResult({
    objectiveId: objective.id,
    title: "完成任务编辑",
  });
  const task = await runtime.tasks.createTask({
    title: "旧任务",
    description: "待修改",
    priority: 1,
    dueAt: "2026-07-20T10:00:00.000Z",
    objectiveId: objective.id,
    keyResultId: keyResult.id,
    estimatedPomodoros: 3,
  });
  const snapshot = await service.getSnapshot(device);
  const updated = await service.pushActions(device, [{
    eventId: "event-update-task",
    deviceId: device.deviceId,
    baseRevision: snapshot.revision,
    createdAt: new Date().toISOString(),
    action: {
      type: "task.update",
      taskId: task.id,
      title: "新任务",
      description: null,
      priority: 3,
      dueAt: null,
      objectiveId: null,
      keyResultId: null,
      estimatedPomodoros: null,
      expectedRevision: task.revision,
    },
  }]);
  assert.equal(updated.acknowledgements[0].status, "applied");
  assert.equal(updated.snapshot.tasks[0].title, "新任务");
  assert.equal(updated.snapshot.tasks[0].description, undefined);
  assert.equal(updated.snapshot.tasks[0].objectiveId, undefined);
  assert.equal(updated.snapshot.tasks[0].keyResultId, undefined);
  assert.equal(updated.snapshot.tasks[0].estimatedPomodoros, undefined);

  const editedTask = updated.snapshot.tasks[0];
  const deleted = await service.pushActions(device, [{
    eventId: "event-delete-task",
    deviceId: device.deviceId,
    baseRevision: updated.snapshot.revision,
    createdAt: new Date().toISOString(),
    action: {
      type: "task.delete",
      taskId: editedTask.id,
      expectedRevision: editedTask.revision,
      confirmed: true,
    },
  }]);
  assert.equal(deleted.acknowledgements[0].status, "applied");
  assert.equal(deleted.snapshot.tasks.length, 0);

  const replay = await service.pushActions(device, [{
    eventId: "event-delete-task",
    deviceId: device.deviceId,
    baseRevision: updated.snapshot.revision,
    createdAt: new Date().toISOString(),
    action: {
      type: "task.delete",
      taskId: editedTask.id,
      expectedRevision: editedTask.revision,
      confirmed: true,
    },
  }]);
  assert.equal(replay.acknowledgements[0].status, "duplicate");
  assert.equal(replay.snapshot.tasks.length, 0);
});

test("observer snapshots expose the daily plan, completion score, and activity timeline", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-daily-plan-"));
  const runtime = createProductivityRuntime({ agentId: "daily-plan-agent", rootDir });
  const firstTask = await runtime.tasks.createTask({ title: "完成上午方案" });
  const secondTask = await runtime.tasks.createTask({ title: "验证下午构建" });
  const service = new ObserverSyncService({ agentId: "daily-plan-agent", rootDir, runtime });
  const initial = await service.getSnapshot(device);
  const planned = await service.pushActions(device, [{
    eventId: "event-daily-plan",
    deviceId: device.deviceId,
    baseRevision: initial.revision,
    createdAt: new Date().toISOString(),
    action: {
      type: "daily_plan.update",
      date: initial.dailySummary.date,
      taskIds: [firstTask.id, secondTask.id],
      note: "先方案，后验证",
      expectedRevision: 0,
    },
  }]);
  assert.equal(planned.acknowledgements[0].status, "applied");
  assert.deepEqual(planned.snapshot.dailyPlan?.taskIds, [firstTask.id, secondTask.id]);
  assert.equal(planned.snapshot.dailySummary.planned, 2);
  assert.equal(planned.snapshot.dailySummary.completed, 0);

  const completed = await service.pushActions(device, [{
    eventId: "event-daily-complete",
    deviceId: device.deviceId,
    baseRevision: planned.snapshot.revision,
    createdAt: new Date().toISOString(),
    action: {
      type: "task.complete",
      taskId: firstTask.id,
      expectedRevision: firstTask.revision,
    },
  }]);
  assert.equal(completed.snapshot.dailySummary.completed, 1);
  assert.equal(completed.snapshot.dailySummary.completionRate, 0.5);

  const timestamp = new Date().toISOString();
  await service.uploadActivity(device, [{
    eventId: "event-daily-activity",
    deviceId: device.deviceId,
    baseRevision: completed.snapshot.revision,
    createdAt: timestamp,
    activity: {
      id: "daily-activity-1",
      revision: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
      capturedAt: timestamp,
      category: "development",
      applications: ["Code"],
      alignment: "aligned",
      confidence: 0.9,
      note: "正在完成今日计划",
    },
  }]);
  const withActivity = await service.getSnapshot(device);
  assert.equal(withActivity.activitySummaries.length, 1);
  assert.equal(withActivity.activitySummaries[0].note, "正在完成今日计划");
});

test("observer deploys a confirmed supervision schedule on the Gateway host", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-observer-schedule-"));
  const runtime = createProductivityRuntime({ agentId: "schedule-agent", rootDir });
  let applied: ApplySupervisionScheduleInput | undefined;
  let schedule: SupervisionScheduleState = {
    id: "supervision-schedule",
    revision: 0,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    timezone: "Asia/Shanghai",
    agentId: "schedule-agent",
    delivery: { channel: "last" },
    slots: [
      { id: "morning", enabled: true, cron: "30 8 * * *", status: "not_deployed" },
      { id: "checkin", enabled: true, cron: "0 14 * * *", status: "not_deployed" },
      { id: "evening", enabled: true, cron: "30 21 * * *", status: "not_deployed" },
    ],
    scheduler: { available: false },
  };
  runtime.supervisionSchedules = {
    getState: async () => schedule,
    apply: async (input: ApplySupervisionScheduleInput) => {
      if (!input.confirmed) throw new Error("confirmation required");
      applied = input;
      schedule = {
        ...schedule,
        revision: 1,
        updatedAt: new Date().toISOString(),
        agentId: input.agentId ?? schedule.agentId,
        delivery: { channel: input.channel ?? schedule.delivery.channel },
        slots: schedule.slots.map((slot) => ({ ...slot, jobId: `cron-${slot.id}`, status: "idle" })),
        scheduler: { available: true, enabled: true },
      };
      return schedule;
    },
  } as unknown as SupervisionScheduleService;
  const service = new ObserverSyncService({ agentId: "schedule-agent", rootDir, runtime });
  const initial = await service.getSnapshot(device);
  await runtime.tasks.createTask({ title: "部署前发生的无关变化" });
  assert.notEqual((await service.getSnapshot(device)).revision, initial.revision);
  const response = await service.pushActions(device, [{
    eventId: "event-supervision-schedule",
    deviceId: device.deviceId,
    baseRevision: initial.revision,
    createdAt: new Date().toISOString(),
    action: {
      type: "supervision_schedule.apply",
      timezone: "Asia/Shanghai",
      agentId: "schedule-agent",
      channel: "last",
      slots: schedule.slots.map(({ id, enabled, cron }) => ({ id, enabled, cron })),
      confirmed: true,
    },
  }]);

  assert.equal(response.acknowledgements[0].status, "applied");
  assert.equal(applied?.confirmed, true);
  assert.equal(response.snapshot.supervisionSchedule.scheduler.enabled, true);
  assert.equal(response.snapshot.supervisionSchedule.slots[0].jobId, "cron-morning");
});

test("observer v2 exposes workspace projects and accepts v1 clients during migration", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-observer-v2-"));
  const runtime = createProductivityRuntime({ agentId: "xixi", workspaceId: "personal", planningAgentId: "xixi", rootDir });
  const objective = await runtime.okr.createObjective({ title: "个人目标" });
  const kr = await runtime.okr.createKeyResult({ objectiveId: objective.id, title: "关键结果" });
  await runtime.projects.create({ title: "执行项目", primaryKeyResultId: kr.id });
  const service = new ObserverSyncService({ agentId: "xixi", rootDir, runtime });
  const snapshot = await service.getSnapshot(device);
  assert.equal(snapshot.protocolVersion, "2");
  assert.equal(snapshot.workspaceId, "personal");
  assert.equal(snapshot.projects.length, 1);
  assert.throws(() => service.assertWorkspaceAccess("external-taoran"), /无权访问/);

  const legacy = await service.getSnapshot({ ...device, deviceId: "legacy-device", protocolVersion: "1" });
  assert.equal(legacy.protocolVersion, "1");
  assert.equal(legacy.tasks.length, 0);
});

test("observer resolves temporary project ids before creating offline tasks", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-project-alias-"));
  const runtime = createProductivityRuntime({ agentId: "xixi", workspaceId: "personal", rootDir });
  const objective = await runtime.okr.createObjective({ title: "个人目标" });
  const kr = await runtime.okr.createKeyResult({ objectiveId: objective.id, title: "关键结果" });
  const service = new ObserverSyncService({ agentId: "xixi", rootDir, runtime });
  const initial = await service.getSnapshot(device);
  const createdAt = new Date().toISOString();
  const result = await service.pushActions(device, [
    {
      eventId: "project-create", deviceId: device.deviceId, baseRevision: initial.revision, createdAt,
      action: { type: "project.create", clientProjectId: "desktop-project", title: "离线项目", primaryKeyResultId: kr.id },
    },
    {
      eventId: "project-task", deviceId: device.deviceId, baseRevision: initial.revision, createdAt,
      action: { type: "task.create", clientTaskId: "desktop-task", title: "离线项目行动", projectId: "desktop-project" },
    },
  ]);
  assert.deepEqual(result.acknowledgements.map((item) => item.status), ["applied", "applied"]);
  assert.equal(result.snapshot.projects.length, 1);
  assert.equal(result.snapshot.tasks[0].projectId, result.snapshot.projects[0].id);
  assert.equal(result.snapshot.tasks[0].keyResultId, kr.id);
});

test("observer accepts a one-minute screenshot supervision interval", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-supervision-minute-"));
  const runtime = createProductivityRuntime({ agentId: "minute-agent", rootDir });
  const service = new ObserverSyncService({ agentId: "minute-agent", rootDir, runtime });
  const initial = await service.getSnapshot(device);
  const result = await service.pushActions(device, [{
    eventId: "supervision-one-minute",
    deviceId: device.deviceId,
    baseRevision: initial.revision,
    createdAt: new Date().toISOString(),
    action: { type: "supervision.update", enabled: true, captureIntervalMinutes: 1 },
  }]);

  assert.equal(result.acknowledgements[0].status, "applied");
  assert.equal(result.snapshot.supervision.captureIntervalMinutes, 1);
});

test("observer snapshot carries a companion field when context is provided", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-observer-companion-"));
  const runtime = createProductivityRuntime({ agentId: "companion-agent", rootDir });
  const service = new ObserverSyncService({
    agentId: "companion-agent",
    rootDir,
    runtime,
    companionContext: () => ({
      stage: "知己",
      moodLine: "平静从容",
      messages: [{
        id: "presence-1",
        source: "break",
        text: "刚才那轮很扎实，休息一下。",
        createdAt: "2026-07-16T10:00:00.000Z",
      }],
    }),
  });

  // 造一个逾期青蛙，push 态应生效。
  const frog = await runtime.tasks.createTask({ title: "逾期青蛙", tier: "frog", dueAt: "2026-07-01T00:00:00.000Z" });
  await runtime.dailyPlans.setPlan({ date: "2026-07-16", taskIds: [frog.id], expectedRevision: 0 });

  const snapshot = await service.getSnapshot(device);
  assert.ok(snapshot.companion, "companion 字段应存在");
  assert.equal(snapshot.companion!.stage, "知己");
  assert.equal(snapshot.companion!.willpowerLevel, snapshot.gamification?.level ?? snapshot.companion!.willpowerLevel);
  assert.equal(snapshot.companion!.messages[0]?.source, "break");
});

test("observer snapshot omits companion when no context is provided", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-observer-nocompanion-"));
  const runtime = createProductivityRuntime({ agentId: "plain-agent", rootDir });
  const service = new ObserverSyncService({ agentId: "plain-agent", rootDir, runtime });
  const snapshot = await service.getSnapshot(device);
  assert.equal(snapshot.companion, undefined);
});
