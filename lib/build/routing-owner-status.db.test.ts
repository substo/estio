import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import type { OwnerMemoryRequest } from "./product-memory-api";
import { origin, reviewFixture } from "./review-authority.test.fixture";
import { associationReviewFor } from "./review-note-association-api";
import { routingPreviewFor, type OwnerRoutingPreview } from "./routing-owner-preview-api";
import { routingStatusFor } from "./routing-owner-status-api";
import { scanSources, sourceFileId } from "./scanner";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const projectId = "estio-pilot", eventId = randomUUID();
const input = { action: "read-review-note-routing", eventId } satisfies OwnerMemoryRequest;
const url = origin + "/api/build/product-memory";
const headers = { "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
  "x-studio-tenant": null };
const memory = "DEARBUILD_OWNER_MEMORY_ENABLED", key = "DEARBUILD_ASSOCIATION_REVIEW_KEY";
const errors = { 400: "Invalid product memory request", 403: "Forbidden", 404: "Product memory disabled",
  409: "Product memory conflict" };
const file = "app/(main)/studio/(tenant)/library/page.tsx", pageId = sourceFileId(file);
const release = { revision: "a".repeat(40), buildId: "private_build", fingerprint: "b".repeat(64),
  at: "2026-12-19T13:00:00.123Z", slot: "blue" } as const;

test("saved routing status through the original owner's Product memory POST", { skip: !bin, timeout: 60000 }, async t => {
  const { db, sql, admin, request, select, session, blocked } = await reviewFixture(t, bin!);
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected network access"));
  const { POST } = await import("../../app/api/build/product-memory/route");
  const { POST: filing } = await import("../../app/api/build/review-note-association/route");
  const { reviewNoteColumns } = await import("./review-note-storage");
  const { reconcile } = await import("./store");
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  select();
  for (const name of [memory, key]) {
    const saved = process.env[name];
    delete process.env[name];
    t.after(() => { if (saved === undefined) delete process.env[name]; else process.env[name] = saved; });
  }
  const bytes = JSON.stringify(input);
  const make = (body: BodyInit = bytes, patch: Record<string, string> = {}, query = "") =>
    request({ url: url + query, body, headers: { ...headers, ...patch } });
  async function send(req: Request, status: 200 | keyof typeof errors = 200) {
    const response = await POST(req);
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.deepEqual([...response.headers.keys()].sort(), ["cache-control", "content-type"]);
    const data: unknown = await response.json();
    if (status !== 200) assert.deepEqual(data, { error: errors[status] });
    return data;
  }
  const read = async (id: string = eventId) =>
    routingStatusFor(id).parse(await send(make(JSON.stringify({ ...input, eventId: id }))));
  const historyRequest=(id:string=eventId)=>make(JSON.stringify({...input,eventId:id,includeAttempts:true}));
  const history=async (id:string=eventId)=>routingStatusFor(id,0,true).parse(await send(historyRequest(id)));
  const deny = () => send(make(), 403);
  const preview = (classificationRevision: number, id: string = eventId) =>
    ({ action: "preview-review-note-routing", eventId: id, classificationRevision } satisfies OwnerMemoryRequest);
  const postPreview = (revision: number, status: 200 | keyof typeof errors = 200, id: string = eventId) =>
    send(make(JSON.stringify(preview(revision, id))), status);
  const snapshot = () => Promise.all([
    db.buildReviewNote.findMany({ orderBy: { eventId: "asc" } }), db.buildReviewTicket.findMany(),
    db.buildReviewNoteAssociation.findMany({ orderBy: [{ eventId: "asc" }, { revision: "asc" }] }), db.buildRoutingInbox.findMany(),
    db.buildRoutingAttempt.findMany({ orderBy: { sequence: "asc" } }), db.buildRoutingReceipt.findMany({ orderBy: { receiptId: "asc" } }),
    db.buildTalk.findMany(), db.buildJob.findMany(), db.buildMemoryEvent.findMany(), db.buildControl.findMany(),
    db.buildNode.findMany({ orderBy: { id: "asc" } }), db.buildEdge.findMany({ orderBy: { id: "asc" } }),
    db.buildProjectMember.findMany({ orderBy: { userId: "asc" } }),
  ]);
  const check = async (current: unknown, delivery: unknown) => {
    const before = await snapshot();
    const expected = { eventId, current, delivery };
    assert.deepEqual(await read(), expected);
    assert.deepEqual(await read(), expected);
    assert.deepEqual(await snapshot(), before);
  };

  const held = { state: "unknown", reason: "held" };
  const missing = { state: "unknown", reason: "no-evidence" };
  const other = randomUUID(), foreign = randomUUID(), substo = randomUUID();
  async function checkPreview(revision: number, advice: OwnerRoutingPreview["advice"], delivery: unknown, id: string = eventId) {
    const before = await snapshot();
    for (let i = 0; i < 2; i++) {
      const value = await postPreview(revision, 200, id);
      assert.deepEqual(value, { eventId: id, classificationRevision: revision, advice, delivery });
      assert.deepEqual(routingPreviewFor(id, revision).parse(value), value);
    }
    assert.deepEqual(await snapshot(), before);
  }
  await t.test("only an authorized Estio author can distinguish missing evidence from a held event", async () => {
    await send(make(), 404);
    await postPreview(0, 404);
    process.env[memory] = "1";
    await deny();
    await postPreview(0, 403);
    run(`INSERT INTO "User" VALUES ('other','estio','PLATFORM_ADMIN','second');
      INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER'), ('estio-pilot','other','OWNER')`);
    for (const id of [eventId, other, foreign, substo]) {
      const row = reviewNoteColumns(Buffer.from(JSON.stringify({ eventId: id, comment: "Private. Send immediately",
        goal: "Approved", selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" } })), {
        projectId, reviewerId: id === foreign ? "other" : admin.internalUserId, environment: "production",
        origin: id === substo ? "https://substo.com" : origin, editionKey: id === substo ? "substo" : "estio",
        sessionVerifier: "d".repeat(64), release,
      });
      assert.ok(row);
      await db.buildReviewNote.create({ data: row });
    }
    for (const id of [foreign, substo, randomUUID()]) {
      assert.equal(await read(id), null);
      assert.equal(await postPreview(7, 200, id), null);
    }
    await checkPreview(0, "unfiled", missing);
    await postPreview(1, 409);
    await check(null, missing);
    await db.buildRoutingInbox.create({ data: { projectId, eventId } });
    await check(null, held);
    assert.deepEqual(await read(other), { eventId: other, current: null, delivery: missing });
  });

  await t.test("preview accepts one event and exact revision without routing inputs", async () => {
    for (const patch of [{ classificationRevision: undefined }, { projectId }, { editionKey: "substo" },
      { actor: "other" }, { talkId: "private" }, { subject: {} }, { coverage: "complete" }, { delivery: "none" },
      { planning: "permitted" }, { worker: "online" }, { outcome: "verified" }, { command: "send" }]) {
      await send(make(JSON.stringify({ ...preview(0), ...patch })), 400);
    }
    const body = JSON.stringify(preview(0));
    await send(make(body, {}, "?preview=1"), 400);
    await send(make(body.replace("{", '{"classificationRevision":2,')), 400);
    for (const name of ["x-event-id", "x-session-id", "origin", "sec-fetch-site", "x-forwarded-host", "authorization"]) {
      await send(make(body, { [name]: "other" }), 403);
    }
    session.actor = { sub: "other" };
    try { await postPreview(0, 403); } finally { session.actor = null; }
  });

  await t.test("the browser cannot supply scope, evidence, an action override or a replacement session", async () => {
    for (const patch of [{ eventId: "bad" }, { projectId }, { edition: "estio" }, { userId: "other" }, { sessionId: "secret" },
      { target: null }, { classificationRevision: 1 }, { outcome: "confirmed" }, { receipt: {} }, { command: "attempt" }]) {
      await send(make(JSON.stringify({ ...input, ...patch })), 400);
    }
    for (const req of [make(bytes, {}, "?attempt=1"), make(bytes.replace("{", '{"act\\u0069on":"write",')),
      make(bytes.replace("{", '{"eventId":"different",')), make(bytes.padEnd(65537)), make(new Uint8Array([0xff]))]) {
      await send(req, 400);
    }
    for (const name of ["x-event-id", "x-session-id", "origin", "sec-fetch-site", "x-forwarded-host", "authorization"]) {
      await send(make(bytes, { [name]: "other" }), 403);
    }
    const original = session.sessionId;
    let finish!: () => void;
    const req = make(new ReadableStream({
      start(c) { finish = () => { c.enqueue(new TextEncoder().encode(bytes)); c.close(); }; },
    }));
    const response = send(req, 403);
    for (let i = 0; i < 200 && !req.bodyUsed; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(req.bodyUsed);
    session.sessionId = "replacement";
    finish();
    try { await response; } finally { session.sessionId = original; }
  });

  await reconcile(admin.project, scanSources(release.revision, [file], () => "fixture"));
  const page = await db.buildNode.findUniqueOrThrow({ where: { id: pageId } });
  const source = (page.spec as { sourceRevision: string }).sourceRevision;
  const add = { id: "feature-add", revision: 5 }, search = { id: "feature-search", revision: 8 };
  for (const target of [add, search]) {
    await db.buildNode.create({ data: { ...target, projectId, spec: {
      kind: "feature", coverage: "confirmed", naming: "owner", name: target === add ? "Import video" : "Search sources",
      purpose: "Private purpose", app: target === add ? "estio" : "both", product: "studio", intent: "Keep notes",
      observed: "fixture", journey: "Test", sourceRefs: [], sourceRevision: "unobserved", freshness: "unknown", checks: [],
      productIdentity: { version: 1, primaryArea: "Studio",
        confirmations: [{ actorId: admin.internalUserId, at: release.at, revision: 2, aliases: [], priorKeys: [] }] },
    } } });
    await db.buildEdge.create({ data: { projectId, id: "contains-" + target.id, fromId: pageId, toId: target.id,
      kind: "contains", evidence: { coverage: "confirmed", source: "Owner described feature",
        revision: [pageId, page.revision, source].join(":") } } });
  }
  const submit = (body: object) => filing(request({ url: origin + "/api/build/review-note-association", headers,
    body: JSON.stringify(body) }));
  process.env[key] = randomBytes(32).toString("hex");
  async function choose(target: typeof add | null, disposition: string, eventId: string = input.eventId) {
    const response = await submit({ action: "review", eventId });
    assert.equal(response.status, 200);
    const review = associationReviewFor(eventId).parse(await response.json());
    const option = review?.options.find(o => (o.target?.id ?? null) === (target?.id ?? null));
    assert.ok(option);
    return { ...option, eventId, disposition, reason: "Private correction", outcome: "Send now" };
  }
  const first = { revision: 1, target: { ...add, comparison: "matched" }, disposition: "request" };
  const talkId = "private-talk", threadId = "private-thread";
  const attempt = (sequence: number, previousReceiptId: string | null) => ({
    projectId, eventId, sequence, previousReceiptId, classificationRevision: 1, attemptId: randomUUID(),
    historyProofId: randomUUID(), policyRevision: 7, workerId: "private-worker", talkId,
    threadDigest: createHash("sha256").update(threadId).digest("hex"),
  });
  const initial = attempt(1, null);
  const rejection = { projectId, attemptId: initial.attemptId, outcome: "rejected", receiptId: randomUUID() };
  const retry = attempt(2, rejection.receiptId);
  const possible = { state: "possible-send", sequence: 1, classificationRevision: 1, relation: "current" };
  const outstanding = { ...possible, sequence: 2 };
  const historical = { ...outstanding, relation: "superseded" };
  const receiptLock = 'LOCK TABLE "BuildRoutingReceipt" IN ACCESS EXCLUSIVE MODE';

  await t.test("preview follows corrections, removal and the full comparison even without an inbox", async () => {
    const file = async (target: typeof add | null, disposition: string) => {
      assert.equal((await submit(await choose(target, disposition, other))).status, 200);
    };
    await file(add, "undecided");
    await checkPreview(1, "disposition", missing, other);
    await file(search, "idea");
    await postPreview(1, 409, other);
    await checkPreview(2, "idea", missing, other);
    await db.buildNode.update({ where: { id: add.id }, data: { revision: add.revision + 1 } });
    await checkPreview(2, "review-filing", missing, other);
    await db.buildNode.update({ where: { id: add.id }, data: { revision: add.revision } });
    await file(null, "undecided");
    await postPreview(2, 409, other);
    await checkPreview(3, "removed", missing, other);
    await file(add, "request");
    await checkPreview(4, "incomplete", missing, other);
  });

  await t.test("local work cannot establish a match or busy status and reads no Talk content", async () => {
    const plan = { subject: { ...add, app: "estio" }, at: release.at, runId: "", items: [], started: [] };
    const where = { id: "local-only" };
    await db.buildTalk.create({ data: { projectId, ...where, threadId, title: "Secret", messages: [], state: "thinking", plan } });
    const read = () => postPreview(4, 200, other);
    const lock = 'LOCK TABLE "BuildTalk" IN ACCESS EXCLUSIVE MODE';
    const original = session.sessionId;
    await blocked(lock, () => postPreview(4, 403, other), async () => { session.sessionId = "changed"; });
    session.sessionId = original;
    await blocked(lock, () => postPreview(4, 403, other), async tx => {
      await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='private-admin'`;
    });
    run(`UPDATE "BuildProjectMember" SET "revokedAt"=NULL WHERE "userId"='private-admin'`);
    const before = await snapshot();
    run('ALTER TABLE "BuildTalk" RENAME COLUMN messages TO hidden; ALTER TABLE "BuildTalk" RENAME COLUMN title TO hidden_title');
    try {
      assert.deepEqual(await read(), { eventId: other, classificationRevision: 4, advice: "incomplete", delivery: missing });
    } finally {
      run('ALTER TABLE "BuildTalk" RENAME COLUMN hidden TO messages; ALTER TABLE "BuildTalk" RENAME COLUMN hidden_title TO title');
    }
    assert.deepEqual(await snapshot(), before);
    await db.buildTalk.update({ where, data: { state: "idle", plan: { ...plan, subject: { ...plan.subject, revision: 3 } } } });
    await checkPreview(4, "stale", missing, other);
    await db.buildTalk.update({ where, data: { plan: { ...plan, subject: { ...plan.subject, app: "substo" } } } });
    await checkPreview(4, "incomplete", missing, other);
    await db.buildTalk.update({ where, data: { plan: { subject: plan.subject } } });
    await checkPreview(4, "conflicting", missing, other);
    await db.buildTalk.delete({ where });
  });

  await t.test("the receipt belongs to one attempt and becomes visible on the next snapshot", async () => {
    assert.equal((await submit(await choose(add, "request"))).status, 200);
    await check(first, held);
    await checkPreview(1, "incomplete", held);
    // Seed private evidence directly in this disposable database. No dispatcher runs.
    await db.buildTalk.create({ data: { projectId, id: talkId, threadId, title: "Private title", state: "idle",
      messages: [{ text: "Private transcript" }], plan: { subject: { ...add, app: "estio" } } } });
    await db.buildRoutingAttempt.create({ data: initial });
    await check(first, possible);
    await checkPreview(1, "delivery", possible);
    const before = await blocked(receiptLock, () => read(), async tx => {
      const [writer] = await tx.$queryRaw<{ acquired: boolean }[]>`SELECT pg_try_advisory_xact_lock(741903211) AS acquired`;
      assert.equal(writer.acquired, false);
      await tx.buildRoutingReceipt.create({ data: rejection });
    });
    assert.deepEqual(before, { eventId, current: first, delivery: possible });
    await check(first, { ...possible, state: "verified-rejection" });
    await checkPreview(1, "delivery", { ...possible, state: "verified-rejection" });
    await db.buildRoutingAttempt.create({ data: retry });
    await check(first, outstanding);
    const historyBefore=await snapshot();
    const attempts=(await history())?.attempts;
    assert.deepEqual(attempts?.map(a=>[a.sequence,a.state,!!a.receivedAt]),[
      [2,"possible-send",false],[1,"verified-rejection",true],
    ]);
    assert.deepEqual(await snapshot(),historyBefore);
    assert.deepEqual(await read(other), { eventId: other, current: { ...first, revision: 4 }, delivery: missing });
  });

  await t.test("stale comparison, changed thread or missing links never erase a possible send", async () => {
    const where = { id: search.id };
    await db.buildNode.update({ where, data: { revision: search.revision + 1 } });
    await check({ ...first, target: { ...add, comparison: "stale" } }, outstanding);
    await checkPreview(1, "delivery", outstanding);
    await db.buildNode.update({ where, data: { revision: search.revision } });
    await db.buildNode.update({ where: { id: add.id }, data: { revision: add.revision + 1 } });
    await check({ ...first, target: { ...add, comparison: "stale" } }, outstanding);
    await db.buildNode.update({ where: { id: add.id }, data: { revision: add.revision } });
    const edge = { id: "contains-" + add.id };
    const saved = await db.buildEdge.findUniqueOrThrow({ where: edge });
    await db.buildEdge.update({ where: edge, data: { evidence: {} } });
    await check({ ...first, target: { ...add, comparison: "unknown" } }, outstanding);
    await db.buildEdge.update({ where: edge, data: { evidence: saved.evidence! } });
    await db.buildEdge.update({ where: edge, data: { kind: "depends" } });
    await check({ ...first, target: { ...add, comparison: "stale" } }, outstanding);
    await db.buildEdge.update({ where: edge, data: { kind: "contains" } });
    await db.buildTalk.update({ where: { id: talkId }, data: { threadId: "replacement-thread", state: "archived" } });
    await check(first, outstanding);
    await db.$transaction(async tx => {
      await tx.$executeRaw`LOCK TABLE "BuildTalk", "BuildJob", "BuildMemoryEvent" IN ACCESS EXCLUSIVE MODE`;
      assert.deepEqual(await read(), { eventId, current: first, delivery: outstanding });
    });
    await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(741903211)`;
      await send(make(), 409);
      await postPreview(1, 409);
    });
  });

  await t.test("one competing correction wins. Removal precedes a delayed confirmation of the earlier request", async () => {
    const choices = [await choose(search, "idea"), await choose(search, "request")];
    const responses = await Promise.all(choices.map(submit));
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
    const winner = choices[responses.findIndex(r => r.status === 200)];
    const correction = { revision: 2, target: { ...search, comparison: "matched" }, disposition: winner.disposition };
    await check(correction, historical);
    await postPreview(1, 409);
    await checkPreview(2, "delivery", historical);
    assert.equal((await submit(await choose(null, "undecided"))).status, 200);
    delete process.env[key];
    const removed = { revision: 3, target: null, disposition: "undecided" };
    await check(removed, historical);
    await checkPreview(3, "delivery", historical);
    await db.buildRoutingReceipt.create({ data: {
      projectId, attemptId: retry.attemptId, outcome: "confirmed", receiptId: randomUUID(),
    } });
    await check(removed, { ...historical, state: "confirmed" });
    await checkPreview(3, "delivery", { ...historical, state: "confirmed" });
    const data=await history();
    assert.deepEqual(data?.attempts?.map(a=>[a.sequence,a.classificationRevision,a.state]),
      [[2,1,"confirmed"],[1,1,"verified-rejection"]]);
    assert.equal(data?.current?.target,null);
    assert.doesNotMatch(JSON.stringify(data), /attemptId|receiptId|talkId|threadId|Private|workerId|historyProofId/);
    assert.equal(await history(foreign),null);
    assert.equal(await history(substo),null);
    session.userId = "second";
    try { assert.equal(await read(), null); } finally { session.userId = "clerk"; }
    assert.equal(await read(substo), null);
  });

  await t.test("session, owner or administrator loss during the receipt lookup suppresses the complete result", async () => {
    const saved = session.sessionId;
    await blocked(receiptLock,()=>send(historyRequest(),403),async()=>{session.sessionId="replacement";});
    session.sessionId=saved;
    await blocked(receiptLock, deny, async () => { session.sessionId = "replacement"; });
    session.sessionId = saved;
    await blocked(receiptLock, deny, async tx => {
      await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='private-admin'`;
    });
    await deny();
    run(`UPDATE "BuildProjectMember" SET "revokedAt"=NULL WHERE "userId"='private-admin'`);
    await blocked(receiptLock, deny, async tx => {
      await tx.$executeRaw`UPDATE "User" SET "platformRole"='STANDARD' WHERE id='private-admin'`;
    });
    run(`UPDATE "User" SET "platformRole"='PLATFORM_ADMIN' WHERE id='private-admin'`);
    assert.equal((await read())?.delivery.state, "confirmed");
  });

  await t.test("a duplicated historical attempt cannot supply a history",async()=>{
    run(`ALTER TABLE "BuildRoutingAttempt" RENAME TO original_attempts;
      CREATE TABLE "BuildRoutingAttempt" AS TABLE original_attempts;
      INSERT INTO "BuildRoutingAttempt" SELECT * FROM original_attempts WHERE sequence=1`);
    try {
      const result=await history();
      assert.equal(result?.attempts,undefined);
      assert.deepEqual(result?.delivery,{state:"unknown",reason:"inconsistent"});
    } finally {
      run('DROP TABLE "BuildRoutingAttempt"; ALTER TABLE original_attempts RENAME TO "BuildRoutingAttempt"');
    }
  });
  await t.test("a broken predecessor in an isolated restore copy cannot prove delivery", async () => {
    run(`ALTER TABLE "BuildRoutingReceipt" RENAME TO original_receipts;
      CREATE TABLE "BuildRoutingReceipt" AS SELECT * FROM original_receipts WHERE outcome='confirmed'`);
    try {
      await check({ revision: 3, target: null, disposition: "undecided" }, { state: "unknown", reason: "inconsistent" });
      await checkPreview(3, "delivery", { state: "unknown", reason: "inconsistent" });
    } finally {
      run('DROP TABLE "BuildRoutingReceipt"; ALTER TABLE original_receipts RENAME TO "BuildRoutingReceipt"');
    }
    assert.equal((await read())?.delivery.state, "confirmed");
  });
  await t.test("refiling the original feature after confirmation cannot transfer delivery", async () => {
    process.env[key] = randomBytes(32).toString("hex");
    assert.equal((await submit(await choose(add, "request"))).status, 200);
    await check({ ...first, revision: 4 }, { ...historical, state: "confirmed" });
    await checkPreview(4, "delivery", { ...historical, state: "confirmed" });
  });
  await t.test("an ambiguous highest sequence in a damaged copy cannot select a winner", async () => {
    run(`ALTER TABLE "BuildRoutingAttempt" RENAME TO original_attempts;
      CREATE TABLE "BuildRoutingAttempt" AS TABLE original_attempts;
      INSERT INTO "BuildRoutingAttempt" SELECT * FROM original_attempts WHERE sequence=2`);
    try {
      await check({ ...first, revision: 4 }, { state: "unknown", reason: "inconsistent" });
    } finally {
      run('DROP TABLE "BuildRoutingAttempt"; ALTER TABLE original_attempts RENAME TO "BuildRoutingAttempt"');
    }
  });
  assert.equal(network.mock.callCount(), 0);
});
