import crypto from "node:crypto";
import { taskAiSession } from "./task-state";
import type { TaskProvider } from "./ports";
import type { Task, TaskAcceptanceAudit, TaskAcceptanceSource, TaskWorkflowState } from "./types";

const MANUAL_ACCEPTANCE_STATES = new Set<TaskWorkflowState | undefined>([
  undefined,
  "defining",
  "ready",
  "executing",
  "changes_requested",
  "awaiting_acceptance",
]);

export interface RecordTaskAcceptanceInput {
  source: TaskAcceptanceSource;
  confirmed: boolean;
  acceptedBy: string;
  note?: string;
  acceptedAt?: string;
  expectedRevision?: number;
  auditId?: string;
}

export async function recordTaskAcceptance(
  provider: TaskProvider,
  id: string,
  input: RecordTaskAcceptanceInput,
): Promise<Task> {
  if (!input.confirmed) {
    throw new Error("必须由人明确确认 confirmed=true 后才能记录验收通过");
  }
  const current = await provider.getTask(id);
  if (!current) throw new Error(`任务不存在: ${id}`);
  if (current.status === "cancelled") throw new Error("已取消的任务不能直接验收通过；请先重开任务");

  if (current.workflowState === "accepted" && current.status === "completed") return current;

  if (input.source === "workflow") {
    if (!taskAiSession(current)) throw new Error("任务尚未绑定 AI 主会话");
    if (current.workflowState !== "awaiting_acceptance" && current.workflowState !== "accepted") {
      throw new Error("只有待验收任务才能确认通过；流程外完成请使用 record_manual_acceptance");
    }
  } else if (!MANUAL_ACCEPTANCE_STATES.has(current.workflowState) && current.workflowState !== "accepted") {
    throw new Error(`当前阶段 ${current.workflowState} 不能补录人工验收`);
  }

  const acceptedAt = input.acceptedAt ?? new Date().toISOString();
  const acceptedBy = input.acceptedBy.trim() || "human";
  const note = input.note?.trim() || undefined;
  const alreadyAccepted = current.workflowState === "accepted";
  const retryingSameAudit = Boolean(
    input.auditId && current.acceptanceHistory?.some((event) => event.id === input.auditId),
  );
  const acceptanceHistory: TaskAcceptanceAudit[] = alreadyAccepted
    ? [...(current.acceptanceHistory ?? [])]
    : [
        ...(current.acceptanceHistory ?? []),
        {
          id: input.auditId ?? `acceptance_${crypto.randomUUID()}`,
          acceptedAt,
          acceptedBy,
          source: input.source,
          previousWorkflowState: current.workflowState ?? "legacy",
          ...(note ? { note } : {}),
        },
      ];

  return provider.updateTask(id, {
    status: "completed",
    completedAt: current.completedAt ?? (alreadyAccepted ? current.acceptedAt ?? acceptedAt : acceptedAt),
    workflowState: "accepted",
    acceptedAt: alreadyAccepted ? current.acceptedAt ?? acceptedAt : acceptedAt,
    acceptedBy: alreadyAccepted ? current.acceptedBy ?? acceptedBy : acceptedBy,
    acceptanceSource: alreadyAccepted ? current.acceptanceSource ?? input.source : input.source,
    acceptanceNote: alreadyAccepted ? current.acceptanceNote ?? note ?? null : note ?? null,
    acceptanceHistory,
    reviewNote: null,
    expectedRevision: retryingSameAudit ? current.revision : input.expectedRevision ?? current.revision,
  });
}
