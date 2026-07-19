import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  CompanionTestAuthorization,
  companionTestMessageId,
  companionTestPrompt,
  companionTestSessionKey,
} from "./companion-test";

test("companion test authorization is shared across runtimes, agent-scoped, and consumed exactly once", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-companion-test-auth-"));
  const issuer = new CompanionTestAuthorization({ rootDir });
  const consumer = new CompanionTestAuthorization({ rootDir });
  const sessionKey = companionTestSessionKey("main");
  const token = await issuer.arm("main", sessionKey);

  assert.equal(await consumer.consume("other", sessionKey, token), false);
  assert.equal(await consumer.consume("main", "agent:main:formal", token), false);
  assert.equal(await consumer.consume("main", sessionKey, "wrong-token"), false);
  assert.equal(await consumer.consume("main", sessionKey, token), true);
  assert.equal(await issuer.consume("main", sessionKey, token), false);
  assert.equal(await consumer.isTestSession("main", sessionKey), true);
  assert.equal(await consumer.consumeMessagePermit("main", sessionKey), true);
  assert.equal(await issuer.consumeMessagePermit("main", sessionKey), false);
});

test("companion test authorization expires and can be explicitly revoked", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-companion-test-expiry-"));
  let now = 1_000;
  const authorization = new CompanionTestAuthorization({ rootDir, now: () => now, ttlMs: 1_000 });
  const sessionKey = companionTestSessionKey("main");
  const expired = await authorization.arm("main", sessionKey);
  now = 2_000;
  assert.equal(await authorization.consume("main", sessionKey, expired), false);

  const revokedSessionKey = companionTestSessionKey("main");
  const revoked = await authorization.arm("main", revokedSessionKey);
  await authorization.revoke("main", revoked);
  assert.equal(await authorization.consume("main", revokedSessionKey, revoked), false);
});

test("companion test prompt requires the private test gate and message recording", () => {
  const prompt = companionTestPrompt("test-token");
  assert.match(prompt, /presence_test_gate/);
  assert.match(prompt, /test-token/);
  assert.match(prompt, /presence_message/);
  assert.doesNotMatch(prompt, /presence_gate(?!_)/);
});

test("companion test message ids are stable per session and do not expose the session key", () => {
  const firstSession = "agent:main:clawmate-companion-test:first";
  const secondSession = "agent:main:clawmate-companion-test:second";
  assert.equal(companionTestMessageId(firstSession), companionTestMessageId(firstSession));
  assert.notEqual(companionTestMessageId(firstSession), companionTestMessageId(secondSession));
  assert.doesNotMatch(companionTestMessageId(firstSession), /first|agent:main/);
});
