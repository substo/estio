import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { jobSpec, nodeSpec, profilesSpec } from "./contract";
import { projectForDatabaseOperator, projectIdOf } from "./project-access";
import { planKey } from "./talk-policy";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const sha = "a".repeat(40), otherSha = "b".repeat(40);
const spec = jobSpec.parse({ title: "Test", reason: "Synthetic", outcome: "Checked", scope: ["lib/page.ts"], nodeIds: ["page"],
  acceptance: ["Checked"], baseRevision: sha, endpoint: "review", taskType: "implementation",
  profileId: "auto", quality: 2, tools: ["git-read", "code-write"], owner: "estio-build" });
const profiles = profilesSpec.parse([{ id: "fake", enabled: true, model: "fake", account: "default", provider: "fake",
  billing: "subscription", options: {}, quotaBucket: "test", taskTypes: ["implementation"], tools: spec.tools,
  dataScope: "estio-repository", quality: 2, concurrency: 1, maxAttempts: 1, fallbacks: [] }]);
const approval = { actor: "owner", revision: 1, policyRevision: 1, spec, nodes: [{ id: "page", revision: 1 }], profile: profiles[0] };
const delivery = { t3: { threadId: "same", branch: "build/test", worktreePath: "/synthetic/task" },
  evidence: { ok: true, files: spec.scope, diffDigest: "c".repeat(64), baseRevision: sha }, result: { stopped: true } };
const queued = () => ({ id: randomUUID(), at: new Date().toISOString(), kind: "merge", state: "queued" });
const task = { spec, revision: 2, state: "review", approval, attempt: { profile: profiles[0] }, checkpoint: delivery };

test("worker action ownership, approval links and receipt fences", { skip: !bin }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { admin } = await buildTestAdmin(t, fixture);
  const { worker, workerCommand, operator, operatorCommand, json, snapshot } = await import("./store");
  const project = projectForDatabaseOperator(), projectId = projectIdOf(project);
  const send = async (input: object) => worker(project, workerCommand.parse({ workerId: "one", ...input }));
  const owner = (input: object) => operator(admin, operatorCommand.parse(input));
  const control = () => db.buildControl.findUniqueOrThrow({ where: { id: "build" } });
  const read = (id: string) => db.buildJob.findUniqueOrThrow({ where: { id } });
  const protocol = "action-attempt-v1";
  type Identity = { workerId: string; id: string; actionId: string; attemptId: string };
  const claim = async (workerId = "one") => {
    const response = await send({ action: "thread-action-claim", workerId, protocol });
    assert.doesNotMatch(JSON.stringify(response), /foreign-secret|private-note|leaseToken|workerAdmission/);
    assert.ok("job" in response);
    if (!response.job) {
      assert.deepEqual(response, { job: null });
      return null;
    }
    assert.ok("attempt" in response && response.attempt);
    const { job, attempt } = response;
    const { attemptId } = attempt;
    const identity = { workerId, id: job.id, actionId: job.checkpoint.workflow.id, attemptId };
    assert.deepEqual(attempt, { protocol, ...identity });
    assert.match(attemptId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.notEqual(attemptId, identity.actionId);
    assert.doesNotMatch(JSON.stringify(job), /attemptId|"claim"/);
    return { ...job, identity };
  };
  const dispatch = (identity: Identity) => send({ action: "thread-action-dispatched", ...identity });
  const finish = (identity: Identity, patch: object = {}) => send({ action: "thread-action-complete", ...identity,
    ok: true, stopped: true, sha, text: "Synthetic verification", ...patch });

  await t.test("owner approval and a stopped result work on the original migrated tables", async () => {
    await db.buildControl.create({ data: { projectId, profiles, paused: true, worker: { workerAdmission: "private-note" } } });
    await db.buildNode.create({ data: { projectId, id: "page", spec: nodeSpec.parse({
      kind: "page", name: "Library", app: "both", product: "studio", purpose: "Browse", intent: "Keep notes",
      journey: "Add source", observed: "Ready", sourceRefs: spec.scope, sourceRevision: sha,
      freshness: "unknown", checks: [], coverage: "confirmed",
    }) } });
    await owner({ action: "propose", key: "pilot", spec });
    const { id } = await db.buildJob.findUniqueOrThrow({ where: { key: "pilot" } });
    await owner({ action: "approve", id, revision: 1 });
    await db.buildJob.update({ where: { id }, data: { state: "review", attempt: task.attempt, checkpoint: { ...delivery,
      evidence: { ...delivery.evidence, deliveryId: createHash("sha256").update(id).digest("hex") },
      result: { status: "completed", thread: delivery.t3, stopped: true } } } });
    await owner({ action: "accept", id, revision: 1 });
    await owner({ action: "merge", id, revision: 2 });
    const job = (await claim())!;
    assert.equal(job.id, id);
    const { identity } = job;
    const saved = (await read(id)).checkpoint as { workflow: { claim: { attemptId: string } } };
    assert.equal(saved.workflow.claim.attemptId, identity.attemptId);
    const visible = JSON.stringify(await snapshot(project));
    assert.ok(!visible.includes(identity.attemptId) && !visible.includes("attemptId"));
    assert.deepEqual(await dispatch(identity), { dispatched: true, attempt: { protocol, ...identity } });
    await assert.rejects(finish(identity, { ok: false, text: identity.attemptId }));
    const done = await finish(identity);
    assert.doesNotMatch(JSON.stringify([done, await read(id), await snapshot(project)]), /attemptId/);
    assert.equal((await read(id)).state, "done");
    assert.equal((await control()).paused, true);
  });

  await t.test("only an attempt-aware worker can claim and reports require the exact issued ID", async () => {
    const id = "negotiate", workflow = queued();
    const row = await db.buildJob.create({ data: { ...task, projectId, id, key: id, checkpoint: { ...delivery, workflow } } });
    const presence = await control();
    for (const fields of [{}, { protocol: "other" }, { protocol: 1 }, { protocol, attemptId: randomUUID() }]) {
      await assert.rejects(send({ action: "thread-action-claim", ...fields }));
    }
    assert.deepEqual(await read(id), row);
    assert.deepEqual(await control(), presence);
    const { identity } = (await claim())!;
    const running = await read(id), afterClaim = await control();
    for (const attemptId of [undefined, null, "", "invalid", 1, [identity.attemptId], identity.attemptId + " ", workflow.id, randomUUID()]) {
      const bad = { ...identity, attemptId };
      await assert.rejects(send({ action: "thread-action-dispatched", ...bad }));
      for (const ok of [true, false]) await assert.rejects(finish(identity, { ok, attemptId }));
    }
    assert.deepEqual(await read(id), running);
    assert.deepEqual(await control(), afterClaim);
    await finish(identity, { ok: false, sha: undefined });
    await owner({ action: "continue-workflow", id, revision: 2, text: "Retry" });
    const retry = (await claim())!;
    assert.equal(retry.checkpoint.workflow.resume, false);
    // Rejected late reports must roll back the preamble's expiry and presence writes too.
    const expires = await db.buildJob.create({ data: { projectId, id: "expires", key: "expires",
      spec, state: "working", leaseUntil: new Date(0) } });
    const before = await control();
    await assert.rejects(dispatch(identity), /superseded/);
    await assert.rejects(finish(identity, { ok: false }), /superseded/);
    assert.deepEqual(await read("expires"), expires);
    assert.deepEqual(await control(), before);
    await db.buildJob.delete({ where: { id: "expires" } });
    await dispatch(retry.identity);
    await assert.rejects(finish(identity), /superseded/);
    await assert.rejects(finish(identity, { ok: false }), /superseded/);
    await finish(retry.identity);
  });

  await t.test("pre-upgrade running claims require an owner check, even with no previous claim record", async () => {
    for (const format of ["old-claim", "no-claim", "old-owner-check"]) {
      const id = format, workflow = queued();
      await db.buildJob.create({ data: { ...task, projectId, id, key: id, checkpoint: { ...delivery, workflow } } });
      const { identity } = (await claim())!;
      await dispatch(identity);
      const path = format === "no-claim" ? "{workflow,claim}" : "{workflow,claim,attemptId}";
      sql("-c", `UPDATE "BuildJob" SET checkpoint = checkpoint #- '${path}' WHERE id = '${id}'`);
      assert.equal(await claim(), null);
      const held = await read(id), presence = await control();
      await assert.rejects(dispatch(identity));
      await assert.rejects(finish(identity));
      await assert.rejects(finish(identity, { ok: false }));
      await assert.rejects(finish(identity, { attemptId: undefined, ok: false }));
      await assert.rejects(send({ action: "merge-update", id, merge: { state: "merged", sha } }));
      await assert.rejects(owner({ action: "continue-workflow", id, revision: 2, text: "Retry" }));
      assert.deepEqual(await read(id), held);
      assert.deepEqual(await control(), presence);
      if (format === "old-owner-check") {
        // The previous operator kept the old claim when queuing a read-only check.
        sql("-c", `UPDATE "BuildJob" SET revision = 3, checkpoint = jsonb_set(checkpoint, '{workflow}',
          (checkpoint->'workflow') || '{"state":"queued","reconcile":true,"stopped":false}') WHERE id = 'old-owner-check'`);
      } else await owner({ action: "check-workflow", id, revision: 2 });
      const check = (await claim())!;
      assert.equal(check.checkpoint.workflow.reconcile, true);
      assert.equal(check.identity.actionId, workflow.id);
      assert.notEqual(check.identity.attemptId, identity.attemptId);
      await assert.rejects(dispatch(check.identity));
      await assert.rejects(finish(identity));
      await finish(check.identity);
    }
  });

  // Only private table copies admit deliberately inconsistent links. The pilot constraint stays installed.
  sql("-c", "CREATE SCHEMA original");
  for (const table of ["BuildNode", "BuildTalk", "BuildJob"]) {
    sql("-c", `ALTER TABLE public."${table}" SET SCHEMA original;
      CREATE TABLE public."${table}" (LIKE original."${table}" INCLUDING ALL)`);
  }
  await db.buildNode.createMany({ data: [{ id: "page", projectId, spec: {} }, { id: "foreign", projectId: "other", spec: {} }] });
  await db.buildTalk.createMany({ data: [{ projectId, id: "local", title: "Local", threadId: "same" },
    { projectId: "other", id: "foreign", title: "foreign-secret", threadId: "same" }] });
  const foreignSpec = { ...spec, title: "foreign-secret", nodeIds: [] };
  const foreign = { projectId: "other", ...task, spec: foreignSpec, approval: { ...approval, spec: foreignSpec, nodes: [] }, updatedAt: new Date(0) };
  const action = queued();
  await db.buildJob.createMany({ data: [
    { ...foreign, id: "older", key: "older", checkpoint: { ...delivery, workflow: action } },
    { ...foreign, id: "writer", key: "writer", state: "working", leaseUntil: new Date(Date.now() + 3600000) },
    { ...foreign, id: "running", key: "running", checkpoint: { ...delivery, workflow: { ...action, state: "running" } } },
    { ...foreign, id: "blocked", key: "blocked", checkpoint: { workflow: { state: "blocked", stopped: false } } },
    { ...foreign, id: "old-merge", key: "old-merge", state: "done", checkpoint: { ...delivery, merge: { state: "merging" } } },
  ] });
  const others = () => db.buildJob.findMany({ where: { projectId: "other" }, orderBy: { id: "asc" } });
  const untouched = await others();
  await t.test("foreign actions never enter the queue, accept receipts or change memory", async () => {
    assert.equal(await claim(), null);
    const before = await control();
    const identity = { id: "running", actionId: action.id, workerId: "one", attemptId: randomUUID() };
    await assert.rejects(dispatch(identity));
    await assert.rejects(finish(identity));
    await assert.rejects(send({ action: "merge-update", id: "old-merge", merge: { state: "merged", sha } }));
    assert.deepEqual(await control(), before);
    assert.deepEqual(await others(), untouched);
  });

  await t.test("reject malformed or foreign scope before claim and roll back presence", async () => {
    const checkpoint = { ...delivery, workflow: action };
    for (const bad of [
      { revision: 1 }, { approval: { ...approval, standingGrantId: "daily" } },
      { spec: { ...spec, nodeIds: ["foreign"] } }, { spec: { ...spec, nodeIds: "page" } },
      { approval: { ...approval, nodes: [{ id: "foreign", revision: 1 }] } }, { approval: { ...approval, nodes: [{}] } },
      { approval: { ...approval, spec: { ...spec, nodeIds: ["foreign"] } } }, { approval: { ...approval, spec: { ...spec, scope: ["lib/other.ts"] } } },
      { approval: { ...approval, nodes: [] } }, { approval: { ...approval, revision: 3 } },
      { checkpoint: { ...checkpoint, talkId: 7 } }, { checkpoint: { ...checkpoint, talkId: "foreign" } },
      { key: planKey("foreign", "run", 0) }, { key: planKey("foreign", "run", 0), checkpoint: { ...checkpoint, talkId: "local" } },
      { key: "talk-foreign-invalid-0" },
      { key: "talk-local-wrong-0", checkpoint: { ...checkpoint, talkId: "local" } },
      { checkpoint: { ...checkpoint, evidence: { ...delivery.evidence, files: ["lib/other.ts"] } } },
      { checkpoint: { ...checkpoint, evidence: { ...delivery.evidence, deliveryId: "other" } } },
      { checkpoint: { ...checkpoint, result: { thread: { ...delivery.t3, threadId: "different" } } } },
      { checkpoint: { ...checkpoint, workflow: { ...action, reconcile: "true" } } },
      { checkpoint: { ...checkpoint, result: { stopped: false } } }, { state: "revoked" },
    ]) {
      const row = await db.buildJob.create({ data: { ...task, projectId, id: "bad", key: "bad", checkpoint, ...bad } });
      const before = await control();
      await assert.rejects(claim());
      assert.deepEqual(await read("bad"), row);
      assert.deepEqual(await control(), before);
      await db.buildJob.delete({ where: { id: "bad" } });
    }
  });

  await t.test("local writers, missing stop evidence and a depleted project bucket prevent a send", async () => {
    const id = "quota";
    await db.buildJob.create({ data: { ...task, projectId, id, key: id, checkpoint: { ...delivery, workflow: queued() } } });
    for (const blocker of [{ state: "working" }, { state: "blocked-lease-expired" },
      { state: "done", checkpoint: { workflow: { state: "blocked" } } }]) {
      await db.buildJob.create({ data: { ...blocker, projectId, id: "busy", key: "busy", spec } });
      assert.equal(await claim(), null);
      await db.buildJob.delete({ where: { id: "busy" } });
    }
    const reading = (remaining: number) => send({ action: "usage", usage: { test: { remaining, at: new Date().toISOString(), windows: [] } } });
    await reading(3);
    assert.equal(await claim(), null);
    const blocked = (await read(id)).checkpoint as { workflow: { state: string; stopped: boolean } };
    assert.equal(blocked.workflow.state, "blocked");
    assert.equal(blocked.workflow.stopped, true);
    await reading(70);
  });

  await t.test("one claim wins while paused, duplicate and mismatched receipts cannot advance it", async () => {
    const id = "linked";
    await db.buildJob.create({ data: { ...task, revision: 1, projectId, id, key: planKey("local", "run", 0),
      checkpoint: { ...delivery, talkId: "local", review: [{ text: "private-note" }] } } });
    await owner({ action: "merge", id, revision: 1 });
    const results = await Promise.all([claim("one"), claim("two")]);
    assert.equal(results.filter(Boolean).length, 1);
    const winner = results[0] ? "one" : "two", loser = results[0] ? "two" : "one";
    const job = results[0] ?? results[1]!;
    assert.equal(job.id, id);
    const { identity } = job;
    assert.equal(identity.workerId, winner);
    const running = await read(id);
    await assert.rejects(dispatch({ ...identity, actionId: randomUUID() }));
    await assert.rejects(dispatch({ ...identity, workerId: loser }));
    await assert.rejects(finish(identity));
    assert.deepEqual(await read(id), running);
    const dispatches = await Promise.allSettled([dispatch(identity), dispatch(identity)]);
    assert.equal(dispatches.filter(x => x.status === "fulfilled").length, 1);
    await assert.rejects(finish(identity, { workerId: loser }));
    await assert.rejects(finish(identity, { stopped: false }));
    await assert.rejects(finish(identity, { sha: undefined }));
    await db.buildTalk.update({ where: { id: "local" }, data: { projectId: "other" } });
    await assert.rejects(finish(identity));
    await db.buildTalk.update({ where: { id: "local" }, data: { projectId } });
    const settled = await Promise.allSettled([finish(identity), finish(identity)]);
    assert.equal(settled.filter(x => x.status === "fulfilled").length, 1);
    const done = await read(id);
    assert.equal(done.state, "done");
    assert.equal((done.checkpoint as { merge: { sha: string } }).merge.sha, sha);
    assert.equal((await control()).paused, true);
    await assert.rejects(finish(identity));
    assert.deepEqual(await read(id), done);
  });

  await t.test("deploy pins the candidate through dispatch and successful completion", async () => {
    const id = "linked";
    const candidate = (sha: string) => send({ action: "release-candidate", sha });
    await candidate(sha);
    await owner({ action: "deploy", id, revision: 2, sha });
    await candidate(otherSha);
    assert.equal(await claim(), null);
    await owner({ action: "deploy", id, revision: 3, sha: otherSha });
    const { identity } = (await claim())!;
    await candidate(sha);
    await assert.rejects(dispatch(identity));
    await candidate(otherSha);
    await dispatch(identity);
    await assert.rejects(finish(identity));
    await finish(identity, { sha: otherSha });
    assert.equal((await read(id)).state, "done");
  });

  await t.test("unknown stops fence new work, checks are read-only and explicit retry dispatches once", async () => {
    const id = "retry", workflow = queued();
    await db.buildJob.create({ data: { ...task, projectId, id, key: id, checkpoint: { ...delivery, workflow } } });
    const first = (await claim())!.identity;
    const stale = async (identity: Identity) => {
      const row = await read(id), presence = await control();
      await assert.rejects(dispatch(identity), /superseded/);
      await assert.rejects(finish(identity), /superseded/);
      await assert.rejects(finish(identity, { ok: false, sha: undefined, stopped: true }), /superseded/);
      assert.deepEqual(await read(id), row);
      assert.deepEqual(await control(), presence);
    };
    await dispatch(first);
    await finish(first, { ok: false, stopped: false, sha: undefined });
    await db.buildJob.create({ data: { ...task, projectId, id: "later", key: "later", checkpoint: { ...delivery, workflow: queued() } } });
    assert.equal(await claim(), null);
    await assert.rejects(owner({ action: "continue-workflow", id, revision: 2, text: "Retry" }));
    await owner({ action: "check-workflow", id, revision: 2 });
    await db.buildControl.update({ where: { id: "build" }, data: { profiles: [] } });
    const check = (await claim())!;
    assert.equal(check.id, id);
    assert.equal(check.checkpoint.workflow.reconcile, true);
    await stale(first);
    await assert.rejects(dispatch(check.identity));
    // Interrupt the check itself and reclaim it on the very same worker.
    await owner({ action: "check-workflow", id, revision: 3 });
    assert.doesNotMatch(JSON.stringify(await read(id)), /attemptId/);
    const secondCheck = (await claim())!;
    assert.equal(secondCheck.checkpoint.workflow.reconcile, true);
    await stale(check.identity);
    await finish(secondCheck.identity, { ok: false, stopped: true, sha: undefined });
    assert.equal(await claim(), null);
    await db.buildControl.update({ where: { id: "build" }, data: { profiles } });
    await owner({ action: "continue-workflow", id, revision: 4, text: "Retry" });
    const retry = (await claim())!;
    assert.equal(retry.checkpoint.workflow.resume, true);
    const attempts = [first, check.identity, secondCheck.identity, retry.identity];
    assert.equal(new Set(attempts.map(a => a.attemptId)).size, attempts.length);
    assert.ok(attempts.every(a => a.actionId === workflow.id && a.id === id && a.workerId === "one"));
    await stale(first);
    await stale(secondCheck.identity);
    await dispatch(retry.identity);
    await assert.rejects(dispatch(retry.identity));
    await stale(first);
    await stale(check.identity);
    await finish(retry.identity);
  });

  await t.test("recheck approval, version and policy after claim, preserve read-only recovery", async () => {
    const id = "changed", workflow = queued();
    await db.buildJob.create({ data: { ...task, projectId, id, key: id, checkpoint: { ...delivery, workflow } } });
    const { identity } = (await claim())!;
    assert.equal(identity.id, id);
    const running = await read(id);
    await db.buildJob.update({ where: { id }, data: { approval: { ...approval, nodes: [{ id: "foreign", revision: 1 }] } } });
    await assert.rejects(dispatch(identity));
    await db.buildJob.update({ where: { id }, data: { approval, revision: 3 } });
    await assert.rejects(dispatch(identity));
    await db.buildJob.update({ where: { id }, data: { revision: 2, checkpoint: json({ ...running.checkpoint as object,
      t3: { ...delivery.t3, threadId: "changed" } }) } });
    await assert.rejects(dispatch(identity));
    await db.buildJob.update({ where: { id }, data: { checkpoint: json(running.checkpoint) } });
    await db.buildControl.update({ where: { id: "build" }, data: { profiles: [] } });
    await assert.rejects(dispatch(identity));
    await owner({ action: "check-workflow", id, revision: 2 });
    await assert.rejects(finish(identity));
    const check = (await claim("two"))!;
    assert.equal(check.checkpoint.workflow.reconcile, true);
    await assert.rejects(finish(identity));
    await finish(check.identity);
    assert.equal((await read(id)).state, "done");
  });

  await t.test("legacy poll stays empty and a late failure rolls back merged memory", async () => {
    const id = "legacy";
    await db.buildJob.create({ data: { ...task, projectId, id, key: id, state: "done",
      checkpoint: { ...delivery, merge: { state: "queued", at: new Date().toISOString(), actor: "owner" } } } });
    assert.deepEqual(await send({ action: "merge-poll" }), { merges: [] });
    await send({ action: "merge-update", id, merge: { state: "merging" } });
    const row = await read(id);
    await assert.rejects(send({ action: "merge-update", id, merge: { state: "merging" } }));
    await assert.rejects(send({ action: "merge-update", id, workerId: "two", merge: { state: "merged", sha } }));
    await assert.rejects(send({ action: "merge-update", id, merge: { state: "merged" } }));
    await assert.rejects(send({ action: "merge-update", id: "linked", merge: { state: "merged", sha } }));
    const report = () => send({ action: "merge-update", id, merge: { state: "merged", sha } });
    sql("-c", `CREATE FUNCTION refuse_update() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'fixture rollback'; END $$;
      CREATE TRIGGER refuse_update BEFORE UPDATE ON "BuildJob" FOR EACH ROW EXECUTE FUNCTION refuse_update()`);
    const before = await control();
    await assert.rejects(report(), /fixture rollback/);
    assert.deepEqual(await read(id), row);
    assert.deepEqual(await control(), before);
    sql("-c", 'DROP TRIGGER refuse_update ON "BuildJob"');
    await report();
    await assert.rejects(report());
    const memory = ((await control()).worker as { memory: { text: string }[] }).memory;
    assert.deepEqual(memory.map(m => m.text), ["Test: Checked", "Test (aaaaaaa)"]);
  });
  assert.deepEqual(await others(), untouched);
});
