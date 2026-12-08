import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { mapFeishuTask } from "./feishu-task-provider";
import { LocalTaskProvider } from "./local-providers";
import { applyObserverTaskAction, resolveObserverTaskAliases } from "./observer-task-actions";
import { resolveTaskPlanning } from "./task-planning";

test("task planning rejects invalid ranges and duplicate/self/cross-kind links", () => {
  assert.throws(() => resolveTaskPlanning({ plannedStartAt: "not-a-date" }), /ISO 8601/);
  assert.throws(() => resolveTaskPlanning({
    plannedStartAt: "2026-08-25T00:00:00.000Z",
    plannedEndAt: "2026-08-24T00:00:00.000Z",
  }), /不能早于/);
  assert.throws(() => resolveTaskPlanning({ blockedByTaskIds: ["task-a", "task-a"] }), /重复任务/);
  assert.throws(() => resolveTaskPlanning({ blockedByTaskIds: ["task-self"] }, undefined, "task-self"), /自己/);
  assert.throws(() => resolveTaskPlanning({
    blockedByTaskIds: ["task-a"],
    relatedTaskIds: ["task-a"],
  }), /同时是前置任务和普通关联任务/);
});

test("local task provider persists normalized schedule and dependency metadata", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-task-planning-"));
  const provider = new LocalTaskProvider({ rootDir });
  const dependency = await provider.createTask({ title: "先完成数据模型" });
  const created = await provider.createTask({
    title: "实现执行看板",
    plannedStartAt: "2026-08-24T08:00:00+08:00",
    plannedEndAt: "2026-08-26T18:00:00+08:00",
    blockedByTaskIds: [dependency.id],
  });
  const [loaded] = (await provider.listTasks()).filter((item) => item.id === created.id);
  assert.equal(loaded.plannedStartAt, "2026-08-24T00:00:00.000Z");
  assert.equal(loaded.plannedEndAt, "2026-08-26T10:00:00.000Z");
  assert.deepEqual(loaded.blockedByTaskIds, [dependency.id]);
  assert.deepEqual(loaded.relatedTaskIds, []);
});

test("Feishu metadata remains backward compatible and decodes schema 6 planning and Codex project fields", () => {
  const raw = (metadata: Record<string, unknown>) => ({
    guid: "feishu-task",
    summary: "同步任务",
    status: "todo",
    created_at: "2026-08-23T00:00:00.000Z",
    updated_at: "2026-08-23T00:00:00.000Z",
    extra: Buffer.from(JSON.stringify(metadata), "utf8").toString("base64"),
  });
  const legacy = mapFeishuTask(raw({ schemaVersion: 4 }));
  assert.deepEqual(legacy.blockedByTaskIds, []);
  assert.deepEqual(legacy.relatedTaskIds, []);
  assert.equal(legacy.plannedStartAt, undefined);

  const planned = mapFeishuTask(raw({
    schemaVersion: 6,
    plannedStartAt: "2026-08-24T00:00:00.000Z",
    plannedEndAt: "2026-08-26T23:59:59.000Z",
    blockedByTaskIds: ["task-a"],
    relatedTaskIds: ["task-b"],
    codexProjectId: "codex-project-clawmate",
  }));
  assert.equal(planned.plannedStartAt, "2026-08-24T00:00:00.000Z");
  assert.deepEqual(planned.blockedByTaskIds, ["task-a"]);
  assert.deepEqual(planned.relatedTaskIds, ["task-b"]);
  assert.equal(planned.codexProjectId, "codex-project-clawmate");
});

test("Observer applies planning metadata idempotently and resolves dependency aliases", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-observer-planning-"));
  const provider = new LocalTaskProvider({ rootDir });
  const dependency = await provider.createTask({ title: "先完成数据层" });
  const target = await provider.createTask({ title: "再完成看板" });
  const action = {
    type: "task.update" as const,
    taskId: target.id,
    title: target.title,
    description: null,
    priority: target.priority,
    dueAt: null,
    plannedStartAt: "2026-08-24T00:00:00.000Z",
    plannedEndAt: "2026-08-26T23:59:59.000Z",
    blockedByTaskIds: ["client-dependency"],
    relatedTaskIds: [],
    objectiveId: null,
    keyResultId: null,
    estimatedPomodoros: null,
    status: "in_progress" as const,
    codexThreadId: "019f7487-788d-71c1-b883-2a65c3c78274",
    codexProjectId: "codex-project-clawmate",
    workflowState: "executing" as const,
    reviewNote: null,
    expectedRevision: target.revision,
  };
  const resolved = resolveObserverTaskAliases(action, new Map([["client-dependency", dependency.id]]));
  assert.deepEqual((resolved as typeof action).blockedByTaskIds, [dependency.id]);
  const first = await applyObserverTaskAction(provider, resolved);
  assert.equal(first?.task?.revision, target.revision + 1);
  assert.deepEqual(first?.task?.blockedByTaskIds, [dependency.id]);
  assert.equal(first?.task?.status, "in_progress");
  assert.equal(first?.task?.codexThreadId, "019f7487-788d-71c1-b883-2a65c3c78274");
  assert.equal(first?.task?.codexProjectId, "codex-project-clawmate");
  assert.equal(first?.task?.workflowState, "executing");
  const replayed = await applyObserverTaskAction(provider, resolved);
  assert.equal(replayed?.task?.revision, first?.task?.revision);
});

test("a task with an existing Codex session cannot switch or clear its project binding", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-codex-project-lock-"));
  const provider = new LocalTaskProvider({ rootDir });
  const task = await provider.createTask({
    title: "保持 Codex 项目绑定",
    codexThreadId: "019f7487-788d-71c1-b883-2a65c3c78274",
    codexProjectId: "codex-project-clawmate",
  });

  await assert.rejects(
    provider.updateTask(task.id, {
      codexProjectId: "codex-project-other",
      expectedRevision: task.revision,
    }),
    /不能切换工作目录/,
  );
  await assert.rejects(
    provider.updateTask(task.id, {
      codexProjectId: null,
      expectedRevision: task.revision,
    }),
    /不能切换工作目录/,
  );

  const unchanged = await provider.getTask(task.id);
  assert.equal(unchanged?.codexProjectId, "codex-project-clawmate");
  assert.equal(unchanged?.revision, task.revision);
});
