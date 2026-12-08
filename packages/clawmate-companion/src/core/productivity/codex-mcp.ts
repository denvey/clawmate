import type { IncomingMessage, ServerResponse } from "node:http";
import type { ProductivityTool } from "./tools";

const MCP_PROTOCOL_VERSION = "2025-03-26";
const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2024-11-05", "2025-03-26", "2025-06-18"]);

export const XINMO_CODEX_MCP_PATH = "/api/v1/xinmo/mcp";

const CODEX_TOOL_NAMES = new Set([
  "clawmate_task",
  "clawmate_project",
  "clawmate_execution_context",
  "clawmate_daily_candidates",
  "clawmate_daily_plan",
  "clawmate_daily_review",
]);

export const XINMO_CODEX_MCP_INSTRUCTIONS = [
  "心魔用 taskId 管理业务交付，用 aiSession(provider,sessionId) 返回同一个 AI 主会话；支持 Codex 和 Claude Code。",
  "首次进入心魔任务时，使用 Hooks 提供的当前主会话来源与 session_id 调用 clawmate_task.bind_ai；Codex 旧调用可使用 bind_codex。不得猜测 ID，侧边聊天和子 Agent 不得覆盖。重绑不同会话需要人的明确确认和实际审阅的 expectedRevision。",
  "Hooks 的 Stop、SessionEnd 或 turn/completed 仅更新运行状态，不代表交付或验收；真实交付必须 submit_for_acceptance 附证据。",
  "先由人确认需求、方案和可观察的验收标准，再调用 set_ready。只有用户明确说执行时才调用 start_execution。",
  "实现、测试和自动修复完成后，必须直接调用 submit_for_acceptance 并附证据，不要再次询问用户是否提交。",
  "正常待验收任务由人确认后调用 accept；已在线下完成真实验收或需补录历史验收时调用 record_manual_acceptance。两者都必须 confirmed=true，且不得伪造 start_execution、submit_for_acceptance 或测试证据。",
  "验收和生命周期动作应携带最近一次展示给人的任务 expectedRevision；revision 变化时重新读取并请人复核，不能用旧确认验收新交付。创建动作重试必须复用 idempotencyKey。",
  "AI 不能自行完成任务。只有人在实际验收通过后，才可调用 accept 且 confirmed=true；不通过则调用 request_changes，在同一 AI 主会话返工。",
  "不要创建重复的验收业务任务、不要置顶任务、不要自动创建新的 AI 会话。",
].join("\n");

type JsonRpcId = string | number | null;

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

export interface CodexMcpResponse {
  status: number;
  body?: Record<string, unknown>;
}

interface CodexMcpApi {
  registerHttpRoute?: (route: {
    path: string;
    auth: "gateway";
    match: "exact";
    gatewayRuntimeScopeSurface: "trusted-operator";
    handler: (req: IncomingMessage, res: ServerResponse) => Promise<boolean> | boolean;
  }) => void;
}

export interface RegisterCodexMcpOptions {
  api: CodexMcpApi;
  getTools: () => ProductivityTool[];
  serverVersion?: string;
}

function rpcId(value: unknown): JsonRpcId {
  if (typeof value === "string" || typeof value === "number" || value === null) {
    return value as JsonRpcId;
  }
  return null;
}

function rpcResult(id: JsonRpcId, result: unknown): Record<string, unknown> {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id: JsonRpcId, code: number, message: string, data?: unknown): Record<string, unknown> {
  return { jsonrpc: "2.0", id, error: { code, message, ...(data === undefined ? {} : { data }) } };
}

function requestParams(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function exposedTools(tools: ProductivityTool[]): ProductivityTool[] {
  return tools.filter((tool) => CODEX_TOOL_NAMES.has(tool.name));
}

export async function executeCodexMcpRequest(
  request: JsonRpcRequest,
  tools: ProductivityTool[],
  serverVersion = "0.0.0",
): Promise<CodexMcpResponse> {
  const id = rpcId(request.id);
  if (request.jsonrpc !== "2.0" || typeof request.method !== "string") {
    return { status: 400, body: rpcError(id, -32600, "Invalid Request") };
  }
  const params = requestParams(request.params);
  const availableTools = exposedTools(tools);

  if (request.method === "initialize") {
    const requestedVersion = typeof params.protocolVersion === "string" ? params.protocolVersion : undefined;
    const protocolVersion = requestedVersion && SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
      ? requestedVersion
      : MCP_PROTOCOL_VERSION;
    return {
      status: 200,
      body: rpcResult(id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "xinmo", title: "心魔 Xinmo", version: serverVersion },
        instructions: XINMO_CODEX_MCP_INSTRUCTIONS,
      }),
    };
  }

  if (request.method.startsWith("notifications/") && request.id === undefined) {
    return { status: 202 };
  }

  if (request.method === "ping") {
    return { status: 200, body: rpcResult(id, {}) };
  }

  if (request.method === "tools/list") {
    return {
      status: 200,
      body: rpcResult(id, {
        tools: availableTools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.parameters,
        })),
      }),
    };
  }

  if (request.method === "tools/call") {
    const name = typeof params.name === "string" ? params.name : "";
    const tool = availableTools.find((candidate) => candidate.name === name);
    if (!tool) return { status: 200, body: rpcError(id, -32602, `Unknown or unavailable tool: ${name || "<empty>"}`) };
    const args = requestParams(params.arguments);
    try {
      const result = await tool.execute(String(id ?? "codex-mcp"), args);
      return { status: 200, body: rpcResult(id, result) };
    } catch (error) {
      return {
        status: 200,
        body: rpcResult(id, {
          isError: true,
          content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
        }),
      };
    }
  }

  return { status: 200, body: rpcError(id, -32601, "Method not found") };
}

function sendJson(res: ServerResponse, status: number, body?: Record<string, unknown>): void {
  res.statusCode = status;
  res.setHeader("Cache-Control", "no-store");
  if (body === undefined) {
    res.end();
    return;
  }
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<JsonRpcRequest> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.byteLength;
    if (size > 1024 * 1024) throw new Error("Payload too large");
    chunks.push(buffer);
  }
  const value = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Request must be one JSON-RPC object");
  return value as JsonRpcRequest;
}

export function registerCodexMcp(options: RegisterCodexMcpOptions): void {
  options.api.registerHttpRoute?.({
    path: XINMO_CODEX_MCP_PATH,
    auth: "gateway",
    match: "exact",
    gatewayRuntimeScopeSurface: "trusted-operator",
    async handler(req, res) {
      if ((req.method ?? "GET").toUpperCase() !== "POST") {
        res.setHeader("Allow", "POST");
        sendJson(res, 405, rpcError(null, -32600, "Method Not Allowed"));
        return true;
      }
      try {
        const response = await executeCodexMcpRequest(await readJson(req), options.getTools(), options.serverVersion);
        sendJson(res, response.status, response.body);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const status = message === "Payload too large" ? 413 : 400;
        sendJson(res, status, rpcError(null, -32700, message));
      }
      return true;
    },
  });
}
