import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { JsonCommandRunner } from "./cli";
import { SupervisionScheduleService } from "./supervision-schedule";

function flag(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

function fakeOpenClaw(): {
  runner: JsonCommandRunner;
  calls: string[][];
  jobs: Map<string, Record<string, unknown>>;
} {
  const calls: string[][] = [];
  const jobs = new Map<string, Record<string, unknown>>();
  let sequence = 0;
  const runner: JsonCommandRunner = async (command, args) => {
    assert.equal(command, "openclaw-test");
    calls.push([...args]);
    if (args[0] === "agent") {
      return { payloads: [{ text: "测试问候" }] };
    }
    if (args[0] !== "cron") throw new Error("unexpected command");
    if (args[1] === "status") {
      return { enabled: true, nextWakeAtMs: Date.parse("2026-07-10T00:30:00.000Z"), sqlitePath: "/tmp/cron.sqlite3" };
    }
    if (args[1] === "list") {
      return { jobs: [...jobs.values()].map((job) => ({ ...job, status: "idle" })) };
    }
    if (args[1] === "add") {
      sequence += 1;
      const id = `cron-${sequence}`;
      const job = {
        id,
        name: flag(args, "--name"),
        agentId: flag(args, "--agent"),
        enabled: true,
        schedule: { kind: "cron", expr: flag(args, "--cron"), tz: flag(args, "--tz") },
        state: { nextRunAtMs: Date.parse("2026-07-10T01:00:00.000Z") },
      };
      jobs.set(id, job);
      return job;
    }
    if (args[1] === "edit") {
      const id = args[2];
      const current = jobs.get(id);
      if (!current) throw new Error("job not found");
      const job = {
        ...current,
        name: flag(args, "--name"),
        agentId: flag(args, "--agent"),
        enabled: true,
        schedule: { kind: "cron", expr: flag(args, "--cron"), tz: flag(args, "--tz") },
      };
      jobs.set(id, job);
      return job;
    }
    if (args[1] === "remove") {
      jobs.delete(args[2]);
      return { ok: true, removed: true };
    }
    if (args[1] === "run") return { ok: true, enqueued: true, runId: "run-1" };
    throw new Error(`unexpected cron operation: ${args[1]}`);
  };
  return { runner, calls, jobs };
}

test("supervision schedule deploys, reconciles, updates, removes, and runs OpenClaw cron jobs", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-schedule-"));
  const fake = fakeOpenClaw();
  const service = new SupervisionScheduleService({
    rootDir,
    agentId: "main",
    command: "openclaw-test",
    runner: fake.runner,
    now: () => new Date("2026-07-10T00:00:00.000Z"),
  });

  const initial = await service.getState();
  assert.equal(initial.revision, 0);
  assert.equal(initial.slots.length, 4);
  assert.equal(initial.slots.find((slot) => slot.id === "companion")?.enabled, false);
  await assert.rejects(() => service.apply({ confirmed: false }), /明确确认/);
  assert.equal(fake.calls.length, 0);

  const deployed = await service.apply({
    confirmed: true,
    timezone: "Asia/Shanghai",
    agentId: "main",
    channel: "last",
    to: "chat-42",
  });
  assert.equal(deployed.revision, 1);
  assert.equal(deployed.scheduler.enabled, true);
  // Companion slot defaults disabled, so only the three accountability jobs deploy.
  const deployedSlots = deployed.slots.filter((slot) => slot.id !== "companion");
  assert.equal(deployedSlots.every((slot) => slot.status === "idle" && Boolean(slot.jobId)), true);
  assert.equal(deployed.slots.find((slot) => slot.id === "companion")?.status, "not_deployed");
  assert.equal(fake.jobs.size, 3);
  const addCalls = fake.calls.filter((args) => args[1] === "add");
  assert.equal(addCalls.length, 3);
  assert.equal(addCalls.every((args) => args.includes("--exact") && args.includes("--announce")), true);
  assert.equal(addCalls.every((args) => flag(args, "--to") === "chat-42"), true);

  const updated = await service.apply({
    confirmed: true,
    expectedRevision: deployed.revision,
    to: null,
    slots: [
      { id: "morning", enabled: true, cron: "0 9 * * *" },
      { id: "checkin", enabled: false, cron: "0 14 * * *" },
      { id: "evening", enabled: true, cron: "30 21 * * *" },
    ],
  });
  assert.equal(updated.revision, 2);
  assert.equal(updated.delivery.to, undefined);
  assert.equal(updated.slots.find((slot) => slot.id === "checkin")?.status, "not_deployed");
  assert.equal(fake.jobs.size, 2);
  const editCalls = fake.calls.filter((args) => args[1] === "edit");
  assert.equal(editCalls.some((args) => flag(args, "--cron") === "0 9 * * *"), true);
  assert.equal(editCalls.every((args) => args.includes("--clear-to")), true);
  assert.equal(fake.calls.some((args) => args[1] === "remove"), true);

  const ran = await service.run("morning", true);
  assert.equal(ran.revision, 3);
  assert.equal(fake.calls.some((args) => args[1] === "run"), true);
});

test("supervision schedule rejects invalid cron, timezone, and stale revisions before deployment", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-schedule-validation-"));
  const fake = fakeOpenClaw();
  const service = new SupervisionScheduleService({ rootDir, command: "openclaw-test", runner: fake.runner });

  await assert.rejects(
    () => service.apply({ confirmed: true, timezone: "Not/A_Timezone" }),
    /IANA 时区/,
  );
  await assert.rejects(
    () => service.apply({
      confirmed: true,
      slots: [{ id: "morning", enabled: true, cron: "99 8 * * *" }],
    }),
    /Cron 表达式无效/,
  );
  assert.equal(fake.calls.length, 0);

  const deployed = await service.apply({ confirmed: true });
  await assert.rejects(
    () => service.apply({ confirmed: true, expectedRevision: deployed.revision - 1 }),
    /已更新/,
  );
});

test("companion slot deploys on demand and setSlotCron rewrites the managed job", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-schedule-companion-"));
  const fake = fakeOpenClaw();
  const service = new SupervisionScheduleService({
    rootDir,
    agentId: "main",
    command: "openclaw-test",
    runner: fake.runner,
    now: () => new Date("2026-07-10T00:00:00.000Z"),
  });

  const deployed = await service.apply({
    confirmed: true,
    slots: [{ id: "companion", enabled: true, cron: "3 15 * * *" }],
  });
  const companion = deployed.slots.find((slot) => slot.id === "companion");
  assert.equal(companion?.enabled, true);
  assert.ok(companion?.jobId);
  assert.equal(fake.jobs.size, 4);

  const rolled = await service.setSlotCron("companion", "17 16 * * *");
  assert.equal(rolled.slots.find((slot) => slot.id === "companion")?.cron, "17 16 * * *");
  const lastEdit = fake.calls.filter((args) => args[1] === "edit").pop();
  assert.equal(flag(lastEdit ?? [], "--cron"), "17 16 * * *");

  const routed = await service.apply({
    confirmed: true,
    agentId: "reminder-agent",
  });
  const revisionBeforeTest = routed.revision;
  await service.runCompanionTest(
    "调用测试 gate 后生成问候",
    "agent:main:clawmate-companion-test:run-1",
  );
  const agentCall = fake.calls.find((args) => args[0] === "agent");
  assert.ok(agentCall);
  assert.equal(flag(agentCall!, "--agent"), "main");
  assert.match(flag(agentCall!, "--session-key") ?? "", /^agent:main:clawmate-companion-test:/);
  assert.equal(flag(agentCall!, "--message"), "调用测试 gate 后生成问候");
  assert.equal(agentCall!.includes("--deliver"), false);
  assert.equal(agentCall!.includes("--reply-channel"), false);
  assert.equal(agentCall!.includes("--reply-to"), false);
  assert.equal(agentCall!.includes("--reply-account"), false);
  assert.equal((await service.getState()).revision, revisionBeforeTest);

  await assert.rejects(() => service.setSlotCron("companion", "99 99 * * *"), /Cron 表达式无效/);

  // Undeployed slot → setSlotCron is a silent no-op.
  await service.apply({
    confirmed: true,
    slots: [{ id: "companion", enabled: false, cron: "3 15 * * *" }],
  });
  const after = await service.setSlotCron("companion", "9 12 * * *");
  assert.equal(after.slots.find((slot) => slot.id === "companion")?.jobId, undefined);

  // Desktop testing remains available without a deployed random-chat cron.
  await service.runCompanionTest(
    "再次调用测试 gate 后生成问候",
    "agent:main:clawmate-companion-test:run-2",
  );
  const lastAgentCall = fake.calls.filter((args) => args[0] === "agent").pop();
  assert.equal(flag(lastAgentCall ?? [], "--message"), "再次调用测试 gate 后生成问候");
});
