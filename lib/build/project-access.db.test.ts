import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import { readDesignSystem, recordDesignSystem } from "./design-system-store";
import { externalCommand, externalId, setStory, trackExternal } from "./external";
import { projectForDatabaseOperator, projectIdOf, type BuildProjectContext } from "./project-access";
import { storyInput } from "./story";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const threadId = "aae9bb82-2add-42db-970f-0d7370ea0981";
const spec = {
  title: "Test", outcome: "Visible", reason: "Synthetic", scope: ["lib/fixture/"], nodeIds: ["page"],
  acceptance: ["Checked"], baseRevision: "a".repeat(40), endpoint: "review", taskType: "implementation",
  profileId: "external-t3", quality: 3, tools: ["git-read"], owner: "estio-build",
};
const registration = externalCommand.parse({ threadId, spec, status: "working", note: "First" });
const story = storyInput.parse({ concept: "Read this" });
const design = { action: "design-system", id: "form" } as const;

test("pilot reports, stories and Design share the existing lock and preserve other state", { skip: !bin }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql, url, dir } = fixture;
  const { admin } = await buildTestAdmin(t, fixture, "admin");
  const { mutate, operator } = await import("./store");
  const { POST } = await import("../../app/api/build/external/route");
  const project = projectForDatabaseOperator();
  const projectId = projectIdOf(project);
  const id = externalId(threadId);
  process.env.BUILD_EXTERNAL_SECRET = randomBytes(32).toString("hex");
  const report = async (input: unknown) => {
    const response = await POST(new Request("https://estio.co/api/build/external", {
      method: "POST", headers: { host: "estio.co", authorization: `Bearer ${process.env.BUILD_EXTERNAL_SECRET}` },
      body: JSON.stringify(input),
    }));
    assert.equal(response.headers.get("cache-control"), "no-store");
    return { status: response.status, body: await response.json() };
  };
  const cli = (input: unknown, database = url) => spawnSync(process.execPath, ["--import", "tsx", "scripts/build-external.ts", "--database"], {
    env: { NODE_ENV: "test", PATH: process.env.PATH, HOME: dir, TMPDIR: dir, DATABASE_URL: database, DIRECT_URL: database },
    encoding: "utf8", input: JSON.stringify(input),
  });

  await t.test("forged, copied and missing contexts cannot even bootstrap control", async () => {
    assert.ok(Object.isFrozen(project));
    for (const forged of [undefined, null, {}, { projectId }, { ...project }, { projectId: "other" }] as BuildProjectContext[]) {
      await assert.rejects(mutate(forged, async () => assert.fail()), /Invalid Build project/);
      await assert.rejects(readDesignSystem(db, forged), /Invalid Build project/);
      await assert.rejects(recordDesignSystem(db, forged, design, "worker"), /Invalid Build project/);
      await assert.rejects(trackExternal(db, forged, registration), /Invalid Build project/);
      await assert.rejects(setStory(db, forged, id, story, "owner"), /Invalid Build project/);
    }
    assert.equal(await db.buildControl.count(), 0);
    assert.equal(await db.buildJob.count(), 0);
  });

  await t.test("authorized operator and reporter share a paused pilot with no membership", async () => {
    assert.equal(await readDesignSystem(db, project), null);
    await mutate(project, async tx => {
      const [probe] = await db.$queryRaw<{ acquired: boolean }[]>`SELECT pg_try_advisory_xact_lock(741903211) AS acquired`;
      assert.equal(probe.acquired, false);
      await tx.buildControl.update({ where: { projectId, id: "build" }, data: { worker: { keep: true } } });
    });
    await operator(admin, design);
    assert.equal((await readDesignSystem(db, project))?.by, "admin");
    assert.deepEqual(await report({ ...design, id: null }), { status: 200, body: { designSystem: null } });
    assert.equal(await readDesignSystem(db, project), null);
    const control = await db.buildControl.findUniqueOrThrow({ where: { projectId, id: "build" } });
    assert.deepEqual(control.worker, { keep: true, memory: [] });
    assert.equal(control.paused, true);
    assert.equal(await db.buildProjectMember.count(), 0);
    await db.buildNode.create({ data: { projectId, id: "page", spec: {} } });
    assert.deepEqual(await report(registration), { status: 200, body: { id, revision: 1, state: "external-working", link: `/dearbuild#${id}` } });
    // Preserve the existing generic API failure. No IDs, scope or current revision.
    assert.deepEqual(await report(registration), {
      status: 500, body: { error: "Build request failed; check database readiness and reload" },
    });
    const job = await db.buildJob.findUniqueOrThrow({ where: { projectId, id } });
    assert.equal(job.approval, null);
    assert.equal(job.leaseToken, null);
    assert.equal(job.workerId, null);
    await db.buildJob.update({ where: { projectId, id }, data: { checkpoint: {
      ...(job.checkpoint as object), t3: { threadId, extra: true }, evidence: ["stay"], other: { keep: true },
    } } });
    await operator(admin, { action: "story", id, story });
    assert.equal((await report({ action: "story", id, story })).body.story.by, "worker");
  });

  await t.test("an ordinary approved job keeps its revision, approval and checkpoint when a story changes", async () => {
    const ordinary = await db.buildJob.create({ data: {
      projectId, key: "ordinary", state: "approved", revision: 7, spec,
      approval: { revision: 7 }, checkpoint: { talkId: "opaque", result: { status: "returned" } },
    } });
    const updated = await report({ action: "story", id: ordinary.id, story });
    assert.equal(updated.status, 200);
    assert.deepEqual(Object.keys(updated.body).sort(), ["id", "link", "story"]);
    const stored = await db.buildJob.findUniqueOrThrow({ where: { projectId, id: ordinary.id } });
    assert.deepEqual(stored, { ...ordinary, updatedAt: stored.updatedAt,
      checkpoint: { ...(ordinary.checkpoint as object), story: updated.body.story } });
  });

  await t.test("independent transactions race the same revision and an unversioned story", async () => {
    const update = (note: string) => db.$transaction(tx => trackExternal(tx, project,
      externalCommand.parse({ threadId, revision: 1, status: "done", note, evidence: ["Reported"] })));
    const writes = await Promise.allSettled([update("One"), update("Two"),
      db.$transaction(tx => setStory(tx, project, id, story, "owner"))]);
    assert.equal(writes[2].status, "fulfilled");
    assert.equal(writes.filter(w => w.status === "fulfilled").length, 2);
    const rejected = writes.find(w => w.status === "rejected");
    assert.match(rejected?.reason.message, /revision conflict/);
    const job = await db.buildJob.findUniqueOrThrow({ where: { id, projectId } });
    assert.equal(job.revision, 2);
    assert.equal(job.state, "external-done");
    assert.deepEqual(job.spec, spec);
    assert.equal(job.approval, null);
    assert.equal(job.attempt, null);
    assert.equal(job.leaseUntil, null);
    const checkpoint = job.checkpoint as {
      external: { history: { note: string }[] }; t3: object; evidence: string[]; other: object; story: { by: string };
    };
    assert.equal(checkpoint.external.history.length, 2);
    assert.equal(checkpoint.external.history[0].note, "First");
    assert.deepEqual(checkpoint.t3, { threadId, extra: true });
    assert.deepEqual(checkpoint.evidence, ["stay"]);
    assert.deepEqual(checkpoint.other, { keep: true });
    assert.equal(checkpoint.story.by, "owner");
    const result = cli({ threadId, revision: 2, status: "blocked", note: "CLI" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).revision, 3);
  });

  await t.test("foreign IDs, keys and JSON node links never expose or update another record", async () => {
    // LIKE copies columns and uniqueness, without foreign keys. These isolated tables
    // can hold hostile project IDs without changing the pilot or adding a project.
    sql("-c", `CREATE SCHEMA hostile;
      CREATE TABLE hostile."BuildControl" (LIKE public."BuildControl" INCLUDING ALL);
      CREATE TABLE hostile."BuildNode" (LIKE public."BuildNode" INCLUDING ALL);
      CREATE TABLE hostile."BuildJob" (LIKE public."BuildJob" INCLUDING ALL);`);
    const database = url + "&schema=hostile";
    const isolated = new PrismaClient({ datasourceUrl: database });
    try {
      const foreign = { projectId: "other" };
      const marker = "foreign-private-value";
      const otherControl = await isolated.buildControl.create({ data: { ...foreign, id: "build", worker: {
        designSystem: { id: "form", by: marker, at: "today" },
      } } });
      await isolated.buildNode.create({ data: { ...foreign, id: "page", spec: { title: marker } } });
      const otherJob = await isolated.buildJob.create({ data: {
        ...foreign, id, key: id, spec, state: "external-working", checkpoint: { private: marker },
      } });
      assert.equal(await readDesignSystem(isolated, project), null);
      await assert.rejects(isolated.$transaction(tx => recordDesignSystem(tx, project, design, "worker")), { code: "P2025" });
      await assert.rejects(isolated.$transaction(tx => setStory(tx, project, id, story, "owner")), /^Error: Build record not found$/);
      await assert.rejects(isolated.$transaction(tx => trackExternal(tx, project, registration)), /Build record not found/);
      await assert.rejects(isolated.$transaction(tx => trackExternal(tx, project, {
        ...registration, spec: { ...registration.spec!, nodeIds: [] },
      })), /revision conflict/);
      const update = { threadId, status: "working", revision: 1, note: "Cannot write" };
      await assert.rejects(isolated.$transaction(tx => trackExternal(tx, project, externalCommand.parse(update))), /record missing/);
      const result = cli(update, database);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      assert.doesNotMatch(result.stderr, /foreign-private-value|other|external-t3/);
      assert.deepEqual(await isolated.buildJob.findMany(), [otherJob]);
      assert.deepEqual(await isolated.buildControl.findMany(), [otherControl]);
    } finally { await isolated.$disconnect(); }
    assert.equal(await db.buildProject.count(), 1);
    assert.equal(await db.buildProjectMember.count(), 0);
  });
});
