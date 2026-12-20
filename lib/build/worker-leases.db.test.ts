import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { jobSpec, nodeSpec, profileSpec } from "./contract";
import { controlKey, projectForDatabaseOperator, projectIdOf } from "./project-access";
import { makeStory, storyFrom } from "./story";
import { planKey } from "./talk-policy";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const project = projectForDatabaseOperator(), projectId = projectIdOf(project), foreign = "other";
const workerId = "fixture", head = "b".repeat(40);
const primary = profileSpec.parse({ id: "first", enabled: true, model: "fake", provider: "test", account: "test",
  billing: "subscription", quotaBucket: "first", options: {}, quality: 2, taskTypes: ["review", "implementation"],
  tools: ["git-read", "code-write"], dataScope: "estio-repository", concurrency: 1, maxAttempts: 2, fallbacks: [] });
const fallback = { ...primary, id: "next", quotaBucket: "next", model: "other" };
const page = nodeSpec.parse({ kind: "page", name: "Library", app: "both", product: "studio", purpose: "Browse",
  intent: "Keep notes", journey: "Add source", observed: "Ready", sourceRefs: ["lib/page.ts"], sourceRevision: "abc",
  freshness: "stale", checks: [], coverage: "confirmed" });
const draft = { title: "Keep notes", reason: "Synthetic", outcome: "Checked", scope: page.sourceRefs, acceptance: ["Checked"] };
const spec = jobSpec.parse({ ...draft, nodeIds: ["page"], baseRevision: head, endpoint: "review", taskType: "implementation",
  profileId: primary.id, quality: 2, tools: ["git-read", "code-write"], owner: "estio-build" });
const screenDraft = { purpose: "Read a note", journey: "Open the library", features: [] };
const review = { screenDraft, proposals: [draft, { ...draft, title: "Second" }] };
const daily = { actor: "owner", enabled: true, grantId: "grant", profileId: primary.id, policyRevision: 1 };
const thread = { threadId: "thread", branch: "build/test", worktreePath: "/fixture/test" };
const talkId = "talk", key = planKey(talkId, "run", 0);
const talk = { projectId, id: talkId, threadId: thread.threadId, title: "Plan", profile: primary, base: head,
  plan: { runId: "run", items: [draft], started: [key], at: "2026-12-19" } };
type Lease = { id: string; token: string; workerId: string };
type Outcome = "review" | "stopped" | "failed" | "waiting-for-capacity";

test("worker lease operations use only the trusted project and current attempt", { skip: !bin }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { admin } = await buildTestAdmin(t, fixture);
  const { worker, operator, json } = await import("./store");
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-19T12:00:00Z") });
  const control = () => db.buildControl.findUniqueOrThrow({ where: controlKey(project) });
  const job = (id: string) => db.buildJob.findUniqueOrThrow({ where: { projectId, id } });
  const node = () => db.buildNode.findUniqueOrThrow({ where: { projectId_id: { projectId, id: "page" } } });
  const snapshot = async (target?: string) => {
    const query = { where: { projectId: target }, orderBy: [{ projectId: "asc" as const }, { id: "asc" as const }] };
    return [await db.buildControl.findMany(query), await db.buildJob.findMany(query),
      await db.buildNode.findMany(query), await db.buildTalk.findMany(query)];
  };
  const reset = async (settings: object = {}) => {
    // The migrated node table can have permanent memory references. Never truncate its dependents.
    sql("-c", 'TRUNCATE "BuildControl", "BuildEdge", "BuildJob", "BuildTalk"; DELETE FROM "BuildNode"');
    const usage = { remaining: 90, windows: [], at: new Date().toISOString() };
    await db.buildControl.create({ data: { projectId, paused: false, profiles: [primary, fallback],
      worker: json({ head, usage: { first: usage, next: usage }, ...settings }) } });
    await db.buildNode.create({ data: { projectId, id: "page", spec: page } });
  };
  const claim = async (): Promise<Lease> => {
    const result = await worker(project, { action: "claim", workerId, review: true, implementation: true });
    assert.ok("job" in result && result.job && "leaseToken" in result.job && result.job.leaseToken);
    return { id: result.job.id, token: result.job.leaseToken, workerId };
  };
  const start = async (linked = false) => {
    await reset();
    if (linked) await db.buildTalk.create({ data: talk });
    const data = { projectId, id: "task", spec, key: linked ? key : "task" };
    await db.buildJob.create({ data });
    await operator(admin, { action: "approve", id: data.id, revision: 1 });
    return claim();
  };
  const beat = (lease: Lease, checkpoint: Record<string, unknown> = {}) =>
    worker(project, { action: "heartbeat", ...lease, checkpoint });
  const complete = (lease: Lease, outcome: Outcome = "review", checkpoint: Record<string, unknown> = {}) =>
    worker(project, { action: "complete", ...lease, outcome, stopped: true, checkpoint });
  const stop = async (lease: Lease) => {
    const before = await job(lease.id);
    const response = await beat(lease);
    assert.ok("stop" in response && response.stop);
    assert.deepEqual(await job(lease.id), before);
  };
  const rejectsUnchanged = async (send: () => Promise<unknown>) => {
    const before = await snapshot();
    t.mock.timers.tick(1);
    await assert.rejects(send);
    assert.deepEqual(await snapshot(), before);
  };

  await t.test("migrated pilot approves, renews and returns a task, then redoes it with the same thread", async () => {
    const lease = await start(true);
    const story = makeStory({ area: "Library", concept: "Owner notes", achieved: [], howItWorks: [], next: [] }, "owner");
    await operator(admin, { action: "story", id: lease.id, story: { area: story.area, concept: story.concept, achieved: [], howItWorks: [], next: [] } });
    t.mock.timers.tick(30000);
    const delivery = { deliveryId: createHash("sha256").update(lease.id).digest("hex"),
      branch: thread.branch, cwd: thread.worktreePath, baseRevision: head };
    await beat(lease, { t3: thread, delivery, story: { ...story, concept: "Old" } });
    const renewed = await job(lease.id);
    assert.equal(renewed.leaseUntil?.getTime(), Date.now() + 60000);
    assert.equal(storyFrom(renewed.checkpoint)?.concept, story.concept);
    await complete(lease, "review", { delivery, evidence: { ...delivery, ok: true, files: spec.scope },
      result: { thread, sessionId: thread.threadId, status: "completed", stopped: true, text: "Story:\nConcept: Reviewed notes" } });
    const returned = await job(lease.id);
    assert.equal(returned.state, "review");
    assert.equal(returned.leaseToken, null);
    assert.equal(returned.leaseUntil, null);
    assert.equal(storyFrom(returned.checkpoint)?.area, story.area);
    assert.equal(storyFrom(returned.checkpoint)?.concept, "Reviewed notes");
    assert.deepEqual((returned.checkpoint as { t3: unknown }).t3, thread);
    assert.equal((returned.checkpoint as { talkId: string }).talkId, talkId);
    await rejectsUnchanged(() => beat(lease, { reason: "Late progress after completion" }));
    await operator(admin, { action: "redo", id: lease.id, revision: 1, note: "Keep all notes" });
    const again = await claim();
    assert.notEqual(again.token, lease.token);
    await rejectsUnchanged(() => beat(lease, { reason: "Late progress from the previous attempt" }));
    await rejectsUnchanged(() => complete(lease, "failed"));
    const { feedback } = (await job(again.id)).checkpoint as { feedback: object[] };
    const sent = [{ ...feedback[0], sentAt: new Date().toISOString() }];
    await beat(again, { feedback: sent });
    await complete(again, "failed", { reason: "Fixture" });
    const failed = await job(again.id);
    assert.equal(failed.state, "failed");
    assert.deepEqual((failed.checkpoint as { feedback: object[] }).feedback, sent);
    assert.equal(storyFrom(failed.checkpoint)?.concept, "Reviewed notes");
  });

  // Preserve all migrated tables. Only disposable copies permit overlapping
  // project identifiers, inconsistent links and simulated global collisions.
  sql("-c", 'CREATE SCHEMA original');
  for (const name of ["BuildControl", "BuildNode", "BuildEdge", "BuildJob", "BuildTalk"]) {
    sql("-c", `ALTER TABLE public."${name}" SET SCHEMA original;
      CREATE TABLE public."${name}" (LIKE original."${name}" INCLUDING DEFAULTS, PRIMARY KEY ("projectId", id))`);
  }
  sql("-c", 'CREATE UNIQUE INDEX task_key ON "BuildJob" ("projectId", key)');

  await t.test("wrong context, foreign-only job, worker, token and stale attempt roll back all writes", async () => {
    const lease = await start();
    const other = { ...lease, id: "foreign" };
    await db.buildJob.create({ data: { projectId: foreign, id: other.id, key: other.id, state: "working",
      spec, leaseToken: lease.token, leaseUntil: new Date(Date.now() + 60000), workerId } });
    await rejectsUnchanged(() => worker({ ...project }, { action: "heartbeat", ...lease, checkpoint: {} }));
    for (const bad of [other, { ...lease, token: randomUUID() }, { ...lease, workerId: "another" }]) {
      await rejectsUnchanged(() => beat(bad));
      for (const outcome of ["stopped", "failed", "review", "waiting-for-capacity"] as const)
        await rejectsUnchanged(() => complete(bad, outcome, review));
    }
    await db.buildJob.updateMany({ where: { projectId }, data: { attempt: { profile: { ...primary, quotaBucket: "forged" }, count: 1, policyRevision: 1 } } });
    await stop(lease);
    await rejectsUnchanged(() => complete(lease, "waiting-for-capacity"));
  });

  await t.test("thread, plan and checkpoint changes cannot redirect or approve work", async () => {
    const lease = await start(true);
    await db.buildTalk.create({ data: { ...talk, projectId: foreign, threadId: "foreign" } });
    await db.buildTalk.create({ data: { ...talk, id: "other", threadId: "other" } });
    for (const checkpoint of [{ talkId: "other" }, { projectId: foreign }, { jobId: "other" }, { baseRevision: "a".repeat(40) },
      { t3: { threadId: "foreign" } }, { result: { thread } }, { workflow: { state: "queued" } }, { merge: { state: "merged" } },
      { delivery: { deliveryId: "other" } }, { evidence: { baseRevision: "a".repeat(40) } },
      { t3: thread, evidence: { cwd: "/different" } }, { t3: thread, result: { thread, sessionId: "other" } },
      { external: { threadId: "other" } }, { feedback: [{ decision: "redo", note: "Injected" }] }]) {
      await rejectsUnchanged(() => beat(lease, checkpoint));
      await rejectsUnchanged(() => complete(lease, "review", checkpoint));
    }
    await beat(lease, { t3: thread });
    await rejectsUnchanged(() => complete(lease, "waiting-for-capacity", { result: { status: "completed" } }));
    await rejectsUnchanged(() => complete(lease, "review", { result: { status: "capacity" } }));
    await rejectsUnchanged(() => complete(lease, "stopped", { result: { stopped: false } }));
    const mirror = { ...talk, id: "execution-task", state: "execution", plan: { executionJobId: "other" } };
    await db.buildTalk.create({ data: mirror });
    await rejectsUnchanged(() => beat(lease));
    await db.buildTalk.updateMany({ where: { projectId, id: mirror.id }, data: { plan: { executionJobId: lease.id } } });
    await beat(lease);
    await rejectsUnchanged(() => complete(lease, "stopped", { t3: { ...thread, branch: "build/other" } }));
    await rejectsUnchanged(() => complete(lease, "failed", { t3: { ...thread, threadId: "other" } }));
    await db.buildTalk.updateMany({ where: { projectId, id: talkId }, data: { plan: { ...talk.plan, started: [] } } });
    await stop(lease);
    await rejectsUnchanged(() => complete(lease));
    await rejectsUnchanged(() => complete(lease, "waiting-for-capacity"));
    await db.buildTalk.deleteMany({ where: { projectId, id: talkId } });
    await rejectsUnchanged(() => complete(lease, "stopped"));
    const solo = await start();
    await db.buildTalk.create({ data: talk });
    await rejectsUnchanged(() => beat(solo, { t3: thread }));
    await rejectsUnchanged(() => complete(solo, "review", { talkId }));
    await db.buildTalk.deleteMany({ where: { projectId } });
    await db.buildJob.create({ data: { projectId, key: "prior", spec, state: "done", checkpoint: { t3: thread } } });
    await rejectsUnchanged(() => beat(solo, { t3: thread }));
  });

  await t.test("revocation, pause and superseded grants stop renewal but allow one stopped acknowledgement", async () => {
    for (const change of ["revoke", "pause", "policy", "page", "grant"]) {
      await reset({ daily });
      const lease = await claim();
      if (change === "revoke") await operator(admin, { action: "revoke", id: lease.id, revision: 1 });
      if (change === "pause") await operator(admin, { action: "pause", paused: true });
      if (change === "policy") await db.buildControl.update({ where: controlKey(project), data: { revision: 2 } });
      if (change === "page") await db.buildNode.updateMany({ where: { projectId }, data: { revision: 2 } });
      if (change === "grant") await operator(admin, { action: "daily", enabled: false, profileId: primary.id });
      await stop(lease);
      for (const outcome of ["review", "failed", "waiting-for-capacity"] as const)
        await rejectsUnchanged(() => complete(lease, outcome, review));
      await complete(lease, "stopped", { ...review, reason: "Stopped", result: { text: "Story:\nConcept: Partial progress" } });
      assert.equal(storyFrom((await job(lease.id)).checkpoint)?.concept, "Partial progress");
      assert.equal((await job(lease.id)).state, "revoked");
      assert.equal((await job(lease.id)).leaseToken, null);
      assert.equal(nodeSpec.parse((await node()).spec).draft, undefined);
      assert.equal(await db.buildJob.count(), 1);
      await rejectsUnchanged(() => beat(lease, { reason: "Late progress after stop" }));
      await rejectsUnchanged(() => complete(lease, "stopped"));
    }
  });

  await t.test("a foreign copy cannot satisfy a missing node or a mismatched approval", async () => {
    await reset({ daily });
    const lease = await claim();
    const approved = (await job(lease.id)).approval as object;
    await db.buildNode.create({ data: { projectId: foreign, id: "page", spec: page } });
    for (const patch of [{ revision: 2 }, { spec }, { nodes: [] },
      { nodes: [{ id: "page", revision: 1 }, { id: "page", revision: 1 }] }]) {
      await db.buildJob.updateMany({ where: { projectId }, data: { approval: json({ ...approved, ...patch }) } });
      await stop(lease);
      await rejectsUnchanged(() => complete(lease, "review", review));
    }
    await db.buildJob.updateMany({ where: { projectId }, data: { approval: json(approved) } });
    await db.buildNode.deleteMany({ where: { projectId } });
    await stop(lease);
    for (const outcome of ["stopped", "failed", "review", "waiting-for-capacity"] as const)
      await rejectsUnchanged(() => complete(lease, outcome, review));
  });

  await t.test("manual review stays in review and new proposals require their own approval", async () => {
    await reset();
    const manual = { ...spec, taskType: "review", tools: ["git-read"] };
    await db.buildJob.create({ data: { projectId, id: "manual", key: "manual", spec: manual } });
    await operator(admin, { action: "approve", id: "manual", revision: 1 });
    const lease = await claim();
    await db.buildTalk.create({ data: { ...talk, projectId: foreign } });
    await beat(lease, { t3: thread });
    await complete(lease, "review", { ...review, result: { status: "completed", thread } });
    assert.equal((await job(lease.id)).state, "review");
    const cards = await db.buildJob.findMany({ where: { projectId, state: "proposed" } });
    assert.deepEqual(cards.map(card => card.approval), [null, null]);
    assert.deepEqual(await worker(project, { action: "claim", workerId, implementation: true }), { job: null });
  });

  await t.test("one daily completion wins, writes one draft and routes only new scoped proposals", async () => {
    await reset({ daily, autoApprove: { mode: "on" } });
    const lease = await claim();
    const local = await job(lease.id);
    await db.buildControl.create({ data: { projectId: foreign, worker: { head: "a".repeat(40) } } });
    await db.buildNode.create({ data: { projectId: foreign, id: "page", spec: { ...page, name: "Foreign" } } });
    await db.buildJob.create({ data: { projectId: foreign, id: lease.id, key: local.key, spec, state: "working",
      leaseToken: lease.token, leaseUntil: local.leaseUntil, workerId } });
    await db.buildJob.createMany({ data: Array.from({ length: 4 }, (_, i) => ({ projectId: foreign, spec,
      key: i ? "other-" + i : "from-" + lease.id + "-0", approval: { auto: true, at: new Date().toISOString() } })) });
    const before = await snapshot(foreign);
    await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "BuildJob" WHERE "projectId" = ${foreign} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "BuildNode" WHERE "projectId" = ${foreign} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "BuildControl" WHERE "projectId" = ${foreign} FOR UPDATE`;
      await beat(lease, review);
      assert.equal(nodeSpec.parse((await node()).spec).draft, undefined);
      const report = { ...review, proposals: [draft, { ...draft, scope: ["../secret"] }, {}, draft], proposalsDropped: 1 };
      const race = await Promise.allSettled([complete(lease, "review", report), complete(lease, "review", report)]);
      assert.equal(race.filter(r => r.status === "fulfilled").length, 1);
    });
    const finished = await job(lease.id), screen = await node();
    assert.equal(finished.state, "done");
    assert.equal(finished.leaseToken, null);
    assert.equal(screen.revision, 1);
    assert.equal(nodeSpec.parse(screen.spec).draft?.purpose, screenDraft.purpose);
    const checkpoint = finished.checkpoint as { proposalsCreated: number; proposalsRejected: number };
    assert.equal(checkpoint.proposalsCreated, 1);
    assert.equal(checkpoint.proposalsRejected, 3);
    const cards = await db.buildJob.findMany({ where: { projectId, id: { not: lease.id } } });
    assert.equal(cards.length, 1);
    assert.equal(cards[0].key, "from-" + lease.id + "-0");
    assert.equal(cards[0].state, "approved");
    assert.equal((cards[0].approval as { actor: string }).actor, "policy");
    assert.deepEqual(jobSpec.parse(cards[0].spec).nodeIds, ["page"]);
    assert.equal(jobSpec.parse(cards[0].spec).baseRevision, head);
    assert.deepEqual(await snapshot(foreign), before);
    await rejectsUnchanged(() => beat(lease));
    await rejectsUnchanged(() => complete(lease, "review", review));
  });

  await t.test("a second local or global key collision rolls back draft, first auto-approval and presence", async () => {
    for (const owner of [projectId, foreign]) {
      await reset({ daily, autoApprove: { mode: "on" } });
      const lease = await claim();
      const key = "from-" + lease.id + "-1";
      if (owner === foreign) sql("-c", 'CREATE UNIQUE INDEX global_task_key ON "BuildJob" (key)');
      await db.buildJob.create({ data: { projectId: owner, key, spec } });
      await rejectsUnchanged(() => complete(lease, "review", review));
      if (owner === foreign) sql("-c", "DROP INDEX global_task_key");
      await db.buildJob.deleteMany({ where: { projectId: owner, key } });
      await complete(lease, "review", review);
      assert.equal(await db.buildJob.count({ where: { projectId, state: "approved" } }), 2);
    }
  });

  await t.test("quota and retry commit together, respect the pinned model, grant and attempt limit", async () => {
    const lease = await start();
    await db.buildControl.create({ data: { projectId: foreign, worker: { quotaBuckets: { next: {} } } } });
    const before = await snapshot(foreign);
    sql("-c", `CREATE FUNCTION refuse_finish() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW."leaseToken" IS NULL THEN RAISE EXCEPTION 'fixture failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER refuse_finish BEFORE UPDATE ON "BuildJob" FOR EACH ROW EXECUTE FUNCTION refuse_finish()`);
    await rejectsUnchanged(() => complete(lease, "waiting-for-capacity"));
    sql("-c", 'DROP TRIGGER refuse_finish ON "BuildJob"');
    await complete(lease, "waiting-for-capacity", { result: { status: "capacity", stopped: true }, reason: "Capacity" });
    const retry = await job(lease.id);
    assert.equal(retry.state, "approved");
    assert.equal(retry.leaseToken, null);
    assert.equal((retry.checkpoint as { stopped: boolean }).stopped, true);
    assert.equal((retry.attempt as { nextProfileId: string }).nextProfileId, fallback.id);
    assert.deepEqual(Object.keys(((await control()).worker as { quotaBuckets: object }).quotaBuckets), [primary.quotaBucket]);
    await rejectsUnchanged(() => complete(lease, "waiting-for-capacity"));
    const next = await claim();
    assert.equal(next.id, lease.id);
    assert.notEqual(next.token, lease.token);
    await rejectsUnchanged(() => beat(lease));
    const active = await job(next.id);
    assert.deepEqual((active.attempt as { profile: unknown }).profile, fallback);
    // A third model would otherwise be eligible.
    await db.buildControl.update({ where: controlKey(project), data: { profiles: [primary, fallback, { ...primary, id: "third", quotaBucket: "third" }] } });
    await complete(next, "waiting-for-capacity", active.checkpoint as Record<string, unknown>);
    const exhausted = await job(next.id);
    assert.equal(exhausted.state, "waiting-for-capacity");
    assert.equal((exhausted.attempt as { history: unknown[] }).history.length, 2);
    assert.deepEqual(await snapshot(foreign), before);
    const linked = await start(true);
    await complete(linked, "waiting-for-capacity");
    assert.equal((await job(linked.id)).state, "waiting-for-capacity");
    await reset({ daily });
    const reviewLease = await claim();
    await complete(reviewLease, "waiting-for-capacity", review);
    assert.equal((await job(reviewLease.id)).state, "waiting-for-capacity");
    assert.equal(nodeSpec.parse((await node()).spec).draft, undefined);
    assert.equal(await db.buildJob.count(), 1);
  });

  // Wait for PostgreSQL to confirm the competing request is blocked before
  // advancing the application clock. Roll back only the blocking fixture.
  async function expireWhileBlocked(lock: (tx: Prisma.TransactionClient) => Promise<unknown>, send: () => Promise<unknown>) {
    const before = await snapshot();
    let pending: Promise<unknown> | undefined;
    await assert.rejects(db.$transaction(async tx => {
      await lock(tx);
      pending = send().catch(error => error);
      for (let i = 0; i < 200; i++) {
        const [blocked] = await tx.$queryRaw<{ pid: number }[]>`
          SELECT pid FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid)) LIMIT 1`;
        if (blocked) {
          t.mock.timers.tick(60000);
          throw new Error("release lock");
        }
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      assert.fail("Operation did not wait for the fixture lock");
    }), /release lock/);
    assert.match(String(await pending), /Lease stale/);
    assert.deepEqual(await snapshot(), before);
  }

  await t.test("a heartbeat waiting on the task row cannot renew an expired lease", async () => {
    const lease = await start();
    await expireWhileBlocked(tx => tx.$queryRaw`SELECT id FROM "BuildJob"
      WHERE "projectId" = ${projectId} AND id = ${lease.id} FOR UPDATE`, () => beat(lease));
  });

  await t.test("expiry while blocked after a draft and first proposal aborts completion", async () => {
    await reset({ daily });
    const lease = await claim();
    await expireWhileBlocked(tx => tx.buildJob.create({ data: { projectId, key: "from-" + lease.id + "-1", spec } }),
      () => complete(lease, "review", review));
    await rejectsUnchanged(() => beat(lease));
    await rejectsUnchanged(() => complete(lease, "stopped"));
    await worker(project, { action: "poll", workerId });
    assert.equal((await job(lease.id)).state, "blocked-lease-expired");
    assert.equal((await job(lease.id)).leaseToken, lease.token);
    assert.deepEqual(await worker(project, { action: "claim", workerId, review: true }), { job: null });
    await rejectsUnchanged(() => complete(lease));
  });
});
