import assert from "node:assert/strict";
import test from "node:test";
import { executeCodexMcpRequest, XINMO_CODEX_MCP_INSTRUCTIONS } from "./codex-mcp";
import type { ProductivityTool } from "./tools";

function tool(name: string): ProductivityTool {
  return {
    name,
    description: `${name} description`,
    parameters: { type: "object", additionalProperties: false },
    async execute(_toolCallId, params) {
      return { content: [{ type: "text", text: JSON.stringify({ ok: true, params }) }] };
    },
  };
}

test("Codex MCP negotiates Streamable HTTP initialization and exposes only workflow tools", async () => {
  const tools = [tool("clawmate_task"), tool("clawmate_execution_context"), tool("clawmate_memory")];
  const initialized = await executeCodexMcpRequest({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", clientInfo: { name: "codex", version: "1" } },
  }, tools, "0.3.3");
  assert.equal(initialized.status, 200);
  const initializeResult = initialized.body?.result as Record<string, any>;
  assert.equal(initializeResult.protocolVersion, "2025-06-18");
  assert.equal(initializeResult.serverInfo.name, "xinmo");
  assert.match(initializeResult.instructions, /submit_for_acceptance/);
  assert.match(XINMO_CODEX_MCP_INSTRUCTIONS, /侧边聊天和子 Agent 不得覆盖/);

  const notification = await executeCodexMcpRequest({
    jsonrpc: "2.0",
    method: "notifications/roots/list_changed",
  }, tools);
  assert.deepEqual(notification, { status: 202 });

  const listed = await executeCodexMcpRequest({ jsonrpc: "2.0", id: 2, method: "tools/list" }, tools);
  const names = ((listed.body?.result as Record<string, any>).tools as Array<{ name: string }>).map((item) => item.name);
  assert.deepEqual(names, ["clawmate_task", "clawmate_execution_context"]);

  const called = await executeCodexMcpRequest({
    jsonrpc: "2.0",
    id: "call-1",
    method: "tools/call",
    params: { name: "clawmate_task", arguments: { action: "list" } },
  }, tools);
  const callResult = called.body?.result as Record<string, any>;
  assert.deepEqual(JSON.parse(callResult.content[0].text), { ok: true, params: { action: "list" } });

  const hidden = await executeCodexMcpRequest({
    jsonrpc: "2.0",
    id: "call-2",
    method: "tools/call",
    params: { name: "clawmate_memory", arguments: {} },
  }, tools);
  assert.equal((hidden.body?.error as Record<string, unknown>).code, -32602);
});
