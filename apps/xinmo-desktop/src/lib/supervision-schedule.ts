import { invoke } from "@tauri-apps/api/core";
import type {
  DesktopSupervisionSchedule,
  SupervisionScheduleUpdate,
} from "../types";

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

let mockSchedule: DesktopSupervisionSchedule = {
  revision: 1,
  timezone: "Asia/Shanghai",
  agentId: "main",
  channel: "last",
  slots: [
    {
      id: "morning",
      enabled: true,
      cron: "30 8 * * *",
      jobId: "mock-morning",
      status: "idle",
      nextRunAt: new Date(Date.now() + 18 * 60 * 60_000).toISOString(),
    },
    {
      id: "checkin",
      enabled: true,
      cron: "0 14 * * *",
      jobId: "mock-checkin",
      status: "ok",
      nextRunAt: new Date(Date.now() + 5 * 60 * 60_000).toISOString(),
      lastRunAt: new Date(Date.now() - 19 * 60 * 60_000).toISOString(),
    },
    {
      id: "evening",
      enabled: true,
      cron: "30 21 * * *",
      jobId: "mock-evening",
      status: "idle",
      nextRunAt: new Date(Date.now() + 12 * 60 * 60_000).toISOString(),
    },
    {
      id: "companion",
      enabled: false,
      cron: "3 15 * * *",
      status: "not_deployed",
    },
  ],
  scheduler: { available: true, enabled: true },
  lastAppliedAt: new Date(Date.now() - 86_400_000).toISOString(),
  lastRefreshedAt: new Date().toISOString(),
  syncState: "synced",
};

export function getMockSupervisionSchedule(): DesktopSupervisionSchedule {
  return structuredClone(mockSchedule);
}

export function markMockSupervisionScheduleSynced(): DesktopSupervisionSchedule {
  mockSchedule = {
    ...mockSchedule,
    syncState: "synced",
    lastAppliedAt: new Date().toISOString(),
    lastRefreshedAt: new Date().toISOString(),
    scheduler: { available: true, enabled: true },
    slots: mockSchedule.slots.map((slot) => ({
      ...slot,
      jobId: slot.enabled ? slot.jobId ?? `mock-${slot.id}` : undefined,
      status: slot.enabled ? "idle" : "not_deployed",
    })),
  };
  return getMockSupervisionSchedule();
}

export async function updateSupervisionSchedule(
  input: SupervisionScheduleUpdate,
  confirmed: boolean,
): Promise<DesktopSupervisionSchedule> {
  if (!confirmed) throw new Error("部署监督日程前需要明确确认");
  if (isTauri) {
    return invoke<DesktopSupervisionSchedule>("update_supervision_schedule", { input, confirmed });
  }
  mockSchedule = {
    ...mockSchedule,
    revision: mockSchedule.revision + 1,
    timezone: input.timezone.trim(),
    agentId: input.agentId.trim(),
    channel: input.channel.trim(),
    to: input.to?.trim() || undefined,
    account: input.account?.trim() || undefined,
    slots: input.slots.map((slot) => ({
      ...mockSchedule.slots.find((candidate) => candidate.id === slot.id),
      ...slot,
      jobId: undefined,
      status: "not_deployed",
      nextRunAt: undefined,
      lastError: undefined,
    })),
    syncState: "pending",
  };
  return getMockSupervisionSchedule();
}

export async function refreshSupervisionSchedule(): Promise<void> {
  if (isTauri) {
    await invoke("refresh_supervision_schedule");
    return;
  }
  mockSchedule = {
    ...mockSchedule,
    lastRefreshedAt: new Date().toISOString(),
    slots: mockSchedule.slots.map((slot) => ({
      ...slot,
      jobId: slot.enabled ? slot.jobId ?? `mock-${slot.id}` : undefined,
      status: slot.enabled ? "idle" : "not_deployed",
    })),
  };
}
