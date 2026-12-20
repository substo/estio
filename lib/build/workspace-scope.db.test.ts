import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { jobSpec, nodeSpec, profilesSpec } from "./contract";
import { projectForDatabaseOperator, projectIdOf, type BuildProjectContext } from "./project-access";
import { planKey } from "./talk-policy";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const page = nodeSpec.parse({ kind: "page", name: "Library", app: "both", product: "studio", purpose: "Browse",
  intent: "Keep notes", journey: "Add source", observed: "Ready", sourceRefs: ["lib/page.ts"], sourceRevision: "abc",
  freshness: "unknown", checks: [], coverage: "confirmed" });
const spec = jobSpec.parse({ title: "Test", reason: "Synthetic", outcome: "Checked", scope: ["lib/page.ts"], nodeIds: ["page"],
  acceptance: ["Checked"], baseRevision: "a".repeat(40), endpoint: "review", taskType: "implementation",
  profileId: "auto", quality: 2, tools: ["git-read", "code-write"], owner: "estio-build" });
const profiles = profilesSpec.parse([{ id: "fake", enabled: true, model: "fake", account: "test", provider: "fake",
  billing: "subscription", options: {}, quotaBucket: "test", taskTypes: ["implementation", "review"], tools: spec.tools,
  dataScope: "estio-repository", quality: 2, concurrency: 1, maxAttempts: 1, fallbacks: [] }]);

test("project-bound workspace reads, changes and approvals", { skip: !bin }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { admin } = await buildTestAdmin(t, fixture);
  const { addMemory, mutateAsOperator, guidanceDoc, jobFile, json, operator, operatorCommand, routed, snapshot } = await import("./store");
  const project = projectForDatabaseOperator(), projectId = projectIdOf(project);
  const send = (input: unknown) => operator(admin, operatorCommand.parse(input));
  const readControl = () => db.buildControl.findUniqueOrThrow({ where: { id: "build" } });
  const readJob = (id: string) => db.buildJob.findUniqueOrThrow({ where: { id } });
  const marker = "foreign-private", secret = "server-private";
  const safe = (value: unknown) => assert.doesNotMatch(JSON.stringify(value), /foreign-private|server-private|leaseToken|leaseUntil|workerAdmission/);

  await t.test("forged contexts cannot read, bootstrap control, route or approve", async () => {
    for (const fake of [undefined, null, {}, { projectId }, { ...project }, { projectId: "other" }] as BuildProjectContext[]) {
      const bad = /Invalid Build project context/;
      await assert.rejects(snapshot(fake), bad);
      await assert.rejects(guidanceDoc(fake, "guide"), bad);
      await assert.rejects(jobFile(fake, "job", "path"), bad);
      await assert.rejects(operator({ ...admin, project: fake }, { action: "pause", paused: false }), /Operator required/);
      await assert.rejects(addMemory(db, fake, []), bad);
      await assert.rejects(routed(db, fake, {} as never, spec), bad);
      await assert.rejects(mutateAsOperator({ ...admin, project: fake }, async () => assert.fail()), /Operator required/);
    }
    await assert.rejects(send({ action: "approve", id: "missing", revision: 1 }));
    assert.equal(await db.buildControl.count(), 0);
    assert.equal((await snapshot(project)).control, null);
  });

  // Preserve the migrated tables including their constraints. Only these private
  // copies admit deliberately inconsistent IDs and graph endpoints.
  sql("-c", 'CREATE SCHEMA original');
  for (const name of ["BuildControl", "BuildNode", "BuildEdge", "BuildJob", "BuildTalk"]) {
    sql("-c", `ALTER TABLE public."${name}" SET SCHEMA original;
      CREATE TABLE public."${name}" (LIKE original."${name}" INCLUDING ALL)`);
  }
  const other = { projectId: "other" };
  const doc = { path: "guide", text: "read me" }, file = { path: "lib/page.ts", text: "checked", change: "added" };
  const review = [{ ...file, workerAdmission: secret }];
  const now = new Date().toISOString();
  const worker = { docs: { files: [{ ...doc, workerAdmission: secret }] }, workerAdmission: secret, head: spec.baseRevision,
    daily: { enabled: false, grantId: secret }, usage: { test: { at: now, remaining: 90, windows: [] } } };
  await t.test("foreign control never supplies a document or accepts an operator write", async () => {
    const foreign = await db.buildControl.create({ data: { ...other, worker: { docs: { files: [{ ...doc, text: marker }] } } } });
    assert.equal((await snapshot(project)).control, null);
    await assert.rejects(guidanceDoc(project, doc.path), /Document not reported/);
    await assert.rejects(send({ action: "pause", paused: false }));
    assert.deepEqual(await readControl(), foreign);
    await db.buildControl.delete({ where: { id: foreign.id } });
  });

  await db.buildControl.create({ data: { projectId, profiles, worker } });
  await send({ action: "node", id: "page", revision: 0, spec: page });
  await db.buildNode.create({ data: { ...other, id: "other", spec: { ...page, name: marker } } });
  const evidence = { source: "owner", revision: "a", coverage: "confirmed" };
  await db.buildEdge.createMany({ data: Array.from({ length: 25 }, (_, i) => ({
    ...other, fromId: "foreign-" + i, toId: "page", kind: "uses", evidence: { source: marker },
  })) });
  await db.buildEdge.create({ data: { projectId, fromId: "other", toId: "page", kind: "uses", evidence: { source: marker } } });
  const visible = await db.buildJob.create({ data: { projectId, id: "visible", key: "visible", spec, state: "working",
    createdAt: new Date(0), leaseToken: secret, leaseUntil: new Date(), workerId: secret,
    approval: { nodes: [{ id: "page", revision: 1 }], standingGrantId: secret }, attempt: { profile: { model: "fake" }, workerAdmission: secret },
    checkpoint: { review, reason: null, workerAdmission: secret, t3: { threadId: "ok", worktreePath: secret }, workflow: { state: "done", leaseToken: secret } },
  } });
  await db.buildJob.createMany({ data: Array.from({ length: 205 }, (_, i) => ({
    ...other, id: "foreign-" + i, key: "foreign-" + i, spec: { ...spec, title: marker }, approval: { auto: true, at: now },
    checkpoint: { review: [{ ...file, text: marker }] },
  })) });
  await db.buildTalk.create({ data: { ...other, id: "foreign-talk", title: marker } });

  await t.test("205 newer foreign jobs cannot displace the pilot task or expose private data", async () => {
    const state = await snapshot(project);
    safe(state);
    assert.deepEqual(state.nodes.map(n => n.id), ["page"]);
    assert.deepEqual(state.edges, []);
    assert.deepEqual(state.jobs.map(j => j.id), [visible.id]);
    assert.equal(state.jobs[0].attempt?.profile.model, "fake");
    assert.equal(state.jobs[0].checkpoint.review?.[0].size, file.text.length);
    assert.deepEqual(state.control?.worker.docs.files, [{ path: doc.path, size: doc.text.length }]);
    assert.deepEqual(await guidanceDoc(project, doc.path), doc);
    assert.deepEqual(await jobFile(project, visible.id, file.path), file);
    for (const id of ["foreign-0", "absent", ""]) await assert.rejects(jobFile(project, id, file.path), /File not in/);
    await assert.rejects(guidanceDoc(project, "absent"), /Document not reported/);
    safe(await send({ action: "revoke", id: visible.id, revision: 1 }));
    assert.equal((await readJob(visible.id)).leaseToken, secret);
    assert.equal((await readJob(visible.id)).state, "stopping");
  });

  await t.test("scope checks precede mutations, including edges, watch links and revision zero collisions", async () => {
    const before = await readControl(), foreign = await readJob("foreign-0");
    for (const id of ["other", "absent"]) {
      await assert.rejects(send({ action: "edge", edge: { fromId: "page", toId: id, kind: "contains", evidence } }));
      await assert.rejects(send({ action: "edge", edge: { fromId: id, toId: "page", kind: "uses", evidence } }));
      await assert.rejects(send({ action: "watch", url: "https://example.test/", screenIds: ["page", id] }));
      await assert.rejects(send({ action: "propose", key: "invalid", spec: { ...spec, nodeIds: ["page", id] } }));
      await assert.rejects(send({ action: "node", id, revision: 1, spec: page }));
    }
    await assert.rejects(send({ action: "node", id: "other", revision: 0, spec: page }));
    await assert.rejects(send({ action: "node", id: "page", revision: 2, spec: page }));
    await assert.rejects(send({ action: "propose", key: "foreign-0", spec }));
    await assert.rejects(send({ action: "approve", id: "foreign-0", revision: 1 }));
    await assert.rejects(send({ action: "profiles", revision: 2, profiles: [] }));
    await assert.rejects(send({ action: "memory-update", memoryId: "missing", remove: true }));
    assert.deepEqual(await readControl(), before);
    assert.deepEqual(await readJob("foreign-0"), foreign);
    assert.equal(await db.buildNode.count({ where: { projectId } }), 1);
    assert.equal(await db.buildJob.count({ where: { projectId } }), 1);
    assert.equal(await db.buildEdge.count({ where: { projectId } }), 1);
  });

  await t.test("a foreign feature collision rolls back confirmation and all earlier feature writes", async () => {
    const feature = { name: "First", purpose: "Browse", journey: "Read" };
    const draft = { purpose: "Confirmed", journey: "Read", at: now, from: "review", features: [feature, { ...feature, name: "Second" }] };
    const collision = "feature-" + createHash("sha256").update("page:second").digest("hex").slice(0, 24);
    await db.buildNode.create({ data: { ...other, id: collision, spec: { ...page, name: marker } } });
    const before = await db.buildNode.update({ where: { id: "page" }, data: { spec: json({ ...page, draft }) } });
    const confirm = () => send({ action: "draft", id: "page", revision: before.revision, decision: "confirm" });
    await assert.rejects(confirm());
    assert.deepEqual(await db.buildNode.findUnique({ where: { id: "page" } }), before);
    assert.equal(await db.buildNode.count({ where: { projectId } }), 1);
    assert.equal(await db.buildEdge.count({ where: { projectId } }), 1);
    await db.buildNode.delete({ where: { id: collision } });
    await confirm();
    assert.equal((await snapshot(project)).edges.length, 2);
    await assert.rejects(confirm());
    await send({ action: "watch", url: "https://example.test/", screenIds: ["page", "page"] });
    const watch = await db.buildEdge.findFirstOrThrow({ where: { projectId, kind: "inspires" } });
    await send({ action: "watch-update", id: watch.fromId, status: "adopted" });
    await send({ action: "edge", edge: { fromId: watch.fromId, toId: "page", kind: "inspires", evidence } });
    assert.equal((await snapshot(project)).edges.length, 3);
  });

  await t.test("foreign or missing JSON references cannot authorize work, expose files or change memory", async () => {
    const before = await readControl();
    for (const patch of [
      { spec: { ...spec, nodeIds: ["page", "other"] } },
      { approval: { nodes: [{ id: "other", revision: 1 }] } },
      { approval: { spec: { ...spec, nodeIds: ["absent"] } } },
      { checkpoint: { review, talkId: "foreign-talk" } }, { checkpoint: { review, talkId: "absent" } },
      { checkpoint: { review, talkId: "" } }, { checkpoint: { review, talkId: { not: "an id" } } },
      { key: planKey("foreign-talk", "run", 0) },
    ]) {
      const job = await db.buildJob.create({ data: { projectId, key: "bad", spec, checkpoint: { review }, ...patch } });
      await assert.rejects(snapshot(project));
      await assert.rejects(jobFile(project, job.id, file.path));
      await assert.rejects(send({ action: "approve", id: job.id, revision: 1 }));
      assert.deepEqual(await readJob(job.id), job);
      const returned = await db.buildJob.update({ where: { id: job.id }, data: { state: "review" } });
      await assert.rejects(send({ action: "redo", id: job.id, revision: 1, note: "No changes" }));
      await assert.rejects(send({ action: "accept", id: job.id, revision: 1 }));
      assert.deepEqual(await readJob(job.id), returned);
      await db.buildJob.delete({ where: { id: job.id } });
    }
    assert.deepEqual(await readControl(), before);
  });

  await t.test("only current same-project plans can resume the queue and record an approval", async () => {
    const talkId = "plan", runId = "run", key = planKey(talkId, runId, 0);
    const plan = { runId, items: [{}], started: [] };
    const talk = await db.buildTalk.create({ data: { projectId, id: talkId, title: "Test", plan } });
    const job = await db.buildJob.create({ data: { projectId, key, spec, checkpoint: { talkId } } });
    const before = await readControl();
    const approve = (revision: number) => send({ action: "approve", id: job.id, revision });
    await assert.rejects(approve(2));
    await assert.rejects(mutateAsOperator(admin, (_, approve) => approve({ ...before, revision: 2 }, job)));
    await assert.rejects(mutateAsOperator(admin, (_, approve) => approve(before, { ...job, spec: { ...spec, title: "changed" } })));
    await assert.rejects(send({ action: "revise", id: job.id, revision: 1, spec: { ...spec, nodeIds: ["other"] } }));
    assert.deepEqual(await db.buildTalk.findUnique({ where: { id: talkId } }), talk);
    for (const invalid of [{ ...plan, runId: "stale" }, { ...plan, started: ["foreign-0"] }]) {
      await db.buildTalk.update({ where: { id: talkId }, data: { plan: invalid } });
      await assert.rejects(approve(1));
      assert.deepEqual(await readControl(), before);
      assert.deepEqual(await readJob(job.id), job);
    }
    await db.buildTalk.update({ where: { id: talkId }, data: { plan } });
    await assert.rejects(mutateAsOperator(admin, async (_, approve) => {
      await approve(before, job);
      throw new Error("Simulate later plan failure");
    }), /later plan failure/);
    assert.deepEqual(await readControl(), before);
    assert.deepEqual(await readJob(job.id), job);
    assert.deepEqual((await db.buildTalk.findUniqueOrThrow({ where: { id: talkId } })).plan, plan);
    const race = await Promise.allSettled([approve(1), approve(1)]);
    assert.equal(race.filter(r => r.status === "fulfilled").length, 1);
    safe(race.find(r => r.status === "fulfilled"));
    assert.deepEqual((await db.buildTalk.findUniqueOrThrow({ where: { id: talkId } })).plan, { ...plan, started: [key] });
    assert.equal((await readControl()).paused, false);
    const approved = await readJob(job.id);
    assert.equal(approved.state, "approved");
    assert.deepEqual((approved.approval as { nodes: unknown }).nodes, [{ id: "page", revision: 2 }]);
    safe(await send({ action: "pause", paused: true }));
    await db.buildJob.update({ where: { id: job.id }, data: { state: "review" } });
    safe(await send({ action: "redo", id: job.id, revision: 1, note: "Keep notes" }));
    assert.equal((await readJob(job.id)).revision, 2);
    assert.equal((await readControl()).paused, true);
    assert.match(JSON.stringify((await readControl()).worker), /Keep notes/);
  });

  await t.test("a saved plan still starts through the shared routing and approval helpers", async () => {
    const { talkOwner } = await import("./talk");
    const id = "shared", runId = "saved", key = planKey(id, runId, 0);
    const item = { title: "Test", reason: "Synthetic", outcome: "Checked", scope: ["lib/other.ts"], acceptance: ["Checked"] };
    await db.buildTalk.create({ data: { id, projectId, title: "Shared", plan: { runId, items: [item], started: [], at: now } } });
    await talkOwner(admin, { action: "talk-start", id, runId });
    const task = await db.buildJob.findUniqueOrThrow({ where: { projectId_key: { projectId, key } } });
    assert.equal(task.state, "approved");
    assert.deepEqual(task.checkpoint, { talkId: id });
    assert.equal((await readControl()).paused, false);
    await send({ action: "pause", paused: true });
  });

  await t.test("routing, duplicate proposals and the daily auto-approval budget stay local", async () => {
    safe(await send({ action: "memory-add", text: "Save this note" }));
    const entry = (await snapshot(project)).control!.worker.memory!.at(-1)!;
    safe(await send({ action: "memory-update", memoryId: entry.id, pinned: false }));
    safe(await send({ action: "auto-approve", mode: "on" }));
    const propose = (key: string) => send({ action: "propose", key, spec });
    for (let i = 0; i < 4; i++) {
      const key = "test-" + i;
      safe(await propose(key));
      const job = await db.buildJob.findUniqueOrThrow({ where: { key } });
      assert.equal(job.projectId, projectId);
      assert.equal(jobSpec.parse(job.spec).quality, 2);
      assert.equal(job.state, i < 3 ? "approved" : "proposed");
      if (i < 3) assert.equal((job.approval as { actor: string }).actor, "policy");
      else assert.match(JSON.stringify(job.checkpoint), /daily budget/);
    }
    await db.buildJob.update({ where: { key: "test-0" }, data: { state: "working", leaseToken: secret + "-another" } });
    safe(await propose("test-0"));
    safe(await snapshot(project));
    assert.equal((await readControl()).paused, true);
    assert.equal(await db.buildProject.count(), 1);
    assert.equal(await db.buildProjectMember.count(), 0);
  });
});
