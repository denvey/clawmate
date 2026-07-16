declare module "openclaw/plugin-sdk/gateway-method-runtime" {
  export interface GatewayMethodDispatchResponse {
    ok: boolean;
    payload?: unknown;
    error?: {
      code: string;
      message: string;
      details?: unknown;
      retryable?: boolean;
      retryAfterMs?: number;
    };
    meta?: Record<string, unknown>;
  }

  export function dispatchGatewayMethod(
    method: string,
    params?: unknown,
    options?: { expectFinal?: boolean; timeoutMs?: number },
  ): Promise<GatewayMethodDispatchResponse>;
}
