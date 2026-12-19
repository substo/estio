import assert from "node:assert/strict";
import test from "node:test";
import { projectForDatabaseOperator, projectIdOf } from "./project-access";
import { buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("release, quota and document reports use only the trusted project control", { skip: !bin }, async t => {
  const { db, sql } = await buildTestDatabase(t, bin!);
  const { worker, workerCommand, guidanceDoc } = await import("./store");
  const project = projectForDatabaseOperator(), projectId = projectIdOf(project);
  const send = async (command: object) => worker(project, workerCommand.parse({ workerId: "fixture", ...command }));
  const read = (id = "build") => db.buildControl.findUniqueOrThrow({ where: { id } });
  const doc = { path: "guide.md", text: "Pilot" };
  const sha = "a".repeat(40);
  const hit = { observedAt: new Date(Date.now() - 60000).toISOString() };
  const reading = { remaining: 75, at: new Date().toISOString(), windows: [] };
  const usage = { recovered: reading, low: { ...reading, remaining: 3 }, older: { ...reading, at: hit.observedAt },
    stale: { ...reading, at: new Date(Date.now() - 3600000).toISOString() }, future: { ...reading, at: new Date(Date.now() + 3600000).toISOString() } };
  const commands = [{ action: "usage", usage }, { action: "docs", files: [doc] }, { action: "release-candidate", sha }];
  const unrelated = { workerAdmission: { id: "preserved" }, memory: [{ text: "Pilot note" }], head: "c".repeat(40) };
  const foreign = { projectId: "other", worker: { canonicalHead: "b".repeat(40), docs: { files: [{ ...doc, text: "Private" }] },
    usage: { recovered: reading }, quotaBuckets: { recovered: hit }, memory: [{ text: "Private" }] } };
  await t.test("forged context and selectors cannot bootstrap a control", async () => {
    for (const command of commands) {
      const input = { ...command, workerId: "fixture" };
      assert.equal(workerCommand.safeParse({ ...input, projectId }).success, false);
      await assert.rejects(worker({ ...project }, workerCommand.parse(input)), /Invalid Build project context/);
    }
    assert.equal(await db.buildControl.count(), 0);
  });

  // Exercise the real migrated table and guard before introducing incompatible synthetic rows.
  await t.test("preserve metadata, queue and policy while clearing only a newer fresh limit", async () => {
    const held = { low: hit, older: hit, stale: { observedAt: new Date(Date.now() - 7200000).toISOString() }, future: hit, missing: hit };
    await db.buildControl.create({ data: { projectId, paused: true, revision: 3, worker: { ...unrelated, quotaBuckets: { ...held, recovered: hit } } } });
    for (const command of commands) assert.deepEqual(await send(command), { ok: true });
    const control = await read();
    assert.equal(control.paused, true);
    assert.equal(control.revision, 3);
    const meta = control.worker as Record<string, unknown>;
    for (const [k, v] of Object.entries({ ...unrelated, canonicalHead: sha, id: "fixture", quotaBuckets: held, usage })) {
      assert.deepEqual(meta[k], v);
    }
    assert.equal(typeof meta.lastSeenAt, "string");
    assert.deepEqual(await guidanceDoc(project, doc.path), doc);
  });

  sql("-c", `CREATE SCHEMA original;
    ALTER TABLE public."BuildControl" SET SCHEMA original;
    CREATE TABLE public."BuildControl" (LIKE original."BuildControl" INCLUDING ALL)`);
  await t.test("the legacy global key cannot redirect any report to a foreign control", async () => {
    const saved = await db.buildControl.create({ data: foreign });
    for (const command of commands) {
      await assert.rejects(send(command));
      assert.deepEqual(await read(), saved);
    }
    await assert.rejects(guidanceDoc(project, doc.path));
    await db.buildControl.delete({ where: { id: "build" } });
  });

  await t.test("concurrent reports retain one another and leave foreign quotas, docs and revision intact", async () => {
    const saved = await db.buildControl.create({ data: { ...foreign, id: "other" } });
    await Promise.all(commands.map(send));
    const local = await read();
    assert.equal(local.projectId, projectId);
    const meta = local.worker as Record<string, unknown>;
    assert.equal(meta.canonicalHead, sha);
    assert.deepEqual(meta.usage, usage);
    assert.deepEqual(meta.quotaBuckets, {});
    assert.deepEqual(await guidanceDoc(project, doc.path), doc);
    assert.doesNotMatch(JSON.stringify(meta), /Private/);
    assert.deepEqual(await read("other"), saved);
  });
});
