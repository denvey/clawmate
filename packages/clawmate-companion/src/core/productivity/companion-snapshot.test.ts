import assert from "node:assert/strict";
import test from "node:test";
import { buildCompanionSnapshot, resolveCompanionAnchor, resolveCompanionMode } from "./companion-snapshot";
import type { DailyCompletionSummary, Task } from "./types";

function summary(overrides: Partial<DailyCompletionSummary> & { date: string }): DailyCompletionSummary {
  const planned = overrides.planned ?? 3;
  const completed = overrides.completed ?? 1;
  return {
    planned,
    completed,
    completionRate: overrides.completionRate ?? (planned > 0 ? completed / planned : 0),
    overdue: 0,
    unfinished: Math.max(0, planned - completed),
    trackedSeconds: 0,
    plannedTaskIds: [],
    completedTaskIds: [],
    overdueByTier: { frog: 0, habit: 0, side: 0 },
    completedByTier: { frog: 0, habit: 0, side: 0 },
    ...overrides,
  };
}

test("overdue frogs drive push mode with a frog-specific message", () => {
  const snapshot = buildCompanionSnapshot({
    stage: "知己",
    willpowerLevel: "战友",
    moodLine: "有点想催你了",
    summary: summary({ date: "2026-07-16", overdue: 2, overdueByTier: { frog: 2, habit: 0, side: 0 } }),
  });
  assert.equal(snapshot.mode, "push");
  assert.equal(snapshot.overdueFrogs, 2);
  assert.match(snapshot.message, /青蛙/);
});

test("completing frogs at high completion drives care mode", () => {
  const mode = resolveCompanionMode(summary({
    date: "2026-07-16", planned: 3, completed: 3, completionRate: 1,
    completedByTier: { frog: 2, habit: 0, side: 1 },
  }));
  assert.equal(mode, "care");
});

test("no overdue and low progress stays neutral", () => {
  const snapshot = buildCompanionSnapshot({
    stage: "亲近",
    willpowerLevel: "伙伴",
    moodLine: "平静从容",
    summary: summary({ date: "2026-07-16", planned: 3, completed: 1 }),
  });
  assert.equal(snapshot.mode, "neutral");
  assert.match(snapshot.message, /还差 2 件/);
});

test("empty plan nudges toward picking three frogs", () => {
  const snapshot = buildCompanionSnapshot({
    stage: "初识",
    willpowerLevel: "初识",
    moodLine: "元气满满",
    summary: summary({ date: "2026-07-16", planned: 0, completed: 0 }),
  });
  assert.equal(snapshot.mode, "neutral");
  assert.match(snapshot.message, /三件/);
});

test("carries real proactive messages alongside the deterministic status line", () => {
  const messages = [{
    id: "presence-1",
    source: "random" as const,
    text: "窗外看起来很亮，要不要伸个懒腰？",
    createdAt: "2026-07-16T10:00:00.000Z",
  }];
  const snapshot = buildCompanionSnapshot({
    stage: "亲近",
    willpowerLevel: "伙伴",
    moodLine: "平静从容",
    summary: summary({ date: "2026-07-16", planned: 3, completed: 1 }),
    messages,
  });

  assert.deepEqual(snapshot.messages, messages);
  assert.match(snapshot.message, /还差 2 件/);
});

function task(overrides: Partial<Task> & { id: string; title: string }): Task {
  return {
    status: "todo",
    priority: 2,
    tier: "side",
    assigneeIds: [],
    classification: { status: "unclassified" },
    origin: "user",
    completedPomodoros: 0,
    tags: [],
    revision: 1,
    ...overrides,
  } as unknown as Task;
}

test("push anchors on the earliest overdue frog and names it", () => {
  const snapshot = buildCompanionSnapshot({
    stage: "知己",
    willpowerLevel: "战友",
    moodLine: "有点想催你了",
    summary: summary({ date: "2026-07-16", overdue: 1, overdueByTier: { frog: 1, habit: 0, side: 0 } }),
    overdueTasks: [
      task({ id: "frog-late", title: "重构同步层", tier: "frog", dueAt: "2026-07-14T00:00:00Z" }),
      task({ id: "frog-later", title: "写发布说明", tier: "frog", dueAt: "2026-07-15T00:00:00Z" }),
    ],
  });
  assert.equal(snapshot.anchorTaskId, "frog-late");
  assert.match(snapshot.message, /重构同步层/);
});

test("push prefers a frog over an earlier overdue side task", () => {
  const anchor = resolveCompanionAnchor("push", {
    stage: "", willpowerLevel: "", moodLine: "",
    summary: summary({ date: "2026-07-16", overdue: 2, overdueByTier: { frog: 1, habit: 0, side: 1 } }),
    overdueTasks: [
      task({ id: "side-oldest", title: "回邮件", tier: "side", dueAt: "2026-07-10T00:00:00Z" }),
      task({ id: "frog-any", title: "重构同步层", tier: "frog", dueAt: "2026-07-14T00:00:00Z" }),
    ],
  });
  assert.equal(anchor?.taskId, "frog-any");
});

test("push falls back to the earliest overdue task when no frog is overdue", () => {
  const anchor = resolveCompanionAnchor("push", {
    stage: "", willpowerLevel: "", moodLine: "",
    summary: summary({ date: "2026-07-16", overdue: 1 }),
    overdueTasks: [task({ id: "side-1", title: "回邮件", tier: "side", dueAt: "2026-07-10T00:00:00Z" })],
  });
  assert.equal(anchor?.taskId, "side-1");
});

test("care anchors on the most recently completed frog", () => {
  const snapshot = buildCompanionSnapshot({
    stage: "亲近",
    willpowerLevel: "伙伴",
    moodLine: "松了口气",
    summary: summary({
      date: "2026-07-16", planned: 2, completed: 2, completionRate: 1,
      completedTaskIds: ["frog-early", "frog-late"],
      completedByTier: { frog: 2, habit: 0, side: 0 },
    }),
    tasks: [
      task({ id: "frog-early", title: "早上那只", tier: "frog", status: "completed", completedAt: "2026-07-16T01:00:00Z" }),
      task({ id: "frog-late", title: "下午那只", tier: "frog", status: "completed", completedAt: "2026-07-16T09:00:00Z" }),
    ],
  });
  assert.equal(snapshot.mode, "care");
  assert.equal(snapshot.anchorTaskId, "frog-late");
  assert.match(snapshot.message, /下午那只/);
});

test("neutral anchors on nothing", () => {
  const snapshot = buildCompanionSnapshot({
    stage: "初识", willpowerLevel: "初识", moodLine: "平静",
    summary: summary({ date: "2026-07-16", planned: 3, completed: 1 }),
    tasks: [task({ id: "any", title: "随便一件" })],
  });
  assert.equal(snapshot.anchorTaskId, undefined);
});

test("a missing task list degrades to the unanchored message", () => {
  const snapshot = buildCompanionSnapshot({
    stage: "知己", willpowerLevel: "战友", moodLine: "催你",
    summary: summary({ date: "2026-07-16", overdue: 1, overdueByTier: { frog: 1, habit: 0, side: 0 } }),
  });
  assert.equal(snapshot.anchorTaskId, undefined);
  assert.equal(snapshot.message, "有只青蛙被你躲了太久，今天先解决它。");
});

test("a long title is truncated so it cannot break the card", () => {
  const snapshot = buildCompanionSnapshot({
    stage: "知己", willpowerLevel: "战友", moodLine: "催你",
    summary: summary({ date: "2026-07-16", overdue: 1, overdueByTier: { frog: 1, habit: 0, side: 0 } }),
    overdueTasks: [task({
      id: "frog-long",
      title: "把整个同步层从轮询改成事件驱动并补齐退避与可见性",
      tier: "frog",
      dueAt: "2026-07-14T00:00:00Z",
    })],
  });
  assert.match(snapshot.message, /…/);
  assert.ok(snapshot.message.length < 50);
});
