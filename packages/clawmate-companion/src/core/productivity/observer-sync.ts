import path from "node:path";
import crypto from "node:crypto";
import { ClawMateError } from "../errors";
import { dateKeyInTimeZone, dayRangeInTimeZone } from "./daily-plan";
import { applyObserverDailyPlanAction, buildObserverDailyState } from "./observer-daily";
import { applyObserverRuntimeAction } from "./observer-runtime-actions";
import { applyObserverExecutionAction, prepareObserverTaskCreate } from "./observer-execution-actions";
import { applyObserverOkrAction } from "./observer-okr-actions";
import type { ProductivityRuntime } from "./runtime";
import { rankTaskRecommendations } from "./recommendation";
import { applyObserverTaskAction, resolveObserverProjectAliases, resolveObserverTaskAliases } from "./observer-task-actions";
import {
  assertObserverActionEvent,
  assertObserverDevice,
  isValidObserverDate,
  observerEventError,
  observerFingerprint,
} from "./observer-validation";
import { JsonCollectionStore } from "./store";
import { taskNeedsClassification } from "./execution-services";
import { buildCompanionSnapshot } from "./companion-snapshot";
import {
  XINMO_OBSERVER_CAPABILITIES,
  XINMO_OBSERVER_PROTOCOL_VERSION,
  type ObserverAction,
  type ObserverActionAck,
  type ObserverActionEvent,
  type ObserverActivityAck,
  type ObserverActivityEvent,
  type ObserverCollectionCoverage,
  type ObserverDeviceInfo,
  type ObserverEventError,
  type ObserverHandshakeResponse,
  type ObserverPushActionsResponse,
  type ObserverStateSnapshot,
  type ObserverTaskAlias,
  type ObserverUploadActivityResponse,
} from "./protocol";
import type { ActivitySummary, Project, Task, TimeEntry } from "./types";

const MAX_PROCESSED_EVENTS = 2_000;
const MAX_BATCH_SIZE = 100;
const OBSERVER_ACTION_QUEUES = new Map<string, Promise<void>>();

async function serializeObserverActions<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = OBSERVER_ACTION_QUEUES.get(key) ?? Promise.resolve();
  const result = previous.then(work, work);
  const next = result.then(() => undefined, () => undefined);
  OBSERVER_ACTION_QUEUES.set(key, next);
  try {
    return await result;
  } finally {
    if (OBSERVER_ACTION_QUEUES.get(key) === next) OBSERVER_ACTION_QUEUES.delete(key);
  }
}

interface ObserverDeviceState {
  info: ObserverDeviceInfo;
  lastSeenAt: string;
  revision: number;
  supervision: {
    enabled: boolean;
    captureIntervalMinutes: number;
    snoozedUntil?: string;
    visionProvider: "app-only" | "remote";
    uploadScreenshots: boolean;
  };
  dismissedTaskIds: string[];
}

interface ProcessedObserverEvent {
  eventId: string;
  kind: "action" | "activity";
  processedAt: string;
  revision: number;
  status: "applied" | "conflict" | "rejected";
  clientTaskId?: string;
  taskId?: string;
  clientProjectId?: string;
  projectId?: string;
  clientTaskRevisionAfter?: number;
  providerTaskRevisionAfter?: number;
  taskAliases?: Array<{
    clientTaskId: string;
    taskId: string;
    clientTaskRevisionAfter: number;
    providerTaskRevisionAfter: number;
  }>;
  error?: ObserverEventError;
}

interface InFlightObserverEvent {
  ownerToken: string;
  leaseUntil: string;
}

interface ObserverSyncRecord {
  id: "observer-sync";
  revision: number;
  fingerprint: string;
  devices: Record<string, ObserverDeviceState>;
  processedEvents: ProcessedObserverEvent[];
  inFlightEvents?: Record<string, InFlightObserverEvent>;
}

export interface ObserverSyncServiceOptions {
  agentId?: string;
  rootDir?: string;
  runtime: ProductivityRuntime;
  now?: () => Date;
  /**
   * 可选的角色露面上下文提供者（Agent 私有：关系阶段、当日心情、最近 selfie）。
   * 由 plugin.ts 注入，因为关系/心情是 Agent-scoped、且需要角色资产；
   * observer-sync 只把它与工作区侧的完成度/游戏化数据合成为 companion 快照。
   */
  companionContext?: () => Promise<CompanionContext | null> | CompanionContext | null;
}

export interface CompanionContext {
  stage: string;
  moodLine: string;
  selfiePath?: string;
  messages?: Array<{ id: string; source: "random" | "break"; text: string; createdAt: string }>;
}

function defaultDeviceState(device: ObserverDeviceInfo, now: string): ObserverDeviceState {
  return {
    info: device,
    lastSeenAt: now,
    revision: 1,
    supervision: {
      enabled: true,
      captureIntervalMinutes: 20,
      visionProvider: "app-only",
      uploadScreenshots: false,
    },
    dismissedTaskIds: [],
  };
}

function defaultState(): ObserverSyncRecord {
  return {
    id: "observer-sync",
    revision: 0,
    fingerprint: "",
    devices: {},
    processedEvents: [],
    inFlightEvents: {},
  };
}

export class ObserverSyncService {
  private readonly runtime: ProductivityRuntime;
  private readonly agentId: string;
  private readonly now: () => Date;
  private readonly stateStore: JsonCollectionStore<ObserverSyncRecord>;
  private readonly activityStore: JsonCollectionStore<ActivitySummary>;
  private readonly companionContext?: ObserverSyncServiceOptions["companionContext"];

  constructor(options: ObserverSyncServiceOptions) {
    this.runtime = options.runtime;
    this.agentId = options.agentId?.trim() || "default";
    this.now = options.now ?? (() => new Date());
    this.companionContext = options.companionContext;
    const storeOptions = {
      workspaceId: this.runtime.workspaceId,
      legacyAgentId: this.agentId,
      rootDir: options.rootDir ? path.join(options.rootDir, "workspaces") : undefined,
    };
    this.stateStore = new JsonCollectionStore<ObserverSyncRecord>({
      ...storeOptions,
      fileName: "observer-sync.json",
    });
    this.activityStore = new JsonCollectionStore<ActivitySummary>({
      ...storeOptions,
      fileName: "activity-summaries.json",
    });
  }

  assertWorkspaceAccess(workspaceId?: string): void {
    if (workspaceId && workspaceId.trim() !== this.runtime.workspaceId) {
      throw new ClawMateError("当前 Agent 无权访问该执行空间", { code: "XINMO_WORKSPACE_FORBIDDEN" });
    }
  }

  handshake(device: ObserverDeviceInfo): ObserverHandshakeResponse {
    assertObserverDevice(device);
    return {
      protocolVersion: XINMO_OBSERVER_PROTOCOL_VERSION,
      minimumDesktopProtocolVersion: XINMO_OBSERVER_PROTOCOL_VERSION,
      capabilities: XINMO_OBSERVER_CAPABILITIES,
    };
  }

  private async readState(): Promise<ObserverSyncRecord> { return (await this.stateStore.list())[0] ?? defaultState(); }

  private async updateState(
    mutator: (state: ObserverSyncRecord) => ObserverSyncRecord | Promise<ObserverSyncRecord>,
  ): Promise<ObserverSyncRecord> {
    return this.stateStore.transaction(async (items) => {
      const next = await mutator(items[0] ?? defaultState());
      return { items: [next], result: next };
    });
  }

  private async ensureDevice(device: ObserverDeviceInfo): Promise<ObserverDeviceState> {
    assertObserverDevice(device);
    const timestamp = this.now().toISOString();
    const state = await this.updateState((current) => {
      const previous = current.devices[device.deviceId] ?? defaultDeviceState(device, timestamp);
      return {
        ...current,
        devices: {
          ...current.devices,
          [device.deviceId]: {
            ...previous,
            revision: previous.revision ?? 1,
            info: { ...device },
            lastSeenAt: timestamp,
          },
        },
      };
    });
    return state.devices[device.deviceId];
  }

  async getSnapshot(device: ObserverDeviceInfo): Promise<ObserverStateSnapshot> {
    const deviceState = await this.ensureDevice(device);
    const date = dateKeyInTimeZone(this.now(), device.timezone);
    const range = dayRangeInTimeZone(date, device.timezone);
    const [
      objectives,
      keyResults,
      projects,
      tasks,
      dailyCandidates,
      initialClassificationJobs,
      currentTimeEntry,
      dailyPlan,
      timeReport,
      storedActivities,
      supervisionSchedule,
      gamification,
      dataSources,
    ] = await Promise.all([
      this.runtime.okr.listObjectives(),
      this.runtime.okr.listKeyResults(),
      this.runtime.projects.list(),
      this.runtime.tasks.listTasks({ lifecycleStages: ["task", "inbox", "archived"] }),
      this.runtime.dailyCandidates.list(date),
      this.runtime.classificationQueue.list(),
      this.runtime.time.getCurrent(),
      this.runtime.dailyPlans.getPlan(date),
      this.runtime.time.report(range),
      this.activityStore.list(),
      this.runtime.supervisionSchedules.getState(),
      this.runtime.gamification.getSnapshot(),
      this.runtime.dataSources.get(),
    ]);
    const stableObjectives = [...objectives].sort((a, b) => a.id.localeCompare(b.id));
    const stableKeyResults = [...keyResults].sort((a, b) => a.id.localeCompare(b.id));
    const stableProjects = [...projects].sort((a, b) => a.id.localeCompare(b.id));
    const stableWorkItems = [...tasks].sort((a, b) => a.id.localeCompare(b.id));
    const stableTasks = stableWorkItems.filter((task) => (task.lifecycleStage ?? "task") === "task");
    const stableDailyCandidates = [...dailyCandidates].sort((a, b) => a.id.localeCompare(b.id));
    const tasksNeedingQueue = stableTasks.filter(taskNeedsClassification);
    if (tasksNeedingQueue.length > 0) {
      await Promise.all(tasksNeedingQueue.map((task) => this.runtime.classificationQueue.enqueue(task.id)));
    }
    const classificationJobs = (tasksNeedingQueue.length > 0
      ? await this.runtime.classificationQueue.list()
      : initialClassificationJobs).sort((a, b) => a.id.localeCompare(b.id));
    const daily = buildObserverDailyState({
      date,
      range,
      dailyPlan,
      tasks: stableTasks,
      keyResults: stableKeyResults,
      timeReport,
      storedActivities,
    });
    const recommendations = rankTaskRecommendations({
      tasks: stableTasks,
      keyResults: stableKeyResults,
      currentTaskId: currentTimeEntry?.taskId,
      limit: 5,
      now: this.now(),
    }).filter((item) => !deviceState.dismissedTaskIds.includes(item.task.id));
    const supervision = {
      enabled: deviceState.supervision.enabled,
      captureIntervalMinutes: deviceState.supervision.captureIntervalMinutes,
      snoozedUntil: deviceState.supervision.snoozedUntil,
      visionProvider: deviceState.supervision.visionProvider,
      uploadScreenshots: deviceState.supervision.uploadScreenshots,
    };
    // 角色露面快照：合成 Agent 私有上下文（关系/心情/selfie）与工作区完成度/游戏化。
    // 上下文缺失或出错时静默降级为无 companion 字段，桌面照常工作。
    let companion: ObserverStateSnapshot["companion"];
    try {
      const context = this.companionContext ? await this.companionContext() : null;
      if (context) {
        companion = buildCompanionSnapshot({
          stage: context.stage,
          willpowerLevel: gamification.level,
          moodLine: context.moodLine,
          summary: daily.summary,
          selfiePath: context.selfiePath,
          messages: context.messages,
          overdueTasks: daily.overdueTasks,
          tasks: stableTasks,
        });
      }
    } catch {
      companion = undefined;
    }
    const okrCoverage = this.runtime.okr.observerReadCoverage?.();
    const taskCoverage = this.runtime.tasks.observerReadCoverage?.();
    const collectionCoverage = (value?: {
      status: "complete" | "partial" | "unavailable";
      errors?: Array<{ provider: string; code: string; message: string }>;
    }): ObserverCollectionCoverage => ({
      status: value?.status ?? "complete",
      ...(value?.errors?.length ? { providerErrors: value.errors } : {}),
    });
    const coverage = {
      objectives: collectionCoverage(okrCoverage?.objectives),
      keyResults: collectionCoverage(okrCoverage?.keyResults),
      projects: collectionCoverage(),
      tasks: collectionCoverage(taskCoverage?.tasks),
      dailyCandidates: collectionCoverage(),
      classificationJobs: collectionCoverage(),
      recommendations: collectionCoverage(taskCoverage?.tasks),
      currentTimeEntry: collectionCoverage(),
    };
    const stateFingerprint = observerFingerprint({
      objectives: stableObjectives,
      keyResults: stableKeyResults,
      projects: stableProjects,
      tasks: stableWorkItems,
      dailyCandidates: stableDailyCandidates,
      classificationJobs,
      currentTimeEntry,
      dailyPlan,
      activitySummaries: daily.activitySummaries,
      supervisionSchedule,
      gamification,
      dataSources,
    });
    const state = await this.updateState((current) => ({
      ...current,
      revision:
        current.fingerprint === stateFingerprint && current.revision > 0
          ? current.revision
          : current.revision + 1,
      fingerprint: stateFingerprint,
    }));
    return {
      protocolVersion: device.protocolVersion,
      agentId: this.agentId,
      workspaceId: this.runtime.workspaceId,
      planningAgentId: this.runtime.planningAgentId,
      workspaceRevision: state.revision,
      deviceRevision: deviceState.revision ?? 1,
      effectiveDate: date,
      revision: state.revision,
      generatedAt: this.now().toISOString(),
      coverage,
      objectives: stableObjectives,
      keyResults: stableKeyResults,
      projects: stableProjects,
      tasks: stableWorkItems,
      dailyCandidates: stableDailyCandidates,
      classificationJobs,
      recommendations,
      currentTimeEntry,
      dailyPlan,
      dailySummary: daily.summary,
      activitySummaries: daily.activitySummaries,
      supervisionSchedule,
      gamification,
      companion,
      dataSources,
      supervision,
    };
  }

  private async findProcessed(eventId: string): Promise<ProcessedObserverEvent | undefined> {
    return (await this.readState()).processedEvents.find((item) => item.eventId === eventId);
  }

  private async recordProcessed(event: ProcessedObserverEvent): Promise<void> {
    await this.updateState((current) => {
      if (current.processedEvents.some((item) => item.eventId === event.eventId)) {
        return current;
      }
      return {
        ...current,
        processedEvents: [...current.processedEvents, event].slice(-MAX_PROCESSED_EVENTS),
      };
    });
  }

  private async claimActionEvent(
    eventId: string,
    ownerToken: string,
  ): Promise<{ status: "claimed" | "busy"; processed?: ProcessedObserverEvent }> {
    return this.stateStore.transaction<{ status: "claimed" | "busy"; processed?: ProcessedObserverEvent }>((items) => {
      const current = items[0] ?? defaultState();
      const processed = current.processedEvents.find((item) => item.eventId === eventId);
      if (processed) return { items: [current], result: { status: "busy" as const, processed } };
      const now = this.now();
      const existing = current.inFlightEvents?.[eventId];
      if (existing && Date.parse(existing.leaseUntil) > now.getTime()) {
        return { items: [current], result: { status: "busy" as const } };
      }
      const inFlightEvents = {
        ...(current.inFlightEvents ?? {}),
        [eventId]: {
          ownerToken,
          leaseUntil: new Date(now.getTime() + 5 * 60_000).toISOString(),
        },
      };
      return { items: [{ ...current, inFlightEvents }], result: { status: "claimed" as const } };
    });
  }

  private async finalizeActionEvent(event: ProcessedObserverEvent, ownerToken: string): Promise<void> {
    await this.stateStore.transaction((items) => {
      const current = items[0] ?? defaultState();
      if (current.processedEvents.some((item) => item.eventId === event.eventId)) {
        return { items: [current], result: undefined };
      }
      const claim = current.inFlightEvents?.[event.eventId];
      if (!claim || claim.ownerToken !== ownerToken) {
        throw new ClawMateError("Observer event claim was lost before finalization", {
          code: "XINMO_OBSERVER_EVENT_CLAIM_LOST",
          transient: true,
        });
      }
      const inFlightEvents = { ...(current.inFlightEvents ?? {}) };
      delete inFlightEvents[event.eventId];
      return {
        items: [{
          ...current,
          inFlightEvents,
          processedEvents: [...current.processedEvents, event].slice(-MAX_PROCESSED_EVENTS),
        }],
        result: undefined,
      };
    });
  }

  private async releaseActionEvent(eventId: string, ownerToken: string): Promise<void> {
    await this.updateState((current) => {
      if (current.inFlightEvents?.[eventId]?.ownerToken !== ownerToken) return current;
      const inFlightEvents = { ...(current.inFlightEvents ?? {}) };
      delete inFlightEvents[eventId];
      return { ...current, inFlightEvents };
    });
  }

  private async updateDevice(
    deviceId: string,
    updater: (device: ObserverDeviceState) => ObserverDeviceState,
  ): Promise<void> {
    await this.updateState((current) => {
      const device = current.devices[deviceId];
      if (!device) {
        throw new ClawMateError("Observer device is not registered", {
          code: "XINMO_OBSERVER_INVALID_DEVICE",
        });
      }
      return {
        ...current,
        devices: {
          ...current.devices,
          [deviceId]: {
            ...updater(device),
            revision: (device.revision ?? 1) + 1,
          },
        },
      };
    });
  }

  private async applyAction(deviceId: string, action: ObserverAction, eventId: string, eventCreatedAt?: string): Promise<{
    clientTaskId?: string;
    clientProjectId?: string;
    task?: Task;
    project?: Project;
    timeEntry?: TimeEntry | null;
    taskAliases?: ObserverTaskAlias[];
  }> {
    const preparedAction = action.type === "task.create" ? await prepareObserverTaskCreate(this.runtime, action) : action;
    if (preparedAction.type === "task.create" && preparedAction.addToDate && !isValidObserverDate(preparedAction.addToDate)) {
      throw new ClawMateError("今日计划日期无效", { code: "XINMO_OBSERVER_INVALID_DATE" });
    }
    const taskResult = await applyObserverTaskAction(this.runtime.tasks, preparedAction, {
      actor: `observer:${deviceId}`,
      eventId,
      acceptedAt: eventCreatedAt && Number.isFinite(Date.parse(eventCreatedAt))
        ? new Date(eventCreatedAt).toISOString()
        : undefined,
    });
    if (taskResult) {
      if (preparedAction.type === "task.create" && preparedAction.addToDate && taskResult.task) {
        const plan = await this.runtime.dailyPlans.getPlan(preparedAction.addToDate);
        if (!plan?.taskIds.includes(taskResult.task.id)) {
          await this.runtime.dailyPlans.setPlan({
            date: preparedAction.addToDate,
            taskIds: [...new Set([...(plan?.taskIds ?? []), taskResult.task.id])],
            note: plan?.note,
            expectedRevision: plan?.revision ?? 0,
          });
        }
      }
      if ((preparedAction.type === "task.create" || preparedAction.type === "task.update")
        && (taskResult.task?.lifecycleStage ?? "task") === "task"
        && taskResult.task.classification.status === "unclassified") {
        await this.runtime.classificationQueue.enqueue(taskResult.task.id);
      }
      return taskResult;
    }
    const executionResult = await applyObserverExecutionAction(this.runtime, preparedAction);
    if (executionResult) return executionResult;
    if (await applyObserverOkrAction(this.runtime, preparedAction)) return {};
    if (await applyObserverDailyPlanAction(this.runtime, preparedAction)) return {};
    const runtimeResult = await applyObserverRuntimeAction(this.runtime, preparedAction);
    if (runtimeResult) return runtimeResult;
    switch (preparedAction.type) {
      case "supervision.update":
        await this.updateDevice(deviceId, (device) => ({
          ...device,
          supervision: {
            ...device.supervision,
            enabled: preparedAction.enabled,
            captureIntervalMinutes: Math.min(180, Math.max(1, Math.round(preparedAction.captureIntervalMinutes))),
          },
        }));
        return {};
      case "supervision.snooze":
        if (!isValidObserverDate(preparedAction.until)) {
          throw new ClawMateError("监督暂停时间无效", { code: "XINMO_OBSERVER_INVALID_DATE" });
        }
        await this.updateDevice(deviceId, (device) => ({
          ...device,
          supervision: { ...device.supervision, snoozedUntil: preparedAction.until },
        }));
        return {};
      case "recommendation.dismiss":
        await this.updateDevice(deviceId, (device) => ({
          ...device,
          dismissedTaskIds: [...new Set([...device.dismissedTaskIds, preparedAction.taskId])].slice(-500),
        }));
        return {};
      default:
        throw new ClawMateError("Observer action is not supported", {
          code: "XINMO_OBSERVER_UNSUPPORTED_ACTION",
        });
    }
  }

  async pushActions(
    device: ObserverDeviceInfo,
    events: ObserverActionEvent[],
  ): Promise<ObserverPushActionsResponse> {
    return serializeObserverActions(this.runtime.workspaceId, () => this.pushActionsSerial(device, events));
  }

  private async pushActionsSerial(
    device: ObserverDeviceInfo,
    events: ObserverActionEvent[],
  ): Promise<ObserverPushActionsResponse> {
    if (!Array.isArray(events) || events.length > MAX_BATCH_SIZE) {
      throw new ClawMateError(`Observer action batch must contain at most ${MAX_BATCH_SIZE} events`, {
        code: "XINMO_OBSERVER_INVALID_BATCH",
      });
    }
    assertObserverDevice(device);
    let snapshot: ObserverStateSnapshot | undefined;
    let snapshotError: ObserverEventError | undefined;
    const initialRevision = (await this.readState()).revision;
    const acknowledgements: ObserverActionAck[] = [];
    const taskAliases = new Map<string, string>();
    const projectAliases = new Map<string, string>();
    const taskRevisionAliases = new Map<string, { clientRevision: number; providerRevision: number }>();
    const acknowledgeProcessed = async (eventId: string, processed: ProcessedObserverEvent): Promise<void> => {
      const task = processed.taskId ? await this.runtime.tasks.getTask(processed.taskId) : undefined;
      const project = processed.projectId ? await this.runtime.projects.get(processed.projectId) : undefined;
      const processedTaskAliases = (await Promise.all((processed.taskAliases ?? []).map(async (alias) => ({
        alias,
        task: await this.runtime.tasks.getTask(alias.taskId),
      })))).filter((item): item is { alias: NonNullable<ProcessedObserverEvent["taskAliases"]>[number]; task: Task } => Boolean(item.task));
      if (processed.clientTaskId && task) taskAliases.set(processed.clientTaskId, task.id);
      for (const item of processedTaskAliases) {
        taskAliases.set(item.alias.clientTaskId, item.task.id);
        if (item.alias.providerTaskRevisionAfter === item.task.revision) {
          taskRevisionAliases.set(item.task.id, {
            clientRevision: item.alias.clientTaskRevisionAfter,
            providerRevision: item.alias.providerTaskRevisionAfter,
          });
        }
      }
      if (processed.clientProjectId && project) projectAliases.set(processed.clientProjectId, project.id);
      if (
        task
        && processed.clientTaskRevisionAfter !== undefined
        && processed.providerTaskRevisionAfter === task.revision
      ) {
        taskRevisionAliases.set(task.id, {
          clientRevision: processed.clientTaskRevisionAfter,
          providerRevision: processed.providerTaskRevisionAfter,
        });
      }
      acknowledgements.push({
        eventId,
        status: "duplicate",
        revision: processed.revision,
        clientTaskId: processed.clientTaskId,
        taskAliases: processedTaskAliases.map((item) => ({
          clientTaskId: item.alias.clientTaskId,
          task: item.task,
        })),
        clientProjectId: processed.clientProjectId,
        task: task ?? undefined,
        project: project ?? undefined,
        error: processed.error,
      });
    };

    for (const event of events) {
      try {
        assertObserverActionEvent(event, device.deviceId);
      } catch (reason) {
        const error = observerEventError(reason);
        acknowledgements.push({
          eventId: event?.eventId ?? "",
          status: "rejected",
          revision: initialRevision,
          error,
        });
        continue;
      }
      const processed = await this.findProcessed(event.eventId);
      if (processed) {
        await acknowledgeProcessed(event.eventId, processed);
        continue;
      }
      const ownerToken = `${device.deviceId}:${event.eventId}:${crypto.randomUUID()}`;
      const claim = await this.claimActionEvent(event.eventId, ownerToken);
      if (claim.processed) {
        await acknowledgeProcessed(event.eventId, claim.processed);
        continue;
      }
      if (claim.status === "busy") {
        throw new ClawMateError("相同 Observer 事件正在由另一个 Gateway 进程处理", {
          code: "XINMO_OBSERVER_EVENT_IN_FLIGHT",
          transient: true,
        });
      }
      try {
        let action = resolveObserverProjectAliases(resolveObserverTaskAliases(event.action, taskAliases), projectAliases);
        const taskId = "taskId" in action && typeof action.taskId === "string" ? action.taskId : undefined;
        const originalExpectedRevision = "expectedRevision" in action && typeof action.expectedRevision === "number"
          ? action.expectedRevision
          : undefined;
        const revisionAlias = taskId ? taskRevisionAliases.get(taskId) : undefined;
        if (taskId && revisionAlias && originalExpectedRevision === revisionAlias.clientRevision) {
          action = { ...action, expectedRevision: revisionAlias.providerRevision } as ObserverAction;
        }
        const result = await this.applyAction(device.deviceId, action, event.eventId, event.createdAt);
        if (result.clientTaskId && result.task) taskAliases.set(result.clientTaskId, result.task.id);
        for (const alias of result.taskAliases ?? []) {
          taskAliases.set(alias.clientTaskId, alias.task.id);
          taskRevisionAliases.set(alias.task.id, {
            clientRevision: 1,
            providerRevision: alias.task.revision,
          });
        }
        if (result.clientProjectId && result.project) projectAliases.set(result.clientProjectId, result.project.id);
        const canBridgeTaskRevision = result.task && action.type !== "task.record_pomodoro";
        const clientTaskRevisionAfter = canBridgeTaskRevision
          ? originalExpectedRevision === undefined ? 1 : originalExpectedRevision + 1
          : undefined;
        if (result.task && clientTaskRevisionAfter !== undefined) {
          taskRevisionAliases.set(result.task.id, {
            clientRevision: clientTaskRevisionAfter,
            providerRevision: result.task.revision,
          });
        }
        const commitRevision = (await this.readState()).revision;
        await this.finalizeActionEvent({
          eventId: event.eventId,
          kind: "action",
          processedAt: this.now().toISOString(),
          revision: commitRevision,
          status: "applied",
          clientTaskId: result.clientTaskId,
          taskId: result.task?.id,
          clientProjectId: result.clientProjectId,
          projectId: result.project?.id,
          clientTaskRevisionAfter,
          providerTaskRevisionAfter: clientTaskRevisionAfter === undefined ? undefined : result.task?.revision,
          taskAliases: result.taskAliases?.map((alias) => ({
            clientTaskId: alias.clientTaskId,
            taskId: alias.task.id,
            clientTaskRevisionAfter: 1,
            providerTaskRevisionAfter: alias.task.revision,
          })),
        }, ownerToken);
        acknowledgements.push({
          eventId: event.eventId,
          status: "applied",
          revision: commitRevision,
          ...result,
        });
      } catch (error) {
        const normalized = observerEventError(error);
        if (normalized.retryable) {
          // Do not make a transient provider failure terminal in the event
          // ledger. Returning an RPC failure keeps the Desktop outbox pending;
          // already-applied earlier events in the batch are safe to replay.
          await this.releaseActionEvent(event.eventId, ownerToken);
          throw error;
        }
        const status = normalized.code === "XINMO_REVISION_CONFLICT" ? "conflict" : "rejected";
        const failureRevision = (await this.readState()).revision;
        acknowledgements.push({
          eventId: event.eventId,
          status,
          revision: failureRevision,
          error: normalized,
        });
        await this.finalizeActionEvent({
          eventId: event.eventId,
          kind: "action",
          processedAt: this.now().toISOString(),
          revision: failureRevision,
          status,
          error: normalized,
        }, ownerToken);
      }
    }

    try {
      snapshot = await this.getSnapshot(device);
    } catch (error) {
      snapshotError = observerEventError(error);
    }

    return {
      protocolVersion: device.protocolVersion,
      acknowledgements,
      snapshot,
      snapshotError,
    };
  }

  private normalizeActivity(event: ObserverActivityEvent): ActivitySummary {
    const activity = event.activity;
    if (!activity || typeof activity.id !== "string" || !activity.id || !isValidObserverDate(activity.capturedAt)) {
      throw new ClawMateError("Observer activity event is invalid", {
        code: "XINMO_OBSERVER_INVALID_EVENT",
      });
    }
    const timestamp = this.now().toISOString();
    return {
      ...activity,
      revision: Math.max(1, Number(activity.revision) || 1),
      createdAt: isValidObserverDate(activity.createdAt) ? activity.createdAt : timestamp,
      updatedAt: timestamp,
      applications: activity.applications.filter((item) => typeof item === "string").slice(0, 32),
      confidence: Math.min(1, Math.max(0, Number(activity.confidence) || 0)),
      note: activity.note?.slice(0, 1_000),
    };
  }

  async uploadActivity(
    device: ObserverDeviceInfo,
    events: ObserverActivityEvent[],
  ): Promise<ObserverUploadActivityResponse> {
    if (!Array.isArray(events) || events.length > MAX_BATCH_SIZE) {
      throw new ClawMateError(`Observer activity batch must contain at most ${MAX_BATCH_SIZE} events`, {
        code: "XINMO_OBSERVER_INVALID_BATCH",
      });
    }
    const snapshot = await this.getSnapshot(device);
    const acknowledgements: ObserverActivityAck[] = [];
    for (const event of events) {
      if (!event || event.deviceId !== device.deviceId || typeof event.eventId !== "string" || !event.eventId) {
        acknowledgements.push({
          eventId: event?.eventId ?? "",
          status: "rejected",
          revision: snapshot.revision,
          error: observerEventError(new ClawMateError("Observer activity event is invalid", {
            code: "XINMO_OBSERVER_INVALID_EVENT",
          })),
        });
        continue;
      }
      const processed = await this.findProcessed(event.eventId);
      if (processed) {
        acknowledgements.push({
          eventId: event.eventId,
          status: "duplicate",
          revision: processed.revision,
          error: processed.error,
        });
        continue;
      }
      try {
        const activity = this.normalizeActivity(event);
        await this.activityStore.transaction((items) => ({
          items: items.some((item) => item.id === activity.id) ? items : [...items, activity],
          result: undefined,
        }));
        acknowledgements.push({
          eventId: event.eventId,
          status: "applied",
          revision: snapshot.revision,
        });
        await this.recordProcessed({
          eventId: event.eventId,
          kind: "activity",
          processedAt: this.now().toISOString(),
          revision: snapshot.revision,
          status: "applied",
        });
      } catch (error) {
        const normalized = observerEventError(error);
        acknowledgements.push({
          eventId: event.eventId,
          status: "rejected",
          revision: snapshot.revision,
          error: normalized,
        });
        await this.recordProcessed({
          eventId: event.eventId,
          kind: "activity",
          processedAt: this.now().toISOString(),
          revision: snapshot.revision,
          status: "rejected",
          error: normalized,
        });
      }
    }
    return {
      protocolVersion: device.protocolVersion,
      acknowledgements,
    };
  }
}
