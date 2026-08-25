import { describe, expect, it } from "vitest";
import { boardDropDecision, executionColumnForTask, filterExecutionTasks, groupExecutionTasks, runtimeLabel } from "./execution-board";
import type { DesktopTask, DesktopTaskRuntime } from "../types";

function task(overrides: Partial<DesktopTask> = {}): DesktopTask {
  return {
    id: "task-1",
    title: "实现执行看板",
    status: "todo",
    priority: 2,
    tier: "frog",
    completedPomodoros: 0,
    classificationStatus: "classified",
    classificationLocked: true,
    originType: "desktop",
    provider: "local",
    revision: 1,
    syncState: "synced",
    ...overrides,
  };
}

describe("execution board projection", () => {
  it("projects workflow and live controller state without persisting a board column", () => {
    expect(executionColumnForTask(task({ classificationStatus: "unclassified" }))).toBe("defining");
    expect(executionColumnForTask(task({ workflowState: "ready" }))).toBe("ready");
    expect(executionColumnForTask(task({ workflowState: "awaiting_acceptance" }))).toBe("waiting_user");
    expect(executionColumnForTask(task({ workflowState: "changes_requested" }))).toBe("changes_requested");
    expect(executionColumnForTask(task({ workflowState: "accepted", status: "completed" }))).toBe("completed");
    expect(executionColumnForTask(task({
      codexThreadId: "thread-awaiting-acceptance",
      workflowState: "awaiting_acceptance",
      status: "completed",
    }))).toBe("waiting_user");
    expect(executionColumnForTask(task({ status: "completed" }))).toBe("completed");

    const running: DesktopTaskRuntime = {
      taskId: "task-1",
      state: "running",
      updatedAt: "2026-08-23T08:00:00.000Z",
    };
    expect(executionColumnForTask(task(), running)).toBe("executing");
    expect(executionColumnForTask(task(), { ...running, state: "waiting_input" })).toBe("waiting_user");
    expect(executionColumnForTask(task(), { ...running, state: "failed" })).toBe("changes_requested");
    expect(executionColumnForTask(task(), { ...running, state: "completed" })).toBe("waiting_user");
    const planning = { ...running, mode: "planning" as const };
    expect(executionColumnForTask(task({ workflowState: "defining" }), planning)).toBe("defining");
    expect(executionColumnForTask(task({ workflowState: "defining" }), { ...planning, state: "completed" })).toBe("defining");
    expect(runtimeLabel(planning)).toBe("正在规划");
    expect(runtimeLabel({ ...planning, state: "completed" })).toBe("规划待确认");
  });

  it("filters by Codex project, shared project/KR metadata and sorts each column by priority", () => {
    const tasks = [
      task({ id: "low", title: "低优先级", priority: 1, codexProjectId: "codex-a", projectId: "project-a", keyResultId: "kr-a" }),
      task({ id: "high", title: "高优先级", priority: 3, codexProjectId: "codex-a", projectId: "project-a", keyResultId: "kr-a" }),
      task({ id: "other", title: "其他项目", codexProjectId: "codex-b", projectId: "project-b", keyResultId: "kr-b" }),
    ];
    const filtered = filterExecutionTasks(tasks, { codexProjectId: "codex-a", projectId: "project-a", keyResultId: "kr-a" });
    expect(filtered.map((item) => item.id)).toEqual(["low", "high"]);
    expect(groupExecutionTasks(filtered, undefined).ready.map((item) => item.id)).toEqual(["high", "low"]);
    expect(filterExecutionTasks(tasks, { codexProjectId: "codex-b" }).map((item) => item.id)).toEqual(["other"]);
  });

  it("maps only safe workflow drops and always rejects drag-to-complete", () => {
    expect(boardDropDecision(task({ workflowState: "ready" }), undefined, "executing")).toEqual({ action: "start" });
    expect(boardDropDecision(task({ workflowState: "executing" }), {
      taskId: "task-1", state: "running", updatedAt: "2026-08-23T08:00:00.000Z",
    }, "ready")).toEqual({ action: "interrupt" });
    expect(boardDropDecision(task({ workflowState: "awaiting_acceptance" }), {
      taskId: "task-1", state: "completed", updatedAt: "2026-08-23T08:00:00.000Z",
    }, "changes_requested")).toEqual({ action: "request_changes" });
    expect(boardDropDecision(task({ workflowState: "awaiting_acceptance" }), {
      taskId: "task-1", state: "waiting_approval", updatedAt: "2026-08-23T08:00:00.000Z",
    }, "changes_requested")).toEqual({ reason: "请先处理 Codex 的审批或输入请求，再决定是否退回修改" });
    expect(boardDropDecision(task({ workflowState: "ready" }), undefined, "completed"))
      .toEqual({ reason: "不能通过拖拽制造完成或验收；请完成真实人工验收" });
  });
});
