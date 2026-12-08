#!/usr/bin/env node
"use strict";

// Hooks enqueue runtime events and explicit session confirmations; business tasks use MCP.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

const PROVIDERS = ["codex", "claude-code"];
const events = {
  codex: ["SessionStart", "UserPromptSubmit", "PreToolUse", "PermissionRequest", "PostToolUse", "Stop", "Interrupt", "SessionEnd"],
  "claude-code": ["SessionStart", "UserPromptSubmit", "PreToolUse", "PermissionRequest", "PostToolUse", "PostToolUseFailure", "Notification", "Elicitation", "ElicitationResult", "Stop", "StopFailure", "SessionEnd"],
};
function dataDir() {
  if (process.env.XINMO_APP_DATA_DIR) return path.resolve(process.env.XINMO_APP_DATA_DIR);
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "ai.xinmo.desktop");
  if (process.platform === "win32") return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "ai.xinmo.desktop");
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "ai.xinmo.desktop");
}
function safeText(value, limit = 500) {
  if (typeof value !== "string") return undefined;
  return value.replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\b(?:sk-[a-zA-Z0-9_-]{8,}|Bearer\s+\S+|(?:token|password|api[_-]?key)\s*[:=]\s*\S+)/gi, "[redacted]")
    .slice(0, limit).trim() || undefined;
}
function atomicJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${crypto.randomUUID()}.tmp`;
  const fd = fs.openSync(temp, "wx", 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(value)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(temp, file);
}
function readJson(file, fallback) {
  let raw;
  try { raw = fs.readFileSync(file, "utf8"); } catch (error) { if (error.code === "ENOENT") return fallback; throw new Error("Cannot read hook configuration or cursor"); }
  try { return JSON.parse(raw); } catch { throw new Error("Invalid JSON in hook configuration or cursor"); }
}
function normalize(provider, event, payload, previous, observedAt) {
  const sessionId = payload.session_id;
  if (!PROVIDERS.includes(provider) || (!events[provider].includes(event) && event !== "SessionConfirmed")
    || typeof sessionId !== "string" || !/^[a-zA-Z0-9._-]{1,200}$/.test(sessionId)) throw new Error("Invalid hook identity");
  if (payload.agent_id || payload.subagent_id) return undefined;
  if (event === "SessionConfirmed" && (payload.confirmed !== true || !previous?.turn || previous.pendingRequests?.length)) {
    throw new Error("Confirm only an observed main session after explicit user confirmation and pending requests are resolved");
  }
  // Delayed notifications have no attributable request/turn; immediate request hooks own waiting state.
  if (event === "Notification") return undefined;
  const sequence = (previous?.sequence || 0) + 1;
  let turn = previous?.turn || 0;
  let turns = { ...(previous?.turns || {}) };
  const payloadTurn = event === "SessionConfirmed" ? previous.currentTurnId : payload.turn_id;
  const explicitTurn = typeof payloadTurn === "string" && /^[a-zA-Z0-9._-]{1,200}$/.test(payloadTurn) ? payloadTurn : undefined;
  if (event === "UserPromptSubmit") {
    if (!explicitTurn || !turns[explicitTurn]) turn++;
    if (explicitTurn) turns[explicitTurn] = turn;
  } else if (!turn && !["SessionStart", "SessionEnd"].includes(event)) {
    turn = 1;
    if (explicitTurn) turns[explicitTurn] = turn;
  }
  if (explicitTurn && turns[explicitTurn] === undefined && !previous?.currentTurnId && ["PreToolUse", "PermissionRequest", "PostToolUse"].includes(event)) turns[explicitTurn] = turn;
  const eventTurn = explicitTurn ? turns[explicitTurn] : turn;
  // An unknown Codex turn cannot safely close the latest known turn.
  const uncorrelated = explicitTurn && eventTurn === undefined;
  const tool = safeText(payload.tool_name, 100);
  const input = payload.tool_input && typeof payload.tool_input === "object" ? payload.tool_input : {};
  const asking = tool === "AskUserQuestion" || tool === "request_user_input";
  const requestFamily = ["Elicitation", "ElicitationResult"].includes(event) ? "elicitation" : "tool";
  const requestId = (requestFamily === "elicitation" ? [payload.elicitation_id] : [payload.tool_use_id, payload.tool_call_id, payload.request_id])
    .find(value => typeof value === "string" && /^[a-zA-Z0-9._:-]{1,200}$/.test(value));
  let pending = event === "UserPromptSubmit" ? [] : [...(previous?.pendingRequests || [])];
  let state, detail, questions, plan;
  switch (event) {
    case "SessionStart": state = "unknown"; detail = "会话已连接，等待执行状态"; break;
    case "UserPromptSubmit": state = "running"; detail = "AI 正在处理本轮请求"; break;
    case "PermissionRequest": state = "waiting_approval"; detail = safeText(payload.reason) || `等待批准${tool ? `：${tool}` : ""}`; break;
    case "Elicitation": state = "waiting_input"; detail = "外部工具等待你的回答"; break;
    case "PreToolUse":
      state = asking ? "waiting_input" : "running";
      if (asking) {
        questions = (Array.isArray(input.questions) ? input.questions : []).slice(0, 3)
          .map(q => safeText(q.question || q.prompt, 500)).filter(Boolean);
        detail = questions?.join("；") || "等待你的回答";
      } else detail = tool ? `正在使用 ${tool}` : "AI 正在执行";
      break;
    case "PostToolUse":
    case "ElicitationResult": state = "running"; detail = "已继续执行"; break;
    case "PostToolUseFailure": state = "running"; detail = "工具调用失败，等待 AI 后续处理"; break;
    case "Stop": {
      const backgroundCount = Array.isArray(payload.background_tasks) ? payload.background_tasks.length : 0;
      const cronCount = Array.isArray(payload.session_crons) ? payload.session_crons.length : 0;
      state = backgroundCount ? "running" : cronCount ? "unknown" : "idle";
      detail = backgroundCount ? `本轮结束，后台仍有 ${backgroundCount} 个活动任务`
        : cronCount ? `本轮结束，另有 ${cronCount} 个会话定时任务等待唤醒；当前执行状态未确认`
          : "本轮结束；交付状态以任务验收流程为准";
      break;
    }
    case "Interrupt": state = "interrupted"; detail = "本轮已中断"; break;
    case "StopFailure": state = "failed"; detail = "本轮执行失败，请回原会话检查"; break;
    case "SessionEnd": state = "unknown"; detail = "会话已关闭；任务交付状态未改变"; break;
    case "SessionConfirmed": state = "idle"; detail = "用户已确认本轮结果"; break;
  }
  if (tool === "update_plan" && event === "PreToolUse" && Array.isArray(input.plan)) {
    plan = input.plan.slice(0, 20).map(item => ({ step: safeText(item.step, 250), status: safeText(item.status, 30) }))
      .filter(item => item.step && ["pending", "in_progress", "completed"].includes(item.status));
  }
  if (tool === "TodoWrite" && event === "PreToolUse" && Array.isArray(input.todos)) {
    plan = input.todos.slice(0, 20).map(item => ({ step: safeText(item.content, 250), status: safeText(item.status, 30) }))
      .filter(item => item.step && ["pending", "in_progress", "completed"].includes(item.status));
  }
  const sameTurn = !uncorrelated && eventTurn === turn;
  const terminal = ["Stop", "StopFailure", "Interrupt", "SessionEnd"].includes(event);
  if (sameTurn) {
    if (terminal) pending = [];
    else if (["waiting_input", "waiting_approval"].includes(state)) {
      if (requestId) pending = pending.filter(item => item.id !== requestId || item.family !== requestFamily);
      pending.push({ id: requestId, family: requestFamily, turn, state, detail, questions });
      pending = pending.slice(-20);
    } else if (requestId && ["PostToolUse", "PostToolUseFailure", "ElicitationResult"].includes(event)) {
      pending = pending.filter(item => item.id !== requestId || item.family !== requestFamily);
    }
    if (pending.length) {
      state = pending.some(item => item.state === "waiting_approval") ? "waiting_approval" : "waiting_input";
      detail = pending.slice(0, 3).map(item => item.detail).filter(Boolean).join("；");
      questions = pending.flatMap(item => item.questions || []).slice(0, 3);
    }
  }
  const result = {
    version: 1, eventId: crypto.randomUUID(), provider, sessionId, sequence,
    observedAt, event, turn: eventTurn ?? 0, turnId: explicitTurn || `local-${turn}`,
    state: uncorrelated ? "unknown" : state,
    detail: uncorrelated ? "收到无法关联轮次的事件，状态未确认" : detail,
    ...(questions?.length ? { questions } : {}), ...(plan ? { plan } : {}),
    ...(typeof payload.cwd === "string" && path.isAbsolute(payload.cwd) ? { cwd: payload.cwd.slice(0, 4096) } : {}),
    ...(pending.length ? { requestIds: pending.map(item => item.id).filter(Boolean) } : {}),
    correlation: explicitTurn ? "turn" : "session-order",
    ...(event === "SessionConfirmed" ? { confirmation: { at: observedAt, turnId: explicitTurn || `local-${turn}` } } : {}),
  };
  return { result, cursor: { sequence, turn, currentTurnId: event === "UserPromptSubmit" ? explicitTurn : previous?.currentTurnId || (sameTurn ? explicitTurn : undefined), pendingRequests: pending, turns: Object.fromEntries(Object.entries(turns).slice(-50)) } };
}
function record(provider, event, payload, root = dataDir()) {
  const sessionId = payload.session_id;
  if (typeof sessionId !== "string") throw new Error("Missing session_id");
  const key = crypto.createHash("sha256").update(`${provider}:${sessionId}`).digest("hex");
  const cursorFile = path.join(root, "ai-events", "cursors", `${key}.json`);
  const lock = `${cursorFile}.lock`;
  fs.mkdirSync(path.dirname(cursorFile), { recursive: true, mode: 0o700 });
  const deadline = Date.now() + 2000;
  while (true) {
    try { fs.mkdirSync(lock); break; }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 30000) fs.rmdirSync(lock); } catch {}
      if (Date.now() >= deadline) throw new Error("Hook queue is busy");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
  try {
    const normalized = normalize(provider, event, payload, readJson(cursorFile, undefined), new Date().toISOString());
    if (!normalized) return;
    // Publish the cursor first: a crash can leave a sequence gap, never a duplicate order.
    atomicJson(cursorFile, normalized.cursor);
    atomicJson(path.join(root, "ai-events", "inbox", `${key}-${String(normalized.result.sequence).padStart(16, "0")}-${normalized.result.eventId}.json`), normalized.result);
  } finally { fs.rmdirSync(lock); }
  if (event === "SessionStart" && !payload.agent_id) {
    const confirmCommand = `${shellQuote(process.execPath)} ${shellQuote(path.join(root, "ai-events", "xinmo-ai-hooks.cjs"))} confirm ${provider} ${shellQuote(sessionId)} --confirmed ${shellQuote(root)}`;
    const context = `心魔 AI 主会话来源=${provider}，session_id=${sessionId}。若用户指定心魔 taskId，调用 clawmate_task(action=bind_ai,id=taskId,provider=${provider},sessionId=${sessionId}) 绑定原任务；不要猜测 ID 或重复建任务。规划使用 get/update/set_ready；执行使用 start_execution，真实交付后附证据 submit_for_acceptance。Stop 只代表本轮结束。人工确认后才能 accept。对于未关联业务任务的普通主会话，只有用户明确确认本轮结果完成后，才执行 ${confirmCommand} 将会话确认同步到心魔；不要凭 Stop、测试通过或沉默推断用户确认。关联业务任务继续使用任务验收，不得用此命令替代。`;
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } }));
  }
}
function shellQuote(value) {
  if (process.platform === "win32") return `"${value.replace(/"/g, '\\"')}"`;
  return `'${value.replace(/'/g, "'\\''")}'`;
}
function install(provider, root = dataDir()) {
  if (!PROVIDERS.includes(provider)) throw new Error("Choose codex or claude-code");
  const configDir = provider === "codex" ? process.env.CODEX_HOME || path.join(os.homedir(), ".codex")
    : process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
  const configFile = path.join(configDir, provider === "codex" ? "hooks.json" : "settings.json");
  const config = readJson(configFile, {});
  if (!config || Array.isArray(config) || typeof config !== "object") throw new Error("Hook configuration must be a JSON object");
  if (config.hooks !== undefined && (!config.hooks || typeof config.hooks !== "object" || Array.isArray(config.hooks))) throw new Error("Invalid hooks configuration");
  for (const event of events[provider]) {
    const groups = config.hooks?.[event];
    if (groups === undefined) continue;
    if (!Array.isArray(groups) || groups.some(group => !group || typeof group !== "object" || Array.isArray(group)
      || (group.matcher !== undefined && typeof group.matcher !== "string")
      || !Array.isArray(group.hooks) || group.hooks.some(hook => !hook || typeof hook !== "object" || Array.isArray(hook)
        || typeof hook.type !== "string" || (hook.type === "command" && typeof hook.command !== "string")))) {
      throw new Error(`Invalid hooks.${event}`);
    }
  }
  const helper = path.join(root, "ai-events", "xinmo-ai-hooks.cjs");
  fs.mkdirSync(path.dirname(helper), { recursive: true, mode: 0o700 });
  if (path.resolve(__filename) !== path.resolve(helper)) fs.copyFileSync(__filename, helper);
  fs.chmodSync(helper, 0o700);
  const marker = "xinmo-ai-hooks.cjs' record";
  const hooks = { ...(config.hooks || {}) };
  for (const event of events[provider]) {
    if (hooks[event] !== undefined && !Array.isArray(hooks[event])) throw new Error(`Invalid hooks.${event}`);
    const command = `${shellQuote(process.execPath)} ${shellQuote(helper)} record ${provider} ${event} ${shellQuote(root)}`;
    const existing = hooks[event] || [];
    const owned = hook => typeof hook?.command === "string" && (hook.command.includes(marker) || hook.command.includes('xinmo-ai-hooks.cjs" record'));
    const preserved = existing.map(item => Array.isArray(item?.hooks)
      ? { ...item, hooks: item.hooks.filter(hook => !owned(hook)) } : item)
      .filter(item => !Array.isArray(item?.hooks) || item.hooks.length > 0);
    hooks[event] = preserved.concat([{ hooks: [{ type: "command", command, timeout: 5 }] }]);
  }
  const next = { ...config, hooks };
  if (JSON.stringify(config) === JSON.stringify(next)) return { provider, configFile, helper, changed: false };
  fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  if (fs.existsSync(configFile)) fs.copyFileSync(configFile, `${configFile}.xinmo-${Date.now()}-${crypto.randomUUID()}.bak`, fs.constants.COPYFILE_EXCL);
  atomicJson(configFile, next);
  return { provider, configFile, helper, changed: true };
}
module.exports = { dataDir, normalize, record, install };
if (require.main === module) {
  try {
    const [action, provider, event, root] = process.argv.slice(2);
    if (action === "install") process.stdout.write(JSON.stringify(install(provider, event || dataDir())));
    else if (action === "record") {
      const raw = fs.readFileSync(0, "utf8");
      if (Buffer.byteLength(raw) > 1024 * 1024) throw new Error("Hook payload too large");
      let payload;
      try { payload = JSON.parse(raw); } catch { throw new Error("Invalid hook input JSON"); }
      record(provider, event, payload, root || dataDir());
    } else if (action === "confirm") {
      if (root !== "--confirmed") throw new Error("Explicit user confirmation is required (--confirmed)");
      record(provider, "SessionConfirmed", { session_id: event, confirmed: true }, process.argv[6] || dataDir());
      process.stdout.write(JSON.stringify({ queued: true, provider, sessionId: event }));
    } else throw new Error("Usage: xinmo-ai-hooks install <provider> [app-data-dir] | record <provider> <event> [app-data-dir] | confirm <provider> <session-id> --confirmed [app-data-dir]");
  } catch (error) {
    // Keep hook failures non-blocking; no raw payload or secrets in diagnostics.
    process.stderr.write(`Xinmo AI hooks: ${error.message}\n`);
    process.exitCode = process.argv[2] === "record" ? 0 : 1;
  }
}
