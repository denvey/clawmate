"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { normalize, record } = require("./xinmo-ai-hooks.cjs");

test("explicit confirmation uses the current main turn and rejects unresolved requests", () => {
  const payload = { session_id: "session-one", turn_id: "turn-one" };
  const running = normalize("claude-code", "UserPromptSubmit", payload, undefined, "2026-10-09T08:00:00Z");
  const confirmation = normalize("claude-code", "SessionConfirmed", { session_id: payload.session_id, confirmed: true }, running.cursor, "2026-10-09T09:00:00Z");
  assert.equal(confirmation.result.turn, running.result.turn);
  assert.equal(confirmation.result.turnId, "turn-one");
  assert.deepEqual(confirmation.result.confirmation, { at: "2026-10-09T09:00:00Z", turnId: "turn-one" });
  assert.throws(() => normalize("claude-code", "SessionConfirmed", { session_id: payload.session_id }, running.cursor, "2026-10-09T09:00:00Z"));
  assert.throws(() => normalize("claude-code", "SessionConfirmed", { session_id: payload.session_id, confirmed: true }, { ...running.cursor, pendingRequests: [{}] }, "2026-10-09T09:00:00Z"));
  assert.equal(normalize("claude-code", "SessionConfirmed", { session_id: payload.session_id, confirmed: true, agent_id: "child" }, running.cursor, "2026-10-09T09:00:00Z"), undefined);
  assert.equal(normalize("claude-code", "Stop", payload, confirmation.cursor, "2026-10-09T10:00:00Z").result.confirmation, undefined);
});

test("confirmation CLI requires a human flag and queues only in the specified local data directory", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "xinmo-confirm-test-"));
  try {
    record("claude-code", "UserPromptSubmit", { session_id: "session-one" }, root);
    const helper = path.join(__dirname, "xinmo-ai-hooks.cjs");
    assert.equal(spawnSync(process.execPath, [helper, "confirm", "claude-code", "session-one"], { encoding: "utf8" }).status, 1);
    const result = spawnSync(process.execPath, [helper, "confirm", "claude-code", "session-one", "--confirmed", root], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).queued, true);
    const events = fs.readdirSync(path.join(root, "ai-events/inbox")).map(file => JSON.parse(fs.readFileSync(path.join(root, "ai-events/inbox", file), "utf8")));
    assert.equal(events.length, 2);
    assert.equal(events.find(event => event.event === "SessionConfirmed").confirmation.turnId, "local-1");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
