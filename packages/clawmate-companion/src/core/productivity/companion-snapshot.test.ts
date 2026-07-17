import assert from "node:assert/strict";
import test from "node:test";
import { buildCompanionSnapshot, resolveCompanionMode } from "./companion-snapshot";
import type { DailyCompletionSummary } from "./types";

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
