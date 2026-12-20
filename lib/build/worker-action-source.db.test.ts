import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { jobSpec, profilesSpec } from "./contract";
import { executionThreadOfJob } from "./conversations";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const sha = "a".repeat(40);
const spec = jobSpec.parse({ title: "Test", reason: "Synthetic", outcome: "Checked", scope: ["lib/page.ts"], nodeIds: [],
  acceptance: ["Checked"], baseRevision: sha, endpoint: "review", taskType: "implementation",
  profileId: "auto", quality: 2, tools: ["git-read", "code-write"], owner: "estio-build" });
const profiles = profilesSpec.parse([{ id: "fake", enabled: true, model: "fake", account: "default", provider: "fake",
  billing: "subscription", options: {}, quotaBucket: "test", taskTypes: ["implementation"], tools: spec.tools,
  dataScope: "estio-repository", quality: 2, concurrency: 1, maxAttempts: 1, fallbacks: [] }]);
const t3 = { threadId: randomUUID(), branch: "build/test", worktreePath: "/synthetic/task" };
const external = { threadId: t3.threadId };
const merged = { state: "merged", sha };
const claim = { action: "thread-action-claim", protocol: "action-attempt-v1" };

test("conversation actions require an internal source on every request", { skip: !bin }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { admin } = await buildTestAdmin(t, fixture);
  const projectId = admin.project.projectId;
  const owner = await import("../../app/api/build/route");
  const worker = await import("../../app/api/build/worker/route");
  const token = randomBytes(32).toString("hex"), workerId = "fixture";
  process.env.BUILD_WORKER_HTTP_SECRET = token;
  process.env.BUILD_WORKER_ID = workerId;
  const url = "https://estio.co/api/build", headers = { host: "estio.co", origin: "https://estio.co" };
  const fetch = t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected external request"));
  t.after(() => assert.equal(fetch.mock.callCount(), 0));
  const post = async (target: "owner" | "worker", command: object, status = 200) => {
    const relay = target === "worker";
    const response = await (relay ? worker : owner).POST(new Request(url + (relay ? "/worker" : ""), {
      method: "POST", headers: relay ? { host: headers.host, authorization: "Bearer " + token } : headers,
      body: JSON.stringify(relay ? { ...command, workerId } : command),
    }));
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const result = await response.json();
    if (status === 409) assert.deepEqual(result, { error: "This action requires an internal execution conversation" });
    return result;
  };
  const read = (id: string) => db.buildJob.findUniqueOrThrow({ where: { projectId, id } });
  const control = () => db.buildControl.findUniqueOrThrow({ where: { id: "build" } });
  const ledger = () => Promise.all([control(), db.buildJob.findMany({ orderBy: { id: "asc" } })]);
  const reject = async (target: "owner" | "worker", ...commands: object[]) => {
    const before = await ledger();
    for (const command of commands) await post(target, command, 409);
    assert.deepEqual(await ledger(), before);
  };
  const delivery = (id: string) => ({ t3, result: { status: "completed", thread: t3, stopped: true },
    evidence: { ok: true, files: spec.scope, diffDigest: "c".repeat(64), baseRevision: sha,
      deliveryId: createHash("sha256").update(id).digest("hex") } });
  const returned = (id: string) => ({ projectId, id, key: id, spec, state: "done", revision: 2,
    approval: { actor: "owner", revision: 1, policyRevision: 1, spec, nodes: [], profile: profiles[0] },
    checkpoint: delivery(id), attempt: { profile: profiles[0] } });
  const interrupted = { id: randomUUID(), kind: "merge", state: "blocked", at: "now", stopped: true, dispatched: true };
  const clear = () => db.buildJob.deleteMany({ where: { projectId } });
  await db.buildControl.create({ data: { projectId, paused: true, profiles, worker: { canonicalHead: sha } } });

  await t.test("each marker independently prevents approval, recovery, retries, claims and legacy reporting", async () => {
    for (const marker of [{ id: "external-t3:legacy" }, { key: "external-t3:legacy" }, { state: "external-done" },
      { external }, { external: null }, { external: false }, { external: { threadId: "other" } }]) {
      const id = marker.id ?? "task", base = returned(id);
      const checkpoint = { ...base.checkpoint, ...("external" in marker && { external: marker.external }) };
      const row = await db.buildJob.create({ data: { ...base, key: marker.key ?? "regular", state: marker.state ?? "done",
        checkpoint: { ...checkpoint, workflow: interrupted } } });
      assert.equal(executionThreadOfJob(row), undefined);
      const target = { id, revision: 2 };
      await reject("owner", { ...target, action: "merge" }, { ...target, action: "check-workflow" },
        { ...target, action: "continue-workflow", text: "Retry" });
      await db.buildJob.update({ where: { id }, data: { checkpoint: { ...checkpoint, merge: merged } } });
      await reject("owner", { ...target, action: "deploy", sha });
      const workflow = { ...interrupted, state: "queued", stopped: false, reconcile: true };
      await db.buildJob.update({ where: { id }, data: { checkpoint: { ...checkpoint, workflow } } });
      await reject("worker", claim);
      await db.buildJob.update({ where: { id }, data: { checkpoint: { ...checkpoint, merge: { state: "merging" } } } });
      await reject("worker", { action: "merge-update", id, merge: merged }, { action: "merge-update", id, merge: { state: "failed" } });
      await clear();
    }
  });

  await t.test("a source change during the owner write survives without a revision bump", async () => {
    const id = "racing", base = returned(id);
    await db.buildJob.create({ data: base });
    let pending!: Promise<Response>;
    await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "BuildJob" WHERE id = ${id} FOR UPDATE`;
      pending = owner.POST(new Request(url, { method: "POST", headers,
        body: JSON.stringify({ action: "merge", id, revision: 2 }) }));
      for (let i = 0; i < 200; i++) {
        const waits = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        if (waits.length) {
          await tx.buildJob.update({ where: { id }, data: { checkpoint: { ...base.checkpoint, external } } });
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Owner did not wait for the fixture row");
    });
    const response = await pending;
    const saved = await read(id);
    assert.deepEqual(saved.checkpoint, { ...base.checkpoint, external });
    assert.equal(saved.revision, 2);
    assert.equal(response.status, 409);
    await clear();
  });

  await t.test("a marker added after real approval cannot supply a claim or be skipped for another send", async () => {
    for (const keyOnly of [false, true]) {
      await post("owner", { action: "propose", key: "regular", spec });
      const { id } = await db.buildJob.findUniqueOrThrow({ where: { key: "regular" } });
      await post("owner", { action: "approve", id, revision: 1 });
      await db.buildJob.update({ where: { id }, data: { state: "review", attempt: { profile: profiles[0] }, checkpoint: delivery(id) } });
      await post("owner", { action: "accept", id, revision: 1 });
      await post("owner", { action: "merge", id, revision: 2 });
      const checkpoint = (await read(id)).checkpoint as object;
      const mixed = await db.buildJob.update({ where: { id }, data: { updatedAt: new Date(0),
        ...(keyOnly ? { key: "external-t3:legacy" } : { checkpoint: { ...checkpoint, external } }) } });
      assert.equal(executionThreadOfJob(mixed), undefined);
      const view = await owner.GET(new Request(url, { headers }));
      assert.equal(view.status, 200);
      const visible = (await view.json()).jobs[0];
      assert.equal(executionThreadOfJob(visible), undefined);
      assert.deepEqual(visible.checkpoint.evidence.files, spec.scope);
      assert.doesNotMatch(JSON.stringify(visible), /worktreePath|deliveryId|diffDigest/);
      await db.buildJob.create({ data: returned("later") });
      await post("owner", { action: "merge", id: "later", revision: 2 });
      await reject("worker", claim, claim);
      // A revoked profile must not convert an ambiguous source into a confirmed stop.
      await db.buildControl.update({ where: { id: "build" }, data: { profiles: [] } });
      await reject("worker", claim);
      await db.buildControl.update({ where: { id: "build" }, data: { profiles, paused: false } });
      await db.buildJob.create({ data: { ...returned("execution"), state: "approved", revision: 1 } });
      const execution = await read("execution");
      assert.deepEqual(await post("worker", { action: "claim", implementation: true }), { job: null });
      assert.deepEqual(await read("execution"), execution);
      assert.equal((await control()).paused, false);
      await db.buildControl.update({ where: { id: "build" }, data: { paused: true } });
      await clear();
    }
  });

  for (const kind of ["merge", "deploy"]) await t.test(kind + " rechecks the source after claim and dispatch", async () => {
    const id = "action", base = returned(id);
    await db.buildJob.create({ data: { ...base, checkpoint: { ...base.checkpoint, ...(kind === "deploy" && { merge: merged }) } } });
    await post("owner", { action: kind, id, revision: 2, ...(kind === "deploy" && { sha }) });
    const { job, attempt } = await post("worker", claim);
    assert.equal(job.checkpoint.t3.threadId, t3.threadId);
    const identity = { id, actionId: attempt.actionId, attemptId: attempt.attemptId };
    const dispatch = { action: "thread-action-dispatched", ...identity };
    const success = { action: "thread-action-complete", ...identity, ok: true, stopped: true, sha, text: "Verified" };
    const failure = { ...success, ok: false, sha: undefined };
    const running = (await read(id)).checkpoint as object;
    await db.buildJob.update({ where: { id }, data: { checkpoint: { ...running, external } } });
    await reject("worker", dispatch, failure);
    await reject("owner", { action: "check-workflow", id, revision: 3 });
    // Restore the exact internal fixture to test a later interruption independently.
    await db.buildJob.update({ where: { id }, data: { checkpoint: running } });
    assert.equal((await post("worker", dispatch)).dispatched, true);
    const sent = (await read(id)).checkpoint as object;
    await db.buildJob.update({ where: { id }, data: { checkpoint: { ...sent, external } } });
    await db.buildJob.create({ data: { ...returned("expired"), state: "working", leaseUntil: new Date(0) } });
    await reject("worker", success, failure, success);
    await db.buildJob.delete({ where: { id: "expired" } });
    await db.buildJob.create({ data: returned("other") });
    await post("owner", { action: "merge", id: "other", revision: 2 });
    assert.deepEqual(await post("worker", claim), { job: null });
    await clear();
  });

  await t.test("an interrupted check holds the queue even ahead of an older send, including on retry", async () => {
    const id = "retry", base = returned(id);
    await db.buildJob.create({ data: returned("older") });
    await post("owner", { action: "merge", id: "older", revision: 2 });
    await db.buildJob.create({ data: { ...base, checkpoint: { ...base.checkpoint, workflow: { ...interrupted, stopped: false } } } });
    await post("owner", { action: "check-workflow", id, revision: 2 });
    const queued = (await read(id)).checkpoint as object;
    await db.buildJob.update({ where: { id }, data: { checkpoint: { ...queued, external } } });
    await reject("worker", claim, claim);
    await db.buildJob.update({ where: { id }, data: { checkpoint: queued } });
    const { job, attempt } = await post("worker", claim);
    assert.equal(job.checkpoint.workflow.reconcile, true);
    const finish = { action: "thread-action-complete", id, actionId: attempt.actionId, attemptId: attempt.attemptId,
      ok: false, stopped: true, text: "Stopped" };
    const checking = (await read(id)).checkpoint as object;
    await db.buildJob.update({ where: { id }, data: { checkpoint: { ...checking, external } } });
    await reject("worker", finish, { ...finish, ok: true, sha });
    await db.buildJob.update({ where: { id }, data: { checkpoint: checking } });
    await post("worker", finish);
    await post("owner", { action: "continue-workflow", id, revision: 3, text: "Retry" });
    await db.buildJob.update({ where: { id }, data: { updatedAt: new Date(0), key: "external-t3:legacy" } });
    await reject("worker", claim);
    await clear();
  });

  await t.test("foreign mixed rows neither displace nor block the internal action with the same thread", async () => {
    sql("-c", 'CREATE SCHEMA original; ALTER TABLE "BuildJob" SET SCHEMA original; CREATE TABLE "BuildJob" (LIKE original."BuildJob" INCLUDING ALL)');
    for (const state of ["queued", "running"]) {
      await db.buildJob.create({ data: { ...returned(state), projectId: "other", updatedAt: new Date(0),
        checkpoint: { ...delivery(state), external, workflow: { ...interrupted, state, stopped: false } } } });
    }
    const foreign = () => db.buildJob.findMany({ where: { projectId: "other" }, orderBy: { id: "asc" } });
    const before = await foreign();
    const id = "local";
    await db.buildJob.create({ data: returned(id) });
    await post("owner", { action: "merge", id, revision: 2 });
    const { attempt } = await post("worker", claim);
    assert.equal(attempt.id, id);
    const identity = { id, actionId: attempt.actionId, attemptId: attempt.attemptId };
    await post("worker", { ...identity, action: "thread-action-dispatched" });
    await post("worker", { ...identity, action: "thread-action-complete", ok: true, stopped: true, sha, text: "Verified" });
    assert.equal((await read(id)).state, "done");
    assert.deepEqual(await foreign(), before);
    assert.equal((await control()).paused, true);
  });
});
