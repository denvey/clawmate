import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { JsonCommandRunner } from "./cli";
import { ProductivityDataSourcePolicyService } from "./data-source-policy";
import { FeishuOkrProvider } from "./feishu-okr-provider";
import { FeishuTaskProvider, mapFeishuTask } from "./feishu-task-provider";
import { LocalTaskProvider } from "./local-providers";
import { applyObserverTaskAction } from "./observer-task-actions";
import { PolicyTaskProvider } from "./policy-providers";
import type { TaskProvider } from "./ports";
import { createProductivityRuntime } from "./runtime";
import { recordTaskAcceptance } from "./task-acceptance";
import { JsonTaskLinkRepository } from "./task-links";
import { TogglTimeProvider } from "./toggl-time-provider";
import { createProductivityTools } from "./tools";
import type { Task } from "./types";

function content(text: string): string {
  return JSON.stringify({
    blocks: [{
      block_element_type: "paragraph",
      paragraph: { elements: [{ paragraph_element_type: "textRun", text_run: { text } }] },
    }],
  });
}

test("Feishu task provider maps Xinmo metadata without leaking Feishu fields", async () => {
  const metadata = Buffer.from(JSON.stringify({
    schemaVersion: 3,
    priority: 3,
    objectiveId: "objective-1",
    keyResultId: "kr-1",
    estimatedPomodoros: 2,
    completedPomodoros: 1,
    tags: ["deep-work"],
    codexThreadId: "019f7487-788d-71c1-b883-2a65c3c78274",
    workflowState: "awaiting_acceptance",
    acceptanceCriteria: ["打开原 Codex 主任务"],
    acceptanceEvidence: ["深链回归通过"],
  })).toString("base64");
  const runner: JsonCommandRunner = async (_command, args) => {
    assert.deepEqual(args.slice(0, 3), ["task", "tasks", "list"]);
    return {
      items: [{
        guid: "task-guid",
        summary: "Ship Xinmo",
        description: "Desktop MVP",
        status: "todo",
        created_at: "1783654800000",
        updated_at: "1783658400000",
        due: { timestamp: "1783741200000", is_all_day: false },
        members: [{ id: "ou_owner", role: "assignee", type: "user" }],
        tasklists: [{ tasklist_guid: "list-1" }],
        extra: metadata,
        url: "https://applink.feishu.cn/client/todo/detail?guid=task-guid",
      }],
      has_more: false,
    };
  };
  const provider = new FeishuTaskProvider({ runner });
  const tasks = await provider.listTasks({ keyResultId: "kr-1" });
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].priority, 3);
  assert.equal(tasks[0].objectiveId, "objective-1");
  assert.equal(tasks[0].assigneeIds[0], "ou_owner");
  assert.equal(tasks[0].providerRef?.provider, "feishu");
  assert.equal(tasks[0].providerRef?.externalUrl, "https://applink.feishu.cn/client/todo/detail?guid=task-guid");
  assert.equal(tasks[0].codexThreadId, "019f7487-788d-71c1-b883-2a65c3c78274");
  assert.equal(tasks[0].workflowState, "awaiting_acceptance");
  assert.deepEqual(tasks[0].acceptanceCriteria, ["打开原 Codex 主任务"]);
  assert.deepEqual(tasks[0].acceptanceEvidence, ["深链回归通过"]);
  assert.equal(tasks[0].revision, 1_783_658_400_000);
});

test("Feishu metadata preserves cancelled and audited acceptance mappings", () => {
  const acceptedAt = "2026-07-20T08:09:10.000Z";
  const metadata = Buffer.from(JSON.stringify({
    schemaVersion: 4,
    status: "cancelled",
    workflowState: "accepted",
    acceptedAt,
    acceptedBy: "observer:device-test",
    acceptanceSource: "manual",
    acceptanceNote: "历史验收",
    acceptanceHistory: [{
      id: "acceptance-1",
      acceptedAt,
      acceptedBy: "observer:device-test",
      source: "manual",
      previousWorkflowState: "legacy",
      note: "历史验收",
    }],
  })).toString("base64");
  const task = mapFeishuTask({
    guid: "cancelled-task",
    summary: "Cancelled remote task",
    status: "todo",
    created_at: "1783654800000",
    updated_at: "1783658400000",
    extra: metadata,
  });

  assert.equal(task.status, "cancelled");
  assert.equal(task.acceptedAt, acceptedAt);
  assert.equal(task.acceptanceSource, "manual");
  assert.equal(task.acceptanceHistory?.[0].previousWorkflowState, "legacy");
});

test("Feishu task transitions serialize the full read-check-write sequence", async () => {
  let revision = 1_783_658_400_000;
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64");
  const raw: Record<string, unknown> = {
    guid: "task-race",
    summary: "Lifecycle race",
    status: "todo",
    created_at: String(revision),
    updated_at: String(revision),
    extra: encode({
      schemaVersion: 4,
      status: "in_progress",
      codexThreadId: "019f7487-788d-71c1-b883-2a65c3c78274",
      workflowState: "awaiting_acceptance",
    }),
  };
  const runner: JsonCommandRunner = async (_command, args) => {
    const operation = args.slice(0, 3).join(" ");
    if (operation === "task tasks get") return { task: { ...raw } };
    if (operation === "task tasks patch") {
      await new Promise((resolve) => setTimeout(resolve, 20));
      const data = JSON.parse(args[args.indexOf("--data") + 1]) as Record<string, unknown>;
      Object.assign(raw, data);
      revision += 1;
      raw.updated_at = String(revision);
      return {};
    }
    if (args[0] === "task" && args[1] === "+complete") {
      raw.status = "done";
      revision += 1;
      raw.updated_at = String(revision);
      return {};
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };
  const provider = new FeishuTaskProvider({ runner });
  const expectedRevision = revision;
  const [accepted, changed] = await Promise.allSettled([
    provider.updateTask("task-race", {
      status: "completed",
      workflowState: "accepted",
      expectedRevision,
    }),
    provider.updateTask("task-race", {
      status: "in_progress",
      workflowState: "changes_requested",
      reviewNote: "redo",
      expectedRevision,
    }),
  ]);

  assert.deepEqual(new Set([accepted.status, changed.status]), new Set(["fulfilled", "rejected"]));
  const final = await provider.getTask("task-race");
  assert.equal(final?.status, "completed");
  assert.equal(final?.workflowState, "accepted");
});

test("Feishu acceptance retries a partial complete without duplicating its audit", async () => {
  let revision = 1_783_658_500_000;
  let failComplete = true;
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64");
  const raw: Record<string, unknown> = {
    guid: "task-partial-acceptance",
    summary: "Partial acceptance",
    status: "todo",
    created_at: String(revision),
    updated_at: String(revision),
    extra: encode({
      schemaVersion: 4,
      status: "in_progress",
      codexThreadId: "019f7487-788d-71c1-b883-2a65c3c78274",
      workflowState: "awaiting_acceptance",
      acceptanceHistory: [],
    }),
  };
  const runner: JsonCommandRunner = async (_command, args) => {
    const operation = args.slice(0, 3).join(" ");
    if (operation === "task tasks get") return { task: { ...raw } };
    if (operation === "task tasks patch") {
      const data = JSON.parse(args[args.indexOf("--data") + 1]) as Record<string, unknown>;
      Object.assign(raw, data);
      raw.updated_at = String(++revision);
      return {};
    }
    if (args[0] === "task" && args[1] === "+complete") {
      if (failComplete) {
        failComplete = false;
        throw new Error("temporary complete failure");
      }
      raw.status = "done";
      raw.updated_at = String(++revision);
      return {};
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };
  const provider = new FeishuTaskProvider({ runner });
  const expectedRevision = revision;
  const input = {
    source: "workflow" as const,
    confirmed: true,
    acceptedBy: "observer:device",
    expectedRevision,
    auditId: "observer:acceptance-event",
  };

  await assert.rejects(
    () => recordTaskAcceptance(provider, "task-partial-acceptance", input),
    /将自动重试/,
  );
  const partial = await provider.getTask("task-partial-acceptance");
  assert.equal(partial?.status, "todo");
  assert.equal(partial?.workflowState, "accepted");

  const completed = await recordTaskAcceptance(provider, "task-partial-acceptance", input);
  assert.equal(completed.status, "completed");
  assert.equal(completed.workflowState, "accepted");
  assert.equal(completed.acceptanceHistory?.length, 1);
});

test("ordinary Feishu completion resumes its staged native transition", async () => {
  let revision = 1_783_658_510_000;
  let failComplete = true;
  let patchCount = 0;
  const raw: Record<string, unknown> = {
    guid: "task-staged-complete",
    summary: "Staged complete",
    status: "todo",
    created_at: String(revision),
    updated_at: String(revision),
    extra: Buffer.from(JSON.stringify({ schemaVersion: 4, status: "todo" })).toString("base64"),
  };
  const runner: JsonCommandRunner = async (_command, args) => {
    const operation = args.slice(0, 3).join(" ");
    if (operation === "task tasks get") return { task: { ...raw } };
    if (operation === "task tasks patch") {
      const data = JSON.parse(args[args.indexOf("--data") + 1]) as Record<string, unknown>;
      Object.assign(raw, data);
      raw.updated_at = String(++revision);
      patchCount += 1;
      return {};
    }
    if (args[0] === "task" && args[1] === "+complete") {
      if (failComplete) {
        failComplete = false;
        throw new Error("temporary complete failure");
      }
      raw.status = "done";
      raw.updated_at = String(++revision);
      return {};
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };
  const provider = new FeishuTaskProvider({ runner });
  const expectedRevision = revision;

  await assert.rejects(() => provider.completeTask("task-staged-complete", expectedRevision), /自动重试/);
  const completed = await provider.completeTask("task-staged-complete", expectedRevision);

  assert.equal(completed.status, "completed");
  assert.equal(patchCount, 1);
});

test("staged Feishu completion cannot cross a later native task edit", async () => {
  let revision = 1_783_658_515_000;
  let failComplete = true;
  let patchCount = 0;
  const raw: Record<string, unknown> = {
    guid: "task-staged-edit-conflict",
    summary: "Original title",
    status: "todo",
    created_at: String(revision),
    updated_at: String(revision),
    extra: Buffer.from(JSON.stringify({ schemaVersion: 4, status: "todo" })).toString("base64"),
  };
  const runner: JsonCommandRunner = async (_command, args) => {
    const operation = args.slice(0, 3).join(" ");
    if (operation === "task tasks get") return { task: { ...raw } };
    if (operation === "task tasks patch") {
      const data = JSON.parse(args[args.indexOf("--data") + 1]) as Record<string, unknown>;
      Object.assign(raw, data);
      raw.updated_at = String(++revision);
      patchCount += 1;
      return {};
    }
    if (args[0] === "task" && args[1] === "+complete") {
      if (failComplete) {
        failComplete = false;
        throw new Error("temporary complete failure");
      }
      raw.status = "done";
      raw.updated_at = String(++revision);
      return {};
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };
  const provider = new FeishuTaskProvider({ runner });
  const reviewedRevision = revision;

  await assert.rejects(() => provider.completeTask("task-staged-edit-conflict", reviewedRevision), /自动重试/);
  raw.summary = "Edited in Feishu after staging";
  raw.updated_at = String(++revision);

  await assert.rejects(
    () => provider.completeTask("task-staged-edit-conflict", reviewedRevision),
    /已更新/,
  );
  assert.equal(patchCount, 1);
  assert.equal(raw.status, "todo");
});

test("Feishu reopen resumes its staged native transition", async () => {
  let revision = 1_783_658_520_000;
  let failReopen = true;
  let patchCount = 0;
  const raw: Record<string, unknown> = {
    guid: "task-staged-reopen",
    summary: "Staged reopen",
    status: "done",
    created_at: String(revision),
    updated_at: String(revision),
    completed_at: String(revision),
    extra: Buffer.from(JSON.stringify({ schemaVersion: 4, status: "completed" })).toString("base64"),
  };
  const runner: JsonCommandRunner = async (_command, args) => {
    const operation = args.slice(0, 3).join(" ");
    if (operation === "task tasks get") return { task: { ...raw } };
    if (operation === "task tasks patch") {
      const data = JSON.parse(args[args.indexOf("--data") + 1]) as Record<string, unknown>;
      Object.assign(raw, data);
      raw.updated_at = String(++revision);
      patchCount += 1;
      return {};
    }
    if (args[0] === "task" && args[1] === "+reopen") {
      if (failReopen) {
        failReopen = false;
        throw new Error("temporary reopen failure");
      }
      raw.status = "todo";
      raw.updated_at = String(++revision);
      return {};
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };
  const provider = new FeishuTaskProvider({ runner });
  const expectedRevision = revision;

  await assert.rejects(() => provider.reopenTask("task-staged-reopen", expectedRevision), /自动重试/);
  const reopened = await provider.reopenTask("task-staged-reopen", expectedRevision);

  assert.equal(reopened.status, "todo");
  assert.equal(patchCount, 1);
});

test("Feishu completion reconciles a committed patch whose response was lost", async () => {
  let revision = 1_783_658_530_000;
  let losePatchResponse = true;
  let patchCount = 0;
  const raw: Record<string, unknown> = {
    guid: "task-lost-patch-response",
    summary: "Lost patch response",
    status: "todo",
    created_at: String(revision),
    updated_at: String(revision),
    extra: Buffer.from(JSON.stringify({ schemaVersion: 4, status: "todo" })).toString("base64"),
  };
  const runner: JsonCommandRunner = async (_command, args) => {
    const operation = args.slice(0, 3).join(" ");
    if (operation === "task tasks get") return { task: { ...raw } };
    if (operation === "task tasks patch") {
      const data = JSON.parse(args[args.indexOf("--data") + 1]) as Record<string, unknown>;
      Object.assign(raw, data);
      raw.updated_at = String(++revision);
      patchCount += 1;
      if (losePatchResponse) {
        losePatchResponse = false;
        throw new Error("patch response lost after commit");
      }
      return {};
    }
    if (args[0] === "task" && args[1] === "+complete") {
      raw.status = "done";
      raw.updated_at = String(++revision);
      return {};
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };
  const provider = new FeishuTaskProvider({ runner });

  const completed = await provider.completeTask("task-lost-patch-response", revision);

  assert.equal(completed.status, "completed");
  assert.equal(patchCount, 1);
});

test("Feishu completion treats a failed final read as a retryable partial transition", async () => {
  let revision = 1_783_658_540_000;
  let finalRead = false;
  const raw: Record<string, unknown> = {
    guid: "task-final-read-failure",
    summary: "Final read failure",
    status: "todo",
    created_at: String(revision),
    updated_at: String(revision),
    extra: Buffer.from(JSON.stringify({ schemaVersion: 4, status: "todo" })).toString("base64"),
  };
  const runner: JsonCommandRunner = async (_command, args) => {
    const operation = args.slice(0, 3).join(" ");
    if (operation === "task tasks get") {
      if (finalRead) throw new Error("final read unavailable");
      return { task: { ...raw } };
    }
    if (operation === "task tasks patch") {
      const data = JSON.parse(args[args.indexOf("--data") + 1]) as Record<string, unknown>;
      Object.assign(raw, data);
      raw.updated_at = String(++revision);
      return {};
    }
    if (args[0] === "task" && args[1] === "+complete") {
      raw.status = "done";
      raw.updated_at = String(++revision);
      finalRead = true;
      return {};
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };
  const provider = new FeishuTaskProvider({ runner });

  await assert.rejects(
    () => provider.completeTask("task-final-read-failure", revision),
    /自动重试/,
  );
});

test("Feishu completion rejects a successful native response until the target is visible", async () => {
  let revision = 1_783_658_550_000;
  const raw: Record<string, unknown> = {
    guid: "task-lagging-native-state",
    summary: "Lagging native state",
    status: "todo",
    created_at: String(revision),
    updated_at: String(revision),
    extra: Buffer.from(JSON.stringify({ schemaVersion: 4, status: "todo" })).toString("base64"),
  };
  const runner: JsonCommandRunner = async (_command, args) => {
    const operation = args.slice(0, 3).join(" ");
    if (operation === "task tasks get") return { task: { ...raw } };
    if (operation === "task tasks patch") {
      const data = JSON.parse(args[args.indexOf("--data") + 1]) as Record<string, unknown>;
      Object.assign(raw, data);
      raw.updated_at = String(++revision);
      return {};
    }
    if (args[0] === "task" && args[1] === "+complete") return {};
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };
  const provider = new FeishuTaskProvider({ runner });

  await assert.rejects(
    () => provider.completeTask("task-lagging-native-state", revision),
    /尚未反映目标变更/,
  );
});

test("Feishu Pomodoro events stay idempotent when the patch commits but its response is lost", async () => {
  let revision = 1_783_658_600_000;
  let loseFirstResponse = true;
  let patchCount = 0;
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64");
  const raw: Record<string, unknown> = {
    guid: "task-pomodoro-response-loss",
    summary: "Pomodoro response loss",
    status: "todo",
    created_at: String(revision),
    updated_at: String(revision),
    extra: encode({ schemaVersion: 4, completedPomodoros: 0, pomodoroEventIds: [] }),
  };
  const runner: JsonCommandRunner = async (_command, args) => {
    const operation = args.slice(0, 3).join(" ");
    if (operation === "task tasks get") return { task: { ...raw } };
    if (operation === "task tasks patch") {
      const data = JSON.parse(args[args.indexOf("--data") + 1]) as Record<string, unknown>;
      Object.assign(raw, data);
      revision += 1;
      raw.updated_at = String(revision);
      patchCount += 1;
      if (loseFirstResponse) {
        loseFirstResponse = false;
        throw new Error("response lost after commit");
      }
      return {};
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };
  const provider = new FeishuTaskProvider({ runner });

  await assert.rejects(
    () => provider.recordPomodoro("task-pomodoro-response-loss", "event-one"),
    /response lost/,
  );
  const retried = await provider.recordPomodoro("task-pomodoro-response-loss", "event-one");
  assert.equal(retried.completedPomodoros, 1);
  assert.deepEqual(retried.pomodoroEventIds, ["event-one"]);
  assert.equal(patchCount, 1);
});

test("MCP acceptance retries a Feishu partial transition with the reviewed revision", async () => {
  let revision = 1_783_658_700_000;
  let failComplete = true;
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64");
  const raw: Record<string, unknown> = {
    guid: "task-mcp-partial-acceptance",
    summary: "MCP partial acceptance",
    status: "todo",
    created_at: String(revision),
    updated_at: String(revision),
    extra: encode({
      schemaVersion: 4,
      status: "in_progress",
      codexThreadId: "019f7487-788d-71c1-b883-2a65c3c78274",
      workflowState: "awaiting_acceptance",
      acceptanceHistory: [],
    }),
  };
  const runner: JsonCommandRunner = async (_command, args) => {
    const operation = args.slice(0, 3).join(" ");
    if (operation === "task tasks get") return { task: { ...raw } };
    if (operation === "task tasks patch") {
      const data = JSON.parse(args[args.indexOf("--data") + 1]) as Record<string, unknown>;
      Object.assign(raw, data);
      revision += 1;
      raw.updated_at = String(revision);
      return {};
    }
    if (args[0] === "task" && args[1] === "+complete") {
      if (failComplete) {
        failComplete = false;
        throw new Error("temporary complete failure");
      }
      raw.status = "done";
      revision += 1;
      raw.updated_at = String(revision);
      return {};
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };
  const provider = new FeishuTaskProvider({ runner });
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-mcp-partial-"));
  const runtime = createProductivityRuntime({ rootDir, agentId: "mcp-partial-agent" });
  Object.assign(runtime, { tasks: provider });
  const taskTool = createProductivityTools({ getRuntime: () => runtime, agentId: "mcp-partial-agent" })
    .find((tool) => tool.name === "clawmate_task")!;
  const params = {
    action: "accept",
    id: "task-mcp-partial-acceptance",
    confirmed: true,
    expectedRevision: revision,
  };

  const first = JSON.parse((await taskTool.execute("mcp-accept-first", params)).content[0].text);
  assert.equal(first.ok, false);
  assert.equal(first.code, "XINMO_FEISHU_PARTIAL_TRANSITION");
  const second = JSON.parse((await taskTool.execute("mcp-accept-retry", params)).content[0].text);
  assert.equal(second.ok, true);
  assert.equal(second.task.status, "completed");
  assert.equal(second.task.workflowState, "accepted");
  assert.equal(second.task.acceptanceHistory.length, 1);
});

test("task get reports the provider selected by a lazy policy load", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-lazy-provider-name-"));
  const runtime = createProductivityRuntime({ rootDir, agentId: "lazy-provider-agent" });
  const task = await runtime.tasks.createTask({ title: "Load provider before reporting its name" });
  let loaded = false;
  const provider = {
    get name() { return loaded ? "merge" : "feishu"; },
    getTask: async () => {
      loaded = true;
      return task;
    },
  } as unknown as TaskProvider;
  Object.assign(runtime, { tasks: provider });
  const taskTool = createProductivityTools({ getRuntime: () => runtime, agentId: "lazy-provider-agent" })
    .find((tool) => tool.name === "clawmate_task")!;

  const response = JSON.parse((await taskTool.execute("lazy-provider-get", {
    action: "get",
    id: task.id,
  })).content[0].text);

  assert.equal(response.ok, true);
  assert.equal(response.provider, "merge");
  assert.equal(response.task.id, task.id);
});

test("Feishu task provider can list tasks related to the current user", async () => {
  const runner: JsonCommandRunner = async (_command, args) => {
    assert.deepEqual(args.slice(0, 2), ["task", "+get-related-tasks"]);
    assert.ok(args.includes("--include-complete=false"));
    return {
      data: {
        items: [{
          guid: "related-task",
          summary: "由我创建但未分配给我的任务",
          status: "todo",
          created_at: "1783654800000",
          updated_at: "1783658400000",
          members: [],
        }],
        has_more: false,
      },
    };
  };
  const provider = new FeishuTaskProvider({ runner, scope: "related" });
  const tasks = await provider.listTasks({ statuses: ["todo"] });
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].id, "related-task");
});

test("Feishu task provider clears optional task fields explicitly", async () => {
  const initialMetadata = Buffer.from(JSON.stringify({
    schemaVersion: 1,
    priority: 2,
    objectiveId: "objective-1",
    keyResultId: "kr-1",
    estimatedPomodoros: 3,
  })).toString("base64");
  let patchData: Record<string, unknown> | undefined;
  const runner: JsonCommandRunner = async (_command, args) => {
    if (args.slice(0, 3).join(" ") === "task tasks get") {
      return {
        task: {
          guid: "task-guid",
          summary: "Ship Xinmo",
          description: patchData ? "" : "Desktop MVP",
          status: "todo",
          created_at: "1783654800000",
          updated_at: patchData ? "1783658500000" : "1783658400000",
          due: patchData ? {} : { timestamp: "1783741200000", is_all_day: false },
          extra: patchData?.extra ?? initialMetadata,
        },
      };
    }
    if (args.slice(0, 3).join(" ") === "task tasks patch") {
      const dataIndex = args.indexOf("--data");
      patchData = JSON.parse(args[dataIndex + 1]) as Record<string, unknown>;
      return { task: { guid: "task-guid" } };
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };
  const provider = new FeishuTaskProvider({ runner });

  const updated = await provider.updateTask("task-guid", {
    description: null,
    dueAt: null,
    objectiveId: null,
    keyResultId: null,
    estimatedPomodoros: null,
  });

  assert.equal(patchData?.description, "");
  assert.equal(patchData?.due, null);
  const metadata = JSON.parse(Buffer.from(String(patchData?.extra), "base64").toString("utf8"));
  assert.equal(metadata.objectiveId, undefined);
  assert.equal(metadata.keyResultId, undefined);
  assert.equal(metadata.estimatedPomodoros, undefined);
  assert.equal(updated.description, undefined);
  assert.equal(updated.dueAt, undefined);
  assert.equal(updated.objectiveId, undefined);
});

test("Feishu task provider permanently deletes only after explicit confirmation", async () => {
  const calls: string[][] = [];
  const runner: JsonCommandRunner = async (_command, args) => {
    calls.push(args);
    if (args.slice(0, 3).join(" ") === "task tasks get") {
      return {
        task: {
          guid: "task-guid",
          summary: "Delete from Feishu",
          status: "todo",
          created_at: "1783654800000",
          updated_at: "1783658400000",
        },
      };
    }
    if (args.slice(0, 3).join(" ") === "task tasks delete") return {};
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };
  const provider = new FeishuTaskProvider({ runner });

  await assert.rejects(
    () => provider.deleteTask("task-guid", 1_783_658_400_000),
    /需要用户明确确认/,
  );
  assert.equal(calls.length, 0);

  await provider.deleteTask("task-guid", 1_783_658_400_000, true);

  assert.equal(provider.capabilities.delete, true);
  assert.deepEqual(calls[1], [
    "task", "tasks", "delete", "--as", "user",
    "--task-guid", "task-guid", "--format", "json", "--yes",
  ]);
});

test("merge-mode delete propagates a remote lookup failure instead of acknowledging a local no-op", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-delete-routing-"));
  const policy = new ProductivityDataSourcePolicyService({
    rootDir,
    workspaceId: "delete-routing",
    defaultTaskMode: "merge",
  });
  const local = new LocalTaskProvider({ rootDir, workspaceId: "delete-routing" });
  const remote = {
    name: "feishu",
    getTask: async () => { throw new Error("Feishu temporarily unavailable"); },
  } as unknown as TaskProvider;
  const provider = new PolicyTaskProvider(policy, local, remote, remote);

  await assert.rejects(
    () => applyObserverTaskAction(provider, {
      type: "task.delete",
      taskId: "remote-task",
      expectedRevision: 1,
      confirmed: true,
    }),
    /temporarily unavailable/,
  );
});

test("merge-mode exact reads and writes propagate remote lookup failures", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-write-routing-"));
  const workspaceId = "write-routing";
  const policy = new ProductivityDataSourcePolicyService({ rootDir, workspaceId, defaultTaskMode: "merge" });
  const local = new LocalTaskProvider({ rootDir, workspaceId });
  const remote = {
    name: "feishu",
    getTask: async () => { throw new Error("Feishu exact lookup unavailable"); },
  } as unknown as TaskProvider;
  const provider = new PolicyTaskProvider(policy, local, remote, remote);

  await assert.rejects(() => provider.getTask("remote-guid"), /exact lookup unavailable/);
  await assert.rejects(
    () => provider.updateTask("remote-guid", { title: "must retry remotely" }),
    /exact lookup unavailable/,
  );
});

test("merge-mode Provider outage returns Local data with partial read coverage", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-provider-coverage-"));
  const workspaceId = "provider-coverage";
  const policy = new ProductivityDataSourcePolicyService({ rootDir, workspaceId, defaultTaskMode: "merge" });
  const local = new LocalTaskProvider({ rootDir, workspaceId });
  const created = await local.createTask({ title: "离线仍可见" });
  const remote = {
    name: "feishu",
    listTasks: async () => { throw new Error("Feishu read timeout"); },
  } as unknown as TaskProvider;
  const provider = new PolicyTaskProvider(policy, local, remote, remote);

  const tasks = await provider.listTasks();

  assert.equal(tasks[0].id, created.id);
  assert.equal(provider.observerReadCoverage().tasks.status, "partial");
  assert.equal(provider.observerReadCoverage().tasks.errors?.[0].provider, "feishu");
});

test("merge mode collapses one unambiguous local and Feishu logical duplicate", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-logical-merge-"));
  const workspaceId = "logical-merge";
  const policy = new ProductivityDataSourcePolicyService({ rootDir, workspaceId, defaultTaskMode: "merge" });
  const local = new LocalTaskProvider({ rootDir, workspaceId });
  const created = await local.createTask({
    title: "把薪资个税计算口径搞清楚",
    description: "写清工资薪金累计预扣法的输入项与计算顺序，并用一张脱敏工资样例复算到工资单。若有差异，明确缺失的是社保、公积金、专项附加扣除、奖金计税方式还是历史累计数据。",
    priority: 2,
    dueAt: "2026-07-22T18:35:00+08:00",
  });
  const remoteTask: Task = {
    ...created,
    id: "9197f159-47f4-4dd9-8372-73c9aafc6506",
    revision: 1_784_684_581_000,
    createdAt: new Date(Date.parse(created.createdAt) + 45_000).toISOString(),
    updatedAt: new Date(Date.parse(created.updatedAt) + 45_000).toISOString(),
    description: "写清工资薪金累计预扣法，并用一张脱敏工资样例复算到工资单；差异需定位到社保、公积金、专项附加扣除、奖金计税或历史累计数据。",
    priority: 1,
    dueAt: undefined,
    assigneeIds: ["feishu-user"],
    classification: { status: "unclassified", locked: false },
    origin: { type: "feishu", createdAt: new Date(Date.parse(created.createdAt) + 45_000).toISOString() },
    providerRef: {
      provider: "feishu",
      externalId: "9197f159-47f4-4dd9-8372-73c9aafc6506",
      externalUrl: "https://applink.feishu.cn/client/todo/detail?guid=9197f159-47f4-4dd9-8372-73c9aafc6506",
    },
  };
  const remote = {
    name: "feishu",
    listTasks: async () => [remoteTask],
    getTask: async (id: string) => id === remoteTask.id ? remoteTask : null,
  } as unknown as TaskProvider;
  const provider = new PolicyTaskProvider(policy, local, remote, remote);

  const tasks = await provider.listTasks({ statuses: ["todo"] });

  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].id, created.id);
  assert.equal(tasks[0].providerRef?.provider, "local");
  assert.equal(tasks[0].providerRef?.externalUrl, remoteTask.providerRef?.externalUrl);
  assert.deepEqual(tasks[0].assigneeIds, ["feishu-user"]);
  assert.equal(tasks[0].priority, 2);
  assert.equal(tasks[0].dueAt, "2026-07-22T18:35:00+08:00");
  assert.equal(tasks[0].linkedProviderRefs?.[0]?.provider, "feishu");
});

test("merge mode persists logical links and keeps merging after task text changes", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-persistent-links-"));
  const workspaceId = "persistent-links";
  const policy = new ProductivityDataSourcePolicyService({ rootDir, workspaceId, defaultTaskMode: "merge" });
  const local = new LocalTaskProvider({ rootDir, workspaceId });
  const created = await local.createTask({ title: "相同交付", description: "完成同一个交付内容并验收。" });
  let remoteTask: Task = {
    ...created,
    id: "feishu-linked-task",
    createdAt: new Date(Date.parse(created.createdAt) + 1_000).toISOString(),
    updatedAt: new Date(Date.parse(created.updatedAt) + 1_000).toISOString(),
    providerRef: { provider: "feishu", externalId: "feishu-linked-task" },
  };
  const remote = {
    name: "feishu",
    listTasks: async () => [remoteTask],
    getTask: async (id: string) => id === remoteTask.id ? remoteTask : null,
  } as unknown as TaskProvider;
  const first = new PolicyTaskProvider(
    policy, local, remote, remote, new JsonTaskLinkRepository({ rootDir, workspaceId }),
  );
  assert.equal((await first.listTasks()).length, 1);

  remoteTask = { ...remoteTask, title: "飞书侧后来改了标题", description: "文本已经不满足启发式匹配", revision: 2 };
  const afterRestart = new PolicyTaskProvider(
    policy, local, remote, remote, new JsonTaskLinkRepository({ rootDir, workspaceId }),
  );
  const tasks = await afterRestart.listTasks();

  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].id, created.id);
  assert.equal(tasks[0].linkedProviderRefs?.[0]?.externalId, remoteTask.id);
});

test("linked Local and Feishu tasks complete and reopen on both providers", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-linked-status-"));
  const workspaceId = "linked-status";
  const policy = new ProductivityDataSourcePolicyService({ rootDir, workspaceId, defaultTaskMode: "merge" });
  const local = new LocalTaskProvider({ rootDir, workspaceId });
  const created = await local.createTask({ title: "双端任务", description: "同一份任务需要双端一致。" });
  let remoteTask: Task | null = {
    ...created,
    id: "feishu-status-task",
    createdAt: new Date(Date.parse(created.createdAt) + 1_000).toISOString(),
    updatedAt: new Date(Date.parse(created.updatedAt) + 1_000).toISOString(),
    providerRef: { provider: "feishu", externalId: "feishu-status-task" },
  };
  const changeRemote = (status: Task["status"]): Task => {
    if (!remoteTask) throw new Error("remote task missing");
    remoteTask = {
      ...remoteTask,
      status,
      completedAt: status === "completed" ? new Date().toISOString() : undefined,
      revision: remoteTask.revision + 1,
      updatedAt: new Date().toISOString(),
    };
    return remoteTask;
  };
  const remote = {
    name: "feishu",
    listTasks: async () => remoteTask ? [remoteTask] : [],
    getTask: async (id: string) => remoteTask?.id === id ? remoteTask : null,
    completeTask: async () => changeRemote("completed"),
    reopenTask: async () => changeRemote("todo"),
    updateTask: async (_id: string, input: { status?: Task["status"] }) => changeRemote(input.status ?? remoteTask!.status),
    deleteTask: async () => { remoteTask = null; },
  } as unknown as TaskProvider;
  const links = new JsonTaskLinkRepository({ rootDir, workspaceId });
  const provider = new PolicyTaskProvider(policy, local, remote, remote, links);
  await provider.listTasks();

  const completed = await provider.completeTask(created.id, created.revision);
  assert.equal((await local.getTask(created.id))?.status, "completed");
  assert.equal(remoteTask?.status, "completed");

  await provider.reopenTask(created.id, completed.revision);
  assert.equal((await local.getTask(created.id))?.status, "todo");
  assert.equal(remoteTask?.status, "todo");
});

test("linked task deletion requires scope and can preserve either provider copy", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-linked-delete-"));
  const workspaceId = "linked-delete";
  const policy = new ProductivityDataSourcePolicyService({ rootDir, workspaceId, defaultTaskMode: "merge" });
  const local = new LocalTaskProvider({ rootDir, workspaceId });
  const created = await local.createTask({ title: "选择删除范围", description: "关联副本不能被隐式删除。" });
  let remoteTask: Task | null = {
    ...created,
    id: "feishu-delete-task",
    createdAt: new Date(Date.parse(created.createdAt) + 1_000).toISOString(),
    updatedAt: new Date(Date.parse(created.updatedAt) + 1_000).toISOString(),
    providerRef: { provider: "feishu", externalId: "feishu-delete-task" },
  };
  const remote = {
    name: "feishu",
    listTasks: async () => remoteTask ? [remoteTask] : [],
    getTask: async (id: string) => remoteTask?.id === id ? remoteTask : null,
    deleteTask: async () => { remoteTask = null; },
  } as unknown as TaskProvider;
  const provider = new PolicyTaskProvider(
    policy, local, remote, remote, new JsonTaskLinkRepository({ rootDir, workspaceId }),
  );
  await provider.listTasks();

  await assert.rejects(
    () => provider.deleteTask(created.id, created.revision, true),
    /必须选择仅本地、仅飞书或两端/,
  );
  await provider.deleteTask(created.id, created.revision, true, "feishu");

  assert.notEqual(await local.getTask(created.id), null);
  assert.equal(remoteTask, null);
});

test("merge mode keeps same-title tasks separate when duplicate evidence is weak", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-logical-merge-safe-"));
  const workspaceId = "logical-merge-safe";
  const policy = new ProductivityDataSourcePolicyService({ rootDir, workspaceId, defaultTaskMode: "merge" });
  const local = new LocalTaskProvider({ rootDir, workspaceId });
  const created = await local.createTask({
    title: "每周复盘",
    description: "复盘本周项目交付、风险和下周计划。",
  });
  const remoteTask: Task = {
    ...created,
    id: "remote-weekly-review",
    createdAt: new Date(Date.parse(created.createdAt) + 20 * 60_000).toISOString(),
    updatedAt: new Date(Date.parse(created.updatedAt) + 20 * 60_000).toISOString(),
    description: "复盘另一条业务线的销售数据。",
    providerRef: { provider: "feishu", externalId: "remote-weekly-review" },
  };
  const remote = {
    name: "feishu",
    listTasks: async () => [remoteTask],
  } as unknown as TaskProvider;
  const provider = new PolicyTaskProvider(policy, local, remote, remote);

  assert.equal((await provider.listTasks()).length, 2);
});

test("merge-mode delete routes local task ids without probing Feishu", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-local-delete-routing-"));
  const workspaceId = "local-delete-routing";
  const policy = new ProductivityDataSourcePolicyService({ rootDir, workspaceId, defaultTaskMode: "merge" });
  const local = new LocalTaskProvider({ rootDir, workspaceId });
  const created = await local.createTask({ title: "Confirmed local delete" });
  let remoteLookupCalled = false;
  const remote = {
    name: "feishu",
    getTask: async () => {
      remoteLookupCalled = true;
      throw new Error("Feishu must not receive local task ids");
    },
  } as unknown as TaskProvider;
  const provider = new PolicyTaskProvider(policy, local, remote, remote);

  await provider.deleteTask(created.id, created.revision, true);

  assert.equal(remoteLookupCalled, false);
  assert.equal(await local.getTask(created.id), null);
});

test("merge mode returns the same manual acceptance state as its local owner", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-acceptance-routing-"));
  const workspaceId = "acceptance-routing";
  const policy = new ProductivityDataSourcePolicyService({ rootDir, workspaceId, defaultTaskMode: "merge" });
  const local = new LocalTaskProvider({ rootDir, workspaceId });
  const remote = { name: "feishu", getTask: async () => null } as unknown as TaskProvider;
  const provider = new PolicyTaskProvider(policy, local, remote, remote);
  const created = await local.createTask({
    title: "Merge-owned local task",
    codexThreadId: "019f7487-788d-71c1-b883-2a65c3c78274",
    workflowState: "defining",
  });

  const accepted = await recordTaskAcceptance(provider, created.id, {
    source: "manual",
    confirmed: true,
    acceptedBy: "test-user",
    note: "历史验收补录",
  });
  const localResult = await local.getTask(created.id);
  const mergeResult = await provider.getTask(created.id);

  assert.equal(accepted.status, "completed");
  assert.equal(localResult?.workflowState, "accepted");
  assert.deepEqual(mergeResult, localResult);
});

test("Feishu OKR provider resolves the current cycle and latest KR progress", async () => {
  const calls: string[][] = [];
  const runner: JsonCommandRunner = async (_command, args) => {
    calls.push(args);
    if (args[0] === "auth") return { identities: { user: { openId: "ou_current" } } };
    if (args.includes("+cycle-list")) {
      return {
        cycles: [{
          id: "cycle-1",
          start_time: "2026-07-01 00:00:00",
          end_time: "2026-09-30 23:59:59",
          cycle_status: "normal",
        }],
      };
    }
    if (args.includes("+cycle-detail")) {
      return {
        objectives: [{
          id: "objective-1",
          cycle_id: "cycle-1",
          create_time: "1782864000000",
          update_time: "1782867600000",
          content: content("Launch Xinmo"),
          notes: content("Desktop and companion"),
          url: "https://applink.feishu.cn/client/okr/objective?objective_id=objective-1",
          weight: 1,
          key_results: [{
            id: "kr-1",
            objective_id: "objective-1",
            create_time: "1782864000000",
            update_time: "1782867600000",
            content: content("Complete desktop MVP"),
            app_link: "https://applink.feishu.cn/client/okr/key-result?key_result_id=kr-1",
            weight: 0.5,
            score: 0.2,
          }],
        }],
      };
    }
    if (args.includes("+progress-list")) {
      return { progress: [{ modify_time: "2026-07-10 10:00:00", progress_rate: { percent: 55, status: "normal" } }] };
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };
  const provider = new FeishuOkrProvider({
    runner,
    now: () => new Date("2026-07-10T09:00:00+08:00"),
    okrWebBaseUrl: "https://workspace.feishu.cn",
    okrWebUserId: "7657000000000000000",
  });
  const objectives = await provider.listObjectives();
  const keyResults = await provider.listKeyResults();
  assert.equal(objectives[0].title, "Launch Xinmo");
  assert.equal(
    objectives[0].providerRef?.externalUrl,
    "https://workspace.feishu.cn/okr/user/7657000000000000000/?from=app_center_landing&okrId=objective-1&params=2",
  );
  assert.equal(keyResults[0].progress, 55);
  assert.equal(
    keyResults[0].providerRef?.externalUrl,
    "https://workspace.feishu.cn/okr/user/7657000000000000000/?from=app_center_landing&okrId=objective-1&params=2",
  );
  assert.ok(calls.some((args) => args.includes("+cycle-list")));
});

test("Toggl time provider preserves task linkage in an internal tag", async () => {
  const runner: JsonCommandRunner = async (_command, args) => {
    if (args[1] === "start") {
      const tagIndex = args.indexOf("--tags");
      return {
        id: 42,
        description: "Implement menu bar timer",
        start: "2026-07-10T01:00:00Z",
        stop: null,
        duration: -1,
        tags: tagIndex >= 0 ? [args[tagIndex + 1]] : [],
        project: { id: 1, name: "Xinmo" },
      };
    }
    if (args[1] === "list") {
      return [{
        id: 42,
        description: "Implement menu bar timer",
        start: "2026-07-10T01:00:00Z",
        stop: "2026-07-10T01:25:00Z",
        duration: 1500,
        tags: ["xinmo-task:dGFzay0x"],
        project: { id: 1, name: "Xinmo" },
      }];
    }
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  };
  const provider = new TogglTimeProvider({ runner, now: () => new Date("2026-07-10T01:25:00Z") });
  const started = await provider.start({ taskId: "task-1", description: "Implement menu bar timer", project: "Xinmo" });
  assert.equal(started.taskId, "task-1");
  const report = await provider.report({ since: "2026-07-10T01:00:00Z", until: "2026-07-10T02:00:00Z" });
  assert.equal(report.totalSeconds, 1500);
  assert.equal(report.byTask["task-1"], 1500);
});

test("runtime selects replaceable Feishu and Toggl providers from config", () => {
  const runtime = createProductivityRuntime({
    okrProvider: "feishu",
    taskProvider: "feishu",
    timeProvider: "toggl",
    providerConfigs: {
      feishu: { command: "lark-cli" },
      toggl: { command: "toggl" },
    },
  });
  assert.equal(runtime.okr.name, "feishu");
  assert.equal(runtime.tasks.name, "feishu");
  assert.equal(runtime.time.name, "toggl");
});
