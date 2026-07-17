import assert from "node:assert/strict";
import test from "node:test";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import {
  CompanionPresenceService,
  DEFAULT_PRESENCE_CONFIG,
  dailyMood,
  inQuietHours,
  normalizePresenceConfig,
} from "./companion-presence";
import type { WorldState } from "./world-state";

async function tempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "xinmo-presence-"));
}

test("inQuietHours handles overnight spans", () => {
  const quiet = { start: "22:30", end: "08:00" };
  assert.equal(inQuietHours(23 * 60, quiet), true);
  assert.equal(inQuietHours(7 * 60, quiet), true);
  assert.equal(inQuietHours(12 * 60, quiet), false);
  assert.equal(inQuietHours(22 * 60, quiet), false);
});

test("normalizePresenceConfig applies defaults and validates window", () => {
  const config = normalizePresenceConfig({ enabled: true, maxPerDay: 99 });
  assert.equal(config.enabled, true);
  assert.equal(config.maxPerDay, 10); // clamped
  assert.equal(config.randomWindow.start, DEFAULT_PRESENCE_CONFIG.randomWindow.start);
  assert.throws(() => normalizePresenceConfig({ randomWindow: { start: "20:00", end: "10:00" } }));
});

test("gate denies during focus, quiet hours, cap, and gap", async () => {
  const rootDir = await tempRoot();
  const base = { enabled: true, maxPerDay: 2, minGapMinutes: 90, quietHours: { start: "22:30", end: "08:00" } };
  let clock = new Date("2026-07-15T10:00:00");
  const service = new CompanionPresenceService({
    agentId: "main",
    rootDir,
    config: { ...DEFAULT_PRESENCE_CONFIG, ...base },
    now: () => clock,
  });

  assert.deepEqual(await service.gate({ focusRunning: true }), { allowed: false, reason: "focus_running" });

  const first = await service.gate({ focusRunning: false });
  assert.equal(first.allowed, true);

  // Within min gap → denied.
  clock = new Date("2026-07-15T11:00:00");
  assert.deepEqual(await service.gate({ focusRunning: false }), { allowed: false, reason: "min_gap" });

  // After the gap, second allowed → hits daily cap.
  clock = new Date("2026-07-15T13:00:00");
  assert.equal((await service.gate({ focusRunning: false })).allowed, true);
  clock = new Date("2026-07-15T15:00:00");
  assert.deepEqual(await service.gate({ focusRunning: false }), { allowed: false, reason: "daily_cap" });

  // Next day resets the counter.
  clock = new Date("2026-07-16T10:00:00");
  assert.equal((await service.gate({ focusRunning: false })).allowed, true);
});

test("gate denies inside quiet hours without consuming quota", async () => {
  const rootDir = await tempRoot();
  const clock = new Date("2026-07-15T23:30:00");
  const service = new CompanionPresenceService({
    agentId: "main",
    rootDir,
    config: { ...DEFAULT_PRESENCE_CONFIG, enabled: true },
    now: () => clock,
  });
  assert.deepEqual(await service.gate({ focusRunning: false }), { allowed: false, reason: "quiet_hours" });
});

test("drawRandomCron stays inside the window and re-roll is once per day", async () => {
  const rootDir = await tempRoot();
  const clock = new Date("2026-07-15T09:00:00");
  const service = new CompanionPresenceService({
    agentId: "main",
    rootDir,
    config: { ...DEFAULT_PRESENCE_CONFIG, enabled: true, randomWindow: { start: "10:00", end: "20:00" } },
    now: () => clock,
  });
  const cron = service.drawRandomCron(() => 0.5);
  const [minute, hour] = cron.split(" ");
  const minuteOfDay = Number(hour) * 60 + Number(minute);
  assert.ok(minuteOfDay >= 600 && minuteOfDay < 1200, `cron ${cron} inside window`);

  assert.equal(await service.shouldRollCron(), true);
  await service.recordCronRoll();
  assert.equal(await service.shouldRollCron(), false);
});

test("records the exact proactive messages for the desktop pet", async () => {
  const rootDir = await tempRoot();
  const clock = new Date("2026-07-15T14:00:00");
  const service = new CompanionPresenceService({
    agentId: "main",
    rootDir,
    config: { ...DEFAULT_PRESENCE_CONFIG, enabled: true },
    now: () => clock,
  });

  const first = await service.recordMessage({
    id: "message-1",
    source: "break",
    text: "  这一轮辛苦了，先起来走走。  ",
  });
  const duplicate = await service.recordMessage({
    id: "message-1",
    source: "break",
    text: "不会覆盖原消息",
  });

  assert.equal(first.text, "这一轮辛苦了，先起来走走。");
  assert.deepEqual(duplicate, first);
  assert.deepEqual(await service.listMessages(), [first]);
});

test("dailyMood is deterministic and prioritizes holiday over weather", () => {
  const date = new Date("2026-07-15T09:00:00");
  const world: WorldState = {
    weather: { location: "Hangzhou", description: "小雨", temperatureC: 22, observedAt: "" },
    holiday: { name: "中秋节", date: "2026-09-25", daysUntil: 0 },
  };
  const a = dailyMood(date, world, "亲近");
  const b = dailyMood(date, world, "亲近");
  assert.equal(a.key, b.key);
  assert.equal(a.key, "holiday");

  const rainy = dailyMood(date, { weather: world.weather, holiday: null });
  assert.equal(rainy.key, "rain");

  const bare = dailyMood(date, null);
  assert.ok(bare.line.includes("角色今日心情"));
});
