import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { ownerMemoryPage, ownerMemoryReceipt, type OwnerMemoryRequest, type OwnerMemoryTarget } from "./product-memory-api";
import { ownerBriefingPreview } from "./briefing-preview-api";
import { pendingDecisions } from "./pending-decisions-api";
import { ownerOverview } from "./product-overview-api";
import { BuildForbidden, getAdminProject } from "./project-access";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const url = "https://estio.co/api/build/product-memory";
const headers = { host: "estio.co", origin: "https://estio.co", "content-type": "application/json" };
const request = (body: BodyInit, extra: Record<string, string> = {}, query = "") =>
  new Request(url + query, { method: "POST", headers: { ...headers, ...extra }, body, duplex: "half" } as RequestInit);
const errors = { 400: "Invalid product memory request", 403: "Forbidden", 404: "Product memory disabled",
  409: "Product memory conflict", 503: "Product memory unavailable" };
type Status = 200 | keyof typeof errors;
type Target = OwnerMemoryTarget;
type Command = Extract<OwnerMemoryRequest, { action: "write" }>["command"];
const target: Target = { subjectId: "library", kind: "feature", app: "estio", nodeRevision: 2 };
const read = { action: "read", target };
const pendingRequest = { action: "pending-decisions" } satisfies OwnerMemoryRequest;
const overview = { action: "overview", target: { id: "library", revision: 2, app: "estio" } } satisfies OwnerMemoryRequest;
const preview = { action: "preview", app: "estio", question: "Add source" } satisfies OwnerMemoryRequest;
const selected = { ...preview, selection: overview.target } satisfies OwnerMemoryRequest;
const discussions = { action: "discussions", target: overview.target } satisfies OwnerMemoryRequest;
const write = (command: Command, scope: Target = target) => ({ action: "write", target: scope, command });
const capture = (key: string) => ({
  action: "feedback", submissionId: "private-submission-" + key, recordId: key, eventId: "capture-" + key,
  reason: "Original: keep my notes", expectedRevision: 0, text: '  My notes: "quoted" \\ → 📚\r\n ',
} as const);
const note = capture("note");
const draft = { action: "draft", eventId: "draft-one", recordId: "rule", kind: "decision", expectedRevision: 0,
  text: "Ask before import.", reason: "Avoid duplicates.", feedbackRecordId: note.recordId, feedbackRevision: 1 } as const;
const accept = { action: "accept", eventId: "accept-one", recordId: "rule", expectedRevision: 1,
  reason: "Keep notes.", draftEventId: draft.eventId, activeRevision: null } as const;
const edit = { action: "edit", eventId: "draft-two", recordId: "rule", expectedRevision: 2,
  text: "Reuse the source.", reason: "Save time.", feedbackRecordId: "new-note", feedbackRevision: 1 } as const;
const replace = { action: "supersede", eventId: "replace", recordId: "rule", expectedRevision: 3,
  reason: "Preserve human notes.", draftEventId: edit.eventId, activeRevision: 2 } as const;

test("private owner memory POST on disposable PostgreSQL", { skip: !bin }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { session, admin } = await buildTestAdmin(t, fixture, "private-owner");
  const projectId = admin.project.projectId;
  const { POST } = await import("../../app/api/build/product-memory/route");
  const { writeOwnerMemory, readOwnerMemory } = await import("./product-memory-store");
  const { confirmProductIdentity: confirm, newProcessId } = await import("./product-identity-store");
  const previous = process.env.DEARBUILD_OWNER_MEMORY_ENABLED;
  delete process.env.DEARBUILD_OWNER_MEMORY_ENABLED;
  t.after(() => {
    if (previous === undefined) delete process.env.DEARBUILD_OWNER_MEMORY_ENABLED;
    else process.env.DEARBUILD_OWNER_MEMORY_ENABLED = previous;
  });

  async function check(response: Response, status: Status) {
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.status, status);
    const data: unknown = await response.json();
    assert.doesNotMatch(JSON.stringify(data), /private-|owner-v1|clerk|actorId|sourceId|projectId|productIdentity|submissionId/);
    if (status !== 200) assert.deepEqual(data, { error: errors[status] });
    return data;
  }
  const send = async (req: Request, status: Status) => check(await POST(req), status);
  const post = (body: unknown, status: Status) => send(request(JSON.stringify(body)), status);
  const pendingList = async () => pendingDecisions.parse(await post(pendingRequest, 200));
  const page = async (scope: Target = target, afterPosition?: number) =>
    ownerMemoryPage.parse(await post({ ...read, target: scope, afterPosition }, 200));
  const submit = async (command: Command, scope: Target = target) => ownerMemoryReceipt.parse(await post(write(command, scope), 200));
  const count = () => db.buildMemoryEvent.count();

  await t.test("authority precedes rollout state, query and body access", async () => {
    sql("-c", `INSERT INTO "User" VALUES ('member','estio','STANDARD','member'), ('other','estio','PLATFORM_ADMIN','other')`);
    const original = { ...session };
    for (const patch of [{ host: "substo.com" }, { host: "tenant.example" }, { actor: {} }, { userId: "" }, { userId: "member" }]) {
      Object.assign(session, original, patch);
      const req = request("{", { authorization: "Bearer private-token" }, "?projectId=x");
      await send(req, 403);
      assert.equal(req.bodyUsed, false);
    }
    Object.assign(session, original);
    const invalid: Record<string, string>[] = [
      { origin: "" }, { origin: "https://estio.co/" }, { origin: "https://substo.com" },
      { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" },
      { host: "substo.com", origin: "https://substo.com" },
      { origin: "https://example.test", "x-forwarded-host": "example.test" },
    ];
    for (const patch of invalid) {
      const req = request("{", patch);
      await send(req, 403);
      assert.equal(req.bodyUsed, false);
    }
    await send(new Request(url, { headers }), 403);
    for (const setting of [undefined, "true", "0", "1 "]) {
      if (setting !== undefined) process.env.DEARBUILD_OWNER_MEMORY_ENABLED = setting;
      for (const payload of [read, overview, discussions, preview, selected, pendingRequest, write(note)]) {
        const req = request(JSON.stringify(payload));
        await send(req, 404);
        assert.equal(req.bodyUsed, false);
      }
    }
    assert.equal(await db.buildControl.count(), 0);
    assert.equal(await count(), 0);
  });

  process.env.DEARBUILD_OWNER_MEMORY_ENABLED = "1";
  await t.test("pending decisions share the owner gate and reject every caller selector", async () => {
    const body = JSON.stringify(pendingRequest);
    const invalidHeaders: Record<string, string>[] = [{ origin: "https://substo.com" }, { "sec-fetch-site": "cross-site" }];
    for (const patch of invalidHeaders) {
      const req = request(body, patch);
      await send(req, 403);
      assert.equal(req.bodyUsed, false);
    }
    session.actor = {};
    await post(pendingRequest, 403);
    session.actor = null;
    for (const extra of [{ target }, { app: "estio" }, { projectId }, { actor: admin }, { afterPosition: 0 },
      { selection: overview.target }, { command: note }]) await post({ ...pendingRequest, ...extra }, 400);
    for (const req of [
      request(body, {}, "?app=estio"), request(body, { "x-build-project": projectId }),
      request(body.replace("{", '{"act\\u0069on":"pending-decisions",')), request(body.padEnd(65537)),
    ]) await send(req, 400);
    assert.deepEqual(await pendingList(), { status: "complete", items: [] });
    assert.equal(await db.buildControl.count(), 0);
    assert.equal(await count(), 0);
  });

  await t.test("strict envelope, selectors, escaped keys, bytes and stream limits", async () => {
    const body = JSON.stringify(read);
    session.actor = {};
    const impersonated = request(JSON.stringify(write(note)));
    await send(impersonated, 403);
    assert.equal(impersonated.bodyUsed, false);
    session.actor = null;
    const malformed = new TextEncoder().encode(JSON.stringify(write({ ...note, text: "~" })));
    malformed[malformed.indexOf(126)] = 0xff;
    await send(request(malformed), 400);
    for (const req of [
      request(body, {}, "?project_id=x"), request(body, {}, "?app=estio"), request(body, { "x-dearbuild-project": "other" }),
      request(body, { "content-type": "text/plain" }), request(body, { "content-length": "65537" }),
      request(body, { "content-length": "4" }), request(body, { "content-length": "1e2" }), request(""), request("{"),
      request(new Uint8Array([0xc3])), request(new ReadableStream({ start(c) { c.error(new Error("private-stream")); } })),
      request(body.replace("{", '{"target":{"projectId":"other"},')), request(body.replace("{", '{"act\\u0069on":"write",')),
      request(body.replace('"app":', '"app":"substo","app":')),
    ]) await send(req, 400);
    for (const invalid of [null, [], {}, { ...read, projectId }, { ...read, command: note }, { ...read, actor: admin },
      { ...read, afterPosition: -1 }, { ...read, afterPosition: 0.5 }, { ...read, afterPosition: 2 ** 53 },
      { ...write(note), afterPosition: 0 }, { ...write(note), action: "accept" }]) await post(invalid, 400);
    for (const patch of [{ projectId }, { app: "any" }, { app: undefined }, { kind: "process" }, { subjectId: "area:library" },
      { subjectId: "file-test" }, { nodeRevision: 0 }, { nodeRevision: "2" }, { nodeRevision: 2 ** 31 }, { alias: "Library" }])
      await post({ ...read, target: { ...target, ...patch } }, 400);
    for (const patch of [{ projectId }, { actor: "agent" }, { talkId: "x" }, { sourceId: "x" }, { action: "start" },
      { action: "confirm-feature" }, { evidence: {} }, { text: "\uD800" }, { text: " " }, { reason: "x\0y" },
      { reason: "y".repeat(4001) }, { submissionId: undefined }, { expectedRevision: 1 }, { eventId: "x/y" }])
      await post({ ...write(note), command: { ...note, ...patch } }, 400);
    for (const patch of [{ text: "change" }, { activeRevision: undefined }, { activeRevision: 1 }, { draftEventId: undefined }])
      await post({ ...write(accept), command: { ...accept, ...patch } }, 400);
    let cancelled = false;
    const bytes = new TextEncoder().encode(body.padEnd(65536));
    await send(request(new ReadableStream({
      start(c) { c.enqueue(bytes); c.enqueue(new Uint8Array([32])); }, cancel() { cancelled = true; },
    })), 400);
    assert.equal(cancelled, true);
    assert.equal(await db.buildControl.count(), 0);
    assert.equal(await count(), 0);
  });

  await t.test("overview requires exactly one permanent ID, current revision and concrete edition", async () => {
    for (const patch of [
      { app: "both" }, { app: undefined }, { revision: undefined }, { revision: 0 }, { revision: 2 ** 31 },
      { revision: "2" }, { revision: 1.5 }, { id: undefined }, { id: "page:library" }, { id: "op-bad" },
      { id: "file-library" }, { alias: "Library" }, { priorKey: "area:library" }, { projectId }, { kind: "feature" },
    ]) await post({ ...overview, target: { ...overview.target, ...patch } }, 400);
    for (const patch of [{ target }, { question: "Library" }, { afterPosition: 0 }, { command: note }, { actor: admin }])
      await post({ ...overview, ...patch }, 400);
    const body = JSON.stringify(overview);
    await send(request(body, {}, "?id=library"), 400);
    await send(request(body, { "x-build-project": projectId }), 400);
    await send(request(body.replace('"app":', '"app":"substo","app":')), 400);
    await send(request(body.padEnd(65537)), 400);
    await send(request(body, { origin: "https://substo.com" }), 403);
    session.actor = {};
    await post(overview, 403);
    session.actor = null;
    await post(overview, 409);
    assert.equal(await db.buildControl.count(), 0);
  });

  await t.test("preview requires one edition, the entire bounded question and at most one exact selection", async () => {
    for (const patch of [
      { app: undefined }, { app: "both" }, { projectId }, { actor: admin }, { target }, { command: note },
      { history: [] }, { threadId: "private-thread" }, { afterPosition: 0 }, { selection: null },
      ...[undefined, 1, "", "  ", "\0", "\ud800", "a".repeat(513), "Add source".padEnd(8000)].map(question => ({ question })),
      ...[{ app: "substo" }, { app: "both" }, { alias: "Library" }, { id: "page:library" }, { id: "op-bad" },
        { revision: undefined }, { revision: 0 }, { revision: 2 ** 31 }].map(p => ({ selection: { ...overview.target, ...p } })),
    ]) await post({ ...selected, ...patch }, 400);
    await post({ ...preview, question: "Add source".padEnd(8000, "x") }, 400);
    const body = JSON.stringify(preview);
    await send(request(body.replace('"app":', '"app":"substo","app":')), 400);
    await send(request(body, {}, "?question=x"), 400);
    await send(request(body, { origin: "https://substo.com" }), 403);
    session.actor = {};
    await post(preview, 403);
    session.actor = null;
    assert.equal(ownerBriefingPreview.parse(await post({ ...preview, question: "📚".repeat(256) }, 200)).match, "none");
    assert.equal(await db.buildControl.count(), 0);
  });

  const pinned = { memory: [{ pinned: true, text: "private-pinned" }] };
  await db.buildControl.create({ data: { projectId, worker: pinned } });
  const feature = { kind: "feature", name: "Add source", app: "both", product: "studio", purpose: "Add video",
    intent: "Keep notes", journey: "Paste URL", observed: "Ready", sourceRefs: [], sourceRevision: "r1",
    freshness: "unknown", checks: [], coverage: "inferred" };
  await db.buildNode.create({ data: { projectId, id: target.subjectId, spec: feature } });
  await post(read, 409);
  await post({ ...overview, target: { ...overview.target, revision: 1 } }, 409);
  await confirm(request("{}"), { action: "confirm-feature", id: target.subjectId, name: feature.name, primaryArea: "Studio",
    revision: 1, app: "both", aliases: ["private-alias"], priorKeys: [] });
  const operation: Target = { subjectId: newProcessId(), kind: "process", nodeRevision: 1, app: "estio" };
  await confirm(request("{}"), { action: "assign-process", id: operation.subjectId, revision: 0, name: "Import", purpose: "Add",
    primaryArea: "Studio", app: "estio", aliases: [], priorKeys: [] });
  const nodes = await db.buildNode.findMany({ orderBy: { id: "asc" } });
  const control = await db.buildControl.findMany();

  await t.test("maximum legal input and empty reads, with no writes while disabled", async () => {
    const req = request(JSON.stringify(read).padEnd(65536), { "content-length": "65536",
      "content-type": "application/json; charset=utf-8", "sec-fetch-site": "same-origin" });
    assert.deepEqual(await send(req, 200), { target, items: [], related: [], nextPosition: null });
    const large = { ...capture("large"), text: "¶".repeat(4000), reason: "¶".repeat(4000) };
    const encoded = JSON.stringify(write(large, operation)).replaceAll("¶", "\\u00b6");
    const bytes = new TextEncoder().encode(encoded);
    ownerMemoryReceipt.parse(await send(request(new ReadableStream({
      start(c) { c.enqueue(bytes.slice(0, 100)); c.enqueue(bytes.slice(100)); c.close(); },
    })), 200));
    assert.equal((await page(operation)).items[0].text, large.text);
    delete process.env.DEARBUILD_OWNER_MEMORY_ENABLED;
    await post({ ...read, target: operation }, 404);
    await post(write(note), 404);
    assert.equal(await count(), 1);
    process.env.DEARBUILD_OWNER_MEMORY_ENABLED = "1";
  });

  await t.test("an assigned process with only feedback has unknown guidance, work and release", async () => {
    const target = { id: operation.subjectId, revision: 1, app: "estio" };
    const body = { action: "overview", target };
    const data = await send(request(JSON.stringify(body).padEnd(65536)), 200);
    assert.deepEqual(ownerOverview.parse(data), {
      status: "unknown", reason: "no-accepted-memory", subject: { ...target, kind: "process", name: "Import", scope: "estio" },
      scopes: [{ app: "estio", accepted: [], omitted: 0 }],
      openWork: { status: "unknown", proposals: [], tasks: [] }, release: { status: "unknown" },
    });
    await post({ ...body, target: { ...target, app: "substo" } }, 409);
    const result = ownerBriefingPreview.parse(await post({ ...preview, selection: target }, 200));
    assert.ok(result.match === "explicit" && result.subject.kind === "process");
    assert.equal(result.subject.id, operation.subjectId);
    assert.equal(result.reason, "no-accepted-memory");
  });

  const restore = () => sql("-c", `DELETE FROM "User" WHERE id = 'replacement';
    UPDATE "User" SET "clerkId" = 'clerk', "platformRole" = 'PLATFORM_ADMIN' WHERE id = 'private-owner'`);
  await t.test("streaming cannot switch the original account or outlast a demotion", async () => {
    await assert.rejects(readOwnerMemory(target, { ...admin }), BuildForbidden);
    const readActor = await getAdminProject();
    assert.ok(readActor);
    await assert.rejects(writeOwnerMemory(request("{}"), { target, command: note }, readActor), BuildForbidden);
    for (const body of [read, overview, discussions, preview, selected, pendingRequest, write(note)]) {
      for (const revoke of [
        `UPDATE "User" SET "platformRole" = 'STANDARD' WHERE id = 'private-owner'`,
        `UPDATE "User" SET "clerkId" = 'old' WHERE id = 'private-owner';
          INSERT INTO "User" VALUES ('replacement','estio','PLATFORM_ADMIN','clerk')`,
      ]) {
        let finish!: () => void;
        const req = request(new ReadableStream({
          start(c) { finish = () => { c.enqueue(new TextEncoder().encode(JSON.stringify(body))); c.close(); }; },
        }));
        const pending = POST(req);
        for (let i = 0; i < 200 && !req.bodyUsed; i++) await new Promise(resolve => setTimeout(resolve, 10));
        assert.ok(req.bodyUsed);
        sql("-c", revoke);
        finish();
        await check(await pending, 403);
        restore();
      }
    }
    assert.equal((await page()).items.length, 0);
  });

  await t.test("exact duplicates, strict scope, no authority or attribution in responses", async () => {
    const results = await Promise.all([submit(note), submit(note)]);
    const receipt = results.find(r => !r.duplicate)!;
    assert.ok(receipt);
    assert.deepEqual(results.find(r => r.duplicate), { ...receipt, duplicate: true });
    const row = await db.buildMemoryEvent.findFirstOrThrow({ where: { eventId: note.eventId } });
    assert.equal(row.actorId, "private-owner");
    assert.deepEqual(receipt, { eventId: note.eventId, recordId: note.recordId, at: row.at.toISOString(), revision: 1, duplicate: false });
    for (const patch of [{ text: note.text.trim() }, { submissionId: "different" }, { recordId: "changed" }])
      await post(write({ ...note, ...patch }), 409);
    session.userId = "other";
    await post(write(note), 409);
    session.userId = "clerk";
    for (const t of [{ ...target, nodeRevision: 1 }, { ...target, subjectId: "missing" },
      { ...operation, app: "substo" }, { ...operation, app: "both" }] as Target[]) {
      await post({ ...read, target: t }, 409);
      await post(write(note, t), 409);
    }
    for (const app of ["substo", "both"] as const) {
      const t: Target = { ...target, app };
      await post(write(note, t), 409);
      await post(write(draft, t), 409);
      assert.deepEqual((await page(t)).items, []);
      await submit(capture(app), t);
      assert.deepEqual((await page(t)).items.map(r => r.recordId), [app]);
    }
    assert.equal((await page()).items.length, 1);
    await post({ ...read, afterPosition: 2 }, 409);
  });

  await t.test("page two carries the exact active decision and both originals from page one", async () => {
    await submit(draft);
    const originalReference = { target, recordId: draft.recordId, eventId: draft.eventId, kind: draft.kind,
      revision: 1, position: 2 };
    assert.deepEqual(await pendingList(), { status: "complete", items: [originalReference] });
    await post(write({ ...accept, draftEventId: "wrong" }), 409);
    const first = await submit(accept);
    assert.deepEqual(await pendingList(), { status: "complete", items: [] });
    const [settledDraft] = (await page(originalReference.target, originalReference.position - 1)).items;
    assert.equal(settledDraft.eventId, originalReference.eventId);
    assert.equal(settledDraft.status, "draft");
    assert.equal(settledDraft.head, false);
    await post(write({ ...accept, eventId: "repeat-review-of-stale-draft" }), 409);
    await submit({ ...capture("new-note"), text: "A different source for the edit." });
    for (let i = 0; i < 16; i++) await submit(capture("padding-" + i));
    await submit(edit);
    const before = await db.buildMemoryEvent.findMany({ orderBy: { eventId: "asc" } });
    const pending = await pendingList();
    assert.deepEqual(pending, { status: "complete", items: [
      { ...originalReference, position: 21, revision: 3, eventId: edit.eventId },
    ] });
    assert.ok(pending.status === "complete");
    const [reference] = pending.items;
    const a = await page();
    assert.equal(a.nextPosition, 20);
    assert.deepEqual(a.related, []);
    const b = await page(reference.target, reference.position - 1);
    assert.deepEqual(b.target, reference.target);
    assert.equal(b.nextPosition, null);
    assert.equal(b.items.length, 1);
    const [item] = b.items;
    assert.deepEqual([item.position, item.recordId, item.eventId, item.revision, item.kind, item.head, item.status],
      [reference.position, reference.recordId, reference.eventId, reference.revision, reference.kind, true, "draft"]);
    assert.deepEqual([item.activeRevision, item.text, item.reason], [2, edit.text, edit.reason]);
    assert.deepEqual(b.related, [a.items[0], a.items[2], a.items[3]]);
    const [original, active, cited] = b.related;
    assert.equal(original.text, note.text);
    assert.equal(cited.text, "A different source for the edit.");
    assert.equal(active.current, true);
    assert.equal(active.text, draft.text);
    assert.equal(active.reason, accept.reason);
    assert.deepEqual(active.feedback, { recordId: original.recordId, revision: 1 });
    assert.deepEqual(item.feedback, { recordId: cited.recordId, revision: 1 });
    const guidance = ownerBriefingPreview.parse(await post(selected, 200));
    assert.ok(guidance.match === "explicit");
    assert.deepEqual(guidance.scopes[0].accepted, [{
      kind: "decision", text: draft.text, reason: accept.reason,
      citation: { subjectId: target.subjectId, app: "estio", recordId: draft.recordId, revision: 2 },
      feedbackCitation: { subjectId: target.subjectId, app: "estio", recordId: note.recordId, revision: 1 },
    }]);
    assert.doesNotMatch(JSON.stringify(guidance), /Reuse the source|A different source for the edit/);
    assert.deepEqual(await db.buildMemoryEvent.findMany({ orderBy: { eventId: "asc" } }), before);
    assert.deepEqual(await submit(accept), { ...first, duplicate: true });
    for (const patch of [{ draftEventId: draft.eventId }, { activeRevision: 1 }, { expectedRevision: 1 }])
      await post(write({ ...replace, ...patch }), 409);
    await post(write({ ...accept, eventId: "stale" }), 409);
  });

  type Tx = Prisma.TransactionClient;
  async function blocked(lock: (tx: Tx) => Promise<unknown>, body: unknown, during: (tx: Tx) => Promise<unknown>) {
    let pending!: Promise<Response>;
    await db.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '1s'`;
      await lock(tx);
      pending = POST(request(JSON.stringify(body)));
      for (let i = 0; i < 200; i++) {
        const waits = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        if (waits.length) { await during(tx); return; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Expected a PostgreSQL lock wait");
    });
    return pending;
  }
  await t.test("demotion at ledger, node and insertion waits denies reads, receipts and commits", async () => {
    const before = await page(target, 20);
    const ledger = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(741903211)`;
    const node = (tx: Tx) => tx.$queryRaw`SELECT id FROM "BuildNode" WHERE id = 'library' FOR UPDATE`;
    const project = (tx: Tx) => tx.$queryRaw`SELECT id FROM "BuildProject" WHERE id = ${projectId} FOR UPDATE`;
    for (const [lock, body] of [[ledger, write(replace)], [node, read], [node, overview], [node, discussions],
      [node, preview], [node, selected], [node, pendingRequest], [node, write(note)], [project, write(replace)]] as const) {
      await check(await blocked(lock, body, tx =>
        tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD' WHERE id = 'private-owner'`), 403);
      restore();
      assert.deepEqual(await page(target, 20), before);
    }
    await check(await blocked(node, pendingRequest, async tx => {
      await tx.$executeRaw`UPDATE "User" SET "clerkId" = 'old' WHERE id = 'private-owner'`;
      await tx.$executeRaw`INSERT INTO "User" VALUES ('replacement','estio','PLATFORM_ADMIN','clerk')`;
    }), 403);
    restore();
    await check(await blocked(node, pendingRequest, tx =>
      tx.$executeRaw`UPDATE "BuildNode" SET revision = revision WHERE id = 'library'`), 409);
    assert.deepEqual(await page(target, 20), before);
  });

  await t.test("rollback keeps guidance and retry succeeds only against the reviewed draft", async () => {
    const before = await page(target, 20);
    sql("-c", `CREATE FUNCTION fixture_fail() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'private-database-detail'; END $$;
      CREATE TRIGGER fixture_abort AFTER INSERT ON "BuildMemoryEvent" FOR EACH ROW EXECUTE FUNCTION fixture_fail()`);
    await post(write(replace), 503);
    sql("-c", 'DROP TRIGGER fixture_abort ON "BuildMemoryEvent"');
    assert.deepEqual(await page(target, 20), before);
    const receipt = await submit(replace);
    assert.equal(receipt.revision, 4);
    assert.deepEqual(await submit(replace), { ...receipt, duplicate: true });
    const next = { ...edit, eventId: "draft-three", text: "Clear notes.", expectedRevision: 4 };
    await submit(next);
    const dismiss = { ...replace, action: "dismiss", eventId: "dismiss", draftEventId: next.eventId,
      activeRevision: 4, expectedRevision: 5 } as const;
    await post(write({ ...dismiss, activeRevision: 2 }), 409);
    await submit(dismiss);
    const last = await page(target, 20);
    assert.equal(last.items.at(-1)?.status, "dismissed");
    assert.equal(last.items.find(r => r.current)?.revision, 4);
    const goal = { ...draft, kind: "goal", eventId: "goal-draft", recordId: "goal" } as const;
    await submit(goal);
    const review = { ...accept, recordId: goal.recordId, draftEventId: goal.eventId };
    const responses = await Promise.all((["accept", "dismiss"] as const).map(action =>
      POST(request(JSON.stringify(write({ ...review, action, eventId: "goal-" + action }))))));
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
    for (const r of responses) await check(r, r.status === 200 ? 200 : 409);
    assert.equal(await db.buildMemoryEvent.count({ where: { recordId: goal.recordId } }), 2);
    assert.deepEqual(await db.buildNode.findMany({ orderBy: { id: "asc" } }), nodes);
    assert.deepEqual(await db.buildControl.findMany(), control);
    assert.deepEqual(await Promise.all([db.buildJob.count(), db.buildTalk.count(), db.buildEdge.count()]), [0, 0, 0]);
  });

  await t.test("a rename invalidates the target revision but preserves exact citations and receipts", async () => {
    await submit({ ...draft, recordId: "rename-rule", eventId: "rename-draft" });
    const before = await page(target, 20);
    const original = await submit(note);
    const pending = await pendingList();
    assert.ok(pending.status === "complete");
    const [reference] = pending.items;
    assert.equal(reference.recordId, "rename-rule");
    await confirm(request("{}"), { action: "confirm-feature", id: target.subjectId, name: "Import video", primaryArea: "Studio",
      revision: 2, app: "both", aliases: ["Add source"], priorKeys: [] });
    await post(read, 409);
    await post({ action: "read", target: reference.target, afterPosition: reference.position - 1 }, 409);
    await post(overview, 409);
    await post(write(note), 409);
    target.nodeRevision++;
    assert.deepEqual(await pendingList(), { status: "complete", items: [{ ...reference, target }] });
    assert.deepEqual(await page(target, 20), { ...before, target });
    assert.deepEqual(await submit(note), original);
  });

  await t.test("unique-index retry retains the entry actor and corruption fails the whole page", async () => {
    // Use an indexed disposable copy to arrange an otherwise external writer.
    const expected = await submit(note);
    sql("-c", `ALTER TABLE "BuildMemoryEvent" RENAME TO fixture_original;
      CREATE TABLE "BuildMemoryEvent" (LIKE fixture_original INCLUDING ALL)`);
    const insert = (tx: Tx) => tx.$executeRaw`INSERT INTO "BuildMemoryEvent"
      SELECT * FROM fixture_original WHERE "eventId" = ${note.eventId}`;
    assert.deepEqual(await check(await blocked(insert, write(note), async () => {}), 200), expected);
    sql("-c", 'TRUNCATE "BuildMemoryEvent"');
    await check(await blocked(insert, write(note), async tx => {
      await tx.$executeRaw`UPDATE "User" SET "clerkId" = 'old' WHERE id = 'private-owner'`;
      await tx.$executeRaw`INSERT INTO "User" VALUES ('replacement','estio','PLATFORM_ADMIN','clerk')`;
    }), 403);
    restore();
    sql("-c", `TRUNCATE "BuildMemoryEvent"; INSERT INTO "BuildMemoryEvent" TABLE fixture_original;
      UPDATE "BuildMemoryEvent" SET text = 'private-corrupt' WHERE "eventId" = 'capture-note'`);
    await post({ ...read, afterPosition: 20 }, 503);
    await post({ ...overview, target: { ...overview.target, revision: 3 } }, 503);
    await post(write(note), 503);
    assert.equal((await page(operation)).items.length, 1);
  });
});
