import type { TaskProvider } from "./ports";
import type { ObserverAction } from "./protocol";
import type { Task, UpdateTaskInput } from "./types";
import { recordTaskAcceptance } from "./task-acceptance";
import { resolveTaskAiBinding, taskAiSession } from "./task-state";

export interface ObserverTaskActionResult {
  clientTaskId?: string;
  task?: Task;
}

export function resolveObserverTaskAliases(
  action: ObserverAction,
  aliases: Map<string, string>,
): ObserverAction {
  if (action.type === "daily_plan.update") {
    return {
      ...action,
      taskIds: action.taskIds.map((taskId) => aliases.get(taskId) ?? taskId),
    };
  }
  let resolved = action;
  if (action.type === "task.create" || action.type === "task.update") {
    resolved = {
      ...action,
      blockedByTaskIds: action.blockedByTaskIds?.map((taskId) => aliases.get(taskId) ?? taskId),
      relatedTaskIds: action.relatedTaskIds?.map((taskId) => aliases.get(taskId) ?? taskId),
    };
  }
  if ("taskId" in resolved && resolved.taskId && aliases.has(resolved.taskId)) {
    return { ...resolved, taskId: aliases.get(resolved.taskId)! } as ObserverAction;
  }
  return resolved;
}

export function resolveObserverProjectAliases(action: ObserverAction, aliases: Map<string, string>): ObserverAction {
  if (action.type === "project.create") return action;
  if ("projectId" in action && typeof action.projectId === "string" && aliases.has(action.projectId)) {
    return { ...action, projectId: aliases.get(action.projectId)! } as ObserverAction;
  }
  return action;
}

function normalizedOptionalText(value: string | null): string | undefined {
  return value?.trim() || undefined;
}

function taskMatchesUpdate(
  task: Task,
  action: Extract<ObserverAction, { type: "task.update" }>,
): boolean {
  return task.title === action.title.trim()
    && task.description === normalizedOptionalText(action.description)
    && task.priority === action.priority
    && (action.tier === undefined || task.tier === action.tier)
    && task.dueAt === (action.dueAt ?? undefined)
    && (action.plannedStartAt === undefined || task.plannedStartAt === (action.plannedStartAt ?? undefined))
    && (action.plannedEndAt === undefined || task.plannedEndAt === (action.plannedEndAt ?? undefined))
    && (action.blockedByTaskIds === undefined
      || JSON.stringify(task.blockedByTaskIds ?? []) === JSON.stringify(action.blockedByTaskIds))
    && (action.relatedTaskIds === undefined
      || JSON.stringify(task.relatedTaskIds ?? []) === JSON.stringify(action.relatedTaskIds))
    && task.objectiveId === (action.objectiveId ?? undefined)
    && task.keyResultId === (action.keyResultId ?? undefined)
    && task.projectId === (action.projectId ?? undefined)
    && task.estimatedPomodoros === (action.estimatedPomodoros ?? undefined)
    && (action.status === undefined || task.status === action.status)
    && ((action.aiSession === undefined && action.codexThreadId === undefined)
      || JSON.stringify(taskAiSession(task) ?? null) === JSON.stringify(resolveTaskAiBinding(action, task).aiSession ?? null))
    && (action.codexProjectId === undefined || task.codexProjectId === (action.codexProjectId ?? undefined))
    && (action.workflowState === undefined || task.workflowState === (action.workflowState ?? undefined))
    && (action.reviewNote === undefined || task.reviewNote === (action.reviewNote ?? undefined))
    && (action.lifecycleStage === undefined || task.lifecycleStage === action.lifecycleStage)
    && (action.capturedText === undefined || task.capturedText === (action.capturedText ?? undefined))
    && (action.capturedAt === undefined || task.capturedAt === (action.capturedAt ?? undefined))
    && (action.archivedAt === undefined || task.archivedAt === (action.archivedAt ?? undefined))
    && (action.acceptanceCriteria === undefined
      || JSON.stringify(task.acceptanceCriteria ?? []) === JSON.stringify(action.acceptanceCriteria));
}

export async function applyObserverTaskAction(
  provider: TaskProvider,
  action: ObserverAction,
  context?: { actor?: string; eventId?: string; acceptedAt?: string },
): Promise<ObserverTaskActionResult | null> {
  switch (action.type) {
    case "task.create": {
      const task = await provider.createTask({
        title: action.title,
        lifecycleStage: action.lifecycleStage,
        capturedText: action.capturedText,
        capturedAt: action.capturedAt,
        archivedAt: action.archivedAt,
        // Conflict recovery must use a new event ID because rejected IDs are
        // remembered by the Gateway. The desktop task ID remains stable, so
        // use it to prevent a recovered create from producing a duplicate.
        idempotencyKey: `observer:${action.clientTaskId}`,
        description: action.description,
        listId: action.listId,
        parentTaskId: action.parentTaskId,
        priority: action.priority,
        tier: action.tier,
        dueAt: action.dueAt,
        plannedStartAt: action.plannedStartAt,
        plannedEndAt: action.plannedEndAt,
        blockedByTaskIds: action.blockedByTaskIds,
        relatedTaskIds: action.relatedTaskIds,
        assigneeIds: action.assigneeIds,
        objectiveId: action.objectiveId,
        keyResultId: action.keyResultId,
        projectId: action.projectId,
        classification: action.classification,
        origin: action.origin,
        estimatedPomodoros: action.estimatedPomodoros,
        tags: action.tags,
        aiSession: action.aiSession,
        codexProjectId: action.codexProjectId,
        acceptanceCriteria: action.acceptanceCriteria,
      });
      return { task, clientTaskId: action.clientTaskId };
    }
    case "task.update": {
      const current = await provider.getTask(action.taskId);
      if (current && taskMatchesUpdate(current, action)) return { task: current };
      const input: UpdateTaskInput = {
        title: action.title,
        description: action.description,
        priority: action.priority,
        tier: action.tier,
        dueAt: action.dueAt,
        plannedStartAt: action.plannedStartAt,
        plannedEndAt: action.plannedEndAt,
        blockedByTaskIds: action.blockedByTaskIds,
        relatedTaskIds: action.relatedTaskIds,
        objectiveId: action.objectiveId,
        keyResultId: action.keyResultId,
        projectId: action.projectId,
        estimatedPomodoros: action.estimatedPomodoros,
        status: action.status,
        codexThreadId: action.codexThreadId,
        aiSession: action.aiSession,
        codexProjectId: action.codexProjectId,
        workflowState: action.workflowState,
        reviewNote: action.reviewNote,
        lifecycleStage: action.lifecycleStage,
        capturedText: action.capturedText,
        capturedAt: action.capturedAt,
        archivedAt: action.archivedAt,
        acceptanceCriteria: action.acceptanceCriteria,
        expectedRevision: action.expectedRevision ?? current?.revision,
      };
      return {
        task: await provider.updateTask(action.taskId, input, { classificationAuthority: "human" }),
      };
    }
    case "task.complete": {
      const current = await provider.getTask(action.taskId);
      if (current?.status === "completed") return { task: current };
      return { task: await provider.completeTask(action.taskId, action.expectedRevision ?? current?.revision) };
    }
    case "task.reopen": {
      const current = await provider.getTask(action.taskId);
      if (current?.status === "todo") return { task: current };
      if (current && taskAiSession(current)) {
        return {
          task: await provider.updateTask(action.taskId, {
            status: "in_progress",
            workflowState: "changes_requested",
            reviewNote: "任务已从心魔重新打开，需要在原 AI 主会话中回归检查",
            expectedRevision: action.expectedRevision ?? current.revision,
          }),
        };
      }
      return { task: await provider.reopenTask(action.taskId, action.expectedRevision ?? current?.revision) };
    }
    case "task.accept":
    case "task.record_manual_acceptance": {
      const manual = action.type === "task.record_manual_acceptance";
      return {
        task: await recordTaskAcceptance(provider, action.taskId, {
          source: manual ? "manual" : "workflow",
          confirmed: action.confirmed,
          acceptedBy: context?.actor ?? "observer:unknown",
          note: action.acceptanceNote,
          acceptedAt: context?.acceptedAt,
          expectedRevision: action.expectedRevision,
          auditId: context?.eventId ? `observer:${context.eventId}` : undefined,
        }),
      };
    }
    case "task.record_pomodoro": {
      const eventId = context?.eventId;
      if (!eventId) throw new Error("番茄完成事件缺少幂等 eventId");
      return { task: await provider.recordPomodoro(action.taskId, eventId, action.completedAt) };
    }
    case "task.delete": {
      await provider.deleteTask(action.taskId, action.expectedRevision, action.confirmed, action.scope);
      return {};
    }
    default:
      return null;
  }
}
