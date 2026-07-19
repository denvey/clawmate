import path from "node:path";
import { ClawMateError } from "../errors";
import { localDateKey, localDayRange } from "./daily-plan";
import { applyObserverDailyPlanAction, buildObserverDailyState } from "./observer-daily";
import { applyObserverRuntimeAction } from "./observer-runtime-actions";
import { applyObserverExecutionAction, prepareObserverTaskCreate } from "./observer-execution-actions";
import { applyObserverOkrAction } from "./observer-okr-actions";
import type { ProductivityRuntime } from "./runtime";
import { rankTaskRecommendations } from "./recommendation";
import { applyObserverTaskAction, resolveObserverProjectAliases, resolveObserverTaskAliases } from "./observer-task-actions";
import {
  assertObserverDevice,
  isValidObserverDate,
  observerEventError,
  observerFingerprint,
} from "./observer-validation";
import { JsonCollectionStore } from "./store";
import { taskNeedsClassification } from "./execution-services";
import { buildCompanionSnapshot } from "./companion-snapshot";
import {
  type ObserverAction,
  type ObserverActionAck,
  type ObserverActionEvent,
  type ObserverActivityAck,
  type ObserverActivityEvent,
  type ObserverDeviceInfo,
  type ObserverEventError,
  type ObserverPushActionsResponse,
  type ObserverStateSnapshot,
  type ObserverUploadActivityResponse,
} from "./protocol";
import type { ActivitySummary, Project, Task, TimeEntry } from "./types";

const MAX_PROCESSED_EVENTS = 2_000;
const MAX_BATCH_SIZE = 100;

interface ObserverDeviceState {
  info: ObserverDeviceInfo;
  lastSeenAt: string;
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
  error?: ObserverEventError;
}

interface ObserverSyncRecord {
  id: "observer-sync";
  revision: number;
  fingerprint: string;
  devices: Record<string, ObserverDeviceState>;
  processedEvents: ProcessedObserverEvent[];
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
    const date = localDateKey(this.now());
    const range = localDayRange(date);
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
      this.runtime.tasks.listTasks(),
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
    const tasksNeedingQueue = tasks.filter(taskNeedsClassification);
    if (tasksNeedingQueue.length > 0) {
      await Promise.all(tasksNeedingQueue.map((task) => this.runtime.classificationQueue.enqueue(task.id)));
    }
    const classificationJobs = tasksNeedingQueue.length > 0
      ? await this.runtime.classificationQueue.list()
      : initialClassificationJobs;
    const daily = buildObserverDailyState({
      date,
      range,
      dailyPlan,
      tasks,
      keyResults,
      timeReport,
      storedActivities,
    });
    const recommendations = rankTaskRecommendations({
      tasks,
      keyResults,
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
        });
      }
    } catch {
      companion = undefined;
    }
    const stateFingerprint = observerFingerprint({
      objectives,
      keyResults,
      projects,
      tasks,
      dailyCandidates,
      classificationJobs,
      recommendations,
      currentTimeEntry,
      dailyPlan,
      activitySummaries: daily.activitySummaries,
      supervisionSchedule,
      supervision,
      gamification,
      companion,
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
      revision: state.revision,
      generatedAt: this.now().toISOString(),
      objectives,
      keyResults,
      projects,
      tasks,
      dailyCandidates,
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
        devices: { ...current.devices, [deviceId]: updater(device) },
      };
    });
  }

  private async applyAction(deviceId: string, action: ObserverAction, eventId: string): Promise<{
    clientTaskId?: string;
    clientProjectId?: string;
    task?: Task;
    project?: Project;
    timeEntry?: TimeEntry | null;
  }> {
    const preparedAction = action.type === "task.create" ? await prepareObserverTaskCreate(this.runtime, action) : action;
    if (preparedAction.type === "task.create" && preparedAction.addToDate && !isValidObserverDate(preparedAction.addToDate)) {
      throw new ClawMateError("今日计划日期无效", { code: "XINMO_OBSERVER_INVALID_DATE" });
    }
    const taskResult = await applyObserverTaskAction(this.runtime.tasks, preparedAction);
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
      if (preparedAction.type === "task.create" && taskResult.task?.classification.status === "unclassified") {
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
    if (!Array.isArray(events) || events.length > MAX_BATCH_SIZE) {
      throw new ClawMateError(`Observer action batch must contain at most ${MAX_BATCH_SIZE} events`, {
        code: "XINMO_OBSERVER_INVALID_BATCH",
      });
    }
    let snapshot = await this.getSnapshot(device);
    const initialRevision = snapshot.revision;
    const acknowledgements: ObserverActionAck[] = [];
    const taskAliases = new Map<string, string>();
    const projectAliases = new Map<string, string>();

    for (const event of events) {
      if (!event || event.deviceId !== device.deviceId || typeof event.eventId !== "string" || !event.eventId) {
        const error = observerEventError(new ClawMateError("Observer action event is invalid", {
          code: "XINMO_OBSERVER_INVALID_EVENT",
        }));
        acknowledgements.push({
          eventId: event?.eventId ?? "",
          status: "rejected",
          revision: snapshot.revision,
          error,
        });
        continue;
      }
      const processed = await this.findProcessed(event.eventId);
      if (processed) {
        const task = processed.taskId ? await this.runtime.tasks.getTask(processed.taskId) : undefined;
        const project = processed.projectId ? await this.runtime.projects.get(processed.projectId) : undefined;
        if (processed.clientTaskId && task) taskAliases.set(processed.clientTaskId, task.id);
        if (processed.clientProjectId && project) projectAliases.set(processed.clientProjectId, project.id);
        acknowledgements.push({
          eventId: event.eventId,
          status: "duplicate",
          revision: processed.revision,
          clientTaskId: processed.clientTaskId,
          clientProjectId: processed.clientProjectId,
          task: task ?? undefined,
          project: project ?? undefined,
          error: processed.error,
        });
        continue;
      }
      // These actions either are idempotent or validate the revision of their
      // own resource. Unrelated workspace changes must not prevent a timer
      // from stopping or a supervision schedule from reaching its scheduler.
      const acceptsStaleWorkspaceRevision =
        event.action.type === "task.create" ||
        event.action.type === "time.stop" ||
        event.action.type === "supervision_schedule.apply" ||
        event.action.type === "supervision_schedule.refresh" ||
        event.action.type === "supervision_schedule.run";
      const revisionAccepted =
        acceptsStaleWorkspaceRevision ||
        event.baseRevision === 0 ||
        event.baseRevision === initialRevision ||
        event.baseRevision === snapshot.revision;
      if (!revisionAccepted) {
        const error: ObserverEventError = {
          code: "XINMO_REVISION_CONFLICT",
          message: "服务端状态已更新，请合并最新快照后重试",
          details: { expectedRevision: event.baseRevision, actualRevision: snapshot.revision },
        };
        const ack: ObserverActionAck = {
          eventId: event.eventId,
          status: "conflict",
          revision: snapshot.revision,
          error,
        };
        acknowledgements.push(ack);
        await this.recordProcessed({
          eventId: event.eventId,
          kind: "action",
          processedAt: this.now().toISOString(),
          revision: snapshot.revision,
          status: "conflict",
          error,
        });
        continue;
      }

      try {
        const action = resolveObserverProjectAliases(resolveObserverTaskAliases(event.action, taskAliases), projectAliases);
        const result = await this.applyAction(device.deviceId, action, event.eventId);
        if (result.clientTaskId && result.task) taskAliases.set(result.clientTaskId, result.task.id);
        if (result.clientProjectId && result.project) projectAliases.set(result.clientProjectId, result.project.id);
        snapshot = await this.getSnapshot(device);
        acknowledgements.push({
          eventId: event.eventId,
          status: "applied",
          revision: snapshot.revision,
          ...result,
        });
        await this.recordProcessed({
          eventId: event.eventId,
          kind: "action",
          processedAt: this.now().toISOString(),
          revision: snapshot.revision,
          status: "applied",
          clientTaskId: result.clientTaskId,
          taskId: result.task?.id,
          clientProjectId: result.clientProjectId,
          projectId: result.project?.id,
        });
      } catch (error) {
        const normalized = observerEventError(error);
        const status = normalized.code === "XINMO_REVISION_CONFLICT" ? "conflict" : "rejected";
        acknowledgements.push({
          eventId: event.eventId,
          status,
          revision: snapshot.revision,
          error: normalized,
        });
        await this.recordProcessed({
          eventId: event.eventId,
          kind: "action",
          processedAt: this.now().toISOString(),
          revision: snapshot.revision,
          status,
          error: normalized,
        });
      }
    }

    return {
      protocolVersion: device.protocolVersion,
      acknowledgements,
      snapshot,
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
