declare module "openclaw/plugin-sdk/agent-runtime" {
  interface PreparedModel {
    model: unknown;
    auth: unknown;
  }

  interface PreparationError {
    error: string;
  }

  export function prepareSimpleCompletionModelForAgent(params: {
    cfg: unknown;
    agentId: string;
    useAsyncModelResolution?: boolean;
    allowMissingApiKeyModes?: string[];
  }): Promise<PreparedModel | PreparationError>;

  export function completeWithPreparedSimpleCompletionModel(params: {
    model: unknown;
    auth: unknown;
    cfg?: unknown;
    context: {
      messages: Array<{
        role: "user" | "assistant" | "system";
        content: string;
        timestamp: number;
      }>;
    };
    options?: {
      maxTokens?: number;
      signal?: AbortSignal;
    };
  }): Promise<{
    content: Array<{ type: string; text?: string }>;
    stopReason?: string;
    errorMessage?: string;
  }>;
}
