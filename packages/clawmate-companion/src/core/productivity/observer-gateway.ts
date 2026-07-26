import crypto from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { ClawMateError } from "../errors";
import type {
  ObserverAnalyzeScreenshotRequest,
  ObserverCompanionTestRequest,
  ObserverCompanionTestResult,
  ObserverHandshakeRequest,
  ObserverImproveTaskDraftRequest,
  ObserverPushActionsRequest,
  ObserverScreenshotAnalysis,
  ObserverSnapshotRequest,
  ObserverTaskDraftImprovement,
  ObserverUploadActivityRequest,
} from "./protocol";
import type { ObserverSyncService } from "./observer-sync";

export const XINMO_OBSERVER_GATEWAY_METHODS = {
  handshake: "xinmo.observer.handshake",
  snapshot: "xinmo.observer.snapshot",
  pushActions: "xinmo.observer.pushActions",
  uploadActivity: "xinmo.observer.uploadActivity",
  analyzeScreenshot: "xinmo.observer.analyzeScreenshot",
  improveTaskDraft: "xinmo.observer.improveTaskDraft",
  testCompanionChat: "xinmo.companion.test",
} as const;

type GatewayRespond = (
  ok: boolean,
  payload?: unknown,
  error?: { code: string; message: string; details?: unknown; retryable?: boolean },
) => void;

interface ObserverGatewayApi {
  registerGatewayMethod?: (
    method: string,
    handler: (options: {
      params: Record<string, unknown>;
      respond: GatewayRespond;
    }) => Promise<void> | void,
    options?: { scope?: "operator.read" | "operator.write" | "operator.admin" },
  ) => void;
  registerHttpRoute?: (route: {
    path: string;
    auth: "gateway";
    match: "exact";
    gatewayRuntimeScopeSurface: "trusted-operator";
    handler: (req: IncomingMessage, res: ServerResponse) => Promise<boolean> | boolean;
  }) => void;
}

export interface RegisterObserverGatewayOptions {
  api: ObserverGatewayApi;
  getService: (agentId: string) => ObserverSyncService;
  analyzeScreenshot?: (request: ObserverAnalyzeScreenshotRequest) => Promise<ObserverScreenshotAnalysis>;
  improveTaskDraft?: (request: ObserverImproveTaskDraftRequest) => Promise<ObserverTaskDraftImprovement>;
  testCompanionChat?: (
    request: ObserverCompanionTestRequest,
  ) => Promise<Omit<ObserverCompanionTestResult, "snapshot" | "companion">>;
}

function gatewayError(error: unknown): { code: string; message: string; details?: unknown; retryable?: boolean } {
  if (error instanceof ClawMateError) {
    return {
      code: error.code,
      message: error.message,
      details: error.details,
      retryable: error.transient,
    };
  }
  return {
    code: "XINMO_OBSERVER_UNAVAILABLE",
    message: error instanceof Error ? error.message : String(error),
  };
}

function agentId(params: Record<string, unknown>): string {
  const value = params.agentId;
  if (typeof value !== "string" || !value.trim()) {
    throw new ClawMateError("agentId is required", { code: "INVALID_REQUEST" });
  }
  return value.trim();
}

function serviceFor(
  getService: RegisterObserverGatewayOptions["getService"],
  params: Record<string, unknown>,
): ObserverSyncService {
  const service = getService(agentId(params));
  service.assertWorkspaceAccess(typeof params.workspaceId === "string" ? params.workspaceId : undefined);
  return service;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage, maxBytes = 2 * 1024 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.byteLength;
    if (bytes > maxBytes) {
      throw new ClawMateError("Payload too large", { code: "PAYLOAD_TOO_LARGE" });
    }
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ClawMateError("Request body must be valid JSON", { code: "INVALID_REQUEST" });
  }
}

export function registerObserverGateway(options: RegisterObserverGatewayOptions): void {
  const { api, getService, analyzeScreenshot, improveTaskDraft, testCompanionChat } = options;
  api.registerGatewayMethod?.(
    XINMO_OBSERVER_GATEWAY_METHODS.handshake,
    ({ params, respond }) => {
      try {
        const request = params as unknown as ObserverHandshakeRequest;
        respond(true, serviceFor(getService, params).handshake(request.device));
      } catch (error) {
        respond(false, undefined, gatewayError(error));
      }
    },
    { scope: "operator.read" },
  );
  api.registerGatewayMethod?.(
    XINMO_OBSERVER_GATEWAY_METHODS.snapshot,
    async ({ params, respond }) => {
      try {
        const request = params as unknown as ObserverSnapshotRequest;
        respond(true, await serviceFor(getService, params).getSnapshot(request.device));
      } catch (error) {
        respond(false, undefined, gatewayError(error));
      }
    },
    { scope: "operator.read" },
  );
  api.registerGatewayMethod?.(
    XINMO_OBSERVER_GATEWAY_METHODS.pushActions,
    async ({ params, respond }) => {
      try {
        const request = params as unknown as ObserverPushActionsRequest;
        respond(true, await serviceFor(getService, params).pushActions(request.device, request.events));
      } catch (error) {
        respond(false, undefined, gatewayError(error));
      }
    },
    { scope: "operator.write" },
  );
  api.registerGatewayMethod?.(
    XINMO_OBSERVER_GATEWAY_METHODS.uploadActivity,
    async ({ params, respond }) => {
      try {
        const request = params as unknown as ObserverUploadActivityRequest;
        respond(true, await serviceFor(getService, params).uploadActivity(request.device, request.events));
      } catch (error) {
        respond(false, undefined, gatewayError(error));
      }
    },
    { scope: "operator.write" },
  );
  api.registerGatewayMethod?.(
    XINMO_OBSERVER_GATEWAY_METHODS.analyzeScreenshot,
    async ({ params, respond }) => {
      try {
        if (!analyzeScreenshot) {
          throw new ClawMateError("当前 ClawMate 版本未启用 OpenClaw 截图分析", {
            code: "XINMO_OPENCLAW_VISION_UNAVAILABLE",
          });
        }
        serviceFor(getService, params);
        respond(true, await analyzeScreenshot(params as unknown as ObserverAnalyzeScreenshotRequest));
      } catch (error) {
        respond(false, undefined, gatewayError(error));
      }
    },
    { scope: "operator.write" },
  );
  api.registerGatewayMethod?.(
    XINMO_OBSERVER_GATEWAY_METHODS.improveTaskDraft,
    async ({ params, respond }) => {
      try {
        if (!improveTaskDraft) {
          throw new ClawMateError("当前 ClawMate 版本未启用 OpenClaw 任务优化", {
            code: "XINMO_OPENCLAW_TEXT_UNAVAILABLE",
          });
        }
        serviceFor(getService, params);
        respond(true, await improveTaskDraft(params as unknown as ObserverImproveTaskDraftRequest));
      } catch (error) {
        respond(false, undefined, gatewayError(error));
      }
    },
    { scope: "operator.write" },
  );
  api.registerGatewayMethod?.(
    XINMO_OBSERVER_GATEWAY_METHODS.testCompanionChat,
    async ({ params, respond }) => {
      try {
        if (!testCompanionChat) {
          throw new ClawMateError("当前 ClawMate 版本未启用随机问候测试", {
            code: "XINMO_COMPANION_TEST_UNAVAILABLE",
          });
        }
        const request = params as unknown as ObserverCompanionTestRequest;
        const service = serviceFor(getService, params);
        const result = await testCompanionChat(request);
        const snapshot = await service.getSnapshot(request.device);
        respond(true, {
          ...result,
          snapshot,
          companion: snapshot.companion,
        } satisfies ObserverCompanionTestResult);
      } catch (error) {
        respond(false, undefined, gatewayError(error));
      }
    },
    { scope: "operator.write" },
  );

  if (!api.registerGatewayMethod || !api.registerHttpRoute) return;

  api.registerHttpRoute({
    path: "/api/v1/xinmo/rpc",
    auth: "gateway",
    match: "exact",
    gatewayRuntimeScopeSurface: "trusted-operator",
    async handler(req, res) {
      if ((req.method ?? "GET").toUpperCase() !== "POST") {
        res.setHeader("Allow", "POST");
        sendJson(res, 405, { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Method Not Allowed" } });
        return true;
      }
      let id: string = crypto.randomUUID();
      try {
        const body = await readJson(req, 10 * 1024 * 1024) as { id?: unknown; method?: unknown; params?: unknown };
        if (typeof body.id === "string" && body.id.trim()) id = body.id.trim();
        if (
          typeof body.method !== "string" ||
          !Object.values(XINMO_OBSERVER_GATEWAY_METHODS).includes(body.method as never)
        ) {
          throw new ClawMateError("Unsupported Xinmo observer method", { code: "INVALID_REQUEST" });
        }
        const { dispatchGatewayMethod } = await import("openclaw/plugin-sdk/gateway-method-runtime");
        const response = await dispatchGatewayMethod(body.method, body.params);
        sendJson(res, response.ok ? 200 : response.error?.code === "INVALID_REQUEST" ? 400 : 500, {
          id,
          ...response,
        });
      } catch (error) {
        const normalized = gatewayError(error);
        const status = normalized.code === "PAYLOAD_TOO_LARGE"
          ? 413
          : normalized.code === "INVALID_REQUEST" ? 400 : 503;
        sendJson(res, status, { id, ok: false, error: normalized });
      }
      return true;
    },
  });
}
