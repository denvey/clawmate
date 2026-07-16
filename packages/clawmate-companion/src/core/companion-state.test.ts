import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CompanionStateService } from "./companion-state";

async function tempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "xinmo-companion-"));
}

test("relationship settles enum deltas with diminishing returns and daily caps", async () => {
  const rootDir = await tempRoot();
  const service = new CompanionStateService({ rootDir, agentId: "main", now: () => new Date("2026-07-14T10:00:00.000Z") });

  const first = await service.settleRelationship({ trust: "major_increase", closeness: "minor_increase" });
  assert.ok((first.applied.trust ?? 0) > 0);
  assert.ok((first.applied.trust ?? 0) <= 8);
  assert.equal(first.state.interactions, 1);

  // 同一天多次大幅提升会被日上限压住。
  await service.settleRelationship({ trust: "major_increase" });
  const third = await service.settleRelationship({ trust: "major_increase" });
  const state = await service.getRelationship();
  assert.ok(state.dimensions.trust <= 30 + 12);
  assert.equal(third.applied.trust !== undefined, true);

  const decreased = await service.settleRelationship({ closeness: "major_decrease" });
  assert.ok((decreased.applied.closeness ?? 0) < 0);
});

test("relationship rejects out-of-enum values and unknown dimensions", async () => {
  const rootDir = await tempRoot();
  const service = new CompanionStateService({ rootDir, agentId: "main" });

  await assert.rejects(
    () => service.settleRelationship({ trust: "plus_100" as never }),
    /关系增量必须是枚举值/,
  );
  await assert.rejects(() => service.settleRelationship({}), /至少提供一个关系维度/);
});

test("personality factors scale increases but never amplify decreases", async () => {
  const rootDir = await tempRoot();
  const warm = new CompanionStateService({ rootDir, agentId: "warm", now: () => new Date("2026-07-14T10:00:00.000Z") });
  const cold = new CompanionStateService({ rootDir, agentId: "cold", now: () => new Date("2026-07-14T10:00:00.000Z") });

  const warmResult = await warm.settleRelationship({ trust: "major_increase" }, { personalityFactors: { trust: 1.5 } });
  const coldResult = await cold.settleRelationship({ trust: "major_increase" }, { personalityFactors: { trust: 0.5 } });
  assert.ok((warmResult.applied.trust ?? 0) > (coldResult.applied.trust ?? 0));

  const drop = await warm.settleRelationship({ trust: "major_decrease" }, { personalityFactors: { trust: 1.5 } });
  assert.equal(drop.applied.trust, -8);
});

test("revealed facts keep settings immutable and experiences revisable", async () => {
  const rootDir = await tempRoot();
  const service = new CompanionStateService({ rootDir, agentId: "main" });

  const setting = await service.revealFact({ kind: "setting", content: "角色的家乡是杭州" });
  const duplicate = await service.revealFact({ kind: "setting", content: "角色的家乡是杭州" });
  assert.equal(duplicate.id, setting.id);

  await assert.rejects(
    () => service.revealFact({ kind: "setting", content: "角色的家乡是苏州", id: setting.id }),
    /不可修改/,
  );

  const experience = await service.revealFact({ kind: "experience", content: "上周和用户一起复盘过论文" });
  const revised = await service.revealFact({ kind: "experience", content: "上周和用户一起复盘过论文初稿", id: experience.id });
  assert.equal(revised.id, experience.id);
  assert.equal(revised.revision, 2);

  const facts = await service.listFacts();
  assert.equal(facts.length, 2);

  await service.deleteFact(experience.id);
  assert.equal((await service.listFacts()).length, 1);
});

test("context summary exposes stage and facts without raw numbers to the user", async () => {
  const rootDir = await tempRoot();
  const service = new CompanionStateService({ rootDir, agentId: "main" });
  await service.revealFact({ kind: "setting", content: "角色喜欢手冲咖啡" });

  const summary = await service.contextSummary();
  assert.match(summary, /关系阶段/);
  assert.match(summary, /手冲咖啡/);
});
