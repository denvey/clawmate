import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  evaluateMotivationRules,
  parseMotivationRulesDraft,
  XINMO_DEFAULT_RULES,
  type MotivationRules,
} from "./motivation-rules";
import { MotivationRulesetService, XINMO_DEFAULT_RULESET_REF } from "./motivation-ruleset-service";
import type { DailyCompletionSummary } from "./types";

async function tempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "xinmo-motivation-rules-"));
}

function cloneDefault(): MotivationRules {
  return structuredClone(XINMO_DEFAULT_RULES);
}

function summary(overrides: Partial<DailyCompletionSummary> = {}): DailyCompletionSummary {
  return {
    date: "2026-08-04",
    planned: 3,
    completed: 2,
    completionRate: 2 / 3,
    overdue: 0,
    unfinished: 1,
    trackedSeconds: 1500,
    plannedTaskIds: [],
    completedTaskIds: [],
    overdueByTier: { frog: 0, habit: 0, side: 0 },
    completedByTier: { frog: 1, habit: 0, side: 1 },
    ...overrides,
  };
}

test("default motivation rules preserve the existing Xinmo formula", () => {
  const evaluated = evaluateMotivationRules({
    rules: XINMO_DEFAULT_RULES,
    summary: summary(),
    currentStreak: 1,
  });
  // 2 tasks => 10, streak => 10, focus => 5, streak bonus => 1, frog => 3.
  assert.equal(evaluated.affinityReward, 29);
  assert.equal(evaluated.affinityPenalty, 0);
  assert.equal(evaluated.streakEligible, true);
});

test("motivation rule parsing rejects unknown fields, invalid levels and out-of-range values", () => {
  assert.deepEqual(parseMotivationRulesDraft(cloneDefault()), XINMO_DEFAULT_RULES);

  const unknown = cloneDefault() as MotivationRules & { surprise?: boolean };
  unknown.surprise = true;
  assert.throws(() => parseMotivationRulesDraft(unknown), /不支持字段: surprise/);

  const unordered = cloneDefault();
  unordered.levels = [{ threshold: 0, name: "初识" }, { threshold: 100, name: "熟悉" }];
  assert.throws(() => parseMotivationRulesDraft(unordered), /严格从高到低/);

  const outOfRange = cloneDefault();
  outOfRange.streak.completionThreshold = 1.5;
  assert.throws(() => parseMotivationRulesDraft(outOfRange), /0 到 1/);
});

test("ruleset proposals stay pending until explicit activation and versions are immutable", async () => {
  const rootDir = await tempRoot();
  const service = new MotivationRulesetService({
    rootDir,
    workspaceId: "personal",
    now: () => new Date("2026-08-04T08:00:00.000Z"),
  });
  assert.deepEqual(
    { rulesetId: (await service.getActive()).rulesetId, version: (await service.getActive()).version },
    XINMO_DEFAULT_RULESET_REF,
  );

  const rules = cloneDefault();
  rules.streak.completionThreshold = 0.5;
  rules.tiers.overduePenalty.side = 1;
  const proposed = await service.propose({
    rulesetId: "gentle-companion",
    name: "温和陪伴",
    description: "降低连续门槛，并让支线逾期有轻微反馈。",
    rules,
  });
  assert.equal(proposed.proposal.status, "pending");
  assert.equal((await service.getActive()).rulesetId, "xinmo-default");
  await assert.rejects(
    () => service.activateProposal(proposed.proposal.proposalId, false),
    /明确确认/,
  );

  const activated = await service.activateProposal(proposed.proposal.proposalId, true);
  assert.equal(activated.changed, true);
  assert.equal(activated.active.rulesetId, "gentle-companion");
  assert.equal(activated.active.version, 1);
  const repeat = await service.activateProposal(proposed.proposal.proposalId, true);
  assert.equal(repeat.changed, false);
  assert.equal((await service.listVersions()).length, 2);

  const rollback = await service.activateVersion(XINMO_DEFAULT_RULESET_REF, true);
  assert.equal(rollback.changed, true);
  assert.equal(rollback.active.rulesetId, "xinmo-default");
  assert.equal((await service.resolveVersion({ rulesetId: "gentle-companion", version: 1 })).rules.streak.completionThreshold, 0.5);
});

test("concurrent proposals reserve distinct versions for the same ruleset", async () => {
  const service = new MotivationRulesetService({ rootDir: await tempRoot(), workspaceId: "personal" });
  const [first, second] = await Promise.all([
    service.propose({ rulesetId: "adaptive", name: "自适应 A", rules: cloneDefault() }),
    service.propose({ rulesetId: "adaptive", name: "自适应 B", rules: cloneDefault() }),
  ]);
  assert.deepEqual([first.proposal.version, second.proposal.version].sort((a, b) => a - b), [1, 2]);
});
