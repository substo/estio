import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { featureCommentLimit, featureCommentPageFor, featureCommentsFor, type FeatureCommentsRequest } from "./feature-comments-api";
import type { OwnerMemoryRequest } from "./product-memory-api";
import { origin, reviewFixture } from "./review-authority.test.fixture";
import { recentReviewNotes, reviewNoteDetail } from "./review-history-api";
import { associationCommandFor, associationReceiptFor, associationReviewFor } from "./review-note-association-api";
import { routingStatusFor } from "./routing-owner-status-api";
import { scanSources, sourceFileId } from "./scanner";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const memory = "DEARBUILD_OWNER_MEMORY_ENABLED", key = "DEARBUILD_ASSOCIATION_REVIEW_KEY";
const projectId = "estio-pilot", url = origin + "/api/build/product-memory";
const headers = { "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
  "x-studio-tenant": null };
const errors = { 400: "Invalid product memory request", 403: "Forbidden", 404: "Product memory disabled",
  409: "Product memory conflict" };
const file = "app/(main)/studio/(tenant)/library/page.tsx", pageId = sourceFileId(file);
const release = { revision: "a".repeat(40), buildId: "private_build", fingerprint: "b".repeat(64),
  at: "2026-12-19T13:00:00.123Z", slot: "blue" } as const;
type Target = FeatureCommentsRequest["target"];
const add: Target = { id: "feature-add", revision: 5, app: "estio" };
const search: Target = { id: "feature-search", revision: 3, app: "estio" };
const input = (target: Target) => ({ action: "feature-comments", target }) satisfies OwnerMemoryRequest;

test("find the original Library observations filed under a Product feature", { skip: !bin, timeout: 60000 }, async t => {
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
  const bytes = JSON.stringify(input(add));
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
  const post = (body: OwnerMemoryRequest) => send(make(JSON.stringify(body)));
  const read = async (target: Target) => featureCommentsFor(target).parse(await post(input(target)));
  const empty = async (target: Target) =>
    assert.deepEqual(await read(target), { target, status: "unknown", items: [], partial: false });
  const denied = () => send(make(), 403);
  const conflict = (target: Target) => send(make(JSON.stringify(input(target))), 409);
  const snapshot = () => Promise.all([
    db.buildReviewNote.findMany({ orderBy: { eventId: "asc" } }), db.buildReviewTicket.findMany(),
    db.buildReviewNoteAssociation.findMany({ orderBy: [{ eventId: "asc" }, { revision: "asc" }] }),
    db.buildRoutingInbox.findMany(), db.buildRoutingAttempt.findMany(), db.buildRoutingReceipt.findMany(),
    db.buildTalk.findMany(), db.buildJob.findMany(), db.buildMemoryEvent.findMany(), db.buildControl.findMany(),
    db.buildNode.findMany({ orderBy: { id: "asc" } }), db.buildEdge.findMany({ orderBy: { id: "asc" } }),
    db.buildProjectMember.findMany({ orderBy: { userId: "asc" } }),
  ]);

  await t.test("the private memory gate and strict Estio entry apply before disclosure", async () => {
    await send(make(), 404);
    process.env[memory] = "1";
    await denied();
    run(`INSERT INTO "User" VALUES ('other','estio','PLATFORM_ADMIN','second');
      INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','REVIEWER'), ('estio-pilot','other','OWNER')`);
    await denied();
    run(`UPDATE "BuildProjectMember" SET role='OWNER' WHERE "userId"='private-admin'`);
    for (const name of ["authorization", "origin", "sec-fetch-site", "x-forwarded-host", "x-user-id", "x-feature-id"])
      await send(make(bytes, { [name]: "other" }), 403);
    for (const bad of [make(bytes, {}, "?id=feature-add"), make(bytes.replace('{"id"', '{"id":"other","id"')),
      make(bytes.padEnd(65537)), make(new Uint8Array([0xff])), make(bytes.replace('"estio"', '"substo"')),
      make(JSON.stringify({ ...input(add), authorId: "other" }))]) await send(bad, 400);
    await conflict(add);
  });

  await reconcile(admin.project, scanSources(release.revision, [file], () => "fixture"));
  const page = await db.buildNode.findUniqueOrThrow({ where: { id: pageId } });
  const source = (page.spec as { sourceRevision: string }).sourceRevision;
  const spec = { kind: "feature", coverage: "confirmed", naming: "owner", name: "Import video",
    purpose: "Private purpose", app: "estio", product: "studio", intent: "Keep notes", observed: "fixture",
    journey: "Test", sourceRefs: [], sourceRevision: "unobserved", freshness: "unknown", checks: [],
    productIdentity: { version: 1, primaryArea: "Studio",
      confirmations: [{ actorId: admin.internalUserId, at: release.at, revision: 2, aliases: [], priorKeys: [] }] } };
  for (const { id, revision } of [add, search]) {
    await db.buildNode.create({ data: { id, revision, projectId,
      spec: id === add.id ? spec : { ...spec, app: "both", name: "Search sources" } } });
    await db.buildEdge.create({ data: { projectId, id: "contains-" + id, fromId: pageId, toId: id,
      kind: "contains", evidence: { coverage: "confirmed", source: "Owner described feature",
        revision: [pageId, page.revision, source].join(":") } } });
  }
  const comment = "  Search sources 📝\r\n", goal = "Private goal";
  function note(eventId: string, reviewerId = admin.internalUserId, substo = false) {
    const row = reviewNoteColumns(Buffer.from(JSON.stringify({ eventId, comment, goal,
      selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" } })), {
      projectId, reviewerId, environment: "production", origin: substo ? "https://substo.com" : origin,
      editionKey: substo ? "substo" : "estio", sessionVerifier: "d".repeat(64), release,
    });
    assert.ok(row);
    return row;
  }
  const eventId = randomUUID(), foreign = randomUUID(), substo = randomUUID();
  await db.buildReviewNote.create({ data: { ...note(eventId), recordedAt: new Date(release.at) } });
  await db.buildReviewNote.createMany({ data: [note(foreign, "other"), note(substo, admin.internalUserId, true),
    ...Array.from({ length: 25 }, () => ({ ...note(randomUUID()), recordedAt: new Date("2026-12-19T14:00:00Z") }))] });
  const submit = async (body: object) => {
    const response = await filing(request({ url: origin + "/api/build/review-note-association", headers,
      body: JSON.stringify(body) }));
    assert.equal(response.status, 200);
    return response.json();
  };
  async function change(id: string, target: Target | null, disposition: "idea" | "request" | "undecided") {
    const review = associationReviewFor(id).parse(await submit({ action: "review", eventId: id }));
    assert.ok(review);
    assert.deepEqual(review.choices.candidates.map(c => c.id), [add.id, search.id]);
    const option = review.options.find(o => (o.target?.id ?? null) === (target?.id ?? null));
    assert.ok(option);
    const command = associationCommandFor(review).parse({ ...option, eventId: id, disposition,
      reason: "Private correction", outcome: "Private result" });
    const receipt = associationReceiptFor(command).parse(await submit(command));
    assert.ok(receipt);
    return { command, receipt };
  }

  const original = { eventId, recordedAt: release.at, featureRevision: add.revision, classificationRevision: 1,
    disposition: "idea", relation: "review" };
  const secret = randomBytes(32).toString("hex");
  process.env[key] = secret;
  await empty(add);
  const first = await change(eventId, add, "idea");
  session.userId = "second";
  await empty(add);
  await change(foreign, add, "request");
  assert.deepEqual((await read(add)).items.map(i => i.eventId), [foreign]);
  session.userId = "clerk";
  delete process.env[key];

  await t.test("two choices, one earlier observation, no prose matching or cross-owner leakage", async () => {
    const before = await snapshot();
    const recent = recentReviewNotes.parse(await post({ action: "recent-review-notes" }));
    assert.equal(recent.partial, true);
    assert.equal(recent.items.some(i => i.eventId === eventId), false);
    await empty(search);
    assert.deepEqual(await read(add), { target: add, status: "filed", items: [original], partial: false });
    const detail = reviewNoteDetail.parse(await post({ action: "read-review-note", eventId }));
    assert.equal(detail?.eventId, eventId);
    assert.equal(detail?.recordedAt, original.recordedAt);
    assert.equal(detail?.comment, comment);
    assert.equal(detail?.goal, goal);
    for (const id of [foreign, substo]) assert.equal(await post({ action: "read-review-note", eventId: id }), null);
    await db.$transaction(async tx => {
      await tx.$executeRaw`LOCK TABLE "BuildTalk", "BuildJob", "BuildMemoryEvent", "BuildControl", "BuildEdge",
        "BuildRoutingAttempt", "BuildRoutingInbox", "BuildRoutingReceipt" IN ACCESS EXCLUSIVE MODE`;
      assert.deepEqual((await read(add)).items, [original]);
    });
    assert.deepEqual(await snapshot(), before);
  });

  await t.test("a stale comparison needs review even before the selected feature changes", async () => {
    const where = { id: search.id };
    await db.buildNode.update({ where, data: { revision: search.revision + 1 } });
    const status = routingStatusFor(eventId, 1).parse(await post({ action: "read-review-note-routing", eventId }));
    assert.equal(status?.current?.target?.comparison, "stale");
    assert.deepEqual((await read(add)).items, [original]);
    await db.buildNode.update({ where, data: { revision: search.revision } });
  });

  const renamed = { ...add, revision: 6 };
  await t.test("only the permanent confirmed Studio ID survives rename and loss of its Library link", async () => {
    const where = { id: add.id };
    for (const patch of [{ app: "substo" }, { productIdentity: null },
      { productIdentity: { ...spec.productIdentity, primaryArea: "CRM" } }]) {
      await db.buildNode.update({ where, data: { spec: { ...spec, ...patch } } });
      await conflict(add);
    }
    await db.buildNode.update({ where, data: { revision: renamed.revision, spec: { ...spec, name: "Save media" } } });
    await conflict(add);
    const edge = { id: "contains-" + add.id };
    await db.buildEdge.update({ where: edge, data: { kind: "depends" } });
    assert.deepEqual((await read(renamed)).items, [{ ...original, relation: "historical" }]);
    await db.buildEdge.update({ where: edge, data: { kind: "contains" } });
  });

  process.env[key] = secret;
  await t.test("the latest journal revision wins after correction, removal and late receipt recovery", async () => {
    await change(eventId, search, "request");
    await empty(renamed);
    assert.deepEqual((await read(search)).items, [{ ...original, classificationRevision: 2,
      featureRevision: search.revision, disposition: "request" }]);
    await change(eventId, null, "undecided");
    assert.deepEqual(await submit(first.command), first.receipt);
    await empty(renamed);
    await empty(search);
    assert.equal((await change(eventId, renamed, "undecided")).receipt.revision, 4);
    assert.deepEqual((await read(renamed)).items, [{ ...original, classificationRevision: 4,
      featureRevision: renamed.revision, disposition: "undecided" }]);
  });

  await t.test("damaged copies cannot restore a previous filing or admit an out-of-scope observation", async () => {
    run(`ALTER TABLE "BuildReviewNoteAssociation" RENAME TO originals;
      CREATE TABLE "BuildReviewNoteAssociation" AS TABLE originals`);
    try {
      // A foreign head cannot make a superseded choice the latest authorized row.
      run(`INSERT INTO "BuildReviewNoteAssociation" SELECT * FROM originals WHERE revision=4;
        UPDATE "BuildReviewNoteAssociation" SET revision=5, "expectedRevision"=4, "authorId"='other'
          WHERE ctid=(SELECT ctid FROM "BuildReviewNoteAssociation" WHERE revision=4 LIMIT 1)`);
      await empty(renamed);
      run('DELETE FROM "BuildReviewNoteAssociation" WHERE revision=5');
      await db.$executeRaw`UPDATE "BuildReviewNoteAssociation" SET "eventId"=${substo}, "authorId"='private-admin',
        "featureRevision"=6 WHERE "eventId"=${foreign}`;
      assert.deepEqual((await read(renamed)).items.map(i => i.eventId), [eventId]);
      for (const damage of [
        'UPDATE "BuildReviewNoteAssociation" SET "featureRevision"=1 WHERE revision=4',
        'UPDATE "BuildReviewNoteAssociation" SET "featureRevision"=7 WHERE revision=4',
        'UPDATE "BuildReviewNoteAssociation" SET "featureRevision"=6, "pageId"=\'wrong\' WHERE revision=4',
        'INSERT INTO "BuildReviewNoteAssociation" SELECT * FROM originals WHERE revision=4',
        'DELETE FROM "BuildReviewNoteAssociation" WHERE revision=3 OR (revision=4 AND "pageId"=\'wrong\')',
      ]) {
        run(damage);
        assert.deepEqual(await read(renamed), { target: renamed, status: "unknown", items: [], partial: true });
      }
    } finally {
      run('DROP TABLE "BuildReviewNoteAssociation"; ALTER TABLE originals RENAME TO "BuildReviewNoteAssociation"');
    }
  });

  await t.test("the exact limit and overflow use original time, then descending event ID", async () => {
    const ids = Array.from({ length: featureCommentLimit }, () => randomUUID()).sort().reverse();
    const recordedAt = "2026-12-20T01:02:03.456Z";
    await db.buildReviewNote.createMany({ data: ids.map(id => ({ ...note(id), recordedAt: new Date(recordedAt) })) });
    for (const id of ids.slice(1)) await change(id, renamed, "idea");
    const full = await read(renamed);
    assert.deepEqual(full.items.map(i => i.eventId), [...ids.slice(1), eventId]);
    assert.equal(full.partial, false);
    await change(ids[0], renamed, "idea");
    const before = await snapshot();
    const overflow = await read(renamed);
    assert.equal(overflow.partial, true);
    assert.deepEqual(overflow.items.map(i => i.eventId), ids);
    assert.deepEqual(await read(renamed), overflow);
    assert.deepEqual(await snapshot(), before);
    await change(ids[0], search, "request");
    assert.deepEqual(await read(renamed), full);
    await change(ids[0], null, "undecided");
    await empty(search);
    assert.deepEqual(await read(renamed), full);
  });

  await t.test("page through ties, recheck the selected window and keep the original authority", async () => {
    const ids = Array.from({ length: 45 }, () => randomUUID()).sort().reverse();
    const recordedAt = "2026-12-20T01:02:03.456Z";
    await db.buildReviewNote.createMany({ data: ids.map(id => ({ ...note(id), recordedAt: new Date(recordedAt) })) });
    for (const id of ids) await change(id, search, "idea");
    delete process.env[key];
    const command = (after: string | null, target = search) => ({ ...input(target), after });
    const load = async (after: string | null) =>
      featureCommentPageFor(search, after).parse(await post(command(after)));
    const expect = (body: object, status: keyof typeof errors) => send(make(JSON.stringify(body)), status);
    const before = await snapshot();
    const first = await load(null);
    const second = await load(first.next);
    const last = await load(second.next);
    assert.ok(first.next && second.next);
    assert.equal(last.next, null);
    assert.deepEqual([first, second, last].map(p => [p.items.length, p.incomplete]), [[20, false], [20, false], [5, false]]);
    assert.deepEqual([first, second, last].flatMap(p => p.items.map(i => i.eventId)), ids);
    assert.deepEqual((await read(search)).items, first.items);
    const ideas = (after: string | null) => ({ action: "feature-ideas", target: search, after } as const);
    const readIdeas = async (after: string | null) =>
      featureCommentPageFor(search, after, undefined, true).parse(await post(ideas(after)));
    const ideaPage = await readIdeas(null);
    assert.ok(ideaPage.next);
    assert.deepEqual(ideaPage.items, first.items);
    assert.deepEqual((await readIdeas(ideaPage.next)).items, second.items);
    await expect({ action: "feature-ideas", target: search }, 400);
    await expect({ ...ideas(null), target: { ...search, app: "substo" } }, 400);
    await expect(ideas(first.next), 409);
    await expect(command(ideaPage.next), 409);
    const selected = second.items[8];
    const check = featureCommentPageFor(search, first.next, selected);
    check.parse(await post(command(first.next)));
    const detail = reviewNoteDetail.parse(await post({ action: "read-review-note", eventId: selected.eventId }));
    assert.equal(detail?.recordedAt, recordedAt);
    assert.equal(detail?.comment, comment);
    assert.deepEqual(await snapshot(), before);

    const after = first.next;
    for (const patch of [{ offset: 20 }, { limit: 500 }, { projectId }, { reviewerId: admin.internalUserId },
      { after: selected }, { after: after + "A" }, { after: 12 }, { target: { ...search, app: "substo" } }])
      await expect({ ...command(after), ...patch }, 400);
    await expect(command((after[0] === "A" ? "B" : "A") + after.slice(1)), 409);
    await expect(command(after, renamed), 409);
    const where = { id: search.id };
    const shared = await db.buildNode.findUniqueOrThrow({ where });
    await db.buildNode.update({ where, data: { revision: search.revision + 1 } });
    await expect(command(after), 409);
    await expect(command(after, { ...search, revision: search.revision + 1 }), 409);
    for (const patch of [{ app: "substo" }, { productIdentity: null }]) {
      await db.buildNode.update({ where, data: { revision: search.revision, spec: { ...spec, ...patch } } });
      await expect(command(after), 409);
    }
    await db.buildNode.update({ where, data: { spec: shared.spec! } });
    session.userId = "second";
    await expect(command(after), 409);
    session.userId = "clerk";
    const saved = session.sessionId;
    session.sessionId = "replacement";
    await expect(command(after), 409);
    session.sessionId = saved;
    await blocked('LOCK TABLE "BuildReviewNoteAssociation" IN ACCESS EXCLUSIVE MODE',
      () => expect(command(after), 403), async tx => {
        await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='private-admin'`;
      });
    await expect(command(after), 403);
    await expect(ideas(null), 403);
    run(`UPDATE "BuildProjectMember" SET "revokedAt"=NULL WHERE "userId"='private-admin'`);

    // Withhold a whole middle window including its boundary. Its opaque
    // continuation still reaches the final five. Damage there has no overflow.
    run(`ALTER TABLE "BuildReviewNoteAssociation" RENAME TO originals;
      CREATE TABLE "BuildReviewNoteAssociation" AS TABLE originals`);
    try {
      await db.$executeRaw`UPDATE "BuildReviewNoteAssociation" SET "pageId"='wrong'
        WHERE "eventId" = ANY(${ids.slice(20, 40)}::text[])`;
      const damaged = await load(after);
      assert.ok(damaged.next && damaged.incomplete);
      assert.equal(damaged.status, "unknown");
      assert.deepEqual(damaged.items, []);
      assert.ok(!check.safeParse(damaged).success);
      assert.deepEqual((await load(damaged.next)).items, last.items);
      await db.$executeRaw`UPDATE "BuildReviewNoteAssociation" SET disposition='broken' WHERE "eventId"=${ids[40]}`;
      await db.$executeRaw`UPDATE "BuildReviewNoteAssociation" SET "featureId"=${renamed.id} WHERE "eventId"=${ids[41]}`;
      await db.$executeRaw`INSERT INTO "BuildReviewNoteAssociation" SELECT * FROM originals WHERE "eventId"=${ids[41]}`;
      const tail = await load(damaged.next);
      assert.ok(tail.incomplete);
      assert.equal(tail.next, null);
      assert.deepEqual(tail.items, last.items.slice(2));
    } finally {
      run('DROP TABLE "BuildReviewNoteAssociation"; ALTER TABLE originals RENAME TO "BuildReviewNoteAssociation"');
    }

    process.env[key] = secret;
    const newer = randomUUID();
    await db.buildReviewNote.create({ data: { ...note(newer), recordedAt: new Date("2026-12-20T01:02:03.457Z") } });
    await change(newer, search, "request");
    assert.equal((await load(null)).items[0].eventId, newer);
    assert.deepEqual((await readIdeas(null)).items, first.items);
    await change(ids[19], null, "undecided");
    assert.deepEqual(check.parse(await post(command(after))).items, second.items);
    await change(ids[23], renamed, "request");
    const shifted = check.parse(await post(command(after)));
    assert.deepEqual(shifted.items.map(i => i.eventId), ids.slice(20, 41).filter(id => id !== ids[23]));
    await change(selected.eventId, renamed, "request");
    const moved = await load(after);
    assert.ok(!moved.items.some(i => i.eventId === selected.eventId));
    assert.ok(!check.safeParse(moved).success);
    await change(selected.eventId, search, "idea");
    const refiled = await load(after);
    assert.ok(!check.safeParse(refiled).success);
    const current = refiled.items.find(i => i.eventId === selected.eventId);
    assert.deepEqual(current, { ...selected, classificationRevision: 3 });
    await change(selected.eventId, null, "undecided");
    assert.ok(!featureCommentPageFor(search, after, current).safeParse(await load(after)).success);
    await change(ids[1], search, "request");
    const remaining = await readIdeas(null);
    assert.ok(remaining.next);
    const rest = await readIdeas(remaining.next);
    assert.ok(rest.next);
    assert.deepEqual([remaining, rest, await readIdeas(rest.next)].flatMap(p => p.items.map(i => i.eventId)),
      ids.filter(id => ![ids[1], ids[19], ids[23], selected.eventId].includes(id)));
  });

  await t.test("a busy writer conflicts and authorization loss during a blocked lookup suppresses all rows", async () => {
    const lock = 'LOCK TABLE "BuildReviewNoteAssociation" IN ACCESS EXCLUSIVE MODE';
    const deny = () => send(make(JSON.stringify(input(renamed))), 403);
    await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(741903211)`;
      await conflict(renamed);
    });
    const saved = session.sessionId;
    await blocked(lock, deny, async tx => {
      const [writer] = await tx.$queryRaw<{ acquired: boolean }[]>`SELECT pg_try_advisory_xact_lock(741903211) AS acquired`;
      assert.equal(writer.acquired, false);
      session.sessionId = "replacement";
    });
    session.sessionId = saved;
    await blocked(lock, deny, async tx => {
      await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='private-admin'`;
    });
    await deny();
    run(`UPDATE "BuildProjectMember" SET "revokedAt"=NULL WHERE "userId"='private-admin'`);
    await blocked(lock, deny, async tx => {
      await tx.$executeRaw`UPDATE "User" SET "platformRole"='STANDARD' WHERE id='private-admin'`;
    });
    run(`UPDATE "User" SET "platformRole"='PLATFORM_ADMIN' WHERE id='private-admin'`);
    assert.equal((await read(renamed)).items.length, featureCommentLimit);
  });
  assert.equal(network.mock.callCount(), 0);
});
