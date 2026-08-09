import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import registerClawMateCompanion from "./plugin";

test("plugin registers Xinmo productivity, memory, and daily review tools", async () => {
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-plugin-tools-"));
  let toolFactory: ((ctx: Record<string, unknown>) => Array<{ name: string }>) | undefined;
  const gatewayMethods: string[] = [];
  const httpRoutes: string[] = [];
  const api = {
    resolvePath: (input: string) => input,
    pluginConfig: {
      productivity: {
        enabled: true,
        dataRoot,
        okrProvider: "local",
        taskProvider: "local",
        timeProvider: "local",
      },
    },
    on: () => undefined,
    registerTool: (tool: unknown) => {
      if (typeof tool === "function") toolFactory = tool as typeof toolFactory;
    },
    registerGatewayMethod: (method: string) => gatewayMethods.push(method),
    registerHttpRoute: (route: { path: string }) => httpRoutes.push(route.path),
  };

  registerClawMateCompanion(api);
  assert.ok(toolFactory);
  const tools = toolFactory({ agentId: "xinmo-test", sessionId: "session-1" });
  const names = tools.map((tool) => tool.name);
  for (const name of [
    "clawmate_task",
    "clawmate_okr",
    "clawmate_project",
    "clawmate_execution_context",
    "clawmate_daily_candidates",
    "clawmate_time",
    "clawmate_recommend_tasks",
    "clawmate_daily_plan",
    "clawmate_daily_review",
    "clawmate_motivation_rules",
    "clawmate_supervision_schedule",
    "clawmate_memory",
    "clawmate_mood",
    "clawmate_companion",
  ]) {
    assert.ok(names.includes(name), `missing ${name}`);
  }
  assert.deepEqual(gatewayMethods, [
    "xinmo.observer.handshake",
    "xinmo.observer.snapshot",
    "xinmo.observer.pushActions",
    "xinmo.observer.uploadActivity",
    "xinmo.observer.analyzeScreenshot",
    "xinmo.observer.improveTaskDraft",
    "xinmo.companion.test",
  ]);
  assert.deepEqual(httpRoutes, ["/api/v1/xinmo/mcp", "/api/v1/xinmo/rpc"]);

  const companion = tools.find((tool) => tool.name === "clawmate_companion") as unknown as
    | { execute: (id: string, params: Record<string, unknown>) => Promise<{ content: Array<{ text: string }> }> }
    | undefined;
  assert.ok(companion, "companion tool missing execute");
  const updated = await companion!.execute("call-1", { action: "relationship_update", trust: "minor_increase" });
  const updatePayload = JSON.parse(updated.content[0].text);
  assert.equal(updatePayload.ok, true);
  assert.ok(updatePayload.state.dimensions.trust >= 30);

  const revealed = await companion!.execute("call-2", { action: "reveal_fact", kind: "setting", content: "角色住在海边" });
  const revealPayload = JSON.parse(revealed.content[0].text);
  assert.equal(revealPayload.ok, true);
  assert.equal(revealPayload.fact.kind, "setting");

  // Presence gate defaults to disabled — silent denial, never an error.
  const gated = await companion!.execute("call-3", { action: "presence_gate" });
  const gatePayload = JSON.parse(gated.content[0].text);
  assert.equal(gatePayload.ok, true);
  assert.equal(gatePayload.allowed, false);
  assert.equal(gatePayload.reason, "disabled");

  const unauthorizedTestGate = await companion!.execute("call-4", {
    action: "presence_test_gate",
    testToken: "not-issued-by-the-desktop-test-rpc",
  });
  const testGatePayload = JSON.parse(unauthorizedTestGate.content[0].text);
  assert.equal(testGatePayload.allowed, false);
  assert.equal(testGatePayload.reason, "invalid_test_authorization");
});

test("presence gate allows contact when enabled and outside quiet hours", async () => {
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-plugin-presence-"));
  let toolFactory: ((ctx: Record<string, unknown>) => Array<{ name: string }>) | undefined;
  const api = {
    resolvePath: (input: string) => input,
    pluginConfig: {
      productivity: { enabled: true, dataRoot, okrProvider: "local", taskProvider: "local", timeProvider: "local" },
      companion: {
        presence: {
          enabled: true,
          quietHours: { start: "23:59", end: "00:00" },
        },
      },
    },
    on: () => undefined,
    registerTool: (tool: unknown) => {
      if (typeof tool === "function") toolFactory = tool as typeof toolFactory;
    },
    registerGatewayMethod: () => undefined,
    registerHttpRoute: () => undefined,
  };
  registerClawMateCompanion(api);
  const tools = toolFactory!({ agentId: "presence-test", sessionId: "session-1" });
  const companion = tools.find((tool) => tool.name === "clawmate_companion") as unknown as
    { execute: (id: string, params: Record<string, unknown>) => Promise<{ content: Array<{ text: string }> }> };

  const first = JSON.parse((await companion.execute("gate-1", { action: "presence_gate" })).content[0].text);
  assert.equal(first.ok, true);
  assert.equal(first.allowed, true);

  // Second call inside the min gap is denied deterministically.
  const second = JSON.parse((await companion.execute("gate-2", { action: "presence_gate" })).content[0].text);
  assert.equal(second.allowed, false);
  assert.equal(second.reason, "min_gap");
});
