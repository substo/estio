import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import test from "node:test";
import { associationUrl } from "../auth/association-request";
import { origin } from "./review-authority.test.fixture";
import { guidanceReviewFixture } from "./review-guidance.test.fixture";
import { shareSuccess } from "./review-guidance-api";
import { recentReviewNotes, reviewNoteDetail } from "./review-history-api";
import { associationSuccess } from "./review-note-association-api";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const selectionSource = "reviewer-reported";
const page = { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" };
const input = { eventId: randomUUID(), comment: "  Keep Café 📝\r\n", goal: " 保留 ", selection: page };
const bytes = Buffer.from(JSON.stringify(input));

test("reported selection stays with its original and only the owner detail exposes it", { skip: !bin }, async t => {
  const fixture = await guidanceReviewFixture(t, bin!);
  const { db, sql, pg, socket, dir, admin, projectId, release, session, make, blocked, sharing } = fixture;
  const { reportedReviewNoteColumns: reported, reviewNoteColumns: legacy, reviewNoteReceiptWhere } =
    await import("./review-note-storage");
  const { POST } = await import("../../app/api/build/product-memory/route");
  const { libraryNoteAssociation } = await import("./review-note-association");
  const { seal } = await import("./review-guidance-evidence");
  const capture = { projectId, reviewerId: admin.internalUserId, editionKey: "estio", origin,
    environment: "production", sessionVerifier: "e".repeat(64), release } as const;
  const data = reported(bytes, capture)!;
  const old = legacy(bytes, capture)!;
  const legacyBytes = Buffer.from(JSON.stringify({ ...input, eventId: randomUUID() }));
  const earlier = legacy(legacyBytes, capture)!;
  const insert = (row: typeof data) => db.buildReviewNote.create({ data: row });
  const recover = (row: typeof data) => db.buildReviewNote.findUnique({
    where: reviewNoteReceiptWhere(projectId, row), select: { recordedAt: true },
  });
  const detail = { action: "read-review-note", eventId: data.eventId };
  async function memory(body: object, status = 200) {
    const response = await POST(make(body, origin + "/api/build/product-memory"));
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    return response.json();
  }

  await t.test("the projection separates modes and binds the exact request, release and session", () => {
    assert.equal(data.selectionSource, selectionSource);
    assert.ok(!("selectionSource" in old));
    assert.equal(data.requestFingerprint, old.requestFingerprint);
    assert.notEqual(data.captureBinding, old.captureBinding);
    assert.equal(old.captureBinding, createHmac("sha256", Buffer.from(capture.sessionVerifier, "hex"))
      .update(JSON.stringify(["dearbuild.review-note.v1", projectId, input.eventId, admin.internalUserId, "estio",
        origin, "production", page.routeTemplate, release.revision, release.buildId, release.fingerprint, release.at, release.slot]))
      .digest("hex"));
    for (const body of [{ ...input, selectionSource }, { ...input, selection: { ...page, selectionSource } },
      { ...input, captureBinding: data.captureBinding }]) {
      for (const project of [reported, legacy]) assert.equal(project(Buffer.from(JSON.stringify(body)), capture), undefined);
    }
    for (const diff of [{ projectId: "other" }, { editionKey: "substo" as const }, { origin: "https://other.invalid" },
      { release: { ...release, at: "2026-12-19T13:00:00Z" } }]) assert.equal(reported(bytes, { ...capture, ...diff }), undefined);
    for (const selection of [{ ...page, kind: "region", frame: "library-root-v1", bounds: { left: 0, top: 10, right: 550, bottom: 800 } },
      { kind: "element", placement: { routeTemplate: page.routeTemplate, viewportClass: "wide",
        key: "studio.library.add-source", version: 1, position: { x: 0.1, y: 0.5 } } }]) {
      assert.equal(reported(Buffer.from(JSON.stringify({ ...input, selection })), capture)?.selectionSource, selectionSource);
    }
  });

  await t.test("rollback frees the event, competing modes cannot replace it or recover one another", async () => {
    await assert.rejects(db.$transaction(async tx => {
      await tx.buildReviewNote.create({ data });
      throw new Error("late failure");
    }), /late failure/);
    assert.equal(await recover(data), null);
    await assert.rejects(blocked(async tx => { await tx.buildReviewNote.create({ data }); },
      () => insert(old), async () => { assert.equal(await recover(data), null); }), { code: "P2002" });
    const receipt = await recover(reported(bytes, capture)!);
    assert.ok(receipt);
    assert.equal(await recover(old), null);
    assert.equal(await recover({ ...data, selectionSource: undefined }), null);
    const prior = await insert(earlier);
    assert.deepEqual(await recover(earlier), { recordedAt: prior.recordedAt });
    assert.equal(await recover(reported(legacyBytes, capture)!), null);
    assert.equal(await recover({ ...earlier, selectionSource }), null);
    for (const change of [reported(Buffer.from(bytes.toString() + " "), capture)!,
      reported(bytes, { ...capture, sessionVerifier: "f".repeat(64) })!,
      reported(bytes, { ...capture, release: { ...release, at: "2026-12-19T13:00:00.123457+00:00" } })!,
      reported(bytes, { ...capture, release: { ...release, slot: "green" } })!]) {
      assert.notEqual(change.captureBinding, data.captureBinding);
      await assert.rejects(insert(change), { code: "P2002" });
      assert.equal(await recover(change), null);
    }
    assert.equal(await recover({ ...data, comment: "altered" }), null);
    assert.deepEqual(await recover(data), receipt);
    for (const patch of [{ selectionSource: "verified" }, { origin: "https://substo.com", editionKey: "substo" }]) {
      await assert.rejects(db.buildReviewNote.create({ data: { ...data, eventId: randomUUID(), ...patch } }),
        /BuildReviewNote_selection_source/);
    }
    assert.equal(await db.buildReviewNote.count(), 3);
    assert.equal(await db.buildMemoryEvent.count(), 0);
  });

  const receipt = (await recover(data))!;
  const expected = { ...input, selectionSource, recordedAt: receipt.recordedAt.toISOString(), edition: "estio", origin,
    environment: "production", release: { revision: release.revision, buildId: release.buildId } };
  async function history() {
    assert.deepEqual(reviewNoteDetail.parse(await memory(detail)), expected);
    assert.equal(reviewNoteDetail.safeParse({ ...expected, selectionSource: "verified" }).success, false);
    assert.equal(reviewNoteDetail.safeParse({ ...expected, selectionSource: null }).success, false);
    for (const eventId of [earlier.eventId, fixture.eventId]) {
      const note = reviewNoteDetail.parse(await memory({ ...detail, eventId }));
      assert.ok(note && !("selectionSource" in note));
    }
    const list = recentReviewNotes.parse(await memory({ action: "recent-review-notes" }));
    assert.equal(list.items.length, 3);
    assert.ok(list.items.every(item => !("selectionSource" in item)));
    for (const [eventId, value] of [[data.eventId, null], [earlier.eventId, selectionSource]] as const) {
      await assert.rejects(db.buildReviewNote.updateMany({ where: { eventId }, data: { selectionSource: value } }), /append only/);
    }
    await assert.rejects(db.buildReviewNote.deleteMany({ where: { eventId: input.eventId } }), /append only/);
  }
  await t.test("private history rechecks the author after waits and rejects supplied labels", async () => {
    await history();
    await memory({ ...detail, selectionSource }, 400);
    const saved = { ...session };
    Object.assign(session, { userId: "second", sessionId: "other" });
    assert.equal(await memory(detail), null);
    Object.assign(session, saved);
    await blocked('SELECT 1 FROM "BuildProjectMember" FOR UPDATE', () => memory(detail, 403), async tx => {
      await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='private-admin'`;
    });
    await memory(detail, 403);
    await assert.rejects(insert(reported(Buffer.from(JSON.stringify({ ...input, eventId: randomUUID() })), capture)!),
      /Invalid review scope/);
    sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    await history();
  });

  await t.test("filing, comparison, routing and guidance stay private and legacy guidance seals retain their shape", async () => {
    for (const eventId of [fixture.eventId, input.eventId]) {
      const associate = async (command: object) => associationSuccess.parse(
        await libraryNoteAssociation(make({ eventId, ...command }, associationUrl)));
      const review = await associate({ action: "review" });
      assert.ok(review?.status === "review");
      const option = review.options.find(o => o.target?.id === fixture.add);
      assert.ok(option);
      const filed = await associate({ ...option, disposition: "request" });
      assert.ok(filed?.status === "saved");
      const choices = await memory({ action: "suggest-review-note-features", eventId });
      const routing = await memory({ action: "read-review-note-routing", eventId });
      assert.equal(routing.current.target.comparison, "matched");
      const proposal = shareSuccess.parse(await fixture.send({ action: "review", eventId, classificationRevision: filed.revision,
        feedback: fixture.feedback, decision: fixture.decision }));
      assert.ok(proposal?.status === "review");
      const { reviewed, reviewRef } = proposal;
      const submit = { action: "confirm", consent: "share-with-project", reviewed, reviewRef };
      const result = shareSuccess.parse(await fixture.send(submit));
      assert.ok(result?.status === "saved");
      assert.deepEqual(await fixture.send({ action: "recover", reviewed, reviewRef }), result);
      assert.doesNotMatch(JSON.stringify([review, filed, choices, routing, proposal, result]),
        /selectionSource|reviewer-reported|captureBinding|requestFingerprint|reviewerId/);
      const { feedback, draft, ...consent } = await db.buildReviewGuidanceConsent.findFirstOrThrow({
        where: { eventId }, include: { feedback: true, draft: true } });
      const [stored] = await db.$queryRaw<{ comparison: string; seal: string }[]>`
        SELECT comparison, seal FROM guidance_evidence.original WHERE consent=${consent.consentId}::uuid`;
      const scope = { projectId, eventId, authorId: admin.internalUserId, editionKey: "estio" };
      const filings = await db.buildReviewNoteAssociation.findMany({ where: { eventId } });
      const { selectionSource: source, ...prior } = await db.buildReviewNote.findFirstOrThrow({ where: { eventId } });
      assert.equal(source, eventId === input.eventId ? selectionSource : null);
      const signed = eventId === input.eventId ? { ...prior, selectionSource } : prior;
      assert.equal(stored.seal, seal(sharing.originals.active, "original", scope, admin.clerkUserId,
        reviewed, signed, filings, stored.comparison, consent, feedback, draft));
    }
  });

  await t.test("restore preserves both modes, immutable originals and authorized history", async () => {
    const dump = dir + "/selection.dump";
    await sharing.operator.$executeRaw`SELECT review_admission.close_gate()`;
    pg("pg_dump", ...socket, "-Fc", "-f", dump, "postgres");
    await Promise.all([db.$disconnect(), sharing.client.$disconnect(), sharing.operator.$disconnect()]);
    pg("psql", "-X", ...socket, "-d", "template1", "-v", "ON_ERROR_STOP=1",
      "-c", "ALTER DATABASE postgres RENAME TO before_restore");
    pg("createdb", ...socket, "postgres");
    pg("pg_restore", ...socket, "-e", "-d", "postgres", dump);
    await history();
    assert.deepEqual(await recover(data), receipt);
    assert.equal(await recover(old), null);
    for (const count of await Promise.all([db.buildJob.count(), db.buildTalk.count(), db.buildRoutingInbox.count(),
      db.buildReviewGuidanceReview.count(), db.buildReviewTicket.count()])) assert.equal(count, 0);
  });
});
