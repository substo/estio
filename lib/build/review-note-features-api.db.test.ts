import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { OwnerMemoryRequest } from "./product-memory-api";
import { origin, reviewFixture } from "./review-authority.test.fixture";
import { recentReviewNotes, reviewNoteDetail } from "./review-history-api";
import { reviewNoteFeaturesFor } from "./review-note-features-api";
import { scanSources, sourceFileId } from "./scanner";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const memory = "DEARBUILD_OWNER_MEMORY_ENABLED", identity = "DEARBUILD_OWNER_IDENTITY_ENABLED";
const url = origin + "/api/build/product-memory";
const headers = { "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
  "x-studio-tenant": null };
const errors = { 400: "Invalid product memory request", 403: "Forbidden", 404: "Product memory disabled" };
const eventId = randomUUID();
const input = { action: "suggest-review-note-features", eventId } satisfies OwnerMemoryRequest;
const bytes = JSON.stringify(input);
const owner = `INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER')`;
const file = "app/(main)/studio/(tenant)/library/page.tsx";
const release = { revision: "a".repeat(40), buildId: "private_build", fingerprint: "b".repeat(64),
  at: "2026-12-19T13:00:00.123456+00:00", slot: "blue" } as const;
const note = { eventId, comment: "Private comment", goal: "Please add videos again.", selection: { kind: "element",
  placement: { routeTemplate: "/studio/library", viewportClass: "wide", key: "studio.library.add-source",
    version: 1, position: { x: 0.1, y: 0.2 } } } };

test("saved Library feature choices through the private Product memory POST", { skip: !bin }, async t => {
  const { db, sql, admin, request, select, ambient, session, blocked } = await reviewFixture(t, bin!);
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("External lookup"));
  const { POST } = await import("../../app/api/build/product-memory/route");
  const { reviewNoteColumns } = await import("./review-note-storage");
  const { confirmProductIdentity: confirm, readPageFeatures } = await import("./product-identity-store");
  const { reconcile } = await import("./store");
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  select();
  for (const key of [memory, identity, "DEARBUILD_REVIEW_ENABLED"]) {
    const saved = process.env[key];
    delete process.env[key];
    t.after(() => { if (saved === undefined) delete process.env[key]; else process.env[key] = saved; });
  }
  const make = (body: BodyInit = bytes, patch: Record<string, string | null> = {}, query = "") =>
    request({ url: url + query, body, headers: { ...headers, ...patch } });
  async function send(req: Request, status: 200 | keyof typeof errors) {
    const response = await POST(req);
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.deepEqual([...response.headers.keys()].sort(), ["cache-control", "content-type"]);
    const value: unknown = await response.json();
    if (status !== 200) assert.deepEqual(value, { error: errors[status] });
    return value;
  }
  const post = (body: unknown) => send(make(JSON.stringify(body)), 200);
  const read = async (id: string = eventId) => reviewNoteFeaturesFor(id).parse(await post({ ...input, eventId: id }));
  const deny = () => send(make(), 403);
  const state = async () => ({
    events: await db.buildReviewNote.findMany({ orderBy: { eventId: "asc" } }),
    nodes: await db.buildNode.findMany({ orderBy: { id: "asc" } }),
    edges: await db.buildEdge.findMany({ orderBy: { id: "asc" } }),
    jobs: await db.buildJob.findMany(), talks: await db.buildTalk.findMany(), control: await db.buildControl.findMany(),
    memory: await db.buildMemoryEvent.findMany(), tickets: await db.buildReviewTicket.findMany(),
  });

  await t.test("entry authority precedes the switch and body. Only current owners can read", async () => {
    const saved = { ...session };
    for (const patch of [{ actor: {} }, { sessionStatus: "pending" }, { sessionId: "" }, { tokenType: "api_key" }]) {
      Object.assign(session, patch);
      const req = make();
      try { await send(req, 403); assert.ok(!req.bodyUsed); } finally { Object.assign(session, saved); }
    }
    const disabled = make();
    await send(disabled, 404);
    assert.ok(!disabled.bodyUsed);
    process.env[memory] = "1";
    await deny();
    run(`${owner}; INSERT INTO "User" VALUES ('other','estio','PLATFORM_ADMIN','second');
      INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','other','OWNER')`);
    assert.equal(await read(), null);
  });

  const data = reviewNoteColumns(Buffer.from(JSON.stringify(note)), { projectId: admin.project.projectId,
    reviewerId: admin.internalUserId, editionKey: "estio", origin, environment: "production",
    sessionVerifier: "d".repeat(64), release });
  assert.ok(data);
  await db.buildReviewNote.create({ data });

  await t.test("the client cannot supply matching evidence, scope, commands or identity", async () => {
    for (const extra of [{ eventId: null }, { eventId: undefined }, { eventId: eventId + "\n" }, { eventId: [eventId] },
      { selection: note.selection }, { comment: "Import video" }, { goal: note.goal }, { projectId: "estio-pilot" },
      { actor: admin }, { sessionId: session.sessionId }, { command: "accept" }, { target: "feature" }, { limit: 1 }]) {
      await send(make(JSON.stringify({ ...input, ...extra })), 400);
    }
    for (const bad of [make(bytes, {}, "?eventId=" + eventId), make(bytes, { "x-build-project": "estio-pilot" }),
      make(bytes.replace("{", '{"event\\u0049d":"other",')), make(bytes.padEnd(65537)), make(new Uint8Array([0xff]))]) {
      await send(bad, 400);
    }
    for (const key of ["authorization", "origin", "sec-fetch-site", "x-event-id", "x-review-actor", "x-session-id",
      "x-studio-tenant", "x-forwarded-host", "x-forwarded-proto", "forwarded"]) await send(make(bytes, { [key]: "other" }), 403);
    const mismatch = make();
    ambient().set("cookie", "__session=changed");
    await send(mismatch, 403);
    process.env.DEARBUILD_REVIEW_ENVIRONMENT = "preview";
    try { await deny(); } finally { process.env.DEARBUILD_REVIEW_ENVIRONMENT = "production"; }
    session.userId = "second";
    try { assert.equal(await read(), null); } finally { session.userId = "clerk"; }
    assert.equal(await read(randomUUID()), null);
    assert.deepEqual(await read(), { eventId, status: "review", reason: "library-unavailable", partial: true, candidates: [] });
  });

  await reconcile(admin.project, scanSources(release.revision, [file], () => "fixture"));
  const propose = (name: string, purpose: string) => ({ id: "feature-" + randomUUID(), app: "estio" as const,
    primaryArea: "Studio" as const, pageId: sourceFileId(file), pageRevision: 1, name, purpose });
  const add = propose("Old private name", "Import a video from a URL");
  const find = propose("Search saved sources", "Find sources by title");
  const edit = () => request({ url: origin + "/api/build/product-identity", headers });
  process.env[identity] = "1";
  await confirm(edit(), { action: "create-feature-from-page", ...add }, admin);
  await confirm(edit(), { action: "confirm-feature", id: add.id, revision: 1, app: add.app, primaryArea: add.primaryArea,
    name: "Import video", aliases: ["Add videos", "private-alias"], priorKeys: ["area:private-key"] }, admin);
  delete process.env[identity];
  const item = { id: add.id, revision: 2, app: add.app, name: "Import video", purpose: add.purpose,
    link: "owner-described", match: "alias", placement: "consistent" };
  const expected = { eventId, status: "suggestion", reason: "linked-alias", partial: false, candidates: [item] };

  await t.test("an approved alias gives advice only. Original detail and index stay separate", async () => {
    const before = await state();
    assert.deepEqual(await read(), expected);
    assert.equal(reviewNoteDetail.parse(await post({ action: "read-review-note", eventId }))?.goal, note.goal);
    const recent = recentReviewNotes.parse(await post({ action: "recent-review-notes" }));
    assert.deepEqual(recent.items.map(i => i.eventId), [eventId]);
    assert.deepEqual(await state(), before);
  });

  await t.test("streaming cannot switch the session, transfer the account or bypass request checks", async () => {
    const saved = { ...session };
    for (const change of [
      () => { session.sessionId = "replacement"; },
      () => { session.userId = "second"; },
      () => run(`UPDATE "User" SET "clerkId"='old' WHERE id='private-admin';
        UPDATE "User" SET "clerkId"='clerk' WHERE id='other'`),
      () => run(`UPDATE "BuildProjectMember" SET "revokedAt"=now()`),
      () => { delete process.env[memory]; },
    ]) {
      let finish!: () => void;
      const req = make(new ReadableStream({
        start(c) { finish = () => { c.enqueue(new TextEncoder().encode(bytes)); c.close(); }; },
      }));
      const pending = send(req, 403);
      for (let i = 0; i < 200 && !req.bodyUsed; i++) await new Promise(resolve => setTimeout(resolve, 10));
      assert.ok(req.bodyUsed);
      change();
      finish();
      try { await pending; } finally {
        process.env[memory] = "1";
        Object.assign(session, saved);
        run(`UPDATE "User" SET "clerkId"='second' WHERE id='other';
          UPDATE "User" SET "clerkId"='clerk' WHERE id='private-admin';
          UPDATE "BuildProjectMember" SET "revokedAt"=NULL`);
      }
    }
    assert.deepEqual(await read(), expected);
  });

  await t.test("access loss while reading the graph or waiting for final locks suppresses advice", async () => {
    const original = session.sessionId;
    await blocked('LOCK TABLE "BuildEdge" IN ACCESS EXCLUSIVE MODE', deny, async () => { session.sessionId = "changed"; });
    session.sessionId = original;
    await blocked('LOCK TABLE "BuildReviewNote" IN ACCESS EXCLUSIVE MODE', deny, async tx => {
      await tx.$executeRaw`DELETE FROM "BuildProjectMember" WHERE "userId"='private-admin'`;
      await tx.$executeRawUnsafe(owner);
    });
    await blocked('SELECT 1 FROM "User" FOR UPDATE', deny, async tx => {
      await tx.$executeRaw`UPDATE "User" SET "platformRole"='STANDARD' WHERE id='private-admin'`;
    });
    await deny();
    run(`UPDATE "User" SET "platformRole"='PLATFORM_ADMIN'`);
    await blocked('SELECT 1 FROM "BuildProjectMember" FOR UPDATE', deny, async tx => {
      await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now()`;
    });
    await deny();
    run(`UPDATE "BuildProjectMember" SET "revokedAt"=NULL, role='REVIEWER'`);
    await deny();
    run(`UPDATE "BuildProjectMember" SET role='OWNER'`);
    await blocked('SELECT 1 FROM "BuildOrigin" FOR UPDATE', deny, async tx => {
      await tx.$executeRaw`UPDATE "BuildOrigin" SET origin=origin`;
    });
    assert.deepEqual(await read(), expected);
  });

  process.env[identity] = "1";
  const review = await readPageFeatures(edit(), { action: "review-page-features", ...find }, admin);
  await confirm(edit(), { action: "create-feature-from-page", ...find,
    distinctPurpose: { confirmation: "different-purpose", review } }, admin);
  delete process.env[identity];
  await t.test("competing purposes require an unselected choice. Stale links preserve partial evidence", async () => {
    const before = await state();
    const search = { ...item, id: find.id, revision: 1, name: find.name, purpose: find.purpose, match: "none", placement: "conflict" };
    const candidates = [item, search].sort((a, b) => a.id < b.id ? -1 : 1);
    assert.deepEqual(await read(), { eventId, status: "choose", reason: "multiple-features", partial: false, candidates });
    assert.deepEqual(await state(), before);
    run(`UPDATE "BuildEdge" SET evidence=evidence || '{"coverage":"stale"}' WHERE "toId"='${find.id}'`);
    const stale = await state();
    assert.deepEqual(await read(), { ...expected, status: "review", reason: "incomplete-links", partial: true });
    assert.deepEqual(await state(), stale);
    assert.equal(network.mock.callCount(), 0);
  });
});
