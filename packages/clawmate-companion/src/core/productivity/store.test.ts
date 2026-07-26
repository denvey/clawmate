import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { JsonCollectionStore } from "./store";

const execFileAsync = promisify(execFile);

test("workspace store returns the legacy collection after migrating it", async () => {
  const openClawHome = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-store-migration-"));
  const previousHome = process.env.OPENCLAW_HOME;
  process.env.OPENCLAW_HOME = openClawHome;

  try {
    const legacyDir = path.join(openClawHome, "xinmo", "agents", "legacy-agent");
    await fs.mkdir(legacyDir, { recursive: true });
    await fs.writeFile(path.join(legacyDir, "tasks.json"), JSON.stringify({
      schemaVersion: 1,
      updatedAt: "2026-07-17T00:00:00.000Z",
      items: [{ id: "legacy-task" }],
    }));

    const store = new JsonCollectionStore<{ id: string }>({
      workspaceId: "personal",
      legacyAgentId: "legacy-agent",
      fileName: "tasks.json",
    });

    assert.deepEqual(await store.list(), [{ id: "legacy-task" }]);
    const migrated = JSON.parse(await fs.readFile(store.filePath, "utf8")) as { items: Array<{ id: string }> };
    assert.deepEqual(migrated.items, [{ id: "legacy-task" }]);
  } finally {
    if (previousHome === undefined) delete process.env.OPENCLAW_HOME;
    else process.env.OPENCLAW_HOME = previousHome;
    await fs.rm(openClawHome, { recursive: true, force: true });
  }
});

test("stores serialize writes across instances targeting the same file", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-store-shared-"));
  try {
    const first = new JsonCollectionStore<{ id: string }>({ rootDir, agentId: "agent", fileName: "tasks.json" });
    const second = new JsonCollectionStore<{ id: string }>({ rootDir, agentId: "agent", fileName: "tasks.json" });

    await Promise.all([
      first.transaction(async (items) => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { items: [...items, { id: "first" }], result: undefined };
      }),
      second.transaction((items) => ({ items: [...items, { id: "second" }], result: undefined })),
    ]);

    assert.deepEqual((await first.list()).map((item) => item.id), ["first", "second"]);
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
});

test("stores serialize writes across Node processes", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "xinmo-store-process-"));
  const modulePath = new URL("./store.ts", import.meta.url).pathname;
  const script = `
    import { JsonCollectionStore } from ${JSON.stringify(modulePath)};
    const store = new JsonCollectionStore({ rootDir: process.argv[1], agentId: "agent", fileName: "tasks.json" });
    await store.transaction(async (items) => {
      await new Promise((resolve) => setTimeout(resolve, 80));
      return { items: [...items, { id: process.argv[2] }], result: undefined };
    });
  `;
  try {
    await Promise.all(["first", "second"].map((id) => execFileAsync(process.execPath, [
      "--import", "tsx", "--input-type=module", "-e", script, rootDir, id,
    ])));
    const store = new JsonCollectionStore<{ id: string }>({ rootDir, agentId: "agent", fileName: "tasks.json" });
    assert.deepEqual(new Set((await store.list()).map((item) => item.id)), new Set(["first", "second"]));
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
});
