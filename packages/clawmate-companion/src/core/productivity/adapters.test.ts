import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { JsonCommandRunner } from "./cli";
import { ProductivityDataSourcePolicyService } from "./data-source-policy";
import { FeishuOkrProvider } from "./feishu-okr-provider";
import { FeishuTaskProvider } from "./feishu-task-provider";
import { LocalTaskProvider } from "./local-providers";
import { applyObserverTaskAction } from "./observer-task-actions";
import { PolicyTaskProvider } from "./policy-providers";
import type { TaskProvider } from "./ports";
import { createProductivityRuntime } from "./runtime";
import { TogglTimeProvider } from "./toggl-time-provider";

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
