import crypto from "node:crypto";
import { ClawMateError } from "../errors";
import { XINMO_OBSERVER_PROTOCOL_VERSION, XINMO_OBSERVER_SUPPORTED_PROTOCOL_VERSIONS } from "./protocol";
import type { ObserverActionEvent, ObserverDeviceInfo, ObserverEventError } from "./protocol";

const UNORDERED_ENTITY_ARRAY_KEYS = new Set([
  "objectives",
  "keyResults",
  "projects",
  "tasks",
  "dailyCandidates",
  "classificationJobs",
]);
const UNORDERED_PRIMITIVE_ARRAY_KEYS = new Set([
  "assigneeIds",
  "listIds",
  "pomodoroEventIds",
  "supportingKeyResultIds",
  "tags",
]);

type RequiredActionFieldType = "string" | "boolean" | "number" | "array";

const OBSERVER_ACTION_REQUIRED_FIELDS: Record<string, Record<string, RequiredActionFieldType>> = {
  "task.create": { clientTaskId: "string", title: "string" },
  "task.update": { taskId: "string", title: "string", priority: "number" },
  "task.complete": { taskId: "string" },
  "task.reopen": { taskId: "string" },
  "task.accept": { taskId: "string", confirmed: "boolean" },
  "task.record_manual_acceptance": { taskId: "string", confirmed: "boolean", expectedRevision: "number" },
  "task.record_pomodoro": { taskId: "string", completedAt: "string" },
  "task.delete": { taskId: "string", confirmed: "boolean" },
  "daily_plan.update": { date: "string", taskIds: "array" },
  "time.start": { description: "string" },
  "time.stop": {},
  "supervision.update": { enabled: "boolean", captureIntervalMinutes: "number" },
  "supervision.snooze": { until: "string" },
  "supervision_schedule.apply": {
    timezone: "string", agentId: "string", channel: "string", slots: "array", confirmed: "boolean",
  },
  "supervision_schedule.refresh": {},
  "supervision_schedule.run": { slot: "string", confirmed: "boolean" },
  "recommendation.dismiss": { taskId: "string" },
  "data_sources.update": { okrMode: "string", taskMode: "string", taskScope: "string" },
  "objective.create": { clientObjectiveId: "string", title: "string" },
  "key_result.create": { clientKeyResultId: "string", objectiveId: "string", title: "string" },
  "objective.delete": { objectiveId: "string" },
  "key_result.delete": { keyResultId: "string" },
  "project.create": { clientProjectId: "string", title: "string", primaryKeyResultId: "string" },
  "project.update": { projectId: "string" },
  "project.delete": { projectId: "string" },
  "classification.correct": { taskId: "string" },
  "daily_candidates.accept": { candidateIds: "array" },
  "daily_candidates.dismiss": { candidateIds: "array" },
  "daily_candidates.refresh": {},
};

function canonicalObserverValue(value: unknown, parentKey?: string): unknown {
  if (Array.isArray(value)) {
    const items = value.map((item) => canonicalObserverValue(item));
    if (parentKey && UNORDERED_ENTITY_ARRAY_KEYS.has(parentKey)) {
      return [...items].sort((left, right) => {
        const leftId = left && typeof left === "object" && "id" in left ? String(left.id) : JSON.stringify(left);
        const rightId = right && typeof right === "object" && "id" in right ? String(right.id) : JSON.stringify(right);
        return leftId.localeCompare(rightId);
      });
    }
    if (parentKey && UNORDERED_PRIMITIVE_ARRAY_KEYS.has(parentKey)) {
      return [...items].sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
    }
    return items;
  }
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value as Record<string, unknown>)
    .sort()
    .map((key) => [key, canonicalObserverValue((value as Record<string, unknown>)[key], key)]));
}

function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

export function observerEventError(error: unknown): ObserverEventError {
  if (error instanceof ClawMateError) {
    return {
      code: error.code,
      message: error.message,
      details: error.details,
      retryable: error.transient,
    };
  }
  return {
    code: "XINMO_OBSERVER_ACTION_FAILED",
    message: error instanceof Error ? error.message : String(error),
  };
}

export function assertObserverDevice(device: ObserverDeviceInfo): void {
  if (!device || typeof device !== "object") {
    throw new ClawMateError("Observer device is required", {
      code: "XINMO_OBSERVER_INVALID_DEVICE",
    });
  }
  for (const [field, value] of Object.entries({
    deviceId: device.deviceId,
    name: device.name,
    appVersion: device.appVersion,
    protocolVersion: device.protocolVersion,
    timezone: device.timezone,
  })) {
    if (typeof value !== "string" || !value.trim()) {
      throw new ClawMateError(`Observer device ${field} is required`, {
        code: "XINMO_OBSERVER_INVALID_DEVICE",
      });
    }
  }
  if (!XINMO_OBSERVER_SUPPORTED_PROTOCOL_VERSIONS.includes(device.protocolVersion as "3")) {
    throw new ClawMateError("Observer protocol version is not supported", {
      code: "XINMO_OBSERVER_PROTOCOL_MISMATCH",
      details: {
        expected: XINMO_OBSERVER_PROTOCOL_VERSION,
        actual: device.protocolVersion,
      },
    });
  }
  if (!isValidTimeZone(device.timezone)) {
    throw new ClawMateError("Observer device timezone must be a valid IANA timezone", {
      code: "XINMO_OBSERVER_INVALID_DEVICE",
      details: { timezone: device.timezone },
    });
  }
}

export function assertObserverActionEvent(event: ObserverActionEvent, deviceId: string): void {
  const invalid = (message = "Observer action event is invalid"): never => {
    throw new ClawMateError(message, { code: "XINMO_OBSERVER_INVALID_EVENT" });
  };
  if (!event || typeof event !== "object") invalid();
  if (event.deviceId !== deviceId || typeof event.eventId !== "string" || !event.eventId.trim()) invalid();
  if (!Number.isFinite(event.baseRevision) || event.baseRevision < 0) invalid("Observer baseRevision is invalid");
  if (typeof event.createdAt !== "string" || !Number.isFinite(Date.parse(event.createdAt))) {
    invalid("Observer event createdAt is invalid");
  }
  const action = event.action as unknown;
  if (!action || typeof action !== "object" || Array.isArray(action)) invalid("Observer action is invalid");
  const record = action as Record<string, unknown>;
  const type = record.type;
  if (typeof type !== "string" || !(type in OBSERVER_ACTION_REQUIRED_FIELDS)) {
    invalid("Observer action type is not supported");
  }
  const actionType = type as string;
  for (const [field, expected] of Object.entries(OBSERVER_ACTION_REQUIRED_FIELDS[actionType])) {
    const value = record[field];
    const valid = expected === "array"
      ? Array.isArray(value)
      : typeof value === expected && (expected !== "string" || Boolean((value as string).trim()));
    if (!valid) invalid(`Observer action ${actionType}.${field} is invalid`);
  }
}

export function isValidObserverDate(value: string): boolean {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

export function observerFingerprint(value: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(canonicalObserverValue(value))).digest("hex");
}
