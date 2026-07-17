import { ClawMateError } from "../errors";
import { asRecord, asRecords, runJsonCommand } from "./cli";
import type { JsonCommandRunner } from "./cli";
import type { OkrProvider } from "./ports";
import type { CreateKeyResultInput, CreateObjectiveInput, KeyResult, Objective } from "./types";

export interface FeishuOkrProviderOptions {
  command?: string;
  identity?: "user" | "bot";
  timeoutMs?: number;
  userId?: string;
  cycleId?: string;
  okrWebBaseUrl?: string;
  okrWebUserId?: string;
  includeProgress?: boolean;
  runner?: JsonCommandRunner;
  now?: () => Date;
}

export interface FeishuOkrWebLinkOptions {
  baseUrl?: string;
  userId?: string;
}

const FEISHU_OKR_CAPABILITIES = {
  create: true,
  update: true,
  delete: false,
  subtasks: false,
  assignees: false,
  reminders: false,
  customFields: false,
  comments: true,
} as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function parseTimestamp(value: unknown, fallback = new Date(0).toISOString()): string {
  if (typeof value !== "string" && typeof value !== "number") return fallback;
  const source = String(value).trim();
  if (!source) return fallback;
  const millis = /^\d+$/.test(source) ? Number(source) : Date.parse(source);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : fallback;
}

function revisionFrom(value: unknown): number {
  const timestamp = Date.parse(parseTimestamp(value));
  return Number.isFinite(timestamp) ? Math.max(1, Math.floor(timestamp / 1000)) : 1;
}

function isFeishuOkrClientUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.hostname === "applink.feishu.cn" && url.pathname.startsWith("/client/okr");
  } catch {
    return false;
  }
}

function rawWebUrl(raw: Record<string, unknown>): string | undefined {
  for (const key of ["url", "app_link", "appLink", "web_url", "webUrl"]) {
    const value = raw[key];
    if (typeof value === "string" && value.startsWith("https://") && !isFeishuOkrClientUrl(value)) return value;
  }
  return undefined;
}

function feishuWebOrigin(value?: string): string {
  const fallback = "https://www.feishu.cn";
  if (!value) return fallback;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const allowed = ["feishu.cn", "larksuite.com", "larkoffice.com"]
      .some((domain) => host === domain || host.endsWith(`.${domain}`));
    return url.protocol === "https:" && allowed ? url.origin : fallback;
  } catch {
    return fallback;
  }
}

function rawOwnerUserId(raw: Record<string, unknown>): string | undefined {
  const owner = asRecord(raw.owner);
  const value = owner.user_id ?? owner.userId;
  const userId = typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
  return /^\d+$/.test(userId) ? userId : undefined;
}

function okrWebUrl(
  raw: Record<string, unknown>,
  objectiveId: string,
  options: FeishuOkrWebLinkOptions = {},
): string | undefined {
  const explicitUrl = rawWebUrl(raw);
  if (explicitUrl) return explicitUrl;
  const userId = options.userId?.trim() || rawOwnerUserId(raw);
  if (!userId || !objectiveId) return undefined;
  const url = new URL(`/okr/user/${encodeURIComponent(userId)}/`, feishuWebOrigin(options.baseUrl));
  url.searchParams.set("from", "app_center_landing");
  url.searchParams.set("okrId", objectiveId);
  url.searchParams.set("params", "2");
  return url.toString();
}

function parseContentBlock(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      return asRecord(JSON.parse(value));
    } catch {
      return {};
    }
  }
  return asRecord(value);
}

function contentText(value: unknown): string {
  const content = parseContentBlock(value);
  const pieces: string[] = [];
  for (const block of asRecords(content.blocks)) {
    const paragraph = asRecord(block.paragraph);
    for (const element of asRecords(paragraph.elements)) {
      const textRun = asRecord(element.text_run);
      if (typeof textRun.text === "string" && textRun.text.trim()) pieces.push(textRun.text.trim());
      const docsLink = asRecord(element.docs_link);
      if (typeof docsLink.title === "string" && docsLink.title.trim()) pieces.push(docsLink.title.trim());
    }
  }
  return pieces.join("\n");
}

function textContentBlock(text: string): Record<string, unknown> {
  return {
    blocks: [{
      block_element_type: "paragraph",
      paragraph: {
        elements: [{ paragraph_element_type: "textRun", text_run: { text } }],
      },
    }],
  };
}

function objectiveRecord(payload: unknown): Record<string, unknown> {
  const root = asRecord(payload);
  const data = asRecord(root.data);
  return asRecord(root.objective ?? data.objective ?? root);
}

function keyResultRecord(payload: unknown): Record<string, unknown> {
  const root = asRecord(payload);
  const data = asRecord(root.data);
  return asRecord(root.key_result ?? data.key_result ?? root);
}

export function mapFeishuObjective(raw: Record<string, unknown>, webLinkOptions: FeishuOkrWebLinkOptions = {}): Objective {
  const createdAt = parseTimestamp(raw.create_time);
  const updatedAt = parseTimestamp(raw.update_time, createdAt);
  const score = typeof raw.score === "number" ? raw.score : 0;
  const id = String(raw.id ?? raw.objective_id ?? "");
  return {
    id,
    revision: revisionFrom(raw.update_time ?? raw.create_time),
    createdAt,
    updatedAt,
    cycleId: typeof raw.cycle_id === "string" ? raw.cycle_id : undefined,
    title: contentText(raw.content),
    description: contentText(raw.notes) || undefined,
    status: score >= 1 ? "completed" : "active",
    weight: typeof raw.weight === "number" ? clamp(raw.weight * 100, 0, 100) : 1,
    providerRef: { provider: "feishu", externalId: id, externalUrl: okrWebUrl(raw, id, webLinkOptions) },
  };
}

export function mapFeishuKeyResult(
  raw: Record<string, unknown>,
  progressOverride?: number,
  webLinkOptions: FeishuOkrWebLinkOptions = {},
): KeyResult {
  const createdAt = parseTimestamp(raw.create_time);
  const updatedAt = parseTimestamp(raw.update_time, createdAt);
  const progress = progressOverride ?? (typeof raw.score === "number" ? clamp(raw.score * 100, 0, 100) : 0);
  const id = String(raw.id ?? raw.key_result_id ?? "");
  return {
    id,
    revision: revisionFrom(raw.update_time ?? raw.create_time),
    createdAt,
    updatedAt,
    objectiveId: String(raw.objective_id ?? ""),
    title: contentText(raw.content),
    status: progress >= 100 ? "completed" : "active",
    weight: typeof raw.weight === "number" ? clamp(raw.weight * 100, 0, 100) : 1,
    progress,
    dueAt: raw.deadline ? parseTimestamp(raw.deadline) : undefined,
    providerRef: {
      provider: "feishu",
      externalId: id,
      externalUrl: okrWebUrl(raw, String(raw.objective_id ?? ""), webLinkOptions),
    },
  };
}

function cycleItems(payload: unknown): Record<string, unknown>[] {
  const root = asRecord(payload);
  const data = asRecord(root.data);
  return asRecords(root.cycles ?? data.cycles ?? root.items ?? data.items);
}

function detailObjectives(payload: unknown): Record<string, unknown>[] {
  const root = asRecord(payload);
  const data = asRecord(root.data);
  return asRecords(root.objectives ?? data.objectives);
}

function listItems(payload: unknown): Record<string, unknown>[] {
  const root = asRecord(payload);
  const data = asRecord(root.data);
  return asRecords(root.items ?? data.items ?? root.key_results ?? data.key_results);
}

export class FeishuOkrProvider implements OkrProvider {
  readonly name = "feishu";
  readonly capabilities = FEISHU_OKR_CAPABILITIES;
  private readonly command: string;
  private readonly identity: "user" | "bot";
  private readonly timeoutMs: number;
  private readonly configuredUserId?: string;
  private readonly configuredCycleId?: string;
  private readonly okrWebBaseUrl?: string;
  private readonly okrWebUserId?: string;
  private readonly includeProgress: boolean;
  private readonly runner: JsonCommandRunner;
  private readonly now: () => Date;
  private resolvedUserId?: string;
  private resolvedCycleId?: string;

  constructor(options: FeishuOkrProviderOptions = {}) {
    this.command = options.command ?? "lark-cli";
    this.identity = options.identity ?? "user";
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.configuredUserId = options.userId;
    this.configuredCycleId = options.cycleId;
    this.okrWebBaseUrl = options.okrWebBaseUrl;
    this.okrWebUserId = options.okrWebUserId ?? (/^\d+$/.test(options.userId ?? "") ? options.userId : undefined);
    this.includeProgress = options.includeProgress !== false;
    this.runner = options.runner ?? runJsonCommand;
    this.now = options.now ?? (() => new Date());
  }

  private run(args: string[]): Promise<unknown> {
    const readOperation = args[0] === "auth"
      || args.includes("+cycle-list")
      || args.includes("+cycle-detail")
      || args.includes("+progress-list")
      || args.includes("list")
      || args.includes("get");
    return this.runner(this.command, args, {
      timeoutMs: this.timeoutMs,
      retries: readOperation ? 2 : 0,
      env: {
        LARKSUITE_CLI_NO_UPDATE_NOTIFIER: "1",
        LARKSUITE_CLI_NO_SKILLS_NOTIFIER: "1",
      },
    });
  }

  private webLinkOptions(): FeishuOkrWebLinkOptions {
    return { baseUrl: this.okrWebBaseUrl, userId: this.okrWebUserId };
  }

  private async userId(): Promise<string> {
    if (this.configuredUserId) return this.configuredUserId;
    if (this.resolvedUserId) return this.resolvedUserId;
    if (this.identity !== "user") {
      throw new ClawMateError("使用 bot 身份访问飞书 OKR 时必须配置 productivity.providers.feishu.userId", {
        code: "XINMO_FEISHU_USER_ID_REQUIRED",
      });
    }
    const status = asRecord(await this.run(["auth", "status", "--json", "--verify"]));
    const identities = asRecord(status.identities);
    const user = asRecord(identities.user);
    const openId = typeof user.openId === "string" ? user.openId : typeof user.open_id === "string" ? user.open_id : undefined;
    if (!openId) {
      throw new ClawMateError("无法从 lark-cli 登录状态获取当前用户 open_id", {
        code: "XINMO_FEISHU_USER_ID_REQUIRED",
      });
    }
    this.resolvedUserId = openId;
    return openId;
  }

  private async cycleId(explicitCycleId?: string): Promise<string> {
    if (explicitCycleId) return explicitCycleId;
    if (this.configuredCycleId) return this.configuredCycleId;
    if (this.resolvedCycleId) return this.resolvedCycleId;
    const payload = await this.run([
      "okr", "+cycle-list", "--user-id", await this.userId(), "--as", this.identity, "--json",
    ]);
    const cycles = cycleItems(payload);
    const nowMs = this.now().getTime();
    const candidates = cycles
      .filter((cycle) => {
        const start = Date.parse(parseTimestamp(cycle.start_time));
        const end = Date.parse(parseTimestamp(cycle.end_time));
        const status = String(cycle.cycle_status ?? "default");
        return start <= nowMs && end >= nowMs && (status === "default" || status === "normal" || status === "0" || status === "1");
      })
      .sort((a, b) => Date.parse(parseTimestamp(b.start_time)) - Date.parse(parseTimestamp(a.start_time)));
    const selected = candidates[0] ?? cycles
      .filter((cycle) => cycle.cycle_status !== "hidden" && cycle.cycle_status !== 3)
      .sort((a, b) => Date.parse(parseTimestamp(b.start_time)) - Date.parse(parseTimestamp(a.start_time)))[0];
    const id = selected && (typeof selected.id === "string" || typeof selected.id === "number") ? String(selected.id) : "";
    if (!id) throw new ClawMateError("没有找到可用的飞书 OKR 周期", { code: "XINMO_FEISHU_OKR_CYCLE_NOT_FOUND" });
    this.resolvedCycleId = id;
    return id;
  }

  private async cycleDetail(cycleId?: string): Promise<Record<string, unknown>[]> {
    const payload = await this.run([
      "okr", "+cycle-detail", "--cycle-id", await this.cycleId(cycleId), "--as", this.identity, "--json",
    ]);
    return detailObjectives(payload);
  }

  private async latestProgress(keyResultId: string): Promise<number | undefined> {
    if (!this.includeProgress) return undefined;
    try {
      const payload = await this.run([
        "okr", "+progress-list", "--target-id", keyResultId,
        "--target-type", "key_result", "--as", this.identity, "--json",
      ]);
      const root = asRecord(payload);
      const data = asRecord(root.data);
      const records = asRecords(root.progress ?? root.progress_list ?? data.progress ?? data.progress_list);
      const latest = records.sort((a, b) => Date.parse(parseTimestamp(b.modify_time)) - Date.parse(parseTimestamp(a.modify_time)))[0];
      const rate = asRecord(latest?.progress_rate);
      return typeof rate.percent === "number" ? clamp(rate.percent, 0, 100) : undefined;
    } catch {
      return undefined;
    }
  }

  async listObjectives(cycleId?: string): Promise<Objective[]> {
    return (await this.cycleDetail(cycleId))
      .map((raw) => mapFeishuObjective(raw, this.webLinkOptions()))
      .filter((objective) => objective.id);
  }

  async listKeyResults(objectiveId?: string): Promise<KeyResult[]> {
    let rawKeyResults: Record<string, unknown>[];
    if (objectiveId) {
      const payload = await this.run([
        "okr", "objective.key_results", "list", "--as", this.identity,
        "--params", JSON.stringify({ objective_id: objectiveId, page_size: 100, user_id_type: "open_id" }),
        "--format", "json",
      ]);
      rawKeyResults = listItems(payload);
    } else {
      rawKeyResults = (await this.cycleDetail()).flatMap((objective) => asRecords(objective.key_results));
    }

    return Promise.all(rawKeyResults.map(async (raw) => {
      const id = String(raw.id ?? raw.key_result_id ?? "");
      return mapFeishuKeyResult(raw, id ? await this.latestProgress(id) : undefined, this.webLinkOptions());
    }));
  }

  async createObjective(input: CreateObjectiveInput): Promise<Objective> {
    const title = input.title.trim();
    if (!title) throw new ClawMateError("目标标题不能为空", { code: "XINMO_OBJECTIVE_TITLE_REQUIRED" });
    const data: Record<string, unknown> = {
      content: textContentBlock(title),
      weight: clamp(input.weight ?? 1, 0, 100) / 100,
    };
    if (input.description) data.notes = textContentBlock(input.description);
    const payload = asRecord(await this.run([
      "okr", "cycle.objectives", "create", "--as", this.identity,
      "--params", JSON.stringify({ cycle_id: await this.cycleId(input.cycleId), user_id_type: "open_id" }),
      "--data", JSON.stringify(data), "--format", "json",
    ]));
    const dataEnvelope = asRecord(payload.data);
    const id = String(payload.objective_id ?? dataEnvelope.objective_id ?? "");
    if (!id) throw new ClawMateError("飞书未返回新目标 ID", { code: "XINMO_FEISHU_INVALID_RESPONSE" });
    const fetched = objectiveRecord(await this.run([
      "okr", "objectives", "get", "--as", this.identity,
      "--params", JSON.stringify({ objective_id: id, user_id_type: "open_id" }), "--format", "json",
    ]));
    return mapFeishuObjective(fetched, this.webLinkOptions());
  }

  async createKeyResult(input: CreateKeyResultInput): Promise<KeyResult> {
    const title = input.title.trim();
    if (!title) throw new ClawMateError("关键结果标题不能为空", { code: "XINMO_KEY_RESULT_TITLE_REQUIRED" });
    const data: Record<string, unknown> = {
      content: textContentBlock(title),
      score: clamp(input.progress ?? 0, 0, 100) / 100,
    };
    if (input.dueAt) {
      const deadline = Date.parse(input.dueAt);
      if (!Number.isFinite(deadline)) throw new ClawMateError("关键结果截止时间无效", { code: "XINMO_FEISHU_INVALID_DUE" });
      data.deadline = String(deadline);
    }
    const payload = asRecord(await this.run([
      "okr", "objective.key_results", "create", "--as", this.identity,
      "--params", JSON.stringify({ objective_id: input.objectiveId, user_id_type: "open_id" }),
      "--data", JSON.stringify(data), "--format", "json",
    ]));
    const dataEnvelope = asRecord(payload.data);
    const id = String(payload.key_result_id ?? dataEnvelope.key_result_id ?? "");
    if (!id) throw new ClawMateError("飞书未返回新关键结果 ID", { code: "XINMO_FEISHU_INVALID_RESPONSE" });
    const fetched = keyResultRecord(await this.run([
      "okr", "key_results", "get", "--as", this.identity,
      "--params", JSON.stringify({ key_result_id: id, user_id_type: "open_id" }), "--format", "json",
    ]));
    return mapFeishuKeyResult(fetched, input.progress, this.webLinkOptions());
  }

  async updateKeyResultProgress(id: string, progress: number, expectedRevision?: number): Promise<KeyResult> {
    const currentRaw = keyResultRecord(await this.run([
      "okr", "key_results", "get", "--as", this.identity,
      "--params", JSON.stringify({ key_result_id: id, user_id_type: "open_id" }), "--format", "json",
    ]));
    const current = mapFeishuKeyResult(currentRaw, undefined, this.webLinkOptions());
    if (expectedRevision !== undefined && current.revision !== expectedRevision) {
      throw new ClawMateError("飞书关键结果已更新，请刷新后重试", {
        code: "XINMO_REVISION_CONFLICT",
        details: { expectedRevision, actualRevision: current.revision },
      });
    }
    const normalized = clamp(progress, 0, 100);
    await this.run([
      "okr", "+progress-create",
      "--content", JSON.stringify(textContentBlock(`心魔更新进度至 ${normalized}%`)),
      "--target-id", id, "--target-type", "key_result",
      "--progress-percent", String(normalized),
      "--progress-status", normalized >= 100 ? "done" : "normal",
      "--source-title", "心魔 Xinmo", "--as", this.identity, "--json",
    ]);
    const refreshed = mapFeishuKeyResult(currentRaw, normalized, this.webLinkOptions());
    return { ...refreshed, revision: current.revision + 1, updatedAt: this.now().toISOString() };
  }

  async deleteObjective(): Promise<void> {
    throw new ClawMateError("飞书目标删除需要独立高风险确认，当前 Provider 不执行删除", {
      code: "XINMO_PROVIDER_OPERATION_UNSUPPORTED",
    });
  }

  async deleteKeyResult(): Promise<void> {
    throw new ClawMateError("飞书关键结果删除需要独立高风险确认，当前 Provider 不执行删除", {
      code: "XINMO_PROVIDER_OPERATION_UNSUPPORTED",
    });
  }
}
