import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { jobSpec, profilesSpec } from "./contract";
import type { OwnerMemoryRequest } from "./product-memory-api";
import { ownerOverview } from "./product-overview-api";
import { planKey } from "./talk-policy";
import type { TalkSubject } from "./talk-subject";
import { libraryBriefingCases, libraryFeedback, libraryRules } from "./test-fixtures/library-history.test.data";
import { checkPreview, preview, previewResponse } from "./test-fixtures/briefing-preview.test.fixture";
import { overviewFixture } from "./test-fixtures/owner-overview.test.fixture";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const head = "b".repeat(40);
const headers = { host: "estio.co", origin: "https://estio.co", "content-type": "application/json" };
const request = (body: object, path = "") => new Request("https://estio.co/api/build" + path,
  { method: "POST", headers, body: JSON.stringify(body) });
const profiles = profilesSpec.parse([{ id: "fake", enabled: true, model: "fake", account: "test", provider: "fake",
  billing: "subscription", options: {}, quotaBucket: "test", taskTypes: ["implementation", "review"],
  tools: ["git-read", "code-write"], dataScope: "estio-repository", quality: 3, concurrency: 1, maxAttempts: 1, fallbacks: [] }]);
const base = { kind: "feature", app: "both", product: "studio", purpose: "Save URL", intent: "Keep notes",
  journey: "Paste URL", observed: "Ready", sourceRefs: [], sourceRevision: head, freshness: "unknown",
  checks: [], coverage: "inferred" };
const id = "synthetic-import-video";
const selection = { id, revision: 3, app: "estio" } as const;
const question = { app: "estio", question: libraryBriefingCases.estio.text } as const;
const explicit = { ...question, selection };
const review = { status: "review", reason: "identity" };
const denied = { status: "denied" };
const unknown = { status: "unknown" };
const privateData = /private-|transcript|actorId|threadId|checkpoint|worktree|approvalNodes|sourceRefs|submissionId|profileId|talkId|clerk|eventId/i;
type Command = Extract<OwnerMemoryRequest, { action: "write" }>["command"];

test("one authorized memory and pending work snapshot on disposable PostgreSQL", { skip: !bin, timeout: 90_000 }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { admin, session } = await buildTestAdmin(t, fixture, "private-owner");
  const projectId = admin.project.projectId;
  const { readBriefingWithWork: read } = await import("./briefing-work");
  const { searchBriefing } = await import("./briefing-search");
  const { confirmProductIdentity: confirm } = await import("./product-identity-store");
  const { POST: memory } = await import("../../app/api/build/product-memory/route");
  const { POST } = await import("../../app/api/build/route");
  const { talkWorker } = await import("./talk");
  const { response: overviewResponse, read: readOverview } = await overviewFixture(t);
  const overview = (target: TalkSubject = selection) => readOverview(target);
  const post = async (body: object) => {
    const response = await POST(request(body)), text = await response.text();
    assert.equal(response.status, 200, text);
    return JSON.parse(text);
  };
  const submit = async (app: "estio" | "substo", command: Command) => {
    const target = { subjectId: id, app, kind: "feature", nodeRevision: 2 };
    const response = await memory(request({ action: "write", target, command }, "/product-memory"));
    assert.equal(response.status, 200, await response.text());
  };
  const name = (id: string, name: string, revision = 1, aliases: string[] = []) =>
    confirm(request({}), { action: "confirm-feature", id, name, revision, primaryArea: "Studio",
      app: "both", aliases, priorKeys: [] });
  const add = async (id: string, label: string) => {
    await db.buildNode.create({ data: { id, projectId, spec: { ...base, name: label } } });
    await name(id, label);
  };
  const plan = async (subject: TalkSubject | undefined, ...titles: string[]) => {
    const row = await post({ action: "talk", text: "private-transcript " + question.question, subject });
    assert.deepEqual(row.plan?.subject, subject);
    const talkId: string = row.id, runId = "private-run", workerId = "fixture";
    // In-process fixture calls only. No relay, execution, claim or model.
    await talkWorker(admin.project, { action: "talk-sent", workerId, id: talkId,
      threadId: "private-thread-" + talkId, messageIds: [row.messages[0].id] });
    const items = titles.map(title => ({ title, reason: "private-reason", outcome: "private-outcome",
      scope: ["lib/private-video.ts"], acceptance: ["private-check"] }));
    const text = "```json\n" + JSON.stringify({ plan: items }) + "\n```";
    await talkWorker(admin.project, { action: "talk-sync", workerId, id: talkId, running: false, needsAnswer: false,
      messages: [{ role: "assistant", runId, text }] });
    const jobs = await Promise.all(items.map((_, i) =>
      db.buildJob.findUniqueOrThrow({ where: { key: planKey(talkId, runId, i) } })));
    return { talkId, jobs, start: () => post({ action: "talk-start", id: talkId, runId }) };
  };
  const state = () => Promise.all([
    db.buildMemoryEvent.findMany({ orderBy: { eventId: "asc" } }), db.buildControl.findMany(),
    db.buildJob.findMany({ orderBy: { id: "asc" } }), db.buildTalk.findMany({ orderBy: { id: "asc" } }),
    db.buildNode.findMany({ orderBy: { id: "asc" } }), db.buildEdge.findMany({ orderBy: { id: "asc" } }),
  ]);

  await t.test("gate before parsing, no caller authority, no work without a subject", async () => {
    session.actor = {};
    let touched = false;
    assert.deepEqual(await read(new Proxy(question, { get() { touched = true; throw Error(); } })), denied);
    assert.equal(touched, false);
    session.actor = null;
    assert.deepEqual(await read({ ...explicit, projectId } as typeof explicit), review);
    assert.deepEqual(await read(question), { status: "unknown", reason: "no-match" });
    assert.equal(await db.buildControl.count(), 0);
  });

  await db.buildControl.create({ data: { projectId, profiles, worker: { head }, paused: true } });
  await add(id, "Add source");
  for (const app of ["estio", "substo"] as const) {
    const recordId = app + "-duplicate", feedbackRecordId = app + "-feedback";
    await submit(app, { action: "feedback", recordId: feedbackRecordId, eventId: app + "-capture",
      submissionId: "private-" + app, expectedRevision: 0, reason: "Original feedback",
      text: app === "estio" ? libraryFeedback.text : "Substo feedback" });
    await submit(app, { action: "draft", eventId: app + "-draft", kind: "decision", recordId,
      feedbackRecordId, feedbackRevision: 1, expectedRevision: 0, reason: "private-draft",
      text: app === "estio" ? libraryRules.previous : libraryRules.substo });
    await submit(app, { action: "accept", eventId: app + "-accept", recordId, expectedRevision: 1,
      activeRevision: null, draftEventId: app + "-draft", reason: "First decision" });
  }
  await submit("estio", { action: "edit", eventId: "edit", recordId: "estio-duplicate", expectedRevision: 2,
    feedbackRecordId: "estio-feedback", feedbackRevision: 1, reason: "private-edit", text: libraryRules.current });
  await submit("estio", { action: "supersede", eventId: "replace", recordId: "estio-duplicate",
    expectedRevision: 3, activeRevision: 2, draftEventId: "edit", reason: "Accept reuse with human notes intact." });
  await submit("estio", { action: "edit", eventId: "pending-edit", recordId: "estio-duplicate", expectedRevision: 4,
    feedbackRecordId: "estio-feedback", feedbackRevision: 1, reason: "private-pending", text: libraryRules.proposed });
  await name(id, "Import video", 2, ["Add source"]);
  await add("blank", "Blank slate");
  await db.buildNode.create({ data: { id: "source", projectId,
    spec: { ...base, kind: "resource", name: "private-source", sourceRefs: ["lib/private-video.ts"] } } });
  const pending = await plan(selection, "Keep notes");
  const queued = await plan(selection, "Recognize duplicates", "Explain reuse");
  await queued.start();
  const sibling = await plan({ ...selection, app: "substo" }, "Always make another copy");
  const [proposal] = pending.jobs, [first, second] = queued.jobs;
  const spec = jobSpec.parse(first.spec);
  assert.deepEqual(spec.nodeIds, [id, "source"]);
  await plan(undefined, "private-unselected");
  const settled = await plan(selection, "private-settled");
  await settled.start();
  await db.buildJob.update({ where: { id: settled.jobs[0].id }, data: { state: "done" } });
  const dropped = await plan(selection, "private-dropped");
  await post({ action: "revoke", id: dropped.jobs[0].id, revision: 1 });
  await db.buildTalk.create({ data: { projectId, state: "archived", title: "Add source",
    messages: [{ text: "private-archived transcript" }] } });
  await db.buildJob.createMany({ data: Array.from({ length: 205 }, (_, i) => ({
    id: i ? "noise-" + i : id, projectId, key: "unrelated-" + i,
    spec: { ...spec, nodeIds: [], title: "Import video" }, checkpoint: { story: { area: "Import video" } },
  })) });
  const original = await read(question);
  assert.ok(original.status === "advisory" && "openWork" in original);
  await t.test("one strong match or explicit selection, precise memory and older work, no archive or writes", async () => {
    const before = await state();
    for (const input of [question, explicit]) {
      const result = await read(input);
      assert.ok("openWork" in result);
      assert.deepEqual(result, { ...await searchBriefing(input), openWork: original.openWork, release: unknown });
      assert.deepEqual(result.scopes[0].accepted[0], {
        kind: "decision", text: libraryRules.current, reason: "Accept reuse with human notes intact.",
        citation: { projectId, subjectId: id, app: "estio", recordId: "estio-duplicate", revision: 4 },
        feedback: { text: libraryFeedback.text,
          citation: { projectId, subjectId: id, app: "estio", recordId: "estio-feedback", revision: 1 } },
      });
      assert.deepEqual(result.openWork, { status: "verified", items: [
        { jobId: proposal.id, revision: 1, state: "proposed", stage: "proposal", title: "Keep notes" },
        { jobId: first.id, revision: 1, state: "approved", stage: "queued", title: "Recognize duplicates" },
        { jobId: second.id, revision: 1, state: "approved", stage: "queued", title: "Explain reuse" },
      ].sort((a, b) => a.jobId < b.jobId ? -1 : 1) });
      assert.doesNotMatch(JSON.stringify(result), privateData);
    }
    const other = await read({ ...question, app: "substo" });
    assert.ok(other.status === "advisory" && "openWork" in other);
    assert.equal(other.scopes[0].accepted[0].text, libraryRules.substo);
    assert.deepEqual(other.openWork.items.map(item => item.jobId), [sibling.jobs[0].id]);
    assert.doesNotMatch(JSON.stringify(other), privateData);
    assert.deepEqual(await state(), before);
  });

  await t.test("owner overview separates Library editions, approved guidance, proposals and older queued work", async () => {
    const before = await state();
    for (const app of ["estio", "substo"] as const) {
      const target = { ...selection, app };
      const estio = app === "estio";
      const result = await overview(target);
      const citation = { app, subjectId: id };
      const proposals = [estio
        ? { jobId: proposal.id, revision: 1, state: "proposed", stage: "proposal", title: "Keep notes" }
        : { jobId: sibling.jobs[0].id, revision: 1, state: "proposed", stage: "proposal", title: "Always make another copy" }];
      const tasks = estio ? [
        { jobId: first.id, revision: 1, state: "approved", stage: "queued", title: "Recognize duplicates" },
        { jobId: second.id, revision: 1, state: "approved", stage: "queued", title: "Explain reuse" },
      ].sort((a, b) => a.jobId < b.jobId ? -1 : 1) : [];
      assert.deepEqual(result, {
        status: "found", subject: { ...target, scope: "both", name: "Import video", kind: "feature" },
        scopes: [{ app, omitted: 0, accepted: [{
          kind: "decision", text: estio ? libraryRules.current : libraryRules.substo,
          reason: estio ? "Accept reuse with human notes intact." : "First decision",
          citation: { ...citation, recordId: app + "-duplicate", revision: estio ? 4 : 2 },
          feedbackCitation: { ...citation, recordId: app + "-feedback", revision: 1 },
        }] }, { app: "both", omitted: 0, accepted: [] }],
        openWork: { status: "verified", proposals, tasks }, release: unknown,
      });
      const invalid = [
        { ...result, release: { status: "delivered" } },
        { ...result, openWork: { status: "verified", proposals: [], tasks: proposals } },
        { ...result, scopes: [{ ...result.scopes[0], app: "both" }, result.scopes[1]] },
        { ...result, subject: { ...result.subject, actorId: "private" } },
      ];
      for (const body of invalid) assert.equal(ownerOverview.safeParse(body).success, false);
    }
    await overviewResponse({ ...selection, revision: 2 }, 409);
    assert.deepEqual(await state(), before);
  });

  await t.test("no accepted memory still permits verified work, no evidence stays unknown", async () => {
    const subject = { ...selection, id: "blank", revision: 2 };
    const input = { ...question, question: "Blank slate" };
    const empty = await read(input);
    assert.ok("openWork" in empty);
    assert.deepEqual(empty.openWork, { status: "unknown", items: [] });
    const blank = await plan(subject, "Keep the original");
    for (const query of [input, { ...explicit, selection: subject }]) {
      const found = await read(query);
      assert.ok(found.status === "unknown" && found.reason === "no-accepted-memory" && "openWork" in found);
      assert.deepEqual(found.openWork.items.map(item => item.jobId), [blank.jobs[0].id]);
      assert.deepEqual(found.release, unknown);
    }
    const withoutMemory = await overview(subject);
    assert.equal(withoutMemory.status, "unknown");
    assert.equal(withoutMemory.openWork.proposals[0].jobId, blank.jobs[0].id);
    await name("blank", "Clean slate", 2);
    await overviewResponse(subject, 409);
    assert.deepEqual(await read({ ...explicit, selection: subject }), review);
    const renamed = await read({ ...explicit, selection: { ...subject, revision: 3 } });
    assert.ok("openWork" in renamed);
    assert.deepEqual(renamed.openWork, { status: "review", reason: "links", items: [] });
  });

  await t.test("weak, stale and colliding matches cannot borrow a task", async () => {
    assert.deepEqual(await read({ ...question, question: "source" }), { status: "review", reason: "weak" });
    assert.deepEqual(await read({ ...explicit, selection: { ...selection, revision: 2 } }), review);
    assert.deepEqual(await read({ ...explicit, app: "substo" }), review);
    await add("tie", "Add video");
    assert.deepEqual(await read(question), { status: "review", reason: "ambiguous" });
    assert.equal((await overview()).subject.id, id);
    assert.equal((await read(explicit)).status, "found");
    await name("tie", "Trim video", 2);
  });

  await t.test("nine linked proposals disclose eight complete items in stable order with review", async () => {
    const subject = { ...selection, id: "limit", revision: 2 };
    await add(subject.id, "Schedule imports");
    const batch = await plan(subject, ...Array.from({ length: 8 }, (_, i) => "Step " + i));
    const extra = await plan(subject, "One more");
    const input = { ...explicit, selection: subject };
    const before = await state();
    const result = await read(input);
    assert.ok("openWork" in result);
    assert.equal(result.openWork.status, "review");
    assert.equal(result.openWork.reason, "limit");
    assert.deepEqual(result.openWork.items.map(i => i.jobId),
      [...batch.jobs, ...extra.jobs].map(job => job.id).sort().slice(0, 8));
    const view = await overview(subject);
    assert.deepEqual(view.openWork, { status: "review", reason: "limit", proposals: result.openWork.items, tasks: [] });
    assert.deepEqual(await read(input), result);
    assert.deepEqual(await state(), before);
  });

  await t.test("ledger states do not establish delivery", async () => {
    for (const [state, stage] of Object.entries({
      working: "in-progress", "waiting-for-capacity": "queued", "blocked-lease-expired": "blocked",
      "blocked-stale-approval": "blocked", "blocked-configuration": "blocked", failed: "blocked",
      review: "awaiting-review", stopping: "stopping",
    })) {
      const revision = state === "stopping" ? 2 : 1;
      await db.buildJob.update({ where: { id: first.id }, data: { state, revision } });
      const result = await read(question);
      assert.ok("openWork" in result);
      assert.deepEqual(result.openWork.items.find(i => i.jobId === first.id),
        { jobId: first.id, state, stage, revision, title: spec.title });
      assert.deepEqual(result.release, unknown);
      const view = await overview();
      assert.deepEqual(view.openWork.tasks.find(i => i.jobId === first.id),
        { jobId: first.id, state, stage, revision, title: spec.title });
      assert.deepEqual(view.release, unknown);
    }
    await db.buildJob.update({ where: { id: first.id }, data: { state: "approved", revision: 1 } });
  });

  async function duringWait<T>(at: "subject" | "work", change: (tx: Prisma.TransactionClient) => Promise<unknown>,
    run: () => Promise<T>) {
    let pending!: Promise<T>;
    await db.$transaction(async tx => {
      if (at === "subject") await tx.$queryRaw`SELECT id FROM "BuildNode" WHERE id = ${id} FOR UPDATE`;
      else await tx.$executeRaw`LOCK TABLE "BuildJob" IN ACCESS EXCLUSIVE MODE`;
      pending = run();
      for (let i = 0; i < 200; i++) {
        const waits = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        if (waits.length) { await change(tx); return; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Expected pending " + at + " lookup");
    });
    return pending;
  }
  await t.test("new work state waits for the next snapshot, revocation and account transfer deny the whole read", async () => {
    // Change the job after ranking but before any work query can have started.
    const descriptor = Object.getOwnPropertyDescriptor(session, "userId")!;
    let gates = 0;
    Object.defineProperty(session, "userId", { configurable: true, get() { gates++; return "clerk"; } });
    try {
      assert.deepEqual(await duringWait("subject", tx =>
        tx.buildJob.update({ where: { id: first.id }, data: { state: "working" } }), () => read(question)), original);
      assert.equal(gates, 1);
    } finally { Object.defineProperty(session, "userId", descriptor); }
    const fresh = await read(question);
    assert.ok("openWork" in fresh);
    assert.equal(fresh.openWork.items.find(i => i.jobId === first.id)?.state, "working");
    await db.buildJob.update({ where: { id: first.id }, data: { state: "approved" } });
    const before = await state();
    assert.deepEqual(await duringWait("work", tx => tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD'`, () => read(question)), denied);
    assert.deepEqual(await read(question), denied);
    await db.$executeRaw`UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN'`;
    assert.deepEqual(await duringWait("work", async tx => {
      await tx.$executeRaw`UPDATE "User" SET "clerkId" = 'retired'`;
      await tx.$executeRaw`INSERT INTO "User" VALUES ('new-admin','estio','PLATFORM_ADMIN','clerk')`;
    }, () => read(question)), denied);
    sql("-c", `DELETE FROM "User" WHERE id='new-admin'; UPDATE "User" SET "clerkId"='clerk'`);
    assert.deepEqual(await state(), before);
  });

  await t.test("overview holds one snapshot and denies revocation or reassignment during work lookup", async () => {
    const before = await overview();
    assert.deepEqual(await duringWait("subject", tx =>
      tx.buildJob.update({ where: { id: first.id }, data: { state: "working" } }), overview), before);
    assert.equal((await overview()).openWork.tasks.find(j => j.jobId === first.id)?.state, "working");
    await db.buildJob.update({ where: { id: first.id }, data: { state: "approved" } });
    const deny = () => overviewResponse(selection, 403);
    await duringWait("work", tx => tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD'`, deny);
    await db.$executeRaw`UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN'`;
    await duringWait("work", async tx => {
      await tx.$executeRaw`UPDATE "User" SET "clerkId" = 'retired'`;
      await tx.$executeRaw`INSERT INTO "User" VALUES ('new-admin','estio','PLATFORM_ADMIN','clerk')`;
    }, deny);
    sql("-c", `DELETE FROM "User" WHERE id='new-admin'; UPDATE "User" SET "clerkId"='clerk'`);
    assert.deepEqual(await overview(), before);
  });
  await t.test("preview holds search and work together and denies replacement during the final lookup", async () => {
    const before = await preview(question);
    assert.deepEqual(await duringWait("subject", tx =>
      tx.buildJob.update({ where: { id: first.id }, data: { state: "working" } }), () => preview(question)), before);
    const fresh = await preview(question);
    assert.ok(fresh.match === "advisory");
    assert.equal(fresh.openWork.items.find(i => i.jobId === first.id)?.stage, "in-progress");
    await db.buildJob.update({ where: { id: first.id }, data: { state: "approved" } });
    await duringWait("work", tx => tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD'`,
      () => previewResponse(explicit, 403));
    await db.$executeRaw`UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN'`;
    await duringWait("work", async tx => {
      await tx.$executeRaw`UPDATE "User" SET "clerkId" = 'retired'`;
      await tx.$executeRaw`INSERT INTO "User" VALUES ('new-admin','estio','PLATFORM_ADMIN','clerk')`;
    }, () => previewResponse(question, 403));
    sql("-c", `DELETE FROM "User" WHERE id='new-admin'; UPDATE "User" SET "clerkId"='clerk'`);
    assert.deepEqual(await preview(question), before);
  });
  const cleanOverview = await overview();

  // Copies permit hostile cross-project data without weakening the pilot schema.
  sql("-c", `ALTER TABLE "BuildJob" RENAME TO fixture_jobs; CREATE TABLE "BuildJob" AS TABLE fixture_jobs;
    ALTER TABLE "BuildTalk" RENAME TO fixture_talks; CREATE TABLE "BuildTalk" AS TABLE fixture_talks;
    ALTER TABLE "BuildNode" RENAME TO fixture_nodes; CREATE TABLE "BuildNode" AS TABLE fixture_nodes`);
  const reset = (fault = "") => sql("-c", `TRUNCATE "BuildJob","BuildTalk","BuildNode";
    INSERT INTO "BuildJob" TABLE fixture_jobs; INSERT INTO "BuildTalk" TABLE fixture_talks;
    INSERT INTO "BuildNode" TABLE fixture_nodes; ${fault}`);
  const job = (change: string) => `UPDATE "BuildJob" SET ${change} WHERE id = '${first.id}'`;
  const talk = (change: string) => `UPDATE "BuildTalk" SET ${change} WHERE id = '${queued.talkId}'`;
  const unresolved = async () => {
    const result = await read(question);
    assert.ok("openWork" in result);
    assert.equal(result.openWork.status, "review");
    assert.equal(result.openWork.reason, "links");
    assert.deepEqual(result.openWork.items.map(i => i.jobId), [proposal.id]);
    assert.doesNotMatch(JSON.stringify(result), privateData);
  };

  await t.test("preview withholds sensitive task citations and flags a stale plan without losing verified work", async () => {
    reset(`UPDATE "BuildJob" SET id='thread:private-reference' WHERE id='${proposal.id}'`);
    const withheld = await checkPreview(question);
    assert.ok("subject" in withheld && withheld.openWork.reason === "withheld" && withheld.incomplete);
    assert.deepEqual(withheld.openWork.items.map(i => i.jobId), [first.id, second.id].sort());
    reset(talk(`plan=jsonb_set(plan,'{subject,revision}','2')`));
    const stale = await checkPreview(explicit);
    assert.ok("subject" in stale && stale.openWork.reason === "links" && stale.incomplete);
    assert.deepEqual(stale.openWork.items.map(i => i.jobId), [proposal.id]);
  });

  await t.test("project constraints precede limits, and every plan card needs scoped, consistent links", async () => {
    reset(`UPDATE "BuildJob" SET "projectId"='foreign', spec=jsonb_set(spec,'{title}','"private-foreign"');
      UPDATE "BuildTalk" SET "projectId"='foreign'; UPDATE "BuildNode" SET "projectId"='foreign';
      INSERT INTO "BuildJob" TABLE fixture_jobs; INSERT INTO "BuildTalk" TABLE fixture_talks;
      INSERT INTO "BuildNode" TABLE fixture_nodes`);
    assert.deepEqual(await read(question), original);
    assert.deepEqual(await overview(), cleanOverview);
    await checkPreview(question);
    reset();
    await duringWait("subject", tx =>
      tx.$executeRaw`UPDATE "BuildNode" SET revision = revision + 1 WHERE id = ${id}`,
      () => overviewResponse(selection, 409));
    reset(`INSERT INTO "BuildNode" SELECT * FROM fixture_nodes WHERE id = '${id}'`);
    await overviewResponse(selection, 409);
    reset(`UPDATE "BuildNode" SET "projectId"='foreign' WHERE id = '${id}'`);
    await overviewResponse(selection, 409);
    reset(`UPDATE "BuildTalk" SET "threadId" = (SELECT "threadId" FROM "BuildTalk" WHERE id = '${queued.talkId}')
      WHERE id = '${pending.talkId}'`);
    assert.deepEqual((await overview()).openWork, { status: "review", reason: "links", proposals: [], tasks: [] });
    await checkPreview(question);
    reset(job(`checkpoint=checkpoint || '{"talkId":"other"}'`));
    assert.deepEqual((await overview()).openWork, {
      status: "review", reason: "links", proposals: cleanOverview.openWork.proposals, tasks: [],
    });
    for (const change of [
      job(`"projectId"='foreign'`), talk(`"projectId"='foreign'`),
      job(`key='unrelated'`), job(`state='external-working'`), job(`state='unknown-state'`),
      job(`checkpoint=checkpoint-'talkId'`), job(`checkpoint=checkpoint || '{"talkId":"other"}'`),
      job(`checkpoint=checkpoint || '{"projectId":"foreign"}'`), job(`checkpoint=checkpoint || '{"jobId":"other"}'`),
      job(`checkpoint=checkpoint || '{"t3":{"threadId":"private-other"}}'`),
      job(`checkpoint=checkpoint || '{"result":{"thread":{"threadId":"private-other"}}}'`),
      job(`checkpoint=checkpoint || '{"delivery":{"jobId":"other"}}'`),
      job(`checkpoint=checkpoint || '{"evidence":{"deliveryId":"other"}}'`),
      job(`checkpoint=checkpoint || '{"evidence":{"baseRevision":"other"}}'`),
      job(`checkpoint=checkpoint || '{"external":{"threadId":"private-other"}}'`),
      job(`approval=NULL`), job(`approval=jsonb_set(approval,'{nodes,0,id}','"foreign"')`),
      job(`approval=jsonb_set(approval,'{spec,nodeIds}','["foreign"]')`),
      job(`approval=jsonb_set(approval,'{nodes,0,revision}','999')`),
      job(`approval=jsonb_set(approval,'{revision}','999')`),
      job(`spec=jsonb_set(spec,'{scope}','["../private-video.ts"]')`),
      job(`spec=jsonb_set(spec,'{nodeIds}','["source"]')`),
      talk(`plan=plan-'subject'`), talk(`plan=plan || '{"subjectReview":true}'`),
      talk(`plan=plan || '{"started":[]}'`), talk(`plan=plan || '{"started":["other-key"]}'`),
      talk(`plan=plan || '{"runId":"stale"}'`), talk(`plan=jsonb_set(plan,'{items,0,title}','"Other task"')`),
      talk(`state='execution'`), talk(`state='archived'`),
      `DELETE FROM "BuildJob" WHERE id='${second.id}'`,
    ]) {
      reset(change);
      await unresolved();
    }
    for (const change of [`"projectId"='foreign'`, `spec=jsonb_set(spec,'{app}','"substo"')`,
      `spec=jsonb_set(spec,'{kind}','"feature"')`, `spec=jsonb_set(spec,'{sourceRefs}','[]')`]) {
      reset(`UPDATE "BuildNode" SET ${change} WHERE id='source'`);
      const result = await read(explicit);
      assert.ok("openWork" in result);
      assert.deepEqual(result.openWork, { status: "review", reason: "links", items: [] });
    }
  });

  await t.test("bounded titles, no checkpoint contents, unbound or external claims stay unresolved", async () => {
    const proposalChange = (title: string) => reset(`UPDATE "BuildJob" SET revision=2,
      spec=jsonb_set(spec,'{title}',to_jsonb('${title}'::text)),
      checkpoint=checkpoint || '{"story":{"area":"private-story"},"result":{"text":"private-result"}}'
      WHERE id='${proposal.id}'`);
    for (const [title, expected] of [["x".repeat(300), "x".repeat(160)], ["Use lib/private-video.ts", "[title withheld]"],
      ["Work on private-thread-" + pending.talkId, "[title withheld]"]]) {
      proposalChange(title);
      const result = await read(question);
      assert.ok("openWork" in result);
      assert.equal(result.openWork.items.find(i => i.jobId === proposal.id)?.title, expected);
      assert.doesNotMatch(JSON.stringify(result), privateData);
      assert.equal((await overview()).openWork.proposals[0].title, expected);
    }
    reset(`UPDATE "BuildJob" SET state='external-working', spec=jsonb_set(spec,'{nodeIds}','["${id}"]'),
      checkpoint='{"external":{"threadId":"private-thread"}}' WHERE id='${id}'`);
    const result = await read(question);
    assert.ok("openWork" in result);
    assert.deepEqual(result.openWork, { ...original.openWork, status: "review", reason: "links" });
    assert.doesNotMatch(JSON.stringify(result), privateData);
    reset(`UPDATE "BuildJob" SET spec=jsonb_set(spec,'{nodeIds}','["${id}"]') WHERE id LIKE 'noise-%'`);
    const overflow = await read(question);
    assert.ok("openWork" in overflow);
    assert.deepEqual((await overview()).openWork, { status: "review", reason: "limit", proposals: [], tasks: [] });
    assert.deepEqual(overflow.openWork, { status: "review", reason: "limit", items: [] });
  });

  await t.test("work failure discards partial memory and ambiguous questions skip work entirely", async () => {
    reset(`ALTER TABLE "BuildJob" RENAME TO unavailable_jobs`);
    await overviewResponse(selection, 503);
    await overviewResponse({ ...selection, revision: 2 }, 409);
    assert.deepEqual(await read(question), { status: "unavailable", reason: "read-failed" });
    assert.deepEqual(await read({ ...question, question: "videos" }), { status: "review", reason: "ambiguous" });
    assert.deepEqual(await read({ ...question, question: "source" }), { status: "review", reason: "weak" });
    assert.deepEqual(await read({ ...explicit, selection: { ...selection, revision: 2 } }), review);
    sql("-c", 'ALTER TABLE unavailable_jobs RENAME TO "BuildJob"');
  });
});
