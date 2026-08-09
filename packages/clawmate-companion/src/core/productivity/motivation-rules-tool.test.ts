import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { XINMO_DEFAULT_RULES } from "./motivation-rules";
import { createProductivityRuntime } from "./runtime";
import { createProductivityTools, type ProductivityTool } from "./tools";

async function tempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "xinmo-motivation-tool-"));
}

async function call(tool: ProductivityTool, id: string, params: Record<string, unknown>) {
  const response = await tool.execute(id, params);
  return JSON.parse(response.content[0].text) as Record<string, any>;
}

test("motivation rules tool completes proposal, confirmation, settlement and rollback journey", async () => {
  const runtime = createProductivityRuntime({ rootDir: await tempRoot(), agentId: "main", planningAgentId: "main" });
  const tools = createProductivityTools({ getRuntime: () => runtime, agentId: "main" });
  const motivation = tools.find((tool) => tool.name === "clawmate_motivation_rules");
  const dailyReview = tools.find((tool) => tool.name === "clawmate_daily_review");
  assert.ok(motivation);
  assert.ok(dailyReview);

  const initial = await call(motivation!, "get-1", { action: "get_active" });
  assert.equal(initial.ok, true);
  assert.equal(initial.active.rulesetId, "xinmo-default");

  const invalidRules = { ...structuredClone(XINMO_DEFAULT_RULES), unknown: true };
  const invalid = await call(motivation!, "propose-invalid", {
    action: "propose",
    rulesetId: "invalid",
    name: "非法玩法",
    rules: invalidRules,
  });
  assert.equal(invalid.ok, false);
  assert.match(invalid.error, /不支持字段: unknown/);

  const custom = structuredClone(XINMO_DEFAULT_RULES);
  custom.completion.pointsPerTask = 2;
  custom.completion.pointsCap = 2;
  custom.streak.completionThreshold = 1;
  custom.streak.reward = 0;
  custom.streak.bonusCap = 0;
  custom.focus.reward = 0;
  custom.tiers.frogCompletionBonus = 0;
  custom.daily.rewardCap = 2;
  const proposed = await call(motivation!, "propose-1", {
    action: "propose",
    rulesetId: "small-steps",
    name: "小步启动",
    description: "第一阶段测试规则",
    rules: custom,
  });
  assert.equal(proposed.ok, true);
  assert.equal(proposed.requiresConfirmation, true);
  assert.equal(proposed.active.rulesetId, "xinmo-default");

  const denied = await call(motivation!, "activate-denied", {
    action: "activate_proposal",
    proposalId: proposed.proposal.proposalId,
  });
  assert.equal(denied.ok, false);
  assert.match(denied.error, /明确确认/);

  const activated = await call(motivation!, "activate-1", {
    action: "activate_proposal",
    proposalId: proposed.proposal.proposalId,
    confirmed: true,
  });
  assert.equal(activated.ok, true);
  assert.equal(activated.active.rulesetId, "small-steps");
  const repeatedActivation = await call(motivation!, "activate-repeat", {
    action: "activate_proposal",
    proposalId: proposed.proposal.proposalId,
    confirmed: true,
  });
  assert.equal(repeatedActivation.ok, true);
  assert.equal(repeatedActivation.changed, false);

  const date = "2026-08-04";
  const task = await runtime.tasks.createTask({ title: "完成第一阶段规则工具", tier: "side" });
  await runtime.tasks.completeTask(task.id, task.revision);
  await runtime.dailyPlans.setPlan({ date, taskIds: [task.id], expectedRevision: 0 });
  const reviewed = await call(dailyReview!, "review-1", {
    date,
    since: `${date}T00:00:00.000Z`,
    until: "2026-08-05T00:00:00.000Z",
  });
  assert.equal(reviewed.ok, true);
  assert.equal(reviewed.gamification.ruleset.rulesetId, "small-steps");
  assert.equal(reviewed.gamification.ruleset.version, 1);
  assert.equal(reviewed.gamification.affinityReward, 2);
  assert.equal(reviewed.companionMode, "care");

  const versions = await call(motivation!, "list-1", { action: "list_versions" });
  assert.equal(versions.ok, true);
  assert.deepEqual(versions.versions.map((item: { rulesetId: string }) => item.rulesetId), ["small-steps", "xinmo-default"]);

  const rolledBack = await call(motivation!, "rollback-1", {
    action: "activate_version",
    rulesetId: "xinmo-default",
    version: 1,
    confirmed: true,
  });
  assert.equal(rolledBack.ok, true);
  assert.equal(rolledBack.active.rulesetId, "xinmo-default");
});
