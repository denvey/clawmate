import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GamificationService } from "./gamification";
import { XINMO_DEFAULT_RULES } from "./motivation-rules";
import { MotivationRulesetService } from "./motivation-ruleset-service";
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

test("daily outcomes bind the first ruleset version used for that date", async () => {
  const rootDir = await tempRoot();
  const now = () => new Date("2026-08-04T21:30:00.000Z");
  const rulesets = new MotivationRulesetService({ rootDir, workspaceId: "personal", now });
  const service = new GamificationService({ rootDir, workspaceId: "personal", now, rulesets });

  const first = await service.recordDailyOutcome(summary({ date: "2026-08-03", planned: 2, completed: 1 }));
  assert.equal(first.ruleset.rulesetId, "xinmo-default");
  assert.equal(first.ruleset.version, 1);

  const custom = structuredClone(XINMO_DEFAULT_RULES);
  custom.completion.pointsPerTask = 1;
  custom.completion.pointsCap = 1;
  custom.streak.completionThreshold = 1;
  custom.streak.reward = 0;
  custom.streak.bonusCap = 0;
  custom.focus.reward = 0;
  custom.tiers.frogCompletionBonus = 0;
  const proposed = await rulesets.propose({ rulesetId: "strict", name: "严格模式", rules: custom });
  await rulesets.activateProposal(proposed.proposal.proposalId, true);

  const repeated = await service.recordDailyOutcome(summary({ date: "2026-08-03", planned: 2, completed: 1 }));
  assert.equal(repeated.ruleset.rulesetId, "xinmo-default");
  assert.equal(repeated.snapshot.affinity, first.snapshot.affinity);

  const nextDate = await service.recordDailyOutcome(summary({ date: "2026-08-04", planned: 2, completed: 1 }));
  assert.equal(nextDate.ruleset.rulesetId, "strict");
  assert.equal(nextDate.ruleset.version, 1);
  assert.equal(nextDate.streakCredited, false);
  assert.equal(nextDate.affinityReward, 1);

  const stored = JSON.parse(await fs.readFile(path.join(rootDir, "personal", "gamification.json"), "utf8"));
  const credits = stored.items[0].dayCredits as Array<{ date: string; rulesetId?: string; rulesetVersion?: number }>;
  assert.deepEqual(
    credits.map((credit) => ({ date: credit.date, rulesetId: credit.rulesetId, rulesetVersion: credit.rulesetVersion })),
    [
      { date: "2026-08-03", rulesetId: "xinmo-default", rulesetVersion: 1 },
      { date: "2026-08-04", rulesetId: "strict", rulesetVersion: 1 },
    ],
  );
});

test("legacy day credits without ruleset references stay on the default rules", async () => {
  const rootDir = await tempRoot();
  const scopeDir = path.join(rootDir, "personal");
  await fs.mkdir(scopeDir, { recursive: true });
  await fs.writeFile(path.join(scopeDir, "gamification.json"), JSON.stringify({
    schemaVersion: 1,
    updatedAt: "2026-08-03T21:30:00.000Z",
    items: [{
      id: "gamification",
      revision: 1,
      createdAt: "2026-08-03T21:30:00.000Z",
      updatedAt: "2026-08-03T21:30:00.000Z",
      affinity: 21,
      currentStreak: 1,
      longestStreak: 1,
      lastStreakDate: "2026-08-03",
      totalCompletedTasks: 1,
      totalFocusSeconds: 0,
      achievements: [],
      dayCredits: [{
        date: "2026-08-03",
        affinityEarned: 21,
        focusSeconds: 0,
        completedPlanned: 1,
        streakCredited: true,
      }],
    }],
  }), "utf8");

  const rulesets = new MotivationRulesetService({ rootDir, workspaceId: "personal" });
  const custom = structuredClone(XINMO_DEFAULT_RULES);
  custom.completion.pointsPerTask = 0;
  custom.completion.pointsCap = 0;
  custom.streak.reward = 0;
  custom.streak.bonusCap = 0;
  const proposed = await rulesets.propose({ rulesetId: "zero-reward", name: "零奖励", rules: custom });
  await rulesets.activateProposal(proposed.proposal.proposalId, true);

  const service = new GamificationService({ rootDir, workspaceId: "personal", rulesets });
  const recomputed = await service.recordDailyOutcome(summary({ date: "2026-08-03", planned: 2, completed: 1 }));
  assert.equal(recomputed.ruleset.rulesetId, "xinmo-default");
  assert.ok(recomputed.affinityReward > 0);
});
