import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GamificationService } from "./gamification";
import type { DailyCompletionSummary } from "./types";

async function tempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "xinmo-gamification-"));
}

function summary(overrides: Partial<DailyCompletionSummary> & { date: string }): DailyCompletionSummary {
  const planned = overrides.planned ?? 3;
  const completed = overrides.completed ?? 2;
  return {
    planned,
    completed,
    completionRate: overrides.completionRate ?? (planned > 0 ? completed / planned : 0),
    overdue: 0,
    unfinished: Math.max(0, planned - completed),
    trackedSeconds: overrides.trackedSeconds ?? 0,
    plannedTaskIds: overrides.plannedTaskIds ?? [],
    completedTaskIds: overrides.completedTaskIds ?? [],
    overdueByTier: overrides.overdueByTier ?? { frog: 0, habit: 0, side: 0 },
    completedByTier: overrides.completedByTier ?? { frog: 0, habit: 0, side: 0 },
    ...overrides,
  };
}

test("gamification credits streaks across consecutive days and unlocks achievements", async () => {
  const rootDir = await tempRoot();
  const service = new GamificationService({ rootDir, workspaceId: "personal", now: () => new Date("2026-07-03T21:30:00.000Z") });

  const day1 = await service.recordDailyOutcome(summary({ date: "2026-07-01", planned: 3, completed: 3, trackedSeconds: 3600 }));
  assert.equal(day1.streakCredited, true);
  assert.equal(day1.snapshot.currentStreak, 1);
  assert.ok(day1.newlyUnlocked.some((item) => item.id === "first_step"));
  assert.ok(day1.newlyUnlocked.some((item) => item.id === "perfect_day"));

  const day2 = await service.recordDailyOutcome(summary({ date: "2026-07-02", planned: 2, completed: 2 }));
  assert.equal(day2.snapshot.currentStreak, 2);

  const day3 = await service.recordDailyOutcome(summary({ date: "2026-07-03", planned: 2, completed: 2 }));
  assert.equal(day3.snapshot.currentStreak, 3);
  assert.ok(day3.newlyUnlocked.some((item) => item.id === "streak_3"));
  assert.equal(day3.snapshot.longestStreak, 3);
});

test("gamification recomputes the same date idempotently", async () => {
  const rootDir = await tempRoot();
  const service = new GamificationService({ rootDir, workspaceId: "personal", now: () => new Date("2026-07-01T21:30:00.000Z") });

  const first = await service.recordDailyOutcome(summary({ date: "2026-07-01", planned: 4, completed: 4, trackedSeconds: 3600 }));
  const repeat = await service.recordDailyOutcome(summary({ date: "2026-07-01", planned: 4, completed: 4, trackedSeconds: 3600 }));
  assert.equal(repeat.snapshot.affinity, first.snapshot.affinity);
  assert.equal(repeat.snapshot.currentStreak, 1);
  assert.equal(repeat.snapshot.totalCompletedTasks, 4);
  assert.equal(repeat.snapshot.totalFocusSeconds, 3600);

  const revised = await service.recordDailyOutcome(summary({ date: "2026-07-01", planned: 4, completed: 1, trackedSeconds: 600 }));
  assert.equal(revised.snapshot.totalCompletedTasks, 1);
  assert.equal(revised.snapshot.totalFocusSeconds, 600);
  // 已记入的连续天数不因重算降级。
  assert.equal(revised.snapshot.currentStreak, 1);
});

test("gamification resets streak after a gap and unlocks comeback", async () => {
  const rootDir = await tempRoot();
  const service = new GamificationService({ rootDir, workspaceId: "personal", now: () => new Date("2026-07-10T21:30:00.000Z") });

  await service.recordDailyOutcome(summary({ date: "2026-07-01", planned: 2, completed: 2 }));
  await service.recordDailyOutcome(summary({ date: "2026-07-02", planned: 2, completed: 2 }));
  const afterGap = await service.recordDailyOutcome(summary({ date: "2026-07-10", planned: 2, completed: 2 }));

  assert.equal(afterGap.snapshot.currentStreak, 1);
  assert.equal(afterGap.snapshot.longestStreak, 2);
  assert.ok(afterGap.newlyUnlocked.some((item) => item.id === "comeback"));
});

test("gamification ignores low-completion days for streaks but still counts totals", async () => {
  const rootDir = await tempRoot();
  const service = new GamificationService({ rootDir, workspaceId: "personal", now: () => new Date("2026-07-01T21:30:00.000Z") });

  const result = await service.recordDailyOutcome(summary({ date: "2026-07-01", planned: 5, completed: 1, trackedSeconds: 1800 }));
  assert.equal(result.streakCredited, false);
  assert.equal(result.snapshot.currentStreak, 0);
  assert.equal(result.snapshot.totalCompletedTasks, 1);
  assert.ok(result.snapshot.affinity > 0);
});

test("completing frogs earns more affinity than side tasks alone", async () => {
  const rootDir = await tempRoot();
  const service = new GamificationService({ rootDir, workspaceId: "personal", now: () => new Date("2026-07-01T21:30:00.000Z") });

  const frogDay = await service.recordDailyOutcome(summary({
    date: "2026-07-01", planned: 3, completed: 3,
    completedByTier: { frog: 3, habit: 0, side: 0 },
  }));
  const sideService = new GamificationService({ rootDir: await tempRoot(), workspaceId: "personal", now: () => new Date("2026-07-01T21:30:00.000Z") });
  const sideDay = await sideService.recordDailyOutcome(summary({
    date: "2026-07-01", planned: 3, completed: 3,
    completedByTier: { frog: 0, habit: 0, side: 3 },
  }));
  assert.ok(frogDay.affinityReward > sideDay.affinityReward, "青蛙完成应比支线奖励更高");
});

test("overdue frogs bite affinity while overdue side tasks do not", async () => {
  const rootDir = await tempRoot();
  const service = new GamificationService({ rootDir, workspaceId: "personal", now: () => new Date("2026-07-01T21:30:00.000Z") });

  // 支线逾期：不扣意志。
  const sideOverdue = await service.recordDailyOutcome(summary({
    date: "2026-07-01", planned: 2, completed: 2,
    overdue: 2, overdueByTier: { frog: 0, habit: 0, side: 2 },
  }));
  assert.equal(sideOverdue.affinityPenalty, 0);

  // 青蛙逾期：扣意志（獠牙），净变化因此下降。
  const frogService = new GamificationService({ rootDir: await tempRoot(), workspaceId: "personal", now: () => new Date("2026-07-01T21:30:00.000Z") });
  const frogOverdue = await frogService.recordDailyOutcome(summary({
    date: "2026-07-01", planned: 2, completed: 2,
    overdue: 2, overdueByTier: { frog: 2, habit: 0, side: 0 },
  }));
  assert.ok(frogOverdue.affinityPenalty > 0, "青蛙逾期应扣意志");
  assert.ok(frogOverdue.affinityDelta < sideOverdue.affinityDelta, "青蛙逾期日的净意志应低于支线逾期日");
});

test("penalty is idempotent on recompute and bounded by the daily cap", async () => {
  const rootDir = await tempRoot();
  const service = new GamificationService({ rootDir, workspaceId: "personal", now: () => new Date("2026-07-01T21:30:00.000Z") });

  const first = await service.recordDailyOutcome(summary({
    date: "2026-07-01", planned: 5, completed: 1,
    overdue: 10, overdueByTier: { frog: 10, habit: 0, side: 0 },
  }));
  const repeat = await service.recordDailyOutcome(summary({
    date: "2026-07-01", planned: 5, completed: 1,
    overdue: 10, overdueByTier: { frog: 10, habit: 0, side: 0 },
  }));
  // 重算不叠加惩罚。
  assert.equal(repeat.snapshot.affinity, first.snapshot.affinity);
  assert.equal(repeat.affinityPenalty, first.affinityPenalty);
  // 惩罚有每日下限，不会无限扣。
  assert.ok(first.affinityPenalty <= 24);
});
