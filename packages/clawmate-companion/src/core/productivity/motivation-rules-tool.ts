import { MOTIVATION_RULES_JSON_SCHEMA } from "./motivation-rules";
import type { ProductivityRuntime } from "./runtime";
import type { ProductivityTool } from "./tools";

interface MotivationRulesToolOptions {
  getRuntime: () => ProductivityRuntime;
  logger?: {
    info?: (message: string, meta?: Record<string, unknown>) => void;
    error?: (message: string, meta?: Record<string, unknown>) => void;
  };
}

type Params = Record<string, unknown>;

function textParam(params: Params, name: string): string | undefined {
  const value = params[name];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function requiredText(params: Params, name: string): string {
  const value = textParam(params, name);
  if (!value) throw new Error(`${name} 不能为空`);
  return value;
}

function requiredVersion(params: Params): number {
  const value = params.version;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) throw new Error("version 必须是正整数");
  return value;
}

function result(value: unknown) {
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

export function createMotivationRulesTool(options: MotivationRulesToolOptions): ProductivityTool {
  return {
    name: "clawmate_motivation_rules",
    description: "管理工作区动力玩法规则：查询当前版本、列出版本、保存 AI 规则提议，并在用户明确确认后激活提议或切换旧版本。AI 只能提议，结算由代码按已激活版本执行。",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["action"],
      properties: {
        action: {
          type: "string",
          enum: ["get_active", "list_versions", "propose", "activate_proposal", "activate_version"],
        },
        rulesetId: { type: "string", description: "规则集 ID，例如 gentle-companion" },
        version: { type: "integer", minimum: 1 },
        proposalId: { type: "string" },
        name: { type: "string", minLength: 1, maxLength: 80 },
        description: { type: "string", maxLength: 500 },
        rules: MOTIVATION_RULES_JSON_SCHEMA,
        confirmed: { type: "boolean", description: "仅当用户明确同意激活或切换版本时传 true" },
      },
    },
    async execute(_toolCallId, params) {
      try {
        const runtime = options.getRuntime();
        const action = requiredText(params, "action");
        if (action === "get_active") {
          return result({ ok: true, active: await runtime.motivationRules.getActive() });
        }
        if (action === "list_versions") {
          const versions = await runtime.motivationRules.listVersions();
          return result({
            ok: true,
            versions: versions.map(({ rules, ...version }) => version),
            active: await runtime.motivationRules.getActive(),
          });
        }
        if (action === "propose") {
          if (!("rules" in params)) throw new Error("rules 不能为空");
          const payload = await runtime.motivationRules.propose({
            rulesetId: requiredText(params, "rulesetId"),
            name: requiredText(params, "name"),
            description: textParam(params, "description"),
            rules: params.rules,
          });
          options.logger?.info?.("动力玩法规则提议已保存", {
            workspaceId: runtime.workspaceId,
            proposalId: payload.proposal.proposalId,
          });
          return result({ ok: true, ...payload, requiresConfirmation: true });
        }
        if (action === "activate_proposal") {
          const payload = await runtime.motivationRules.activateProposal(
            requiredText(params, "proposalId"),
            params.confirmed === true,
          );
          return result({ ok: true, ...payload });
        }
        if (action === "activate_version") {
          const payload = await runtime.motivationRules.activateVersion({
            rulesetId: requiredText(params, "rulesetId"),
            version: requiredVersion(params),
          }, params.confirmed === true);
          return result({ ok: true, ...payload });
        }
        throw new Error(`不支持的动力玩法操作: ${action}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        options.logger?.error?.("动力玩法规则工具执行失败", { message });
        return result({ ok: false, error: message });
      }
    },
  };
}
