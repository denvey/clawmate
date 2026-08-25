import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ClawMateError } from "../errors";
import { createProductivityRuntime } from "./runtime";
import { ObserverSyncService } from "./observer-sync";
import { XINMO_OBSERVER_PROTOCOL_VERSION, type ObserverDeviceInfo } from "./protocol";
import type { TaskProvider } from "./ports";
import type { SupervisionScheduleService } from "./supervision-schedule";
import type { ApplySupervisionScheduleInput, SupervisionScheduleState, Task } from "./types";

const device: ObserverDeviceInfo = {
  deviceId: "device-test",
  name: "Test Mac",
  platform: "macos",
  appVersion: "0.1.0",
  protocolVersion: XINMO_OBSERVER_PROTOCOL_VERSION,
  timezone: "Asia/Shanghai",
};

test("observer snapshots expose inbox captures without counting or recommending them as tasks", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-observer-inbox-"));
  const runtime = createProductivityRuntime({ agentId: "observer-inbox-agent", rootDir });
  const service = new ObserverSyncService({ agentId: "observer-inbox-agent", rootDir, runtime });
  const initial = await service.getSnapshot(device);
  const response = await service.pushActions(device, [{
    eventId: "capture-inbox",
    deviceId: device.deviceId,
    baseRevision: initial.revision,
    createdAt: "2026-08-25T09:00:00.000Z",
    action: {
      type: "task.create" as const,
      clientTaskId: "desktop-inbox-item",
      title: "之后研究一下发布检查",
      lifecycleStage: "inbox" as const,
      capturedText: "之后研究一下发布检查",
      capturedAt: "2026-08-25T09:00:00.000Z",
    },
  }]);

  assert.equal(response.acknowledgements[0].status, "applied");
  assert.equal(response.snapshot.tasks.length, 1);
  assert.equal(response.snapshot.tasks[0].lifecycleStage, "inbox");
  assert.equal(response.snapshot.dailySummary.unfinished, 0);
  assert.equal(response.snapshot.dailySummary.overdue, 0);
  assert.equal(response.snapshot.recommendations.length, 0);
  assert.equal(response.snapshot.classificationJobs.length, 0);
});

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
    action: { type: "task.complete", taskId: task.id, expectedRevision: task.revision + 1 },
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

test("candidate acceptance remaps multiple materialized tasks in fresh and duplicate batches", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-candidate-alias-"));
  const runtime = createProductivityRuntime({ agentId: "candidate-alias-agent", rootDir });
  const service = new ObserverSyncService({ agentId: "candidate-alias-agent", rootDir, runtime });
  const date = "2026-07-22";
  const candidates = await runtime.dailyCandidates.replace({
    date,
    generatedByAgentId: "planning-agent",
    candidates: [
      { kind: "new_action", proposedTitle: "候选行动一", reason: "推进主线", score: 90 },
      { kind: "new_action", proposedTitle: "候选行动二", reason: "解除阻塞", score: 80 },
    ],
  }, new Set(), new Set(), new Set(), new Set());
  const acceptEvent = {
    eventId: "candidate-accept",
    deviceId: device.deviceId,
    baseRevision: 0,
    createdAt: new Date().toISOString(),
    action: {
      type: "daily_candidates.accept" as const,
      candidateIds: candidates.map((candidate) => candidate.id),
      expectedPlanRevision: 0,
      date,
    },
  };
  const firstPlaceholder = `candidate-task-${candidates[0].id}`;
  const secondPlaceholder = `candidate-task-${candidates[1].id}`;

  const fresh = await service.pushActions(device, [acceptEvent, {
    eventId: "candidate-follow-up-update",
    deviceId: device.deviceId,
    baseRevision: 0,
    createdAt: new Date().toISOString(),
    action: {
      type: "task.update" as const,
      taskId: firstPlaceholder,
      title: "候选行动一（已调整）",
      description: null,
      priority: 1 as const,
      dueAt: null,
      objectiveId: null,
      keyResultId: null,
      estimatedPomodoros: null,
      expectedRevision: 1,
    },
  }]);

  assert.deepEqual(fresh.acknowledgements.map((ack) => ack.status), ["applied", "applied"]);
  assert.equal(fresh.acknowledgements[0].taskAliases?.length, 2);
  assert.equal(fresh.snapshot.tasks.some((task) => task.id === firstPlaceholder), false);
  assert.equal(fresh.snapshot.tasks.find((task) => task.title.includes("已调整"))?.revision, 2);

  const duplicate = await service.pushActions(device, [acceptEvent, {
    eventId: "candidate-follow-up-complete",
    deviceId: device.deviceId,
    baseRevision: 0,
    createdAt: new Date().toISOString(),
    action: {
      type: "task.complete" as const,
      taskId: secondPlaceholder,
      expectedRevision: 1,
    },
  }]);

  assert.deepEqual(duplicate.acknowledgements.map((ack) => ack.status), ["duplicate", "applied"]);
  assert.equal(duplicate.acknowledgements[0].taskAliases?.length, 2);
  const aliases = duplicate.acknowledgements[0].taskAliases ?? [];
  const secondProviderId = aliases.find((alias) => alias.clientTaskId === secondPlaceholder)?.task.id;
  assert.equal(duplicate.snapshot.tasks.find((task) => task.id === secondProviderId)?.status, "completed");
  assert.deepEqual((await runtime.dailyCandidates.list(date)).map((candidate) => candidate.status), ["accepted", "accepted"]);
});

test("candidate acceptance resumes after the plan commits before candidate status", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-candidate-recovery-"));
  const runtime = createProductivityRuntime({ agentId: "candidate-recovery-agent", rootDir });
  const service = new ObserverSyncService({ agentId: "candidate-recovery-agent", rootDir, runtime });
  const date = "2026-07-22";
  const [candidate] = await runtime.dailyCandidates.replace({
    date,
    generatedByAgentId: "planning-agent",
    candidates: [{ kind: "new_action", proposedTitle: "可恢复候选", reason: "验证事务恢复", score: 88 }],
  }, new Set(), new Set(), new Set(), new Set());
  const event = {
    eventId: "candidate-recovery-event",
    deviceId: device.deviceId,
    baseRevision: 0,
    createdAt: new Date().toISOString(),
    action: {
      type: "daily_candidates.accept" as const,
      candidateIds: [candidate.id],
      expectedPlanRevision: 0,
      date,
    },
  };
  const setStatus = runtime.dailyCandidates.setStatus.bind(runtime.dailyCandidates);
  let failAfterPlan = true;
  runtime.dailyCandidates.setStatus = async (...args) => {
    if (failAfterPlan) {
      failAfterPlan = false;
      throw new ClawMateError("candidate status store temporarily unavailable", {
        code: "XINMO_STORE_TEMPORARY_FAILURE",
        transient: true,
      });
    }
    return setStatus(...args);
  };

  await assert.rejects(() => service.pushActions(device, [event]), /temporarily unavailable/);
  const partialPlan = await runtime.dailyPlans.getPlan(date);
  const partialCandidate = (await runtime.dailyCandidates.list(date))[0];
  assert.equal(partialPlan?.revision, 1);
  assert.equal(partialPlan?.taskIds.length, 1);
  assert.equal(partialCandidate.status, "pending");
  assert.equal(partialCandidate.taskId, partialPlan?.taskIds[0]);

  const recovered = await service.pushActions(device, [event]);

  assert.equal(recovered.acknowledgements[0].status, "applied");
  assert.equal((await runtime.dailyPlans.getPlan(date))?.revision, 1);
  assert.equal((await runtime.dailyCandidates.list(date))[0].status, "accepted");
  assert.equal(recovered.acknowledgements[0].taskAliases?.[0].clientTaskId, `candidate-task-${candidate.id}`);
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

test("observer accepts stale task deletes while preserving resource revision checks", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-stale-delete-"));
  const runtime = createProductivityRuntime({ agentId: "stale-delete-agent", rootDir });
  const task = await runtime.tasks.createTask({ title: "删除旧任务" });
  const service = new ObserverSyncService({ agentId: "stale-delete-agent", rootDir, runtime });
  const stale = await service.getSnapshot(device);
  await runtime.tasks.createTask({ title: "无关的服务端变化" });

  const response = await service.pushActions(device, [{
    eventId: "stale-task-delete",
    deviceId: device.deviceId,
    baseRevision: stale.revision,
    createdAt: new Date().toISOString(),
    action: {
      type: "task.delete",
      taskId: task.id,
      expectedRevision: task.revision,
      confirmed: true,
    },
  }]);

  assert.equal(response.acknowledgements[0].status, "applied");
  assert.equal(await runtime.tasks.getTask(task.id), null);
});

test("observer records stale offline manual acceptance with the human event time", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-stale-acceptance-"));
  const runtime = createProductivityRuntime({ agentId: "stale-acceptance-agent", rootDir });
  const task = await runtime.tasks.createTask({
    title: "线下已验收任务",
    codexThreadId: "019f7487-788d-71c1-b883-2a65c3c78274",
    workflowState: "defining",
  });
  const service = new ObserverSyncService({ agentId: "stale-acceptance-agent", rootDir, runtime });
  const stale = await service.getSnapshot(device);
  await runtime.tasks.createTask({ title: "无关的服务端变化" });
  const acceptedAt = "2026-07-20T08:09:10.000Z";
  const event = {
    eventId: "stale-manual-acceptance",
    deviceId: device.deviceId,
    baseRevision: stale.revision,
    createdAt: acceptedAt,
    action: {
      type: "task.record_manual_acceptance" as const,
      taskId: task.id,
      confirmed: true,
      acceptanceNote: "离线时已完成真实验收",
      expectedRevision: task.revision,
    },
  };

  const response = await service.pushActions(device, [event]);
  assert.equal(response.acknowledgements[0].status, "applied");
  const accepted = response.acknowledgements[0].task!;
  assert.equal(accepted.status, "completed");
  assert.equal(accepted.workflowState, "accepted");
  assert.equal(accepted.completedAt, acceptedAt);
  assert.equal(accepted.acceptedAt, acceptedAt);
  assert.equal(accepted.acceptedBy, `observer:${device.deviceId}`);
  assert.equal(accepted.acceptanceHistory?.[0].previousWorkflowState, "defining");

  const duplicate = await service.pushActions(device, [event]);
  assert.equal(duplicate.acknowledgements[0].status, "duplicate");
  assert.equal(duplicate.snapshot.tasks.find((item) => item.id === task.id)?.acceptanceHistory?.length, 1);
});

test("observer records a completed Pomodoro without advancing workflow state", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-task-pomodoro-"));
  const runtime = createProductivityRuntime({ agentId: "pomodoro-agent", rootDir });
  const task = await runtime.tasks.createTask({
    title: "保持工作流分离",
    codexThreadId: "019f7487-788d-71c1-b883-2a65c3c78274",
    workflowState: "ready",
  });
  const service = new ObserverSyncService({ agentId: "pomodoro-agent", rootDir, runtime });
  const stale = await service.getSnapshot(device);
  await runtime.tasks.createTask({ title: "无关更新" });
  const response = await service.pushActions(device, [{
    eventId: "record-pomodoro",
    deviceId: device.deviceId,
    baseRevision: stale.revision,
    createdAt: "2026-07-20T09:00:00.000Z",
    action: {
      type: "task.record_pomodoro",
      taskId: task.id,
      completedAt: "2026-07-20T09:00:00.000Z",
      expectedRevision: task.revision,
    },
  }]);

  assert.equal(response.acknowledgements[0].status, "applied");
  assert.equal(response.acknowledgements[0].task?.completedPomodoros, 1);
  assert.equal(response.acknowledgements[0].task?.workflowState, "ready");
  assert.equal(response.acknowledgements[0].task?.status, "todo");
});

test("observer serializes the same event across service instances", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-observer-concurrent-event-"));
  const runtime = createProductivityRuntime({ agentId: "same-event-agent", rootDir });
  const first = new ObserverSyncService({ agentId: "same-event-agent", rootDir, runtime });
  const second = new ObserverSyncService({ agentId: "same-event-agent", rootDir, runtime });
  const task = await runtime.tasks.createTask({ title: "Exactly once Pomodoro" });
  const snapshot = await first.getSnapshot(device);
  const event = {
    eventId: "same-pomodoro-event",
    deviceId: device.deviceId,
    baseRevision: snapshot.revision,
    createdAt: new Date().toISOString(),
    action: {
      type: "task.record_pomodoro" as const,
      taskId: task.id,
      completedAt: new Date().toISOString(),
      expectedRevision: task.revision,
    },
  };

  const [left, right] = await Promise.all([
    first.pushActions(device, [event]),
    second.pushActions(device, [event]),
  ]);
  assert.deepEqual(
    new Set([left.acknowledgements[0].status, right.acknowledgements[0].status]),
    new Set(["applied", "duplicate"]),
  );
  assert.equal((await runtime.tasks.getTask(task.id))?.completedPomodoros, 1);
});

test("observer accumulates distinct Pomodoros from the same task revision", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-observer-multi-device-pomodoro-"));
  const runtime = createProductivityRuntime({ agentId: "multi-pomodoro-agent", rootDir });
  const service = new ObserverSyncService({ agentId: "multi-pomodoro-agent", rootDir, runtime });
  const task = await runtime.tasks.createTask({ title: "Two offline Pomodoros" });
  const snapshot = await service.getSnapshot(device);
  const secondDevice = { ...device, deviceId: "desktop-device-2", name: "Desktop 2" };
  const makeEvent = (eventId: string, targetDevice: typeof device) => ({
    eventId,
    deviceId: targetDevice.deviceId,
    baseRevision: snapshot.revision,
    createdAt: new Date().toISOString(),
    action: {
      type: "task.record_pomodoro" as const,
      taskId: task.id,
      completedAt: new Date().toISOString(),
      expectedRevision: task.revision,
    },
  });

  const firstResult = await service.pushActions(device, [makeEvent("pomodoro-device-1", device)]);
  const secondResult = await service.pushActions(secondDevice, [makeEvent("pomodoro-device-2", secondDevice)]);
  assert.equal(firstResult.acknowledgements[0].status, "applied");
  assert.equal(secondResult.acknowledgements[0].status, "applied");
  assert.equal((await runtime.tasks.getTask(task.id))?.completedPomodoros, 2);
});

test("a commutative Pomodoro event cannot authorize a stale task overwrite", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-observer-pomodoro-alias-"));
  const runtime = createProductivityRuntime({ agentId: "pomodoro-alias-agent", rootDir });
  const service = new ObserverSyncService({ agentId: "pomodoro-alias-agent", rootDir, runtime });
  const created = await runtime.tasks.createTask({ title: "Client old title" });
  const snapshot = await service.getSnapshot(device);
  const serverUpdated = await runtime.tasks.updateTask(created.id, {
    title: "Server authoritative title",
    expectedRevision: created.revision,
  });

  const response = await service.pushActions(device, [
    {
      eventId: "pomodoro-does-not-bridge",
      deviceId: device.deviceId,
      baseRevision: snapshot.revision,
      createdAt: new Date().toISOString(),
      action: {
        type: "task.record_pomodoro",
        taskId: created.id,
        completedAt: new Date().toISOString(),
        expectedRevision: created.revision,
      },
    },
    {
      eventId: "stale-update-after-pomodoro",
      deviceId: device.deviceId,
      baseRevision: snapshot.revision,
      createdAt: new Date().toISOString(),
      action: {
        type: "task.update",
        taskId: created.id,
        title: "Client stale edit",
        description: null,
        priority: created.priority,
        dueAt: null,
        objectiveId: null,
        keyResultId: null,
        estimatedPomodoros: null,
        expectedRevision: serverUpdated.revision,
      },
    },
  ]);

  assert.deepEqual(response.acknowledgements.map((ack) => ack.status), ["applied", "conflict"]);
  assert.equal((await runtime.tasks.getTask(created.id))?.title, "Server authoritative title");
  assert.equal((await runtime.tasks.getTask(created.id))?.completedPomodoros, 1);
});

test("duplicate batch events restore a persisted provider revision alias after a transient failure", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-observer-replay-alias-"));
  const runtime = createProductivityRuntime({ agentId: "replay-alias-agent", rootDir });
  const timestamp = new Date().toISOString();
  let task: Task = {
    id: "remote-revision-task",
    revision: 100,
    createdAt: timestamp,
    updatedAt: timestamp,
    title: "Initial",
    status: "todo",
    priority: 1,
    tier: "side",
    assigneeIds: [],
    classification: { status: "unclassified", locked: false },
    origin: { type: "feishu", createdAt: timestamp },
    completedPomodoros: 0,
    tags: [],
  };
  let transientOnce = true;
  const remote = {
    name: "fake-remote",
    capabilities: runtime.tasks.capabilities,
    listTasks: async () => [structuredClone(task)],
    getTask: async (id: string) => id === task.id ? structuredClone(task) : null,
    createTask: async () => { throw new Error("unused"); },
    updateTask: async (id: string, input: { title?: string; expectedRevision?: number }) => {
      assert.equal(id, task.id);
      if (input.expectedRevision !== task.revision) {
        throw new ClawMateError("revision conflict", { code: "XINMO_REVISION_CONFLICT" });
      }
      if (input.title === "Second" && transientOnce) {
        transientOnce = false;
        throw new ClawMateError("temporary remote failure", { code: "TEMP", transient: true });
      }
      task = {
        ...task,
        title: input.title ?? task.title,
        revision: task.revision === 100 ? 900 : 1500,
        updatedAt: new Date().toISOString(),
      };
      return structuredClone(task);
    },
    recordPomodoro: async () => { throw new Error("unused"); },
    completeTask: async () => { throw new Error("unused"); },
    reopenTask: async () => { throw new Error("unused"); },
    deleteTask: async () => undefined,
  } as TaskProvider;
  Object.assign(runtime, { tasks: remote });
  const service = new ObserverSyncService({ agentId: "replay-alias-agent", rootDir, runtime });
  const snapshot = await service.getSnapshot(device);
  const events = [
    {
      eventId: "remote-first",
      deviceId: device.deviceId,
      baseRevision: snapshot.revision,
      createdAt: timestamp,
      action: {
        type: "task.update" as const,
        taskId: task.id,
        title: "First",
        description: null,
        priority: 1 as const,
        dueAt: null,
        objectiveId: null,
        keyResultId: null,
        estimatedPomodoros: null,
        expectedRevision: 100,
      },
    },
    {
      eventId: "remote-second",
      deviceId: device.deviceId,
      baseRevision: snapshot.revision,
      createdAt: timestamp,
      action: {
        type: "task.update" as const,
        taskId: task.id,
        title: "Second",
        description: null,
        priority: 1 as const,
        dueAt: null,
        objectiveId: null,
        keyResultId: null,
        estimatedPomodoros: null,
        expectedRevision: 101,
      },
    },
  ];

  await assert.rejects(() => service.pushActions(device, events), /temporary remote failure/);
  const replay = await service.pushActions(device, events);
  assert.deepEqual(replay.acknowledgements.map((ack) => ack.status), ["duplicate", "applied"]);
  assert.equal(task.title, "Second");
  assert.equal(task.revision, 1500);
});

test("observer lets a valid task revision survive an unrelated workspace update", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-observer-resource-revision-"));
  const runtime = createProductivityRuntime({ agentId: "resource-revision-agent", rootDir });
  const service = new ObserverSyncService({ agentId: "resource-revision-agent", rootDir, runtime });
  const taskA = await runtime.tasks.createTask({ title: "Task A" });
  const taskB = await runtime.tasks.createTask({ title: "Task B" });
  const initial = await service.getSnapshot(device);
  await runtime.tasks.updateTask(taskB.id, { title: "Task B changed", expectedRevision: taskB.revision });
  await service.getSnapshot(device);

  const result = await service.pushActions(device, [{
    eventId: "task-a-stale-workspace",
    deviceId: device.deviceId,
    baseRevision: initial.revision,
    createdAt: new Date().toISOString(),
    action: {
      type: "task.update" as const,
      taskId: taskA.id,
      title: "Task A changed",
      description: null,
      priority: taskA.priority,
      dueAt: null,
      objectiveId: null,
      keyResultId: null,
      estimatedPomodoros: null,
      expectedRevision: taskA.revision,
    },
  }]);

  assert.equal(result.acknowledgements[0].status, "applied");
  assert.equal((await runtime.tasks.getTask(taskA.id))?.title, "Task A changed");
});

test("observer accepts stale timer starts and preserves offline timestamps", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-stale-time-start-"));
  const runtime = createProductivityRuntime({ agentId: "stale-time-start-agent", rootDir });
  const service = new ObserverSyncService({ agentId: "stale-time-start-agent", rootDir, runtime });
  const stale = await service.getSnapshot(device);
  await runtime.tasks.createTask({ title: "无关的服务端变化" });
  const startedAt = "2026-07-20T06:58:29.619Z";

  const response = await service.pushActions(device, [{
    eventId: "stale-time-start",
    deviceId: device.deviceId,
    baseRevision: stale.revision,
    createdAt: startedAt,
    action: {
      type: "time.start",
      description: "离线专注",
      project: "Xinmo",
      startedAt,
    },
  }]);

  assert.equal(response.acknowledgements[0].status, "applied");
  assert.equal(response.snapshot.currentTimeEntry?.startedAt, startedAt);
});

test("observer snapshots normalize legacy tasks without priority", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-legacy-priority-"));
  const agentId = "legacy-priority-agent";
  const runtime = createProductivityRuntime({ agentId, rootDir });
  await runtime.localTasks.createTask({ title: "旧格式任务" });
  const tasksPath = path.join(rootDir, "workspaces", agentId, "tasks.json");
  const stored = JSON.parse(await fs.readFile(tasksPath, "utf8")) as { items: Array<Record<string, unknown>> };
  delete stored.items[0].priority;
  await fs.writeFile(tasksPath, JSON.stringify(stored));

  const snapshot = await new ObserverSyncService({ agentId, rootDir, runtime }).getSnapshot(device);

  assert.equal(snapshot.tasks[0].priority, 1);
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

test("observer v3 exposes workspace projects and rejects legacy clients", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-observer-v3-"));
  const runtime = createProductivityRuntime({ agentId: "xixi", workspaceId: "personal", planningAgentId: "xixi", rootDir });
  const objective = await runtime.okr.createObjective({ title: "个人目标" });
  const kr = await runtime.okr.createKeyResult({ objectiveId: objective.id, title: "关键结果" });
  await runtime.projects.create({ title: "执行项目", primaryKeyResultId: kr.id });
  // Pin `now` so the effective date is deterministic. 16:40Z on the 21st is
  // 00:40 on the 22nd in Asia/Shanghai, so this still asserts that the device
  // timezone — not UTC and not the host's — decides the date.
  const now = new Date("2026-07-21T16:40:00.000Z");
  const service = new ObserverSyncService({ agentId: "xixi", rootDir, runtime, now: () => now });
  const snapshot = await service.getSnapshot(device);
  assert.equal(snapshot.protocolVersion, "3");
  assert.equal(snapshot.workspaceRevision, snapshot.revision);
  assert.equal(snapshot.effectiveDate, "2026-07-22");
  assert.equal(snapshot.workspaceId, "personal");
  assert.equal(snapshot.projects.length, 1);
  assert.throws(() => service.assertWorkspaceAccess("external-taoran"), /无权访问/);

  await assert.rejects(
    service.getSnapshot({ ...device, deviceId: "legacy-device", protocolVersion: "2" }),
    (error: unknown) => error instanceof ClawMateError && error.code === "XINMO_OBSERVER_PROTOCOL_MISMATCH",
  );
});

test("observer keeps workspace revision stable across provider ordering and devices", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-observer-stable-order-"));
  const runtime = createProductivityRuntime({ agentId: "stable-order-agent", rootDir });
  await runtime.tasks.createTask({ title: "任务 B" });
  await runtime.tasks.createTask({ title: "任务 A" });
  const base = runtime.tasks;
  let reverse = false;
  Object.assign(runtime, {
    tasks: {
      name: base.name,
      capabilities: base.capabilities,
      listTasks: async () => {
        reverse = !reverse;
        const tasks = await base.listTasks();
        return reverse ? tasks.reverse() : tasks;
      },
      observerReadCoverage: () => ({ tasks: { status: "complete" as const } }),
    } as TaskProvider,
  });
  const service = new ObserverSyncService({ agentId: "stable-order-agent", rootDir, runtime });

  const first = await service.getSnapshot(device);
  const second = await service.getSnapshot({ ...device, deviceId: "device-two", name: "Second Mac" });

  assert.equal(second.workspaceRevision, first.workspaceRevision);
  assert.deepEqual(second.tasks.map((task) => task.id), first.tasks.map((task) => task.id));
});

test("observer reports partial Provider coverage without dropping the available task snapshot", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-observer-coverage-"));
  const runtime = createProductivityRuntime({ agentId: "coverage-agent", rootDir });
  const created = await runtime.tasks.createTask({ title: "本地缓存必须保留" });
  const base = runtime.tasks;
  Object.assign(runtime, {
    tasks: {
      name: base.name,
      capabilities: base.capabilities,
      listTasks: (query: Parameters<TaskProvider["listTasks"]>[0]) => base.listTasks(query),
      observerReadCoverage: () => ({
        tasks: {
          status: "partial" as const,
          errors: [{ provider: "feishu", code: "FEISHU_TIMEOUT", message: "飞书读取超时" }],
        },
      }),
    } as TaskProvider,
  });
  const service = new ObserverSyncService({ agentId: "coverage-agent", rootDir, runtime });

  const snapshot = await service.getSnapshot(device);

  assert.equal(snapshot.coverage.tasks.status, "partial");
  assert.equal(snapshot.coverage.tasks.providerErrors?.[0].provider, "feishu");
  assert.equal(snapshot.tasks[0].id, created.id);
});

test("observer finalizes an applied action even when the post-action snapshot fails", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-observer-snapshot-failure-"));
  const runtime = createProductivityRuntime({ agentId: "snapshot-failure-agent", rootDir });
  const service = new ObserverSyncService({ agentId: "snapshot-failure-agent", rootDir, runtime });
  const initial = await service.getSnapshot(device);
  const event = {
    eventId: "snapshot-failure-create",
    deviceId: device.deviceId,
    baseRevision: initial.revision,
    createdAt: new Date().toISOString(),
    action: { type: "task.create" as const, clientTaskId: "desktop-snapshot-failure", title: "动作已提交" },
  };
  const originalGetSnapshot = service.getSnapshot.bind(service);
  service.getSnapshot = async () => { throw new Error("snapshot temporarily unavailable"); };

  const applied = await service.pushActions(device, [event]);

  assert.equal(applied.acknowledgements[0].status, "applied");
  assert.equal(applied.snapshot, undefined);
  assert.match(applied.snapshotError?.message ?? "", /temporarily unavailable/);
  service.getSnapshot = originalGetSnapshot;
  const replay = await service.pushActions(device, [event]);
  assert.equal(replay.acknowledgements[0].status, "duplicate");
  assert.equal(replay.snapshot?.tasks.filter((task) => task.title === "动作已提交").length, 1);
});

test("observer rejects malformed actions before claiming their event id", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-observer-preclaim-validation-"));
  const runtime = createProductivityRuntime({ agentId: "preclaim-agent", rootDir });
  const service = new ObserverSyncService({ agentId: "preclaim-agent", rootDir, runtime });
  const initial = await service.getSnapshot(device);
  const malformed = await service.pushActions(device, [{
    eventId: "correctable-event",
    deviceId: device.deviceId,
    baseRevision: initial.revision,
    createdAt: new Date().toISOString(),
    action: { type: "task.create" } as never,
  }]);
  assert.equal(malformed.acknowledgements[0].status, "rejected");
  assert.equal(malformed.acknowledgements[0].error?.code, "XINMO_OBSERVER_INVALID_EVENT");

  const corrected = await service.pushActions(device, [{
    eventId: "correctable-event",
    deviceId: device.deviceId,
    baseRevision: initial.revision,
    createdAt: new Date().toISOString(),
    action: { type: "task.create", clientTaskId: "corrected-task", title: "修正后可提交" },
  }]);
  assert.equal(corrected.acknowledgements[0].status, "applied");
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
