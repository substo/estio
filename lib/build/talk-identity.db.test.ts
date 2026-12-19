import assert from "node:assert/strict";
import test from "node:test";
import { jobSpec, nodeSpec, profilesSpec } from "./contract";
import { planKey, startDigest, type ThreadMessage } from "./talk-policy";
import { savedPlan, subjectConflict, type TalkSubject } from "./talk-subject";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const head = "b".repeat(40), url = "https://estio.co/api/build";
const headers = { host: "estio.co", origin: "https://estio.co" };
const profiles = profilesSpec.parse([{ id: "fake", enabled: true, model: "fake", account: "test", provider: "fake",
  billing: "subscription", options: {}, quotaBucket: "test", taskTypes: ["implementation", "review"],
  tools: ["git-read", "code-write"], dataScope: "estio-repository", quality: 3, concurrency: 1, maxAttempts: 1, fallbacks: [] }]);
const initial = 'About "Add source" (feature): Keep notes.';
const item = { title: "Keep notes", reason: "Duplicate URL", outcome: "Keep notes", scope: ["lib/video.ts"], acceptance: ["Notes survive"] };
const reply = (runId: string, count = 1) => ({
  role: "assistant", runId, text: "```json\n" + JSON.stringify({ plan: Array(count).fill(item) }) + "\n```",
});
const start = (runId: string) => ({ role: "user", text: "Start", runId });
const privateFields = /productIdentity|confirmations|actorId|private-alias|area:private|private-operator|previousName/;

test("Talk binds only a checked selection in disposable PostgreSQL", { skip: !bin, timeout: 60_000 }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { admin, session } = await buildTestAdmin(t, fixture, "private-operator");
  const { GET, POST } = await import("../../app/api/build/route");
  const { talkWorker, talkOwner } = await import("./talk");
  const { confirmProductIdentity: confirm, newProcessId, lookupProductIdentity } = await import("./product-identity-store");
  const { json, worker } = await import("./store");
  const project = admin.project, projectId = project.projectId, workerId = "fixture";
  const request = (input: object = {}) => new Request(url, { method: "POST", headers, body: JSON.stringify(input) });
  const post = async (input: object, status = 200) => {
    const response = await POST(request(input)), body = await response.text();
    assert.equal(response.status, status, body);
    assert.doesNotMatch(body, privateFields);
    return JSON.parse(body);
  };
  const read = async (id: string) => {
    const response = await GET(new Request(url + "?talk=" + id, { headers })), body = await response.text();
    assert.equal(response.status, 200, body);
    assert.doesNotMatch(body, privateFields);
    return JSON.parse(body);
  };
  const task = (id: string, runId: string, i = 0) => db.buildJob.findUniqueOrThrow({ where: { key: planKey(id, runId, i) } });
  const control = () => db.buildControl.findUniqueOrThrow({ where: { id: "build" } });
  const pause = () => post({ action: "pause", paused: true });
  const card = (job: { id: string; revision: number }) => ({ action: "approve", id: job.id, revision: job.revision });
  const sync = async (id: string, messages: ThreadMessage[], extras = {}) => {
    const result = await talkWorker(project, { action: "talk-sync", workerId, id, messages, running: false, needsAnswer: false, ...extras });
    assert.doesNotMatch(JSON.stringify(result), privateFields);
    return read(id);
  };
  const create = async (subject?: TalkSubject, text = initial) => {
    const row = await post({ action: "talk", text, subject });
    assert.deepEqual(row.plan?.subject, subject);
    const sent = await talkWorker(project, { action: "talk-sent", workerId, id: row.id,
      threadId: "thread-" + row.id, messageIds: [row.messages[0].id] });
    assert.doesNotMatch(JSON.stringify(sent), privateFields);
    return row.id as string;
  };
  const base = nodeSpec.parse({ kind: "feature", app: "both", product: "studio", name: "Add source", purpose: "Save URL",
    intent: "Keep notes", journey: "Add", observed: "Ready", sourceRefs: item.scope, sourceRevision: head,
    freshness: "unknown", checks: [], coverage: "confirmed" });
  const studio = { primaryArea: "Studio" as const, aliases: [], priorKeys: [] };
  const feature = async (id: string, app: TalkSubject["app"], name = base.name) => {
    await db.buildNode.create({ data: { projectId, id, spec: base } });
    return { ...await confirm(request(), { ...studio, action: "confirm-feature", id, app, name, revision: 1 }), app };
  };
  const rename = (subject: TalkSubject, name: string) => confirm(request(), { ...studio, ...subject, name,
    action: "confirm-feature", aliases: [base.name, "private-alias"], priorKeys: ["area:private"] });
  await db.buildControl.create({ data: { projectId, profiles, worker: { head }, paused: true } });
  const a = await feature("feature-a", "estio");
  await db.buildNode.create({ data: { projectId, id: "ordinary", spec: base } });
  await db.buildNode.create({ data: { projectId, id: "source", spec: { ...base, kind: "resource" } } });

  await t.test("only an authorized new discussion accepts the whole selection", async () => {
    const input = { action: "talk", text: initial, subject: a };
    for (const subject of [null, {}, { ...a, revision: 0 }, { ...a, app: "both" }, { ...a, id: "area:add-source", projectId }]) {
      await post({ ...input, subject }, 400);
    }
    for (const subject of [{ ...a, revision: 1 }, { ...a, app: "substo" }, { ...a, id: "missing" },
      { ...a, id: "ordinary", revision: 1 }, { ...a, id: "source", revision: 1 }]) {
      assert.deepEqual(await post({ ...input, subject }, 409), { error: subjectConflict });
    }
    session.actor = {};
    await post(input, 403);
    session.actor = null;
    await assert.rejects(talkOwner({ ...admin }, { ...input, action: "talk" }), /Operator required/);
    await assert.rejects(talkWorker(project, { ...input, action: "talk-poll", workerId } as never));
    assert.equal(await db.buildTalk.count(), 0);
  });

  await t.test("recheck the actor after waiting on the selected row", async () => {
    let pending!: Promise<Response>;
    await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "BuildNode" WHERE id = ${a.id} FOR UPDATE`;
      pending = POST(request({ action: "talk", text: initial, subject: a }));
      for (let i = 0; i < 150; i++) {
        const waits = await tx.$queryRaw<unknown[]>`SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        if (waits.length) {
          await tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD'`;
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Talk did not wait for the selected node");
    });
    assert.equal((await pending).status, 403);
    assert.equal(await db.buildTalk.count(), 0);
    sql("-c", 'UPDATE "User" SET "platformRole" = \'PLATFORM_ADMIN\'');
  });

  const before = await create(a), proposed = await create(a), legacy = await create();
  await sync(proposed, [reply("old")]);
  const original = await task(proposed, "old");
  assert.deepEqual(jobSpec.parse(original.spec).nodeIds, [a.id, "source"]);
  const queued = await post({ action: "talk", text: initial, subject: a });
  const current = { ...await rename(a, "Import video"), app: a.app };
  const b = await feature("feature-b", "substo");

  await t.test("P1.2 Estio A keeps the alias when Substo B reuses its name", async () => {
    const found = await lookupProductIdentity({ app: "estio", name: "Add source" });
    assert.ok(found.status === "matched" && found.id === a.id);
    await post({ action: "talk", text: initial, subject: a }, 409);
    await post({ action: "talk", talkId: queued.id, text: "More" }, 409);
    const poll = await talkWorker(project, { action: "talk-poll", workerId });
    assert.ok("talks" in poll && !poll.talks.some(row => row.id === queued.id));
    assert.deepEqual((await read(queued.id)).messages, queued.messages);
    const messages = [{ role: "user", text: initial }, reply("first"), start("early")];
    for (let i = 0; i < 2; i++) {
      const row = await sync(before, messages);
      assert.deepEqual(row.plan.subject, a);
      assert.equal(row.plan.subjectReview, true);
      assert.deepEqual(row.plan.items, []);
      assert.equal(row.messages[0].text, initial);
    }
    assert.equal(await db.buildJob.count(), 1);
    // The pre-upgrade discussion has no subject. A copied title and matching
    // feature sourceRefs cannot claim B, even when B is the only name match.
    await sync(legacy, messages);
    assert.deepEqual(jobSpec.parse((await task(legacy, "first")).spec).nodeIds, ["source"]);
    assert.equal((await read(legacy)).plan.subject, undefined);
    await post({ action: "talk", talkId: legacy, text: "Rebind", subject: current }, 400);
    assert.equal((await control()).paused, true);
  });

  await t.test("late card, plan Start and relay cannot approve, resume or replace stale work", async () => {
    const id = proposed;
    assert.equal((await read(id)).plan.subjectReview, true);
    const stored = await db.buildTalk.findUniqueOrThrow({ where: { id } });
    assert.equal(savedPlan.parse(stored.plan)?.subjectReview, undefined);
    await post(card(original), 409);
    await post({ action: "talk-start", id, runId: "old" }, 409);
    await post({ action: "revise", id: original.id, revision: 1, spec: original.spec }, 409);
    const late = start("late");
    for (const messages of [[reply("old"), late], [reply("old"), late], [reply("replacement")]]) {
      const row = await sync(id, messages);
      assert.deepEqual(row.plan.subject, a);
      assert.equal(row.plan.subjectReview, true);
      assert.ok(row.plan.approvals.includes(startDigest(row.threadId, late)));
      assert.equal(row.plan.runId, "old");
      assert.deepEqual(row.plan.started, []);
      assert.deepEqual(await task(id, "old"), original);
    }
    await post({ action: "talk-archive", id });
    await post({ action: "talk-reopen", id });
    assert.equal((await read(id)).plan.subjectReview, true);
    assert.equal(await db.buildJob.count(), 2);
    assert.equal((await control()).paused, true);
  });

  await t.test("same-name features, edited text, history, archive, rollover and fresh relay keep one ID", async () => {
    const other = await feature("feature-c", "estio", "Import video");
    await db.buildNode.create({ data: { projectId, id: "other-page", spec: { ...base, kind: "page", app: "substo" } } });
    const id = await create(current, 'About "Add source" (feature): Actually change this.');
    await post({ action: "talk", text: "Change topic", talkId: id, subject: other }, 400);
    await post({ action: "talk", text: "Replace seed", talkId: id });
    const row = await read(id);
    await talkWorker(project, { action: "talk-sent", workerId, id, threadId: row.threadId, messageIds: [row.messages.at(-1).id] });
    await post({ action: "talk-history", id });
    const historical = start("historic");
    const truncated = await sync(id, [reply("one"), historical], { historyLimit: 120, historyMore: true, historyShortened: true });
    assert.deepEqual(truncated.messages.slice(0, 2), row.messages.map((m: object) => ({ ...m, sent: true })));
    assert.deepEqual(truncated.messages.slice(2).map((m: { text: string }) => m.text), [reply("one").text, historical.text]);
    assert.deepEqual(truncated.plan.subject, current);
    assert.equal(truncated.plan.historyLimit, 120);
    assert.equal(truncated.plan.historyMore, true);
    assert.equal(truncated.plan.historyShortened, true);
    await sync(id, [reply("one"), historical]);
    assert.deepEqual(jobSpec.parse((await task(id, "one")).spec).nodeIds, [a.id, "source"]);
    await post({ action: "talk-archive", id });
    assert.deepEqual((await read(id)).plan.subject, current);
    await post({ action: "talk-reopen", id });
    const next = await sync(id, [reply("two"), historical]);
    assert.equal((await task(id, "one")).state, "revoked");
    assert.deepEqual(next.plan.subject, current);
    assert.equal(next.plan.historyLimit, 120);
    const job = await task(id, "two"), spec = jobSpec.parse(job.spec);
    assert.deepEqual(spec.nodeIds, [a.id, "source"]);
    assert.equal(job.state, "proposed");
    for (const nodeIds of [[other.id], [a.id, other.id], [a.id, b.id], [a.id, "other-page"]]) {
      await post({ ...card(job), action: "revise", spec: { ...spec, nodeIds } }, 409);
    }
    await post({ ...card(job), action: "revise", spec: { ...spec, nodeIds: [a.id], scope: ["../elsewhere"] } }, 409);
    await post({ action: "talk-start", id, runId: "one" }, 409);
    assert.equal((await control()).paused, true);
    const fresh = start("fresh");
    const approved = await sync(id, [reply("two"), fresh]);
    assert.deepEqual(approved.plan.started, [job.key]);
    const saved = await task(id, "two");
    assert.equal((saved.approval as { actor: string }).actor, "t3:" + startDigest(row.threadId, fresh));
    await pause();
    await sync(id, [reply("two"), fresh]);
    assert.deepEqual(await task(id, "two"), saved);
    assert.equal((await control()).paused, true);
    await db.buildJob.update({ where: { id: job.id }, data: { state: "done" } });
    // Workspace loads past conversations concurrently with automatic archival.
    assert.equal((await GET(new Request(url, { headers }))).status, 200);
    assert.equal((await read(id)).state, "archived");
    const workspace = await (await GET(new Request(url, { headers }))).text();
    assert.doesNotMatch(workspace, privateFields);
    assert.deepEqual(JSON.parse(workspace).pastTalks.find((r: { id: string }) => r.id === id).plan.subject, current);
    await post({ action: "talk-reopen", id });
    assert.deepEqual((await read(id)).plan.subject, current);
  });

  await t.test("a process survives a second-card rollback, then stale claims and retries stop", async () => {
    const key = newProcessId();
    const process = await confirm(request(), { ...studio, action: "assign-process", id: key, app: "both", revision: 0,
      name: "Import video", purpose: "Refresh library" });
    const subject = { ...process, app: "substo" as const };
    const id = await create(subject);
    const original = await sync(id, [reply("process", 2)]);
    const first = await task(id, "process"), second = await task(id, "process", 1);
    assert.deepEqual(jobSpec.parse(first.spec).nodeIds.sort(), [key, "source", "other-page"].sort());
    const command = { action: "talk-start", id, runId: "process" };
    sql("-c", `CREATE FUNCTION reject_second() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'fixture rollback'; END $$;
      CREATE TRIGGER reject_second BEFORE UPDATE ON "BuildJob" FOR EACH ROW
      WHEN (NEW.state = 'approved' AND NEW.key LIKE '%-1') EXECUTE FUNCTION reject_second()`);
    await post(command, 500);
    sql("-c", 'DROP TRIGGER reject_second ON "BuildJob"');
    assert.deepEqual(await read(id), original);
    assert.deepEqual(await task(id, "process"), first);
    assert.deepEqual(await task(id, "process", 1), second);
    assert.equal((await control()).paused, true);
    await post(card(first));
    assert.deepEqual((await read(id)).plan.started, [first.key]);
    await post(command);
    await pause();
    await post(command);
    assert.equal((await control()).paused, true);
    await confirm(request(), { ...studio, ...process, action: "edit-process", app: "both", name: "Reindex" });
    await post(command, 409);
    await post({ action: "pause", paused: false });
    assert.deepEqual(await worker(project, { action: "claim", workerId, implementation: true }), { job: null });
    await pause();
    assert.equal((await task(id, "process")).state, "blocked-stale-approval");
    await post({ ...card(first), action: "resume", stoppedEvidence: "No writer started" }, 409);
    await db.buildJob.update({ where: { id: second.id }, data: { state: "failed", checkpoint: {} } });
    await post({ ...card(second), action: "redo", note: "Retry" }, 409);
    assert.equal((await task(id, "process", 1)).state, "failed");
    assert.equal((await control()).paused, true);
  });

  await t.test("conflicting affected IDs block card and plan even when revisions are unchanged", async () => {
    const id = await create(current);
    await sync(id, [reply("conflict")]);
    const job = await task(id, "conflict");
    await db.buildJob.update({ where: { id: job.id }, data: { checkpoint: {} } });
    await post(card(job), 409);
    const changed = await db.buildJob.update({ where: { id: job.id }, data: {
      spec: { ...jobSpec.parse(job.spec), nodeIds: [current.id, b.id] }, checkpoint: { talkId: id },
    } });
    await post(card(job), 409);
    await post({ action: "talk-start", id, runId: "conflict" }, 409);
    const row = await sync(id, [reply("conflict"), start("wrong")]);
    assert.equal(row.plan.subjectReview, true);
    assert.deepEqual(await task(id, "conflict"), changed);
    assert.equal((await control()).paused, true);
  });

  await t.test("old plans and explicit task links stay unchanged, unknown binding shapes fail closed", async () => {
    const job = await task(legacy, "first");
    const scope = { ...jobSpec.parse(job.spec), nodeIds: [a.id, "source"] };
    await db.buildJob.update({ where: { id: job.id }, data: { spec: scope } });
    const row = await read(legacy);
    assert.ok(savedPlan.safeParse(row.plan).success);
    for (const plan of [{ ...row.plan, subject: { ...current, aliases: [] } }, { ...row.plan, subjectReview: true },
      { ...row.plan, subject: current, executionJobId: job.id }]) {
      assert.equal(savedPlan.safeParse(plan).success, false);
      await db.buildTalk.update({ where: { id: legacy }, data: { plan } });
      await post(card(job), 409);
    }
    await db.buildTalk.update({ where: { id: legacy }, data: { plan: row.plan } });
    await post(card(job));
    await pause();
    assert.deepEqual(jobSpec.parse((await task(legacy, "first")).spec), scope);
    assert.equal((await read(legacy)).plan.subject, undefined);
  });

  await t.test("same ID and name outside the pilot cannot supply a missing or expired selection", async () => {
    // Replace only the fixture table. Keep the original migration and constraints.
    sql("-c", `CREATE SCHEMA original;
      ALTER TABLE "BuildNode" SET SCHEMA original;
      CREATE TABLE "BuildNode" (LIKE original."BuildNode" INCLUDING DEFAULTS);
      INSERT INTO "BuildNode" SELECT * FROM original."BuildNode";
      ALTER TABLE "BuildNode" ADD PRIMARY KEY ("projectId", id)`);
    const node = await db.buildNode.findFirstOrThrow({ where: { projectId, id: current.id } });
    for (const id of ["foreign", current.id]) await db.buildNode.create({ data: {
      projectId: "other", id, spec: json(node.spec), revision: current.revision,
    } });
    await post({ action: "talk", text: initial, subject: { ...current, id: "foreign" } }, 409);
    const id = await create(current);
    await db.buildNode.updateMany({ where: { projectId, id: current.id }, data: { revision: { increment: 1 } } });
    await post({ action: "talk", text: initial, subject: current }, 409);
    assert.equal((await sync(id, [reply("foreign")])).plan.subjectReview, true);
    assert.equal(await db.buildJob.count({ where: { key: planKey(id, "foreign", 0) } }), 0);
    assert.equal(await db.buildNode.count({ where: { projectId: "other", revision: current.revision } }), 2);
  });
});
