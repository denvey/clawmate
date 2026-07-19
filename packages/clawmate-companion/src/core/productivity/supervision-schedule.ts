import { ClawMateError } from "../errors";
import { asRecord, asRecords, runJsonCommand, type JsonCommandRunner } from "./cli";
import { JsonCollectionStore } from "./store";
import {
  assertSupervisionAgentId,
  assertSupervisionCron,
  assertSupervisionRouteValue,
  assertSupervisionTimezone,
  DEFAULT_SUPERVISION_AGENT_ID,
  DEFAULT_SUPERVISION_CHANNEL,
  DEFAULT_SUPERVISION_TIMEZONE,
  SUPERVISION_SLOT_DEFINITIONS,
  supervisionSlotDefinition,
  type SupervisionSlotDefinition,
} from "./supervision-schedule-config";
import type {
  ApplySupervisionScheduleInput,
  SupervisionScheduleJobStatus,
  SupervisionScheduleSlot,
  SupervisionScheduleSlotId,
  SupervisionScheduleSlotInput,
  SupervisionScheduleState,
  SupervisionSchedulerState,
} from "./types";

const UNPERSISTED_TIMESTAMP = new Date(0).toISOString();

interface CronJob {
  id: string;
  name?: string;
  enabled?: boolean;
  agentId?: string;
  status?: string;
  state?: Record<string, unknown>;
}

interface RemoteCronState {
  jobs: CronJob[];
  scheduler: SupervisionSchedulerState;
}

export interface SupervisionScheduleServiceOptions {
  agentId?: string;
  rootDir?: string;
  command?: string;
  timeoutMs?: number;
  runner?: JsonCommandRunner;
  now?: () => Date;
}

function optionalText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function isoFromMilliseconds(value: unknown): string | undefined {
  const milliseconds = finiteNumber(value);
  if (milliseconds === undefined) return undefined;
  const date = new Date(milliseconds);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}


function defaultSlots(): SupervisionScheduleSlot[] {
  return SUPERVISION_SLOT_DEFINITIONS.map((definition) => ({
    id: definition.id,
    enabled: definition.defaultEnabled,
    cron: definition.cron,
    status: "not_deployed",
  }));
}


function normalizeJobStatus(value: unknown, enabled: boolean): SupervisionScheduleJobStatus {
  if (!enabled) return "disabled";
  if (
    value === "running" || value === "ok" || value === "error" || value === "skipped" ||
    value === "idle" || value === "disabled"
  ) {
    return value;
  }
  return "unknown";
}

function cronJob(value: unknown): CronJob | undefined {
  const record = asRecord(value);
  const id = optionalText(record.id);
  if (!id) return undefined;
  return {
    id,
    name: optionalText(record.name),
    enabled: record.enabled === true,
    agentId: optionalText(record.agentId),
    status: optionalText(record.status),
    state: asRecord(record.state),
  };
}

function normalizeStoredState(
  value: SupervisionScheduleState | undefined,
  fallbackAgentId: string,
): SupervisionScheduleState {
  if (!value || value.id !== "supervision-schedule") {
    return {
      id: "supervision-schedule",
      revision: 0,
      createdAt: UNPERSISTED_TIMESTAMP,
      updatedAt: UNPERSISTED_TIMESTAMP,
      timezone: DEFAULT_SUPERVISION_TIMEZONE,
      agentId: fallbackAgentId,
      delivery: { channel: DEFAULT_SUPERVISION_CHANNEL },
      slots: defaultSlots(),
      scheduler: { available: false },
    };
  }
  const storedSlots = new Map(value.slots?.map((slot) => [slot.id, slot]) ?? []);
  return {
    ...value,
    timezone: optionalText(value.timezone) ?? DEFAULT_SUPERVISION_TIMEZONE,
    agentId: optionalText(value.agentId) ?? fallbackAgentId,
    delivery: {
      channel: optionalText(value.delivery?.channel) ?? DEFAULT_SUPERVISION_CHANNEL,
      to: optionalText(value.delivery?.to),
      account: optionalText(value.delivery?.account),
    },
    slots: SUPERVISION_SLOT_DEFINITIONS.map((definition) => {
      const stored = storedSlots.get(definition.id);
      return {
        id: definition.id,
        // Stores written before a slot existed must not silently enable it.
        enabled: stored ? stored.enabled !== false : definition.defaultEnabled,
        cron: optionalText(stored?.cron) ?? definition.cron,
        jobId: optionalText(stored?.jobId),
        status: stored?.status ?? "not_deployed",
        nextRunAt: optionalText(stored?.nextRunAt),
        lastRunAt: optionalText(stored?.lastRunAt),
        lastError: optionalText(stored?.lastError),
      };
    }),
    scheduler: value.scheduler && typeof value.scheduler === "object"
      ? value.scheduler
      : { available: false },
  };
}

function validatedSlotInputs(
  current: SupervisionScheduleSlot[],
  inputs: SupervisionScheduleSlotInput[] | undefined,
): SupervisionScheduleSlot[] {
  if (!inputs) return current.map((slot) => ({ ...slot }));
  const seen = new Set<SupervisionScheduleSlotId>();
  const updates = new Map<SupervisionScheduleSlotId, SupervisionScheduleSlotInput>();
  for (const input of inputs) {
    supervisionSlotDefinition(input.id);
    if (seen.has(input.id)) {
      throw new ClawMateError("监督日程时段不能重复", { code: "XINMO_SCHEDULE_INVALID_SLOT" });
    }
    const cron = input.cron.trim();
    assertSupervisionCron(cron);
    seen.add(input.id);
    updates.set(input.id, { ...input, cron });
  }
  return current.map((slot) => {
    const update = updates.get(slot.id);
    return update ? { ...slot, enabled: update.enabled, cron: update.cron } : { ...slot };
  });
}

function stateWithInput(
  current: SupervisionScheduleState,
  input: ApplySupervisionScheduleInput,
): SupervisionScheduleState {
  const timezone = optionalText(input.timezone) ?? current.timezone;
  const agentId = optionalText(input.agentId) ?? current.agentId;
  const channel = optionalText(input.channel) ?? current.delivery.channel;
  const to = input.to === null ? undefined : optionalText(input.to) ?? current.delivery.to;
  const account = input.account === null ? undefined : optionalText(input.account) ?? current.delivery.account;
  assertSupervisionTimezone(timezone);
  assertSupervisionAgentId(agentId);
  assertSupervisionRouteValue(channel, "投递渠道", 64);
  if (to) assertSupervisionRouteValue(to, "投递目标", 256);
  if (account) assertSupervisionRouteValue(account, "投递账户", 128);
  const slots = validatedSlotInputs(current.slots, input.slots);
  for (const slot of slots) assertSupervisionCron(slot.cron);
  return {
    ...current,
    timezone,
    agentId,
    delivery: { channel, to, account },
    slots,
    lastError: undefined,
  };
}

function findJob(state: SupervisionScheduleState, slot: SupervisionScheduleSlot, jobs: CronJob[]): CronJob | undefined {
  const known = slot.jobId ? jobs.find((job) => job.id === slot.jobId) : undefined;
  if (known) return known;
  const definition = supervisionSlotDefinition(slot.id);
  return jobs.find((job) => job.name === definition.name && job.agentId === state.agentId);
}

function reconcileRemote(state: SupervisionScheduleState, remote: RemoteCronState): SupervisionScheduleState {
  return {
    ...state,
    scheduler: remote.scheduler,
    slots: state.slots.map((slot) => {
      const job = findJob(state, slot, remote.jobs);
      if (!job) {
        return {
          ...slot,
          jobId: undefined,
          status: slot.jobId ? "missing" : "not_deployed",
          nextRunAt: undefined,
          lastRunAt: undefined,
        };
      }
      const jobState = job.state ?? {};
      const lastError = optionalText(jobState.lastError) ?? optionalText(jobState.lastDiagnosticSummary);
      return {
        ...slot,
        jobId: job.id,
        status: normalizeJobStatus(job.status, job.enabled === true),
        nextRunAt: isoFromMilliseconds(jobState.nextRunAtMs),
        lastRunAt: isoFromMilliseconds(jobState.lastRunAtMs),
        lastError: lastError || undefined,
      };
    }),
  };
}

function schedulerState(value: unknown): SupervisionSchedulerState {
  const record = asRecord(value);
  return {
    available: true,
    enabled: typeof record.enabled === "boolean" ? record.enabled : undefined,
    nextWakeAt: isoFromMilliseconds(record.nextWakeAtMs),
    storePath: optionalText(record.sqlitePath) ?? optionalText(record.storePath),
  };
}

export class SupervisionScheduleService {
  private readonly store: JsonCollectionStore<SupervisionScheduleState>;
  private readonly fallbackAgentId: string;
  private readonly command: string;
  private readonly timeoutMs: number;
  private readonly runner: JsonCommandRunner;
  private readonly now: () => Date;
  private operationQueue: Promise<void> = Promise.resolve();

  constructor(options: SupervisionScheduleServiceOptions = {}) {
    this.fallbackAgentId = options.agentId?.trim() || DEFAULT_SUPERVISION_AGENT_ID;
    this.store = new JsonCollectionStore<SupervisionScheduleState>({
      agentId: options.agentId,
      rootDir: options.rootDir,
      fileName: "supervision-schedule.json",
    });
    this.command = options.command?.trim() || process.env.OPENCLAW_BIN?.trim() || "openclaw";
    this.timeoutMs = Math.max(5_000, options.timeoutMs ?? 30_000);
    this.runner = options.runner ?? runJsonCommand;
    this.now = options.now ?? (() => new Date());
  }

  async getState(): Promise<SupervisionScheduleState> {
    return normalizeStoredState((await this.store.list())[0], this.fallbackAgentId);
  }

  async apply(input: ApplySupervisionScheduleInput): Promise<SupervisionScheduleState> {
    return this.serialize(() => this.applyInternal(input));
  }

  async disable(confirmed: boolean, expectedRevision?: number): Promise<SupervisionScheduleState> {
    return this.serialize(async () => {
      const current = await this.getState();
      return this.applyInternal({
        confirmed,
        expectedRevision,
        slots: current.slots.map((slot) => ({ id: slot.id, enabled: false, cron: slot.cron })),
      });
    });
  }

  async refresh(): Promise<SupervisionScheduleState> {
    return this.serialize(async () => {
      const current = await this.getState();
      const remote = await this.readRemote();
      const timestamp = this.now().toISOString();
      return this.persist({
        ...reconcileRemote(current, remote),
        lastRefreshedAt: timestamp,
        lastError: undefined,
      }, current.revision);
    });
  }

  async run(slotId: SupervisionScheduleSlotId, confirmed: boolean): Promise<SupervisionScheduleState> {
    if (!confirmed) {
      throw new ClawMateError("立即运行监督日程前需要用户明确确认", {
        code: "XINMO_SCHEDULE_CONFIRMATION_REQUIRED",
      });
    }
    supervisionSlotDefinition(slotId);
    return this.serialize(async () => {
      const current = reconcileRemote(await this.getState(), await this.readRemote());
      const slot = current.slots.find((candidate) => candidate.id === slotId);
      if (!slot?.jobId || !slot.enabled) {
        throw new ClawMateError("该监督日程尚未部署或已停用", {
          code: "XINMO_SCHEDULE_NOT_DEPLOYED",
          details: { slot: slotId },
        });
      }
      await this.runner(this.command, ["cron", "run", slot.jobId], { timeoutMs: this.timeoutMs });
      const timestamp = this.now().toISOString();
      return this.persist({
        ...reconcileRemote(current, await this.readRemote()),
        lastRefreshedAt: timestamp,
        lastError: undefined,
      }, current.revision);
    });
  }

  /**
   * Run an isolated, test-only Agent turn through OpenClaw. The Agent records
   * its message through the private presence test gate, and the desktop RPC
   * returns that record directly. This intentionally does not depend on a
   * deployed cron job or an external delivery channel, and it never mutates
   * the schedule revision.
   */
  async runCompanionTest(prompt: string, sessionKey: string): Promise<void> {
    const message = prompt.trim();
    if (!message) {
      throw new ClawMateError("随机问候测试提示不能为空", { code: "INVALID_REQUEST" });
    }
    // The test belongs to the authenticated Desktop/Gateway Agent, not to the
    // independently configurable reminder-delivery identity stored in state.
    const expectedSessionPrefix = `agent:${this.fallbackAgentId}:clawmate-companion-test:`;
    if (!sessionKey.startsWith(expectedSessionPrefix) || sessionKey.length > 300) {
      throw new ClawMateError("随机问候测试会话无效", { code: "INVALID_REQUEST" });
    }
    const args = [
      "agent",
      "--agent", this.fallbackAgentId,
      "--session-key", sessionKey,
      "--message", message,
      "--timeout", "75",
      "--json",
    ];
    await this.runner(this.command, args, {
      timeoutMs: Math.max(this.timeoutMs, 90_000),
    });
  }

  /**
   * Rewrite one deployed slot's cron in place (used by the daily random
   * re-roll of the companion slot). No-op when the slot is not deployed.
   */
  async setSlotCron(slotId: SupervisionScheduleSlotId, cron: string): Promise<SupervisionScheduleState> {
    const definition = supervisionSlotDefinition(slotId);
    assertSupervisionCron(cron);
    return this.serialize(async () => {
      const current = reconcileRemote(await this.getState(), await this.readRemote());
      const slot = current.slots.find((candidate) => candidate.id === slotId);
      if (!slot?.jobId || !slot.enabled) {
        return current;
      }
      const desired: SupervisionScheduleState = {
        ...current,
        slots: current.slots.map((candidate) =>
          candidate.id === slotId ? { ...candidate, cron } : candidate),
      };
      const updated = desired.slots.find((candidate) => candidate.id === slotId)!;
      await this.runner(
        this.command,
        this.editArgs(slot.jobId, definition, desired, updated),
        { timeoutMs: this.timeoutMs },
      );
      const timestamp = this.now().toISOString();
      return this.persist({
        ...reconcileRemote(desired, await this.readRemote()),
        lastRefreshedAt: timestamp,
        lastError: undefined,
      }, current.revision);
    });
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.operationQueue.then(operation, operation);
    this.operationQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  private async applyInternal(input: ApplySupervisionScheduleInput): Promise<SupervisionScheduleState> {
    if (!input.confirmed) {
      throw new ClawMateError("部署监督日程前需要用户明确确认时间、时区、Agent 和投递路由", {
        code: "XINMO_SCHEDULE_CONFIRMATION_REQUIRED",
      });
    }
    const current = await this.getState();
    if (input.expectedRevision !== undefined && input.expectedRevision !== current.revision) {
      throw new ClawMateError("监督日程已更新，请刷新后重试", {
        code: "XINMO_REVISION_CONFLICT",
        details: { expectedRevision: input.expectedRevision, actualRevision: current.revision },
      });
    }
    let desired = stateWithInput(current, input);
    const remote = await this.readRemote();
    desired = reconcileRemote(desired, remote);
    let activeSlot: SupervisionScheduleSlotId | undefined;
    try {
      for (const slot of desired.slots) {
        activeSlot = slot.id;
        const existing = findJob(desired, slot, remote.jobs);
        if (!slot.enabled) {
          if (existing) {
            await this.runner(this.command, ["cron", "remove", existing.id, "--json"], {
              timeoutMs: this.timeoutMs,
            });
          }
          slot.jobId = undefined;
          slot.status = "not_deployed";
          slot.nextRunAt = undefined;
          slot.lastRunAt = undefined;
          slot.lastError = undefined;
          continue;
        }

        const definition = supervisionSlotDefinition(slot.id);
        const args = existing
          ? this.editArgs(existing.id, definition, desired, slot)
          : this.addArgs(definition, desired, slot);
        const output = await this.runner(this.command, args, { timeoutMs: this.timeoutMs });
        const outputJob = cronJob(output);
        slot.jobId = outputJob?.id ?? existing?.id ?? slot.jobId;
        slot.lastError = undefined;
      }
      const timestamp = this.now().toISOString();
      return this.persist({
        ...reconcileRemote(desired, await this.readRemote()),
        lastAppliedAt: timestamp,
        lastRefreshedAt: timestamp,
        lastError: undefined,
      }, current.revision);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (activeSlot) {
        const slot = desired.slots.find((candidate) => candidate.id === activeSlot);
        if (slot) {
          slot.status = "error";
          slot.lastError = message;
        }
      }
      try {
        desired = reconcileRemote(desired, await this.readRemote());
      } catch {
        // Preserve the best known local and partially deployed state.
      }
      await this.persist({ ...desired, lastError: message }, current.revision);
      throw error;
    }
  }

  private addArgs(
    definition: SupervisionSlotDefinition,
    state: SupervisionScheduleState,
    slot: SupervisionScheduleSlot,
  ): string[] {
    const args = [
      "cron", "add",
      "--name", definition.name,
      "--description", definition.description,
      "--cron", slot.cron,
      "--tz", state.timezone,
      "--message", definition.prompt,
      "--agent", state.agentId,
      "--session", "isolated",
      "--announce",
      "--channel", state.delivery.channel,
      "--exact",
      "--json",
    ];
    if (state.delivery.to) args.push("--to", state.delivery.to);
    if (state.delivery.account) args.push("--account", state.delivery.account);
    return args;
  }

  private editArgs(
    jobId: string,
    definition: SupervisionSlotDefinition,
    state: SupervisionScheduleState,
    slot: SupervisionScheduleSlot,
  ): string[] {
    const args = [
      "cron", "edit", jobId,
      "--name", definition.name,
      "--description", definition.description,
      "--cron", slot.cron,
      "--tz", state.timezone,
      "--message", definition.prompt,
      "--agent", state.agentId,
      "--session", "isolated",
      "--announce",
      "--channel", state.delivery.channel,
      "--exact",
      "--enable",
    ];
    if (state.delivery.to) args.push("--to", state.delivery.to);
    else args.push("--clear-to");
    if (state.delivery.account) args.push("--account", state.delivery.account);
    else args.push("--clear-account");
    return args;
  }

  private async readRemote(): Promise<RemoteCronState> {
    const options = { timeoutMs: this.timeoutMs, retries: 1, retryDelayMs: 300 };
    const [listOutput, statusOutput] = await Promise.all([
      this.runner(this.command, ["cron", "list", "--all", "--json"], options),
      this.runner(this.command, ["cron", "status", "--json"], options),
    ]);
    const list = asRecord(listOutput);
    const jobs = asRecords(list.jobs).map(cronJob).filter((job): job is CronJob => Boolean(job));
    return { jobs, scheduler: schedulerState(statusOutput) };
  }

  private async persist(
    state: SupervisionScheduleState,
    expectedRevision: number,
  ): Promise<SupervisionScheduleState> {
    const timestamp = this.now().toISOString();
    return this.store.transaction((items) => {
      const current = normalizeStoredState(items[0], this.fallbackAgentId);
      if (current.revision !== expectedRevision) {
        throw new ClawMateError("监督日程已更新，请刷新后重试", {
          code: "XINMO_REVISION_CONFLICT",
          details: { expectedRevision, actualRevision: current.revision },
        });
      }
      const next: SupervisionScheduleState = {
        ...state,
        id: "supervision-schedule",
        revision: current.revision + 1,
        createdAt: current.revision === 0 ? timestamp : current.createdAt,
        updatedAt: timestamp,
      };
      return { items: [next], result: next };
    });
  }
}
