import type { ProductivityRuntime } from "./runtime";
import type { ProductivityTool } from "./tools";
import type { SupervisionScheduleSlotId, SupervisionScheduleSlotInput } from "./types";

type Params = Record<string, unknown>;

export interface CreateSupervisionScheduleToolOptions {
  getRuntime: () => ProductivityRuntime;
  logger?: {
    info?: (message: string, meta?: Record<string, unknown>) => void;
    error?: (message: string, meta?: Record<string, unknown>) => void;
  };
}

function textParam(params: Params, name: string): string | undefined {
  const value = params[name];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function requiredText(params: Params, name: string): string {
  const value = textParam(params, name);
  if (!value) throw new Error(`${name} 不能为空`);
  return value;
}

function numberParam(params: Params, name: string): number | undefined {
  const value = params[name];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function scheduleSlotsParam(params: Params): SupervisionScheduleSlotInput[] | undefined {
  const value = params.slots;
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error("slots 必须是数组");
  return value.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("监督日程时段无效");
    const record = item as Record<string, unknown>;
    const id = record.id;
    const cron = record.cron;
    if (id !== "morning" && id !== "checkin" && id !== "evening" && id !== "companion") throw new Error("监督日程时段无效");
    if (typeof record.enabled !== "boolean") throw new Error("监督日程启用状态无效");
    if (typeof cron !== "string" || !cron.trim()) throw new Error("监督日程 Cron 不能为空");
    return { id, enabled: record.enabled, cron: cron.trim() };
  });
}

export function createSupervisionScheduleTool(
  options: CreateSupervisionScheduleToolOptions,
): ProductivityTool {
  const toolName = "clawmate_supervision_schedule";
  return {
    name: toolName,
    description: "查看、部署、停用、刷新或立即运行心魔每日监督日程。部署由 OpenClaw Gateway 主机执行，必须先确认时间、时区、Agent 和投递路由。",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["action"],
      properties: {
        action: { type: "string", enum: ["get", "apply", "disable", "refresh", "run"] },
        timezone: { type: "string", description: "IANA 时区，例如 Asia/Shanghai" },
        agentId: { type: "string", description: "执行监督日程的 OpenClaw Agent ID" },
        channel: { type: "string", description: "投递渠道，例如 last、feishu、telegram" },
        to: { anyOf: [{ type: "string" }, { type: "null" }], description: "显式投递目标；null 表示清除" },
        account: { anyOf: [{ type: "string" }, { type: "null" }], description: "投递账户 ID；null 表示清除" },
        slots: {
          type: "array",
          maxItems: 4,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "enabled", "cron"],
            properties: {
              id: { type: "string", enum: ["morning", "checkin", "evening", "companion"] },
              enabled: { type: "boolean" },
              cron: { type: "string", description: "5 段 Cron 表达式" },
            },
          },
        },
        slot: { type: "string", enum: ["morning", "checkin", "evening", "companion"] },
        expectedRevision: { type: "integer", minimum: 0 },
        confirmed: { type: "boolean", description: "用户已明确确认部署、停用或立即运行时传 true" },
      },
    },
    async execute(_toolCallId, params) {
      try {
        const schedules = options.getRuntime().supervisionSchedules;
        const action = requiredText(params, "action");
        let payload: unknown;
        if (action === "get") payload = { schedule: await schedules.getState() };
        else if (action === "refresh") payload = { schedule: await schedules.refresh() };
        else if (action === "apply") {
          payload = {
            schedule: await schedules.apply({
              timezone: textParam(params, "timezone"),
              agentId: textParam(params, "agentId"),
              channel: textParam(params, "channel"),
              to: params.to === null ? null : textParam(params, "to"),
              account: params.account === null ? null : textParam(params, "account"),
              slots: scheduleSlotsParam(params),
              expectedRevision: numberParam(params, "expectedRevision"),
              confirmed: params.confirmed === true,
            }),
          };
        } else if (action === "disable") {
          payload = {
            schedule: await schedules.disable(
              params.confirmed === true,
              numberParam(params, "expectedRevision"),
            ),
          };
        } else if (action === "run") {
          payload = {
            schedule: await schedules.run(
              requiredText(params, "slot") as SupervisionScheduleSlotId,
              params.confirmed === true,
            ),
          };
        } else {
          throw new Error(`不支持的监督日程操作: ${action}`);
        }
        options.logger?.info?.("心魔生产力工具执行成功", { tool: toolName });
        return { content: [{ type: "text", text: JSON.stringify({ ok: true, ...(payload as object) }) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        options.logger?.error?.("心魔生产力工具执行失败", { tool: toolName, message });
        return { content: [{ type: "text", text: JSON.stringify({ ok: false, error: message }) }] };
      }
    },
  };
}
