import { ClawMateError } from "../errors";
import type { SupervisionScheduleSlotId } from "./types";

export const DEFAULT_SUPERVISION_TIMEZONE = "Asia/Shanghai";
export const DEFAULT_SUPERVISION_AGENT_ID = "main";
export const DEFAULT_SUPERVISION_CHANNEL = "last";

export interface SupervisionSlotDefinition {
  id: SupervisionScheduleSlotId;
  cron: string;
  name: string;
  description: string;
  prompt: string;
  /** Slots added after first release must default to disabled for existing stores. */
  defaultEnabled: boolean;
}

export const SUPERVISION_SLOT_DEFINITIONS: readonly SupervisionSlotDefinition[] = [
  {
    id: "morning",
    cron: "30 8 * * *",
    name: "心魔早间计划",
    description: "Managed by Xinmo: morning accountability",
    defaultEnabled: true,
    prompt:
      "先调用 clawmate_execution_context 和 clawmate_daily_candidates，为当前 workspace 生成最多 5 个今日候选，其中新行动最多 2 个；优先已有未完成任务，新行动在用户确认前不得创建。再调用 clawmate_daily_review，mode=morning。通过当前配置的飞书投递一次简短提醒，概括候选理由，并附上 xinmo://today/recommendations；不要自行加入今日计划。",
  },
  {
    id: "checkin",
    cron: "0 14 * * *",
    name: "心魔午后检查",
    description: "Managed by Xinmo: progress check-in",
    defaultEnabled: true,
    prompt:
      "调用 clawmate_daily_review，mode=checkin。若进度落后或存在逾期，只问一个具体监督问题；否则简短确认进展。不要发送空洞提醒。",
  },
  {
    id: "evening",
    cron: "30 21 * * *",
    name: "心魔晚间复盘",
    description: "Managed by Xinmo: evening review",
    defaultEnabled: true,
    prompt:
      "调用 clawmate_daily_review，mode=evening。发送完成率、记录时间和未完成事项，并询问哪些任务移到明天。不要自行修改明日计划。",
  },
  {
    id: "companion",
    cron: "3 15 * * *",
    name: "心魔陪伴问候",
    description: "Managed by Xinmo: companion presence",
    defaultEnabled: false,
    prompt:
      "先调用 clawmate_companion，action=presence_gate。若 allowed=false，直接结束，不发送任何消息。若 allowed=true：这是一次朋友式的闲聊问候，不是监督。结合注入的世界状态与角色今日心情，选择一种开场（说说自己此刻的心情 / 分享一个来自注入上下文的感官观察 / 问一个轻松的开放问题），写一条不超过两句话的消息；最多提及一个真实数据点（如连击或今天一个具体进展），不谈完成率、逾期或计划。若 gate 返回 breakContext（刚结束一轮专注），先自然提到刚完成的那轮专注并邀请对方好好休息。发送前必须调用 clawmate_companion，action=presence_message，source 按是否有 breakContext 取 break 或 random，content 填完整正文；随后发送完全相同的正文。可选附一张表情包。",
  },
] as const;

export function supervisionSlotDefinition(id: SupervisionScheduleSlotId): SupervisionSlotDefinition {
  const definition = SUPERVISION_SLOT_DEFINITIONS.find((candidate) => candidate.id === id);
  if (!definition) {
    throw new ClawMateError("监督日程时段无效", { code: "XINMO_SCHEDULE_INVALID_SLOT" });
  }
  return definition;
}

export function assertSupervisionTimezone(value: string): void {
  if (value.length > 100) {
    throw new ClawMateError("监督日程时区无效", { code: "XINMO_SCHEDULE_INVALID_TIMEZONE" });
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date());
  } catch {
    throw new ClawMateError("监督日程时区必须是有效的 IANA 时区", {
      code: "XINMO_SCHEDULE_INVALID_TIMEZONE",
      details: { timezone: value },
    });
  }
}

export function assertSupervisionAgentId(value: string): void {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(value)) {
    throw new ClawMateError("监督日程 Agent ID 无效", {
      code: "XINMO_SCHEDULE_INVALID_AGENT",
    });
  }
}

export function assertSupervisionRouteValue(value: string, label: string, maximumLength: number): void {
  if (!value || value.length > maximumLength || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new ClawMateError(`监督日程${label}无效`, {
      code: "XINMO_SCHEDULE_INVALID_DELIVERY",
    });
  }
}

function assertCronNumber(raw: string, minimum: number, maximum: number): void {
  if (!/^\d+$/.test(raw)) throw new Error("not a number");
  const value = Number(raw);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error("out of range");
  }
}

function assertCronField(field: string, minimum: number, maximum: number): void {
  if (!field || !/^[0-9*/,\-]+$/.test(field)) throw new Error("unsupported cron field");
  for (const segment of field.split(",")) {
    const stepParts = segment.split("/");
    if (stepParts.length > 2 || !stepParts[0]) throw new Error("invalid cron step");
    if (stepParts[1] !== undefined) assertCronNumber(stepParts[1], 1, maximum - minimum + 1);
    const base = stepParts[0];
    if (base === "*") continue;
    const range = base.split("-");
    if (range.length === 1) {
      assertCronNumber(range[0], minimum, maximum);
      continue;
    }
    if (range.length !== 2) throw new Error("invalid cron range");
    assertCronNumber(range[0], minimum, maximum);
    assertCronNumber(range[1], minimum, maximum);
    if (Number(range[0]) > Number(range[1])) throw new Error("reversed cron range");
  }
}

export function assertSupervisionCron(value: string): void {
  const fields = value.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new ClawMateError("监督日程 Cron 必须使用 5 段表达式", {
      code: "XINMO_SCHEDULE_INVALID_CRON",
      details: { cron: value },
    });
  }
  try {
    assertCronField(fields[0], 0, 59);
    assertCronField(fields[1], 0, 23);
    assertCronField(fields[2], 1, 31);
    assertCronField(fields[3], 1, 12);
    assertCronField(fields[4], 0, 7);
  } catch {
    throw new ClawMateError("监督日程 Cron 表达式无效", {
      code: "XINMO_SCHEDULE_INVALID_CRON",
      details: { cron: value },
    });
  }
}
