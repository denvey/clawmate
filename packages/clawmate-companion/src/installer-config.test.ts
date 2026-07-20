import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const { alignGatewaySelfConnection, gatewayRemoteUsesSelfConnection, installCodexSkill } = require("../../../bin/clawmate.cjs").__testing as {
  alignGatewaySelfConnection: (config: Record<string, unknown>, commandToken?: string) => boolean;
  gatewayRemoteUsesSelfConnection: (remote: Record<string, unknown>) => boolean;
  installCodexSkill: (targetRoot: string) => string;
};

test("installer preserves credentials for a distinct remote Gateway", () => {
  const config = {
    gateway: {
      auth: { token: "local-auth-token" },
      remote: { url: "wss://gateway.example.com", token: "remote-auth-token" },
    },
  };

  assert.equal(alignGatewaySelfConnection(config, "pid-one-token"), true);
  assert.equal(config.gateway.auth.token, "pid-one-token");
  assert.equal(config.gateway.remote.token, "remote-auth-token");
});

test("installer aligns self-connection credentials only for local Gateway URLs", () => {
  for (const url of [undefined, "http://127.0.0.1:18789", "ws://localhost:18789", "http://[::1]:18789"]) {
    const remote = url ? { url, token: "stale" } : { token: "stale" };
    const config = { gateway: { auth: { token: "configured" }, remote } };
    assert.equal(gatewayRemoteUsesSelfConnection(remote), true);
    assert.equal(alignGatewaySelfConnection(config, "effective"), true);
    assert.equal(config.gateway.remote.token, "effective");
  }
});

test("installer copies the Xinmo workflow skill into a Codex user skill root", (t) => {
  const targetRoot = fs.mkdtempSync(path.join(os.tmpdir(), "xinmo-codex-skills-"));
  t.after(() => fs.rmSync(targetRoot, { recursive: true, force: true }));

  const destination = installCodexSkill(targetRoot);

  assert.equal(destination, path.join(targetRoot, "xinmo-workflow"));
  assert.equal(fs.existsSync(path.join(destination, "SKILL.md")), true);
  assert.equal(fs.existsSync(path.join(destination, "agents", "openai.yaml")), true);
});
