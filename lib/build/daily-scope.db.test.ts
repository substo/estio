import assert from "node:assert/strict";
import test from "node:test";
import { jobSpec, nodeSpec, profileSpec, undescribed } from "./contract";
import { removedObservation } from "./pages";
import { controlKey, projectForDatabaseOperator, projectIdOf } from "./project-access";
import { scanSources } from "./scanner";
import { planKey } from "./talk-policy";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";
import { watchProtocol } from "./watch-receipts";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const project = projectForDatabaseOperator(), projectId = projectIdOf(project), foreign = "other";
const head = "b".repeat(40), marker = "foreign-private", day = "2026-12-19";
const profile = profileSpec.parse({ id: "fake", enabled: true, model: "fake", provider: "test", account: "test",
  billing: "subscription", quotaBucket: "test", options: {}, quality: 2, taskTypes: ["review", "implementation", "inspect"],
  tools: ["git-read", "code-write"], dataScope: "estio-repository", concurrency: 1, maxAttempts: 2, fallbacks: [] });
const grant = { actor: "owner", enabled: true, grantId: "grant", profileId: profile.id, policyRevision: 1 };
const page = nodeSpec.parse({ kind: "page", name: "Library", app: "both", product: "studio", purpose: "Browse",
  intent: "Keep notes", journey: "Add source", observed: "Ready", sourceRefs: ["lib/page.ts"], sourceRevision: "abc",
  freshness: "verified", evidenceRevision: "abc", checks: ["Check"], coverage: "confirmed" });
const watch = { status: "watching", checkable: true, url: "https://example.test/repo", latest: "new", seen: "old" };
const reference = { ...page, kind: "reference", name: "Reference", watch };
const spec = jobSpec.parse({ title: "Test", reason: "Synthetic", outcome: "Checked", scope: page.sourceRefs, nodeIds: ["page"],
  acceptance: ["Checked"], baseRevision: head, endpoint: "review", taskType: "implementation",
  profileId: profile.id, quality: 2, tools: ["git-read", "code-write"], owner: "estio-build" });
const approval = { actor: "owner", spec, profile, revision: 1, policyRevision: 1, nodes: [{ id: "page", revision: 1 }] };
const edge = (fromId: string, toId: string, kind = "inspires") => ({ projectId, fromId, toId, kind, evidence: { source: "owner" } });
const usage = (remaining = 90) => ({ test: { remaining, at: new Date().toISOString(), windows: [] } });
const safe = (value: unknown) => assert.doesNotMatch(JSON.stringify(value), /foreign-private/);

test("worker selection stays inside the pilot ledger", { skip: !bin }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { admin } = await buildTestAdmin(t, fixture);
  const { json, operator, reconcile, worker } = await import("./store");
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(day + "T12:00:00Z") });
  const control = () => db.buildControl.findUniqueOrThrow({ where: controlKey(project) });
  const node = (id: string) => db.buildNode.findUniqueOrThrow({ where: { projectId_id: { projectId, id } } });
  const job = (key: string) => db.buildJob.findUniqueOrThrow({ where: { projectId_key: { projectId, key } } });
  const setWorker = async (patch: object) => db.buildControl.update({ where: controlKey(project),
    data: { worker: json({ ...(await control()).worker as object, ...patch }) } });
  const claim = (workerId = "fixture", review = true, implementation = true) =>
    worker(project, { action: "claim", workerId, review, implementation });
  const win = async (result: Awaited<ReturnType<typeof claim>>) => {
    assert.ok("job" in result && result.job && "context" in result.job);
    safe(result);
    assert.equal(result.job.projectId, projectId);
    assert.equal(result.job.state, "working");
    assert.ok(result.job.leaseToken);
    assert.equal(result.job.leaseUntil?.getTime(), Date.now() + 60_000);
    return result.job;
  };
  const nothing = async () => assert.deepEqual(await claim(), { job: null });
  const finish = (key: string) => db.buildJob.update({ where: { projectId_key: { projectId, key } },
    data: { state: "done", leaseUntil: null, leaseToken: null } });
  const reset = async (daily: object = { enabled: false }) => {
    sql("-c", 'TRUNCATE "BuildControl", "BuildNode", "BuildEdge", "BuildJob", "BuildTalk"');
    await db.buildControl.create({ data: { projectId, profiles: [profile], paused: false, worker: json({ head, usage: usage(), daily }) } });
    await db.buildNode.create({ data: { projectId, id: "page", spec: page } });
  };
  const snapshot = async (projectId: string) => {
    const query = { where: { projectId }, orderBy: { id: "asc" as const } };
    return [await db.buildControl.findMany(query), await db.buildNode.findMany(query), await db.buildEdge.findMany(query),
      await db.buildJob.findMany(query), await db.buildTalk.findMany(query)];
  };
  await t.test("reject copied contexts before creating control", async () => {
    await assert.rejects(worker({ ...project }, { action: "poll", workerId: "fixture" }), /Invalid Build project/);
    assert.equal(await db.buildControl.count(), 0);
  });

  // Preserve the migrated tables, triggers and pilot constraint. Only the copies
  // accept impossible links, overlapping keys and alternate project IDs.
  sql("-c", 'CREATE SCHEMA original');
  for (const name of ["BuildControl", "BuildNode", "BuildEdge", "BuildJob", "BuildTalk"]) {
    sql("-c", `ALTER TABLE public."${name}" SET SCHEMA original;
      CREATE TABLE public."${name}" (LIKE original."${name}" INCLUDING DEFAULTS, PRIMARY KEY ("projectId", id))`);
  }
  sql("-c", `CREATE UNIQUE INDEX task_key ON "BuildJob" ("projectId", key);
    CREATE UNIQUE INDEX edge_pair ON "BuildEdge" ("projectId", "fromId", "toId", kind)`);

  await t.test("legacy merge poll expires only the pilot writer when both projects share job and control IDs", async () => {
    await reset();
    await db.buildControl.create({ data: { projectId: foreign, worker: { private: marker } } });
    await db.buildJob.createMany({ data: [projectId, foreign].map(projectId => ({ projectId, id: "writer", key: "writer",
      state: "working", leaseToken: "keep", leaseUntil: new Date(0), spec })) });
    const before = await snapshot(foreign);
    assert.deepEqual(await worker(project, { action: "merge-poll", workerId: "fixture" }), { merges: [] });
    const local = await job("writer");
    assert.equal(local.state, "blocked-lease-expired");
    assert.equal(local.leaseToken, "keep");
    const meta = (await control()).worker as { id: string; lastSeenAt: string };
    assert.equal(meta.id, "fixture");
    assert.equal(meta.lastSeenAt, new Date().toISOString());
    assert.deepEqual(await snapshot(foreign), before);
  });

  await t.test("poll and report touch only due pilot references, heartbeat and expired leases", async () => {
    await reset();
    await db.buildControl.create({ data: { projectId: foreign, worker: { private: marker } } });
    await db.buildControl.update({ where: controlKey(project), data: { paused: true } });
    await db.buildJob.createMany({ data: [projectId, foreign].map(projectId => ({ projectId, id: "old", key: "old",
      state: "stopping", leaseToken: "keep", leaseUntil: new Date(0), spec })) });
    await db.buildNode.createMany({ data: [
      ...Array.from({ length: 205 }, (_, i) => ({ projectId: foreign, id: "a" + i, spec: { ...reference, name: marker } })),
      { projectId: foreign, id: "watch", spec: { ...reference, name: marker } },
      { projectId, id: "watch", spec: { ...reference, watch: { status: "watching", url: watch.url, checkable: true } } },
      { projectId, id: "closed", spec: { ...reference, watch: { ...watch, status: "adopted" } } },
      { projectId, id: "wrong-kind", spec: { ...page, watch } },
    ] });
    const before = await snapshot(foreign);
    const catalog = [{ provider: "test", model: "fake", name: "Test" }];
    const poll = async (revision: number) => {
      const state = await worker(project, { action: "poll", workerId: "fixture", catalog, watchProtocol });
      assert.ok("watch" in state);
      const [ref] = state.watch;
      assert.deepEqual(state, { paused: true, policyRevision: 1, execution: "inspect-only",
        watch: [{ id: "watch", url: watch.url, revision, receipt: ref.receipt }] });
      return ref;
    };
    const first = await poll(1);
    const meta = (await control()).worker as { id: string; catalog: unknown; lastSeenAt: string };
    assert.deepEqual(meta.catalog, catalog);
    assert.equal(meta.id, "fixture");
    assert.equal(meta.lastSeenAt, new Date().toISOString());
    assert.equal((await job("old")).state, "blocked-lease-expired");
    assert.equal((await job("old")).leaseToken, "keep");
    const report = (ref: typeof first, latest: string) => worker(project, { action: "watch-report", workerId: "fixture",
      results: [{ ...ref, latest, summary: "Checked" }] });
    for (const id of ["a0", "closed", "wrong-kind"]) await assert.rejects(report({ ...first, id }, "forged"), /watch report/);
    assert.deepEqual(await report(first, "first"), { ok: true });
    const baseline = await node("watch");
    assert.equal(nodeSpec.parse(baseline.spec).watch?.seen, "first");
    await assert.rejects(report(first, "replay"), /watch report/);
    assert.deepEqual(await node("watch"), baseline);
    t.mock.timers.tick(86_400_001);
    await assert.rejects(report(first, "late"), /watch report/);
    await report(await poll(2), "change");
    const current = nodeSpec.parse((await node("watch")).spec).watch;
    assert.equal(current?.latest, "change");
    assert.equal(current?.seen, "first");
    for (const id of ["closed", "wrong-kind"]) assert.equal((await node(id)).revision, 1);
    assert.deepEqual(await snapshot(foreign), before);
  });

  await t.test("removed and foreign targets cannot spend the day, a mixed watch queues once under concurrent claims", async () => {
    await reset(grant);
    const scan = scanSources(head, ["app/example/page.tsx"], () => "");
    await reconcile(project, scan);
    const removed = scan.files[0].id;
    const empty = scanSources(head, ["lib/input.ts"], () => "");
    await reconcile(project, empty);
    assert.equal(nodeSpec.parse((await node(removed)).spec).observed, removedObservation);
    await setWorker({ daily: { ...grant, lastNodeId: removed } });
    await db.buildControl.create({ data: { projectId: foreign, paused: true, worker: { head: marker, quotaBuckets: { test: {} } } } });
    await db.buildNode.createMany({ data: [
      { projectId, id: "watch", spec: reference },
      { projectId: foreign, id: "watch", spec: { ...reference, name: marker } },
      { projectId: foreign, id: "page", spec: { ...page, name: marker } },
      { projectId: foreign, id: removed, spec: { ...page, name: marker } },
      { projectId: foreign, id: "a", spec: { ...page, name: marker, purpose: undescribed } },
      ...Array.from({ length: 205 }, (_, i) => ({ projectId: foreign, id: "a" + i, spec: { ...reference, name: marker } })),
    ] });
    await db.buildEdge.createMany({ data: [edge("watch", removed), edge("watch", "a"), edge("a1", "page"),
      { ...edge("watch", "page"), projectId: foreign, evidence: { source: marker } }] });
    const key = "daily-" + new Date().toISOString().slice(0, 10);
    await db.buildJob.create({ data: { projectId: foreign, key, spec, state: "working" } });
    const before = await snapshot(foreign);
    await nothing();
    assert.equal(nodeSpec.parse((await node("watch")).spec).watch?.queued, undefined);
    assert.deepEqual(((await control()).worker as { daily: unknown }).daily, { ...grant, lastNodeId: removed });
    await db.buildEdge.create({ data: edge("watch", "page") });
    const pending = await worker(project, { action: "poll", workerId: "one", watchProtocol });
    assert.ok("watch" in pending && pending.watch.length === 1);
    const { digests } = ((await control()).worker as { watchPoll: { digests: string[] } }).watchPoll;
    const race = await Promise.all([claim("one"), claim("two")]);
    for (const privateValue of ["watchPoll", pending.watch[0].receipt, ...digests]) {
      assert.ok(!JSON.stringify(race).includes(privateValue));
    }
    assert.equal(race.filter(r => "job" in r && r.job).length, 1);
    const result = await win(race.find(r => "job" in r && r.job)!);
    assert.equal(result.key, key);
    assert.deepEqual(jobSpec.parse(result.spec).tools, ["git-read"]);
    assert.match(jobSpec.parse(result.spec).title, /watch-list/);
    assert.deepEqual(result.context.affected.map(n => n.id), ["page"]);
    assert.deepEqual(result.context.linked.map(n => n.id), ["watch"]);
    assert.equal(nodeSpec.parse((await node("watch")).spec).watch?.queued, "new");
    await assert.rejects(worker(project, { action: "watch-report", workerId: "one",
      results: [{ ...pending.watch[0], latest: "late", summary: "Delayed" }] }), /watch report/);
    const meta = (await control()).worker as { daily: { lastNodeId: string }; lastSeenAt?: string };
    assert.ok(meta.lastSeenAt);
    assert.equal(meta.daily.lastNodeId, removed);
    await finish(key);
    await nothing();
    await db.buildEdge.deleteMany({ where: { projectId, OR: [{ toId: "a" }, { fromId: "a1" }] } });
    assert.equal((await reconcile(project, empty)).changed, 0);
    t.mock.timers.tick(86_400_000);
    await setWorker({ usage: usage() });
    await nothing();
    assert.equal(await db.buildJob.count({ where: { projectId } }), 1);
    assert.deepEqual(await snapshot(foreign), before);
  });

  await t.test("both daily key collisions and a failed lease roll back the watch, job, heartbeat and cursor", async () => {
    await reset(grant);
    await db.buildNode.create({ data: { projectId, id: "watch", spec: reference } });
    await db.buildEdge.create({ data: edge("watch", "page") });
    const key = "daily-" + new Date().toISOString().slice(0, 10);
    sql("-c", 'CREATE UNIQUE INDEX global_key ON "BuildJob" (key)');
    for (const owner of [foreign, projectId]) {
      await db.buildJob.create({ data: { projectId: owner, key, spec, state: "done" } });
      const before = await snapshot(projectId), other = await snapshot(foreign);
      await assert.rejects(claim(), /Daily review key already in use/);
      assert.deepEqual(await snapshot(projectId), before);
      assert.deepEqual(await snapshot(foreign), other);
      await db.buildJob.deleteMany();
    }
    sql("-c", `DROP INDEX global_key; ALTER TABLE "BuildJob" ADD CONSTRAINT no_lease CHECK (state <> 'working')`);
    const before = await snapshot(projectId);
    await assert.rejects(claim(), /no_lease/);
    assert.deepEqual(await snapshot(projectId), before);
    sql("-c", 'ALTER TABLE "BuildJob" DROP CONSTRAINT no_lease');
  });

  await t.test("pause, review opt-in, allowance, quota, unresolved cursor and policy gate recurring admission", async () => {
    await reset(grant);
    await db.buildNode.createMany({ data: [
      { projectId: foreign, id: "foreign-page", spec: page },
      { projectId, id: "a", spec: { ...page, freshness: "stale" } },
      ...["b", "c"].map(id => ({ projectId, id, spec: { ...page, purpose: undescribed, freshness: "stale" } })),
    ] });
    await operator(admin, { action: "pause", paused: true });
    await nothing();
    await operator(admin, { action: "pause", paused: false });
    assert.deepEqual(await claim("fixture", false), { job: null });
    for (const patch of [{ usage: {} }, { usage: usage(14) }, { quotaBuckets: { test: {} } },
      { daily: { ...grant, lastNodeId: "foreign-page" } }, { daily: { ...grant, enabled: false } },
      { daily: { ...grant, policyRevision: 2 } }, { daily: { ...grant, profileId: "missing" } }]) {
      await setWorker({ daily: grant, usage: usage(), quotaBuckets: {}, ...patch });
      await nothing();
    }
    assert.equal(await db.buildJob.count(), 0);
    await setWorker({ daily: grant });
    for (const id of ["b", "c", "b"]) {
      await setWorker({ usage: usage() });
      const result = await win(await claim());
      assert.deepEqual(jobSpec.parse(result.spec).nodeIds, [id]);
      assert.equal(((await control()).worker as { daily: { lastNodeId: string } }).daily.lastNodeId, id);
      await finish(result.key);
      await nothing();
      t.mock.timers.tick(86_400_000);
    }
  });

  await t.test("a delayed review requires the same enabled grant, current target, scope and read-only policy", async () => {
    await reset(grant);
    const review = jobSpec.parse({ ...spec, taskType: "review", tools: ["git-read"] });
    const daily = { ...approval, spec: review, standingGrantId: grant.grantId };
    for (const current of [{ ...grant, enabled: false }, { ...grant, grantId: "replaced" }, { ...grant, policyRevision: 2 }]) {
      await setWorker({ daily: current });
      await db.buildJob.create({ data: { projectId, key: "old", state: "approved", spec: review, approval: daily } });
      await nothing();
      assert.equal((await job("old")).state, "blocked-stale-approval");
      assert.deepEqual((await job("old")).approval, daily);
      await db.buildJob.deleteMany();
    }
    await setWorker({ daily: grant });
    await db.buildNode.create({ data: { projectId, id: "file-old", spec: { ...page, observed: removedObservation } } });
    for (const modified of [spec, { ...review, scope: ["other.ts"] }, { ...review, nodeIds: ["file-old"] },
      { ...review, tools: ["git-read", "code-write"] }]) {
      const nodes = modified.nodeIds.map(id => ({ id, revision: 1 }));
      await db.buildJob.create({ data: { projectId, key: "bad", spec: modified, state: "approved", approval: { ...daily, spec: modified, nodes } } });
      await nothing();
      assert.equal((await job("bad")).state, "blocked-stale-approval");
      await db.buildJob.deleteMany();
    }
  });

  const approved = (key: string) => ({ projectId, key, id: key, state: "approved", spec, approval });
  await t.test("full approval set, spec, revisions and policy are mandatory even with overlapping IDs", async () => {
    await reset();
    await db.buildNode.createMany({ data: [
      { projectId, id: "second", spec: page }, { projectId: foreign, id: "page", revision: 2, spec: page },
      { projectId: foreign, id: "other", spec: page },
    ] });
    const pair = { ...spec, nodeIds: ["page", "second"] }, other = { ...spec, nodeIds: ["other"] };
    const bad = [
      { revision: 2 }, { approval: { ...approval, policyRevision: 2 } }, { approval: { ...approval, nodes: [] } },
      { approval: { ...approval, nodes: [{ id: "page", revision: 2 }] } },
      { approval: { ...approval, nodes: [...approval.nodes, ...approval.nodes] } },
      { approval: { ...approval, nodes: [...approval.nodes, { id: "other", revision: 1 }] } },
      { spec: pair, approval: { ...approval, spec: pair } },
      { spec: other, approval: { ...approval, spec: other, nodes: [{ id: "other", revision: 1 }] } },
      { approval: { ...approval, spec: other } }, { spec: { ...spec, baseRevision: "c".repeat(40) } },
      { approval: { ...approval, profile: { ...profile, model: marker } } },
      { checkpoint: { talkId: "foreign-talk" } }, { checkpoint: { talkId: 12 } },
    ];
    await db.buildTalk.create({ data: { projectId: foreign, id: "foreign-talk", title: marker } });
    await db.buildJob.createMany({ data: bad.map((patch, i) => ({ ...approved("bad" + i), ...patch })) });
    await nothing();
    const rows = await db.buildJob.findMany({ where: { projectId } });
    assert.equal(rows.length, bad.length);
    assert.ok(rows.every(row => row.state === "blocked-stale-approval" && !row.leaseToken));
  });

  await t.test("local writer and action fences hold, foreign backlog and links cannot displace an owner approval", async () => {
    await reset();
    await db.buildNode.createMany({ data: [
      { projectId, id: "rule", spec: { ...page, kind: "rule" } }, { projectId, id: "linked", spec: page },
      ...Array.from({ length: 110 }, (_, i) => ({ projectId: foreign, id: "a" + i, spec: { ...page, kind: "rule", name: marker } })),
      ...["page", "linked", "rule"].map(id => ({ projectId: foreign, id, spec: { ...page, name: marker } })),
    ] });
    await db.buildEdge.createMany({ data: [
      ...Array.from({ length: 110 }, (_, i) => ({ ...edge("page", "a" + i, "uses"), id: "a" + i, evidence: { source: marker } })),
      { ...edge("a1", "page", "uses"), id: "b", evidence: { source: marker } },
      { ...edge("page", "linked", "uses"), id: "c", projectId: foreign, evidence: { source: marker } },
      { ...edge("page", "linked", "uses"), id: "z" },
    ] });
    await db.buildJob.createMany({ data: [
      ...Array.from({ length: 105 }, (_, i) => ({ ...approved("a" + i), projectId: foreign, createdAt: new Date(0), spec: { ...spec, title: marker } })),
      ...["working", "stopping", "blocked-lease-expired"].map(state => ({ ...approved(state), projectId: foreign, state })),
      { ...approved("own"), projectId: foreign, checkpoint: { workflow: { state: "running" } } },
    ] });
    const own = await db.buildJob.create({ data: { projectId, id: "own", key: "own", spec } });
    await operator(admin, { action: "approve", id: own.id, revision: 1 });
    const before = await snapshot(foreign);
    for (const patch of [{ state: "working", leaseUntil: new Date(0) }, { state: "stopping" }, { state: "blocked-lease-expired" },
      ...["queued", "running", "blocked"].map(state => ({ state: "done", checkpoint: { workflow: { state } } }))]) {
      await db.buildJob.create({ data: { ...approved("block"), ...patch } });
      await nothing();
      assert.equal((await job("own")).state, "approved");
      await db.buildJob.deleteMany({ where: { projectId, key: "block" } });
    }
    await db.buildJob.create({ data: { ...approved("clear"), state: "done", checkpoint: { workflow: { state: "blocked", stopped: true } } } });
    const result = await win(await claim());
    assert.equal(result.key, own.key);
    assert.equal(result.conversation, null);
    assert.deepEqual(result.context.links.map(e => e.id), ["z"]);
    assert.deepEqual(result.context.linked.map(n => n.id), ["linked"]);
    assert.deepEqual(result.context.rules.map(n => n.id), ["rule"]);
    assert.equal(result.context.omissions.linksAtLeast, 0);
    await nothing();
    assert.deepEqual(await snapshot(foreign), before);
  });

  await t.test("linked jobs require the current project plan, started keys, thread and enabled model", async () => {
    await reset();
    const id = "plan", runId = "run", key = planKey(id, runId, 0), second = planKey(id, runId, 1);
    const plan = { runId, items: [spec, spec], started: [key] };
    const talk = { projectId, id, threadId: "thread", title: "Test", plan, profile, base: head };
    await db.buildTalk.create({ data: { ...talk, projectId: foreign, title: marker, profile: { ...profile, model: marker } } });
    await db.buildJob.create({ data: { ...approved(second), projectId: foreign, checkpoint: { talkId: id } } });
    for (const patch of [null, { state: "execution" }, { threadId: null }, { plan: { ...plan, runId: "old" } },
      { plan: { ...plan, started: [] } }, { plan: { ...plan, started: [key, second] } }]) {
      if (patch) await db.buildTalk.create({ data: { ...talk, ...patch } });
      await db.buildJob.create({ data: approved(key) });
      await nothing();
      assert.equal((await job(key)).state, "blocked-stale-approval");
      await db.buildJob.deleteMany({ where: { projectId } });
      await db.buildTalk.deleteMany({ where: { projectId } });
    }
    await db.buildTalk.create({ data: talk });
    for (const checkpoint of [{ talkId: "mismatch" }, { talkId: id, t3: { threadId: "mismatch" } }]) {
      await db.buildJob.create({ data: { ...approved(key), checkpoint } });
      await nothing();
      assert.equal((await job(key)).state, "blocked-stale-approval");
      await db.buildJob.deleteMany({ where: { projectId } });
    }
    await db.buildJob.create({ data: { ...approved(key), checkpoint: { talkId: id } } });
    await db.buildTalk.updateMany({ where: { projectId, id }, data: { profile: { ...profile, model: "unavailable" } } });
    await nothing();
    assert.equal((await job(key)).state, "waiting-for-capacity");
    assert.equal(((await job(key)).checkpoint as { talkId: string }).talkId, id);
    await db.buildJob.deleteMany({ where: { projectId } });
    await db.buildTalk.updateMany({ where: { projectId, id }, data: { profile } });
    await db.buildJob.create({ data: approved(key) });
    // A held row lock in the other ledger must not serialize this claim.
    await db.buildControl.create({ data: { projectId: foreign, worker: { private: marker } } });
    await db.buildNode.create({ data: { projectId: foreign, id: "page", spec: page } });
    await db.buildJob.create({ data: { ...approved(key), projectId: foreign } });
    const before = await snapshot(foreign);
    const result = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "BuildControl" WHERE "projectId" = ${foreign} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "BuildNode" WHERE "projectId" = ${foreign} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "BuildJob" WHERE "projectId" = ${foreign} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "BuildTalk" WHERE "projectId" = ${foreign} FOR UPDATE`;
      return win(await claim());
    });
    assert.deepEqual(result.conversation, { threadId: talk.threadId, base: head, profile });
    assert.deepEqual(await snapshot(foreign), before);
  });

  await t.test("worker opt-ins and fallback capacity cannot be bypassed by saved metadata", async () => {
    await reset();
    await db.buildJob.create({ data: approved("implementation") });
    assert.deepEqual(await claim("fixture", true, false), { job: null });
    assert.equal((await job("implementation")).state, "blocked-configuration");
    const review = jobSpec.parse({ ...spec, taskType: "review", tools: ["git-read"] });
    await db.buildJob.create({ data: { ...approved("review"), spec: review, approval: { ...approval, spec: review } } });
    assert.deepEqual(await claim("fixture", false), { job: null });
    assert.equal((await job("review")).state, "blocked-configuration");
    const fallback = { ...profile, id: "next", quotaBucket: "next" };
    for (const [i, candidate] of [{ ...fallback, enabled: false }, { ...fallback, tools: ["git-read"] }, fallback].entries()) {
      await db.buildControl.update({ where: controlKey(project), data: { profiles: json([profile, candidate]) } });
      const key = "fallback" + i;
      await db.buildJob.create({ data: { ...approved(key), attempt: { profile, count: 1, nextProfileId: "next" }, checkpoint: { stopped: i < 2 } } });
      await nothing();
      assert.equal((await job(key)).state, "waiting-for-capacity");
    }
    await db.buildJob.create({ data: { ...approved("allowed"), attempt: { profile, count: 1, nextProfileId: "next" }, checkpoint: { stopped: true } } });
    const result = await win(await claim());
    assert.deepEqual((result.attempt as { profile: unknown }).profile, fallback);
  });
  assert.equal(await db.buildProject.count(), 1);
  assert.equal(await db.buildProjectMember.count(), 0);
});
