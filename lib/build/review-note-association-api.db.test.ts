import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { origin, reviewFixture } from "./review-authority.test.fixture";
import {
  associationCommandFor, associationDisabled, associationHistoryFor, associationReceiptFor,
  associationReviewFor, type LibraryAssociationReview,
} from "./review-note-association-api";
import { reviewNoteFeaturesFor } from "./review-note-features-api";
import { scanSources, sourceFileId } from "./scanner";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const path = "/api/build/review-note-association", url = origin + path;
const projectId = "estio-pilot", eventId = randomUUID();
const review = { action: "review", eventId }, history = { action: "history", eventId };
const headers = { "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
  "x-studio-tenant": null };
const memory = "DEARBUILD_OWNER_MEMORY_ENABLED", key = "DEARBUILD_ASSOCIATION_REVIEW_KEY";
const errors = { 400: "Invalid review note association", 403: "Forbidden", 404: "Review note filing disabled",
  409: "Review note association conflict", 503: "Review note association unavailable" };

test("private association middleware and owner POST on disposable PostgreSQL", { skip: !bin }, async t => {
  const { createRouteMatcher } = await import("@clerk/nextjs/server");
  const { db, sql, admin, request, select, session, blocked } = await reviewFixture(t, bin!);
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  select();
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("External lookup"));
  const clerk = t.mock.fn();
  const auth = Object.assign(async () => session, { protect: () => assert.fail("Unexpected page protection") });
  Object.assign(require("@clerk/nextjs/server"), {
    createRouteMatcher,
    clerkMiddleware: (callback: (authContext: typeof auth, req: NextRequest) => Promise<Response>) =>
      (req: NextRequest) => { clerk(); return callback(auth, req); },
  });
  for (const name of [memory, key, "DEARBUILD_REVIEW_ENABLED"]) {
    const saved = process.env[name];
    delete process.env[name];
    t.after(() => { if (saved === undefined) delete process.env[name]; else process.env[name] = saved; });
  }
  const { default: middleware, config } = await import("../../middleware");
  const { POST } = await import("../../app/api/build/review-note-association/route");
  const { POST: compare } = await import("../../app/api/build/product-memory/route");
  const { reviewNoteColumns } = await import("./review-note-storage");
  const { reconcile } = await import("./store");
  const make = (body: BodyInit, patch: Record<string, string | null> = {}, address = url) =>
    new NextRequest(request({ url: address, headers: { ...headers, ...patch }, body }));
  const json = (input: unknown) => make(JSON.stringify(input));
  async function send(req: NextRequest, handler = POST) {
    assert.ok(unstable_doesMiddlewareMatch({ config, url: req.url }));
    const pass = await middleware(req, undefined);
    assert.equal(pass?.status, 200);
    assert.equal(pass.headers.get("x-middleware-next"), "1");
    assert.ok(!req.bodyUsed);
    const response = await handler(req);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.deepEqual([...response.headers.keys()].sort(), ["cache-control", "content-type"]);
    return response;
  }
  async function check(req: NextRequest, status: 200 | keyof typeof errors = 200) {
    const response = await send(req);
    assert.equal(response.status, status);
    const data: unknown = await response.json();
    if (status !== 200) assert.deepEqual(data, { error: errors[status] });
    return data;
  }
  const read = async () => {
    const result = associationReviewFor(eventId).parse(await check(json(review)));
    assert.ok(result);
    return result;
  };
  const choose = (snapshot: LibraryAssociationReview, id: string | null, reason: string) => {
    const option = snapshot.options.find(o => (o.target?.id ?? null) === id);
    assert.ok(option);
    return associationCommandFor(snapshot).parse({ ...option, eventId, reason,
      disposition: !id ? "undecided" : snapshot.current ? "request" : "idea" });
  };

  await t.test("only the exact Estio POST enters Clerk, including when forwarded headers claim Estio", async () => {
    const bytes = JSON.stringify(review);
    for (const address of [path + "/", path + ".js", path + "/child", path + "-extra", path.toUpperCase(),
      path.replace("/review", "/%72eview"), path.replace("/review", "%2Freview")]) {
      const req = make(bytes, {}, origin + address);
      assert.ok(unstable_doesMiddlewareMatch({ config, url: req.url }));
      const result = await middleware(req, undefined);
      assert.equal(result?.status, 404);
      assert.equal(result.headers.get("cache-control"), "private, no-store");
    }
    for (const host of ["substo.com", "tenant.example", "estio.co.example", "www.estio.co"]) {
      const req = make(bytes, { host }, "https://" + host + path);
      const result = await middleware(req, undefined);
      assert.ok(result && [403, 404].includes(result.status));
      assert.equal(result.headers.get("location"), null);
      assert.equal(result.headers.get("cache-control"), "private, no-store");
    }
    for (const req of [new NextRequest(url, { headers: { host: "estio.co" } }),
      make(bytes, {}, url + "?eventId=" + eventId), make(bytes, {}, "http://localhost:3000" + path)]) {
      assert.equal((await middleware(req, undefined))?.status, 403);
      assert.equal((await POST(req)).status, 403);
      assert.ok(!req.bodyUsed);
    }
    for (const [hop, status] of [["loop", 508], ["busy", 503]] as const) {
      const res = await middleware(make(bytes, { "next-action": "x", "x-action-forwarded": "1", "x-estio-action-hop": hop }), undefined);
      assert.equal(res?.status, status);
      assert.equal(res.headers.get("cache-control"), "private, no-store");
    }
    assert.equal(clerk.mock.callCount(), 0);
  });

  const release = { revision: "a".repeat(40), buildId: "fixture", fingerprint: "b".repeat(64),
    at: "2026-12-19T13:00:00.123456+00:00", slot: "blue" } as const;
  const note = reviewNoteColumns(Buffer.from(JSON.stringify({ eventId, comment: "Import video", goal: "Keep notes",
    selection: { kind: "element", placement: { routeTemplate: "/studio/library", viewportClass: "wide",
      key: "studio.library.add-source", version: 1, position: { x: 0.1, y: 0.2 } } } })), {
    projectId, reviewerId: admin.internalUserId, editionKey: "estio", origin, environment: "production",
    sessionVerifier: "d".repeat(64), release });
  assert.ok(note);
  const owner = `INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER')`;
  run(`${owner}; INSERT INTO "User" VALUES ('other','estio','PLATFORM_ADMIN','second');
    INSERT INTO access_request(realm,email,subject,state) VALUES ('estio','other@example.invalid','second','active');
    INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','other','OWNER')`);
  const original = await db.buildReviewNote.create({ data: note });
  const file = "app/(main)/studio/(tenant)/library/page.tsx", pageId = sourceFileId(file);
  await reconcile(admin.project, scanSources(release.revision, [file], () => "fixture"));
  const page = await db.buildNode.findUniqueOrThrow({ where: { id: pageId } });
  const source = (page.spec as { sourceRevision: string }).sourceRevision;
  const features = ["Import video", "Search saved sources"].map((name, i) => ({
    projectId, id: "feature-" + i, revision: i + 2, spec: {
      kind: "feature", coverage: "confirmed", naming: "owner", name, purpose: name, app: i ? "both" : "estio",
      product: "studio", intent: name, observed: "fixture", journey: name, sourceRefs: [], sourceRevision: "unobserved",
      freshness: "unknown", checks: [], productIdentity: { version: 1, primaryArea: "Studio",
        confirmations: [{ actorId: admin.internalUserId, at: "2026-12-19T13:00:00.000Z", revision: 1, aliases: [], priorKeys: [] }] },
    },
  }));
  await db.buildNode.createMany({ data: features });
  await db.buildEdge.createMany({ data: features.map(({ id }) => ({
    projectId, id: "contains-" + id, fromId: pageId, toId: id, kind: "contains",
    evidence: { coverage: "confirmed", source: "Owner described feature", revision: [pageId, page.revision, source].join(":") },
  })) });
  const [add, search] = features;
  const count = () => db.buildReviewNoteAssociation.count();
  const state = () => Promise.all([db.buildJob.findMany(), db.buildTalk.findMany(), db.buildMemoryEvent.findMany(),
    db.buildReviewTicket.findMany(), db.buildControl.findMany(), db.buildNode.findMany({ orderBy: { id: "asc" } }),
    db.buildEdge.findMany({ orderBy: { id: "asc" } })]);
  const before = await state();

  await t.test("only an authorized owner gets the filing-disabled response and retains ordinary comparison", async () => {
    const disabled = json(review);
    await check(disabled, 403);
    assert.ok(!disabled.bodyUsed);
    process.env[memory] = "1";
    for (const setting of [undefined, "invalid", "A".repeat(64)]) {
      if (setting) process.env[key] = setting;
      const req = json(review);
      associationDisabled.parse(await check(req, 404));
      assert.ok(!req.bodyUsed);
    }
    run(`UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='private-admin'`);
    await check(json(review), 403);
    run(`UPDATE "BuildProjectMember" SET "revokedAt"=NULL WHERE "userId"='private-admin'`);
    const response = await send(make(JSON.stringify({ action: "suggest-review-note-features", eventId }), {},
      origin + "/api/build/product-memory"), compare);
    assert.equal(response.status, 200);
    assert.equal(reviewNoteFeaturesFor(eventId).parse(await response.json())?.candidates.length, 2);
    process.env[key] = randomBytes(32).toString("hex");
    assert.equal(await count(), 0);
  });

  await t.test("owner checks precede streaming and strict bodies cannot select scope", async () => {
    const bytes = JSON.stringify(review);
    for (const name of ["origin", "sec-fetch-site", "x-forwarded-host", "x-forwarded-proto", "authorization"]) {
      const req = make(bytes, { [name]: "other" });
      assert.equal((await middleware(req, undefined))?.status, 403);
      assert.equal((await POST(req)).status, 403);
      assert.ok(!req.bodyUsed);
    }
    for (const name of ["x-build-project", "x-feature-id", "x-event-id", "x-session-id", "x-studio-tenant"]) {
      const req = make(bytes, { [name]: "other" });
      await check(req, 403);
      assert.ok(!req.bodyUsed);
    }
    for (const patch of [{ actor: {} }, { userId: "" }, { sessionStatus: "pending" }]) {
      const saved = { ...session };
      Object.assign(session, patch);
      try { await check(json(review), 403); } finally { Object.assign(session, saved); }
    }
    for (const body of ["{", bytes.replace("{", '{"event\\u0049d":"other",'), bytes.padEnd(65537),
      new Uint8Array([0xff]), JSON.stringify({ ...review, projectId }), JSON.stringify({ ...review, authorId: "other" })]) {
      await check(make(body), 400);
    }
    assert.equal(await check(json({ ...review, eventId: randomUUID() })), null);
    session.userId = "second";
    try { assert.equal(await check(json(review)), null); } finally { session.userId = "clerk"; }
    assert.equal(await count(), 0);
  });

  await t.test("a stale unselected feature blocks a write and malformed evidence grants no options", async () => {
    const snapshot = await read();
    assert.equal(snapshot.choices.status, "choose");
    assert.deepEqual(snapshot.options.map(o => o.target?.id ?? null), [add.id, search.id, null]);
    assert.equal(snapshot.current, null);
    assert.deepEqual(associationHistoryFor(snapshot).parse(await check(json(history)))?.items, []);
    const input = choose(snapshot, add.id, "First choice");
    await check(json({ ...input, target: snapshot.options[1].target }), 409);
    await check(json({ ...input, disposition: undefined }), 400);
    await check(json({ ...input, evidenceDigest: "forged" }), 400);
    const link = "contains-" + search.id;
    run(`UPDATE "BuildEdge" SET evidence=evidence || '{"coverage":"stale"}' WHERE id='${link}'`);
    try {
      await check(json(input), 409);
      const partial = await read();
      assert.equal(partial.choices.partial, true);
      assert.deepEqual(partial.options, []);
    } finally { run(`UPDATE "BuildEdge" SET evidence=evidence || '{"coverage":"confirmed"}' WHERE id='${link}'`); }
    assert.equal(await count(), 0);
  });

  const first = choose(await read(), add.id, "  Café 📝\r\n ");
  await t.test("a session change at commit suppresses the receipt even though revision one committed", async () => {
    run(`CREATE FUNCTION hold_commit() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN PERFORM pg_advisory_xact_lock(853002); RETURN NEW; END $$;
      CREATE CONSTRAINT TRIGGER hold_commit AFTER INSERT ON "BuildReviewNoteAssociation"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION hold_commit()`);
    try {
      await blocked("SELECT pg_advisory_xact_lock(853002)", () => check(json(first), 403), async () => {
        session.sessionId = "new-session";
      });
    } finally { run('DROP TRIGGER hold_commit ON "BuildReviewNoteAssociation"; DROP FUNCTION hold_commit()'); }
    assert.equal(await count(), 1);
  });

  await t.test("one correction wins, explicit removal survives a delayed original retry", async () => {
    const snapshot = await read();
    assert.equal(snapshot.current?.revision, 1);
    assert.ok(!("comparison" in snapshot));
    const compared = associationReviewFor(eventId).parse(await check(json({ ...review, compare: true })));
    assert.equal(compared?.comparison, "matched");
    assert.deepEqual(compared?.current, snapshot.current);
    for (const invalid of [{ ...review, compare: false }, { ...first, compare: true }, { ...history, compare: true }]) {
      await check(json(invalid), 400);
    }
    assert.equal(await count(), 1);
    assert.deepEqual(snapshot.current?.target, first.target);
    assert.equal(snapshot.current?.reason, first.reason);
    const corrections = [choose(snapshot, search.id, "Search by title"), choose(await read(), search.id, "Search by URL")];
    const responses = await Promise.all(corrections.map(input => send(json(input))));
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
    const winner = responses.findIndex(r => r.status === 200);
    const receipt = associationReceiptFor(corrections[winner]).parse(await responses[winner].json());
    assert.equal(receipt?.revision, 2);
    assert.deepEqual(await responses[1 - winner].json(), { error: errors[409] });

    const correction = await read();
    assert.equal(correction.current?.reason, corrections[winner].reason);
    const remove = choose(correction, null, "Leave unfiled");
    assert.equal(remove.action, "unfile");
    assert.equal(associationReceiptFor(remove).parse(await check(json(remove)))?.revision, 3);

    session.userId = "second";
    try { for (const input of [review, first, history]) assert.equal(await check(json(input)), null); }
    finally { session.userId = "clerk"; }
    await blocked('SELECT 1 FROM "BuildProjectMember" FOR UPDATE', () => check(json(first), 403), async tx => {
      await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now()`;
    });
    await check(json(first), 403);
    run('UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    await check(json({ ...first, reason: first.reason?.trim() }), 409);
    const recovered = associationReceiptFor(first).parse(await check(json(first)));
    assert.deepEqual(recovered, { status: "saved", eventId, changeId: first.changeId, revision: 1,
      recordedAt: snapshot.current.recordedAt });
    const final = await read();
    assert.equal(final.current?.revision, 3);
    assert.equal(final.current.target, null);
    const changes = associationHistoryFor(final).parse(await check(json(history)));
    assert.deepEqual(changes?.items, [final.current, correction.current, snapshot.current]);
    const older = associationHistoryFor(final, 2).parse(await check(json({ ...history, beforeRevision: 2 })));
    assert.deepEqual(older?.items, [snapshot.current]);
    assert.equal(await count(), 3);
    assert.deepEqual(await db.buildReviewNote.findMany(), [original]);
    assert.deepEqual(await state(), before);
    assert.equal(network.mock.callCount(), 0);
  });
});
