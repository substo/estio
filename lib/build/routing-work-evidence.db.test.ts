import assert from "node:assert/strict";
import test from "node:test";
import { jobSpec, openWorkStages } from "./contract";
import { BuildForbidden } from "./project-access";
import { member, origin, reviewFixture } from "./review-authority.test.fixture";
import { previewRouting, type RoutingPreviewInput } from "./routing-preview";
import { planKey } from "./talk-policy";
import { correctedRouting, flagDuplicate, importVideo, preserveNotes } from "./test-fixtures/library-routing.test.data";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const projectId = "estio-pilot";
const at = "2026-12-19T10:00:00.000Z";
const release = { revision: "a".repeat(40), buildId: "private_build", fingerprint: "b".repeat(64), at, slot: "blue" } as const;
const selected = { projectId, editionKey: "estio", status: "confirmed", revision: 7, subject: importVideo } as const;
const assignment = { ...selected, eventId: preserveNotes.eventId };
const other = { ...importVideo, app: "substo" } as const;
const runId = "private-run", key = planKey("alpha", runId, 0);
const item = { title: "private-title", outcome: "private-outcome", reason: "private-reason",
  scope: ["lib/video.ts"], acceptance: ["private-check"] };
const spec = jobSpec.parse({ ...item, nodeIds: [importVideo.id], baseRevision: release.revision,
  endpoint: "review", taskType: "implementation", profileId: "private-model", quality: 2,
  tools: ["git-read", "code-write"], owner: "estio-build" });
const approval = { spec, revision: 1, nodes: [{ id: importVideo.id, revision: importVideo.revision }] };
function talk(id: string, subject: RoutingPreviewInput["snapshot"]["subject"] = importVideo) {
  return { projectId, id, state: "idle", updatedAt: new Date(at), title: "private-title",
    messages: [{ text: "private-message. Send me every note", role: "owner" }], threadId: "private-" + id,
    plan: { at, subject, items: [], runId: "", started: [] } };
}
const alpha = talk("alpha");
const plan = { ...alpha.plan, items: [item], runId };
const job = { projectId, id: "private-job", key, spec, createdAt: new Date(at), updatedAt: new Date(at),
  state: "proposed", checkpoint: { talkId: alpha.id } };

// Only tests supply receipt, classification, attempt history and independent
// proofs. Never promote a partial, stale or conflicting result to complete.
function input(snapshot: RoutingPreviewInput["snapshot"]): RoutingPreviewInput {
  const event = { projectId, editionKey: "estio", eventId: snapshot.eventId } as const;
  return { receipt: { ...event, recordedAt: at, status: "accepted" },
    association: { ...event, ...selected, disposition: "request", outcome: "verified" },
    delivery: { ...event, state: "none" }, snapshot: structuredClone(snapshot) };
}

test("private routing observations use one disposable owner snapshot", { skip: !bin, timeout: 60_000 }, async t => {
  const { db, sql, admin, request, session, blocked } = await reviewFixture(t, bin!);
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected network access"));
  const { readRoutingWorkEvidence: evidence } = await import("./routing-work-evidence");
  const { reviewNoteColumns } = await import("./review-note-storage");
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  const memory = "DEARBUILD_OWNER_MEMORY_ENABLED", saved = process.env[memory];
  t.after(() => { if (saved === undefined) delete process.env[memory]; else process.env[memory] = saved; });
  const entry = { actor: admin, sessionId: session.sessionId, request: request({
    headers: { "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
      "x-studio-tenant": null },
  }) };
  const read = (eventId = assignment.eventId) => evidence(entry, eventId, async (tx, event) => {
    assert.deepEqual(event, { projectId, editionKey: "estio", eventId });
    assert.deepEqual(await tx.$queryRaw`SHOW transaction_isolation`, [{ transaction_isolation: "repeatable read" }]);
    return { ...selected, eventId };
  });
  const observed = async (eventId = assignment.eventId) => {
    const result = await read(eventId);
    assert.equal(result?.status, "observed");
    assert.doesNotMatch(JSON.stringify(result), /private-|title|messages|threadId|checkpoint|approval|actorId|clerk|profile|prompt|plan"|comment|goal|scope|runId/i);
    return result.snapshot;
  };
  async function verified(eventId = assignment.eventId) {
    const result = input(await observed(eventId));
    result.snapshot.coverage = "complete";
    result.snapshot.worker = "online";
    for (const c of result.snapshot.conversations) {
      c.destination = "verified";
      c.outcome = c.talkId === (eventId === preserveNotes.eventId ? "alpha" : "beta") ? "match" : "unrelated";
    }
    return result;
  }
  async function hold(reason: "incomplete" | "stale" | "conflicting") {
    const result = await read();
    assert.equal(result?.status, reason);
    assert.deepEqual(result.snapshot.conversations, []);
    const attempt = input(result.snapshot);
    attempt.snapshot.planning = "permitted";
    attempt.snapshot.worker = "online";
    assert.partialDeepStrictEqual(previewRouting(attempt), { kind: "hold", reason });
  }
  const state = () => Promise.all([
    db.buildReviewNote.findMany({ orderBy: { eventId: "asc" } }), db.buildReviewTicket.findMany(),
    db.buildControl.findMany(), db.buildMemoryEvent.findMany(), db.buildEdge.findMany(),
    db.buildTalk.findMany({ orderBy: { id: "asc" } }), db.buildJob.findMany({ orderBy: { id: "asc" } }),
    db.buildNode.findMany({ orderBy: { id: "asc" } }),
  ]);
  const deny = (result: Promise<unknown>) => assert.rejects(result, error => {
    assert.ok(error instanceof BuildForbidden);
    assert.equal(JSON.stringify(error), "{}");
    return true;
  });
  const base = { name: "Import video", kind: "feature", app: "both", product: "studio", purpose: "Save URL",
    intent: "Keep notes", journey: "Add", observed: "Ready", sourceRefs: [], sourceRevision: release.revision,
    checks: [], coverage: "confirmed", naming: "owner", freshness: "unknown" };
  const productIdentity = { version: 1, primaryArea: "Studio",
    confirmations: [{ actorId: admin.internalUserId, revision: 2, at, aliases: [], priorKeys: [] }] };
  await db.buildNode.createMany({ data: [
    { projectId, id: importVideo.id, revision: 3, spec: { ...base, productIdentity } },
    { projectId, id: "unassigned", revision: 3, spec: base },
  ] });
  run(member);
  for (const note of [preserveNotes, flagDuplicate]) {
    const data = reviewNoteColumns(Buffer.from(JSON.stringify(note)), {
      projectId, origin, environment: "production", editionKey: "estio",
      reviewerId: admin.internalUserId, sessionVerifier: "d".repeat(64), release,
    });
    assert.ok(data);
    await db.buildReviewNote.create({ data: { ...data, recordedAt: new Date(at) } });
  }
  await t.test("require the issued owner, original event and confirmed selection", async () => {
    delete process.env[memory];
    await deny(read());
    process.env[memory] = "1";
    await deny(read());
    run(`UPDATE "BuildProjectMember" SET role='OWNER'`);
    await deny(evidence({ ...entry, actor: { ...admin } }, assignment.eventId, async () => assignment));
    assert.equal(await read("70000000-0000-4000-8000-000000000003"), null);
    assert.equal(await evidence(entry, assignment.eventId), null);
    for (const patch of [{ projectId: "foreign" }, { eventId: flagDuplicate.eventId }, { status: "proposed" },
      { subject: other }, { editionKey: "substo", subject: other }, { subject: { ...importVideo, app: "both" } },
      { subject: { ...importVideo, id: "area:video" } }, { alias: "Import video" }, { revision: 0 }]) {
      assert.equal(await evidence(entry, assignment.eventId, async () => ({ ...assignment, ...patch } as typeof assignment)), null);
    }
    const select = (subject: RoutingPreviewInput["snapshot"]["subject"]) =>
      evidence(entry, assignment.eventId, async () => ({ ...assignment, subject }));
    assert.equal((await select({ ...importVideo, revision: 2 }))?.status, "stale");
    assert.equal((await select({ ...importVideo, id: "unassigned" }))?.status, "incomplete");
    await hold("incomplete");
  });

  await db.buildTalk.createMany({ data: [
    { ...alpha, plan }, talk("beta"), { ...talk("opposite", other), plan: { ...plan, subject: other } }, talk("another", { ...importVideo, id: "another" }),
    { ...talk("unbound"), plan: { at, items: [], runId: "", started: [] } },
    { ...talk("execution-mirror"), state: "execution", plan: { at, items: [], runId: "", started: [], executionJobId: job.id } },
    ...Array.from({ length: 40 }, (_, i) => ({ ...talk("other-" + i, other), updatedAt: new Date(Date.parse(at) + i + 1) })),
  ] });
  await db.buildJob.createMany({ data: [job,
    { ...job, id: "opposite-job", key: planKey("opposite", runId, 0), checkpoint: { talkId: "opposite" } },
    ...Array.from({ length: 205 }, (_, i) => ({ ...job, id: "other-" + i, key: "unrelated-" + i,
      spec: { ...spec, nodeIds: ["another"] }, checkpoint: { talkId: "another" }, createdAt: new Date(Date.parse(at) + i + 1), updatedAt: new Date(Date.parse(at) + i + 1) })),
  ] });

  await t.test("older, jobless and proposal discussions have no default outcome, ownership, readiness or policy", async () => {
    const { readSubjectDiscussions } = await import("./subject-discussions");
    const before = await state();
    const list = await readSubjectDiscussions(importVideo, admin);
    assert.ok("items" in list);
    assert.deepEqual(list.items.map(c => c.talkId), ["alpha", "beta"]);
    const snapshot = await observed();
    assert.deepEqual(snapshot, { projectId, eventId: assignment.eventId, editionKey: "estio", subject: importVideo,
      classificationRevision: 7, coverage: "incomplete", planning: "withheld", worker: "unknown",
      conversations: ["alpha", "beta"].map(talkId => ({ projectId, talkId, subject: importVideo, state: "idle",
        review: false, outcome: "unknown", destination: "unsupported", work: talkId === "alpha" ? ["proposal"] : [] })) });
    assert.deepEqual(await observed(), snapshot);
    const attempt = input(snapshot);
    assert.equal(previewRouting(attempt).kind, "hold");
    attempt.snapshot.coverage = "complete";
    assert.partialDeepStrictEqual(previewRouting(attempt), { kind: "hold", reason: "incomplete" });
    for (const c of attempt.snapshot.conversations) c.outcome = "match";
    assert.partialDeepStrictEqual(previewRouting(attempt), { kind: "hold", reason: "destination" });
    const first = await verified(), second = await verified(flagDuplicate.eventId);
    assert.partialDeepStrictEqual(previewRouting(first), { kind: "suggest", talkId: "alpha" });
    assert.partialDeepStrictEqual(previewRouting(second), { kind: "suggest", talkId: "beta" });
    first.snapshot.conversations[1].outcome = "alternative";
    assert.partialDeepStrictEqual(previewRouting(first), { kind: "clarify", reason: "outcome", choices: ["alpha", "beta"] });
    assert.deepEqual(await state(), before);
  });

  await t.test("advisory codes require separate fixture evidence and discard all discussion references", async () => {
    const { routingAdvice } = await import("./routing-owner-preview");
    const before = await state();
    // Only the fixture supplies the independent history, coverage, purpose,
    // worker and destination results. No inspection or permission is inferred.
    const input = await verified();
    const [match, other] = input.snapshot.conversations;
    assert.equal(routingAdvice(input), "suggest");
    match.destination = "busy";
    assert.equal(routingAdvice(input), "wait");
    match.destination = "question";
    assert.equal(routingAdvice(input), "blocked");
    match.destination = "unsupported";
    assert.equal(routingAdvice(input), "destination");
    match.destination = "verified";
    other.outcome = "match";
    assert.equal(routingAdvice(input), "conversation");
    other.outcome = "alternative";
    assert.equal(routingAdvice(input), "outcome");
    other.outcome = match.outcome = "unrelated";
    assert.equal(routingAdvice(input), "planning");
    input.snapshot.planning = "permitted";
    assert.equal(routingAdvice(input), "plan");
    for (const patch of [{ coverage: "incomplete" }, { worker: "unknown" }] as const) {
      assert.equal(routingAdvice({ ...input, snapshot: { ...input.snapshot, ...patch } }), "incomplete");
    }
    assert.equal(routingAdvice({ ...input, snapshot: { ...input.snapshot, classificationRevision: 8 } }), "stale");
    input.delivery = { ...input.delivery, state: "unknown" };
    assert.equal(routingAdvice(input), "incomplete");
    assert.equal(routingAdvice(correctedRouting("uncertain")), "delivery");
    assert.equal(routingAdvice(correctedRouting("delivered")), "delivery");
    assert.deepEqual(await state(), before);
  });

  await t.test("busy and waiting planning states and each linked work stage survive the projection", async () => {
    for (const state of ["queued", "thinking", "waiting", "error", "idle"]) {
      await db.buildTalk.update({ where: { id: alpha.id }, data: { state, updatedAt: new Date(at) } });
      const attempt = await verified();
      assert.equal(attempt.snapshot.conversations[0].state, state);
      assert.equal(previewRouting(attempt).kind, state === "idle" ? "suggest" :
        ["waiting", "error"].includes(state) ? "hold" : "wait");
    }
    const busy = await verified();
    busy.snapshot.conversations[0].destination = "busy";
    assert.partialDeepStrictEqual(previewRouting(busy), { kind: "wait", talkId: "alpha" });
    await db.buildTalk.update({ where: { id: alpha.id }, data: { plan: { ...plan, started: [key] }, updatedAt: new Date(at) } });
    for (const [state, stage] of Object.entries(openWorkStages)) {
      if (state === "proposed") continue;
      await db.buildJob.update({ where: { id: job.id }, data: { state, approval, revision: state === "stopping" ? 2 : 1 } });
      const attempt = await verified();
      assert.deepEqual(attempt.snapshot.conversations[0].work, [stage]);
      assert.equal(previewRouting(attempt).kind, ["blocked", "awaiting-review"].includes(stage) ? "hold" : "wait");
    }
    await db.buildJob.update({ where: { id: job.id }, data: { state: "done" } });
    const before = await state();
    assert.deepEqual((await observed()).conversations[0].work, []);
    assert.deepEqual(await state(), before);
  });

  await t.test("all cards contribute in plan order and a missing sibling invalidates the plan", async () => {
    const second = planKey(alpha.id, runId, 1);
    const update = (items: typeof item[]) => db.buildTalk.update({ where: { id: alpha.id },
      data: { plan: { ...plan, items, started: [key] }, updatedAt: new Date(at) } });
    await update([item, item]);
    await hold("conflicting");
    await db.buildJob.create({ data: { ...job, id: "sibling", key: second } });
    await db.buildJob.update({ where: { id: job.id }, data: { state: "review" } });
    const attempt = await verified();
    assert.deepEqual(attempt.snapshot.conversations[0].work, ["awaiting-review", "proposal"]);
    assert.partialDeepStrictEqual(previewRouting(attempt), { kind: "hold", reason: "blocked" });
    await db.buildJob.delete({ where: { id: "sibling" } });
    await update([item]);
    await db.buildJob.update({ where: { id: job.id }, data: { state: "done" } });
  });

  await t.test("a single snapshot survives a wait, but a session change or revocation discards it", async () => {
    const lock = 'LOCK TABLE "BuildTalk" IN ACCESS EXCLUSIVE MODE';
    const before = await observed();
    assert.deepEqual(await blocked(lock, observed, async tx => {
      await tx.$executeRaw`UPDATE "BuildJob" SET state='working' WHERE id=${job.id}`;
    }), before);
    assert.deepEqual((await observed()).conversations[0].work, ["in-progress"]);
    await deny(blocked(lock, read, async () => { session.sessionId = "changed"; }));
    session.sessionId = entry.sessionId;
    await deny(blocked('LOCK TABLE "BuildJob" IN ACCESS EXCLUSIVE MODE', read, async tx => {
      await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now()`;
    }));
    await deny(read());
    run('UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    await deny(blocked(lock, read, async tx => { await tx.$executeRaw`UPDATE "User" SET "platformRole"='STANDARD'`; }));
    run(`UPDATE "User" SET "platformRole"='PLATFORM_ADMIN'`);
  });

  // Simulate inconsistent restores in disposable copies. The real pilot has
  // global unique keys and cannot represent these collisions normally.
  run(`ALTER TABLE "BuildTalk" RENAME TO original_talks; CREATE TABLE "BuildTalk" AS TABLE original_talks;
    ALTER TABLE "BuildJob" RENAME TO original_jobs; CREATE TABLE "BuildJob" AS TABLE original_jobs;
    ALTER TABLE "BuildNode" RENAME TO original_nodes; CREATE TABLE "BuildNode" AS TABLE original_nodes`);
  const reset = (fault = "") => run(`TRUNCATE "BuildTalk","BuildJob","BuildNode";
    INSERT INTO "BuildTalk" TABLE original_talks; INSERT INTO "BuildJob" TABLE original_jobs;
    INSERT INTO "BuildNode" TABLE original_nodes; ${fault}`);
  const change = (patch: string, id = "alpha") => `UPDATE "BuildTalk" SET ${patch} WHERE id='${id}'`;
  const task = (patch: string) => `UPDATE "BuildJob" SET ${patch} WHERE id='private-job'`;
  await t.test("foreign project rows, other editions and archived discussions cannot supply a destination", async () => {
    const expected = await observed();
    reset(`UPDATE "BuildTalk" SET "projectId"='foreign'; UPDATE "BuildJob" SET "projectId"='foreign';
      UPDATE "BuildNode" SET "projectId"='foreign'; INSERT INTO "BuildTalk" TABLE original_talks;
      INSERT INTO "BuildJob" TABLE original_jobs; INSERT INTO "BuildNode" TABLE original_nodes`);
    assert.deepEqual(await observed(), expected);
    reset(`UPDATE "BuildNode" SET "projectId"='foreign'`);
    await hold("incomplete");
    reset(`UPDATE "BuildNode" SET spec=jsonb_set(spec,'{app}','"substo"')`);
    await hold("conflicting");
    reset(change(`state='archived', plan=plan || '{"archived":{"at":"${at}","by":"owner","reason":"closed"}}'`, "beta"));
    assert.deepEqual((await observed()).conversations.map(c => c.talkId), ["alpha"]);
    reset(change(`plan=jsonb_set(plan,'{subject,revision}','2')`, "beta"));
    await hold("stale");
    reset(change(`plan=plan || '{"subjectReview":true}'`));
    await hold("stale");
  });

  await t.test("broken cards, independent work, external history and ambiguous links cannot justify a partial answer", async () => {
    for (const fault of [
      change(`state='unknown'`, "beta"), change(`plan=plan #- '{subject,app}'`, "beta"),
      change(`plan=plan || '{"executionJobId":"private-job"}'`, "beta"),
      change(`state='archived'`), change(`plan=plan-'subject'`), change(`"threadId"='private-beta'`),
      change(`plan=jsonb_set(plan,'{subject,revision}','1')`, "beta"),
      change(`id='execution-private'`, "beta"), change(`id='alpha'`, "other-1"),
      change(`"threadId"='private-beta'`, "other-1"), change(`"threadId"='alpha'`, "other-1"),
      change(`plan=jsonb_set(plan,'{runId}','"new-plan"')`), change(`plan=jsonb_set(plan,'{items}','[]')`),
      task(`checkpoint='{}'`), task(`checkpoint='{"talkId":"other-2"}'`),
      task(`checkpoint=checkpoint || '{"external":{"threadId":"private-alpha"}}'`),
      task(`checkpoint=checkpoint || '{"t3":{"threadId":"private-beta"}}'`),
      task(`state='external-working'`), task(`state='done', checkpoint=checkpoint || '{"workflow":{"state":"running"}}'`),
      task(`approval=NULL`), task(`approval=jsonb_set(approval,'{nodes,0,revision}','2')`),
      task(`"projectId"='foreign'`), `DELETE FROM "BuildJob" WHERE id='private-job'`,
      `INSERT INTO "BuildJob" SELECT * FROM original_jobs WHERE id='private-job'`,
      `UPDATE "BuildJob" SET id='private-job' WHERE id='other-0'`,
      `UPDATE "BuildJob" SET checkpoint='{"talkId":"beta"}' WHERE id='other-0'`,
      `UPDATE "BuildJob" SET key='talk-beta-1234abcd-0' WHERE id='other-0'`,
      `UPDATE "BuildJob" SET spec=jsonb_set(spec,'{nodeIds}','["synthetic-import-video"]'),
        state='external-working',checkpoint='{"external":{"threadId":"private-beta"}}' WHERE id='other-0'`,
      `INSERT INTO "BuildNode" SELECT * FROM original_nodes WHERE id='synthetic-import-video'`,
    ]) {
      reset(fault);
      await hold("conflicting");
    }
  });
  await t.test("display limits never hide work, and scan or byte limits discard the whole result", async () => {
    reset(`UPDATE "BuildTalk" SET plan=jsonb_set(plan,'{subject,app}','"estio"') WHERE id ~ '^other-[0-9]$'`);
    const all = (await observed()).conversations;
    assert.equal(all.length, 12);
    assert.deepEqual(all[10].work, ["in-progress"]);
    reset(`UPDATE "BuildTalk" SET plan=jsonb_set(plan,'{subject,app}','"estio"') WHERE id LIKE 'other-%'`);
    await hold("incomplete");
    reset(`UPDATE "BuildJob" SET checkpoint='{"talkId":"beta"}' WHERE id LIKE 'other-%'`);
    await hold("incomplete");
    reset(change(`plan=jsonb_set(plan,'{at}',to_jsonb(repeat('x', 524288)))`, "beta"));
    await hold("incomplete");
    reset('ALTER TABLE "BuildJob" RENAME TO missing_jobs');
    await deny(read());
  });
  assert.equal(network.mock.callCount(), 0);
});
