import crypto from "node:crypto";
import { ClawMateError } from "../errors";
import { XINMO_OBSERVER_PROTOCOL_VERSION, XINMO_OBSERVER_SUPPORTED_PROTOCOL_VERSIONS } from "./protocol";
import type { ObserverDeviceInfo, ObserverEventError } from "./protocol";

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
  })) {
    if (typeof value !== "string" || !value.trim()) {
      throw new ClawMateError(`Observer device ${field} is required`, {
        code: "XINMO_OBSERVER_INVALID_DEVICE",
      });
    }
  }
  if (!XINMO_OBSERVER_SUPPORTED_PROTOCOL_VERSIONS.includes(device.protocolVersion as "1" | "2")) {
    throw new ClawMateError("Observer protocol version is not supported", {
      code: "XINMO_OBSERVER_PROTOCOL_MISMATCH",
      details: {
        expected: XINMO_OBSERVER_PROTOCOL_VERSION,
        actual: device.protocolVersion,
      },
    });
  }
}

export function isValidObserverDate(value: string): boolean {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

export function observerFingerprint(value: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
