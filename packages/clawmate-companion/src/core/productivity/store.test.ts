import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { JsonCollectionStore } from "./store";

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
