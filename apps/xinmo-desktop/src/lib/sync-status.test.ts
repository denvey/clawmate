import { describe, expect, it } from "vitest";
import { syncStatus } from "./sync-status";
import type { DashboardState } from "../types";

function sync(overrides: Partial<DashboardState["sync"]> = {}): DashboardState["sync"] {
  return { provider: "Local", pendingEvents: 0, conflictEvents: 0, ...overrides };
}

describe("syncStatus", () => {
  it("reports connecting before the first dashboard arrives", () => {
    expect(syncStatus(undefined).kind).toBe("connecting");
  });

  it("ranks conflicts above every other state", () => {
    const status = syncStatus(sync({ conflictEvents: 2, pendingEvents: 5, lastError: "网络不可达" }));
    expect(status.kind).toBe("conflict");
    expect(status.action).toBe("openSyncSettings");
  });

  it("reports a stalled queue instead of a frozen pending count", () => {
    const status = syncStatus(sync({ pendingEvents: 3, lastError: "网络不可达" }));
    expect(status.kind).toBe("error");
    expect(status.label).toBe("同步失败 · 重试");
    expect(status.detail).toContain("3 项待同步");
    expect(status.title).toBe("网络不可达");
  });

  it("reports a pending count only while nothing has failed", () => {
    expect(syncStatus(sync({ pendingEvents: 3 })).kind).toBe("pending");
  });

  it("reports a settled queue", () => {
    expect(syncStatus(sync()).kind).toBe("synced");
  });

  it("offers a sync action in every state except conflicts", () => {
    const states = [
      syncStatus(undefined),
      syncStatus(sync({ lastError: "网络不可达" })),
      syncStatus(sync({ pendingEvents: 1 })),
      syncStatus(sync()),
    ];
    for (const status of states) expect(status.action).toBe("syncNow");
  });
});
