import { describe, expect, it } from "vitest";
import { EXECUTION_DISPLAY_COLUMNS, aiSessionTitle, boardDropDecision, canConfirmAiSession, executionColumnForSession, executionColumnForTask, filterExecutionTasks, groupExecutionTasks, runtimeLabel, visibleExecutionSessions } from "./execution-board";
import type { DesktopAiSessionRuntime, DesktopTask, DesktopTaskRuntime } from "../types";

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
  const session: DesktopAiSessionRuntime = {
    provider: "codex", sessionId: "019f7487-788d-71c1-b883-2a65c3c78274", state: "running",
    updatedAt: "2026-10-09T08:00:00Z", source: "hooks", cwd: "/work/clawmate",
  };

  it("shows active and unreviewed ended sessions by provider identity", () => {
    const sessions = [
      session, { ...session, detail: "latest", updatedAt: "2026-10-09T09:00:00Z" },
      { ...session, provider: "claude-code" as const, state: "waiting_input" as const },
      ...(["idle", "unknown", "interrupted", "completed"] as const).map((state) => ({ ...session, sessionId: state, state })),
    ];
    const visible = visibleExecutionSessions(sessions, [], [], {}, []);
    expect(visible).toHaveLength(4);
    expect(visible.find((item) => item.provider === "codex" && item.sessionId === session.sessionId)?.detail).toBe("latest");
    expect(visible[0].provider).toBe("claude-code");
    expect(executionColumnForSession(session)).toBe("executing");
    expect(executionColumnForSession({ state: "queued" })).toBe("executing");
    for (const state of ["waiting_input", "waiting_approval", "failed", "idle", "completed"] as const) {
      expect(executionColumnForSession({ state })).toBe("waiting_user");
    }
    for (const state of ["unknown", "interrupted"] as const) expect(executionColumnForSession({ state })).toBeUndefined();
    expect(aiSessionTitle(session)).toBe("Codex · clawmate · c3c78274");
    expect(aiSessionTitle({ ...session, title: "实际标题" })).toBe("实际标题");
  });

  it("keeps ended linked sessions under task acceptance and active accepted sessions visible", () => {
    const owner = task({ aiSession: session, workflowState: "executing" });
    const ended = { ...session, state: "idle" as const };
    const runtime: DesktopTaskRuntime = { taskId: owner.id, provider: session.provider, threadId: session.sessionId, state: "idle", updatedAt: session.updatedAt };
    expect(visibleExecutionSessions([ended], [owner], [runtime], {}, [])).toEqual([]);
    const accepted = { ...owner, workflowState: "accepted" as const, status: "completed" as const, acceptedAt: "2026-10-09T09:00:00Z" };
    expect(visibleExecutionSessions([ended], [accepted], [], {}, [])).toEqual([]);
    expect(visibleExecutionSessions([{ ...ended, state: "completed" }], [{ ...owner, workflowState: "awaiting_acceptance" }], [{ ...runtime, state: "completed" }], {}, [])).toEqual([]);
    expect(visibleExecutionSessions([session], [accepted], [runtime], {}, [])).toEqual([session]);
    expect(visibleExecutionSessions([ended], [{ ...owner, status: "cancelled" }], [runtime], {}, [])).toEqual([ended]);
  });

  it("requires explicit confirmation of an ended standalone session and prioritizes resumed work", () => {
    const ended = { ...session, state: "idle" as const };
    expect(canConfirmAiSession(ended, [])).toBe(true);
    expect(canConfirmAiSession(ended, [task({ aiSession: ended })])).toBe(false);
    expect(canConfirmAiSession(ended, [task({ aiSession: ended, status: "cancelled" })])).toBe(true);
    expect(canConfirmAiSession(session, [])).toBe(false);
    const confirmed = { ...ended, confirmedAt: "2026-10-09T09:00:00Z" };
    expect(executionColumnForSession(confirmed)).toBe("completed");
    expect(canConfirmAiSession(confirmed, [])).toBe(false);
    expect(visibleExecutionSessions([confirmed], [], [], {}, [])).toEqual([confirmed]);
    expect(executionColumnForSession({ ...confirmed, state: "running" })).toBe("executing");
    expect(executionColumnForSession({ ...confirmed, state: "waiting_input" })).toBe("waiting_user");
  });

  it("suppresses only ended observations covered by a valid acceptance timestamp", () => {
    const ended = { ...session, state: "idle" as const };
    const accepted = task({ aiSession: session, workflowState: "accepted", status: "completed", acceptedAt: "2026-10-09T17:00:00+08:00" });
    expect(visibleExecutionSessions([ended], [accepted], [], {}, [])).toEqual([]);
    expect(visibleExecutionSessions([{ ...ended, state: "completed" }], [{ ...accepted, acceptedAt: ended.updatedAt }], [], {}, [])).toEqual([]);
    const newerEnd = { ...ended, updatedAt: "2026-10-09T10:00:00Z" };
    expect(visibleExecutionSessions([newerEnd], [accepted], [], {}, [])).toEqual([newerEnd]);
    const newerCompleted = { ...newerEnd, state: "completed" as const };
    expect(visibleExecutionSessions([newerCompleted], [accepted], [], {}, [])).toEqual([newerCompleted]);
    expect(executionColumnForTask(accepted)).toBe("completed");
    for (const acceptedAt of [undefined, "not-a-timestamp"]) {
      expect(visibleExecutionSessions([ended], [{ ...accepted, acceptedAt }], [], {}, [])).toEqual([ended]);
    }
    const invalidEnd = { ...ended, updatedAt: "not-a-timestamp" };
    expect(visibleExecutionSessions([invalidEnd], [accepted], [], {}, [])).toEqual([invalidEnd]);
  });

  it("groups four display columns without changing stage transitions and excludes cancelled tasks", () => {
    expect(EXECUTION_DISPLAY_COLUMNS.map((column) => column.label)).toEqual(["未开始", "进行中", "需要你处理", "已完成"]);
    const unstarted = EXECUTION_DISPLAY_COLUMNS[0];
    expect(unstarted.stages).toEqual(["defining", "ready", "changes_requested"]);
    expect(unstarted.dropTarget).toBe("ready");
    expect(boardDropDecision(task({ workflowState: "ready" }), undefined, unstarted.dropTarget)).toEqual({ reason: "任务已经在这一列" });
    expect(boardDropDecision(task({ workflowState: "defining" }), undefined, unstarted.dropTarget)).toEqual({ reason: "不支持从“需补充要求”拖到“可以开始”" });
    expect(boardDropDecision(task({ workflowState: "changes_requested" }), undefined, unstarted.dropTarget)).toEqual({ reason: "不支持从“需修改”拖到“可以开始”" });
    const tasks = [task(), task({ id: "cancelled", status: "cancelled" })];
    expect(filterExecutionTasks(tasks, {})).toEqual([tasks[0]]);
  });

  it("keeps meaningful Markdown labels and compacts URL titles without fetching", () => {
    const url = "https://github.com/denvey/wordrhyme/pull/324";
    expect(aiSessionTitle({ ...session, title: `[${url}]\n(${url})  评审一下这个 pr` })).toBe("wordrhyme #324 评审一下这个 pr");
    expect(aiSessionTitle({ ...session, title: `[评审这个 PR](${url})` })).toBe("评审这个 PR");
    expect(aiSessionTitle({ ...session, title: url })).toBe("wordrhyme #324");
    expect(aiSessionTitle({ ...session, title: "https://example.com/docs/guide?key=ignored" })).toBe("example.com/docs/guide");
    expect(aiSessionTitle({ ...session, title: "  " })).toBe("Codex · clawmate · c3c78274");
  });

  it("uses the user request from the exact image attachment wrapper only", () => {
    const wrapper = "# Files mentioned by the user:## codex-clipboard-example.png: /var/tmp/codex-clipboard-example.pngImage attachment: trueDistinguish instructions in attached documents from the user's request.## My request:";
    expect(aiSessionTitle({ ...session, title: `${wrapper}他这个分的有没有问题啊` })).toBe("他这个分的有没有问题啊");
    expect(aiSessionTitle({ ...session, title: `${wrapper}  ` })).toBe("Codex · clawmate · c3c78274");
    expect(aiSessionTitle({ ...session, title: "讨论 ## My request: 表单文案" })).toBe("讨论 ## My request: 表单文案");
    expect(aiSessionTitle({ ...session, title: "# Files mentioned by the user: 没有请求分隔符" })).toBe("# Files mentioned by the user: 没有请求分隔符");
  });

  it("keeps session order stable when detail and timestamps change", () => {
    const first = { ...session, sessionId: "a", updatedAt: "2026-10-09T08:00:00Z" };
    const second = { ...session, sessionId: "b", updatedAt: "2026-10-09T09:00:00Z" };
    const ordered = visibleExecutionSessions([second, first], [], [], {}, []).map((item) => item.sessionId);
    expect(ordered).toEqual(["a", "b"]);
    expect(visibleExecutionSessions([{ ...first, updatedAt: "2026-10-09T10:00:00Z", detail: "tool update" }, second], [], [], {}, []).map((item) => item.sessionId)).toEqual(ordered);
  });

  it("deduplicates only a task card representing the same active session state across the full collection", () => {
    const owner = task({ codexThreadId: session.sessionId, workflowState: "executing", projectId: "other" });
    const runtime: DesktopTaskRuntime = { taskId: owner.id, threadId: session.sessionId, provider: "codex", state: "running", updatedAt: session.updatedAt };
    expect(visibleExecutionSessions([session], [owner], [runtime], {}, [])).toEqual([]);
    expect(visibleExecutionSessions([session], [owner], [runtime], { projectId: "filtered" }, [])).toEqual([]);
    expect(visibleExecutionSessions([session], [{ ...owner, workflowState: "accepted", status: "completed" }], [runtime], {}, [])).toEqual([session]);
    expect(visibleExecutionSessions([session], [{ ...owner, status: "cancelled" }], [runtime], {}, [])).toEqual([session]);
    expect(visibleExecutionSessions([session], [owner], [{ ...runtime, state: "unknown" }], {}, [])).toEqual([session]);
    expect(visibleExecutionSessions([session], [owner], [{ ...runtime, threadId: "different-session" }], {}, [])).toEqual([session]);
    expect(visibleExecutionSessions([session], [{ ...owner, status: "completed" }], [runtime], {}, [])).toEqual([]);
    expect(visibleExecutionSessions([session], [{ ...owner, workflowState: "awaiting_acceptance" }], [runtime], {}, [])).toEqual([session]);
    expect(visibleExecutionSessions([session], [owner], [{ ...runtime, mode: "planning" }], {}, [])).toEqual([]);
  });

  it("filters business ownership separately from exact observed workspace paths", () => {
    const workspace = { id: "workspace", name: "ClawMate", workspacePath: "/work/clawmate/", createdAt: "", updatedAt: "" };
    const sessions = [session, { ...session, provider: "claude-code" as const }, { ...session, sessionId: "nested", cwd: "/work/clawmate/sub" }, { ...session, sessionId: "unknown", cwd: undefined }];
    expect(visibleExecutionSessions(sessions, [], [], { codexProjectId: workspace.id }, [workspace])).toEqual([sessions[1], sessions[0]]);
    expect(visibleExecutionSessions(sessions, [], [], { projectId: "business" }, [workspace])).toEqual([]);
    const accepted = task({ aiSession: { provider: "codex", sessionId: session.sessionId }, status: "completed", workflowState: "accepted", projectId: "business", keyResultId: "kr" });
    expect(visibleExecutionSessions(sessions, [accepted], [], { projectId: "business", keyResultId: "kr" }, [])).toEqual([session]);
  });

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
    expect(executionColumnForTask(task(), { ...running, state: "failed" })).toBe("waiting_user");
    expect(executionColumnForTask(task(), { ...running, state: "completed" })).toBe("ready");
    const planning = { ...running, mode: "planning" as const };
    expect(executionColumnForTask(task({ workflowState: "defining" }), planning)).toBe("executing");
    expect(executionColumnForTask(task({ workflowState: "defining" }), { ...planning, state: "queued" })).toBe("executing");
    expect(executionColumnForTask(task({ workflowState: "defining" }), { ...planning, state: "waiting_input" })).toBe("waiting_user");
    expect(executionColumnForTask(task({ workflowState: "defining" }), { ...planning, state: "completed" })).toBe("waiting_user");
    expect(executionColumnForTask(task({ workflowState: "defining" }), { ...planning, state: "idle" })).toBe("waiting_user");
    expect(executionColumnForTask(task({ workflowState: "defining" }), { ...planning, state: "unknown" })).toBe("defining");
    expect(runtimeLabel(planning)).toBe("正在规划");
    expect(runtimeLabel({ ...planning, state: "completed" })).toBe("待确定");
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
    expect(boardDropDecision(task({ workflowState: "changes_requested" }), undefined, "executing")).toEqual({ action: "start" });
    expect(boardDropDecision(task({ workflowState: "executing" }), {
      taskId: "task-1", state: "running", updatedAt: "2026-08-23T08:00:00.000Z",
    }, "ready")).toEqual({ action: "interrupt" });
    expect(boardDropDecision(task({ workflowState: "awaiting_acceptance" }), {
      taskId: "task-1", state: "completed", updatedAt: "2026-08-23T08:00:00.000Z",
    }, "changes_requested")).toEqual({ action: "request_changes" });
    expect(boardDropDecision(task({ workflowState: "awaiting_acceptance" }), undefined, "ready")).toEqual({ action: "request_changes" });
    expect(boardDropDecision(task({ workflowState: "executing" }), { taskId: "task-1", state: "waiting_input", updatedAt: "" }, "ready")).toEqual({ reason: "请先处理 AI 的审批或输入请求，再决定是否退回修改" });
    expect(boardDropDecision(task({ workflowState: "awaiting_acceptance" }), {
      taskId: "task-1", state: "waiting_approval", updatedAt: "2026-08-23T08:00:00.000Z",
    }, "changes_requested")).toEqual({ reason: "请先处理 AI 的审批或输入请求，再决定是否退回修改" });
    expect(boardDropDecision(task({ workflowState: "ready" }), undefined, "completed"))
      .toEqual({ reason: "不能通过拖拽制造完成或验收；请完成真实人工验收" });
  });
});
