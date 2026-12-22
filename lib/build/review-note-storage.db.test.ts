import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient, type BuildReviewNote, type Prisma } from "@prisma/client";
import { locationId, member, origin, reviewFixture } from "./review-authority.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const projectId = "estio-pilot";
const eventId = "93b50206-123d-468e-8cb1-41c563b52183";
const page = { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" };
const bounds = { left: 0, top: 5, right: 999, bottom: 1000 };
const region = { ...page, kind: "region", frame: "library-root-v1", bounds };
const element = { kind: "element", placement: {
  key: "studio.library.add-source-empty", version: 1, routeTemplate: page.routeTemplate,
  viewportClass: "narrow", position: { x: 0.2504, y: 0.7496 },
} };
const original = { eventId, comment: ' \t"Keep: Café, Cafe\u0301 📝"\r\n  ', goal: "\n保留我的笔记\t", selection: element };
const body = JSON.stringify(original);
type Columns = Omit<BuildReviewNote, "recordedAt" | "selectionSource">;
const unique = { code: "P2002" };

test("original Library observations on disposable PostgreSQL", { skip: !bin }, async t => {
  const { db, sql, url, pg, socket, dir, blocked, request, authority, admin, session } = await reviewFixture(t, bin!);
  const { reviewNoteColumns } = await import("./review-note-storage");
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  run(`${member};
    INSERT INTO "User" (id) VALUES ('another'), ('outsider');
    INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','another','OWNER');
    CREATE ROLE note_writer LOGIN;
    GRANT SELECT, INSERT ("projectId","eventId","reviewerId","editionKey",origin,environment,
      "releaseRevision","buildId","sourceFingerprint","captureBinding","requestFingerprint",
      comment,goal,"routeTemplate","viewportClass",kind,"placementKey","placementVersion",
      "pointX","pointY",frame,"regionLeft","regionTop","regionRight","regionBottom")
      ON "BuildReviewNote" TO note_writer;
    CREATE ROLE mutation_test LOGIN;
    GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON "BuildReviewNote" TO mutation_test;
    GRANT TRUNCATE ON "BuildReviewNoteAssociation" TO mutation_test;
    GRANT TRUNCATE ON "BuildRoutingInbox", "BuildRoutingAttempt", "BuildRoutingReceipt", "BuildRoutingDispatch", "BuildReviewGuidanceConsent", "BuildReviewGuidanceReview", "BuildRoutingAudit", "BuildReviewPinCorrection" TO mutation_test`);
  const client = (role: string, database = "postgres") => {
    const connection = new PrismaClient({ datasourceUrl: url.replace("fixture@", role + "@").replace("/postgres?", "/" + database + "?") });
    t.after(() => connection.$disconnect());
    return connection;
  };
  const writer = client("note_writer");
  const tabProof = "d".repeat(64);
  const grant = (await authority.issueReviewGrant(request(), tabProof)).take();
  const token = (await authority.exchangeReviewGrant(request(), tabProof, grant)).take();
  const { verifier } = await db.buildReviewTicket.findFirstOrThrow({ where: { kind: "session" } });
  // Synthetic projection only. No release discovery or session-bound write service.
  const release = { revision: "a".repeat(40), buildId: "fixture_A-1", fingerprint: "b".repeat(64),
    at: "2026-12-19T13:00:00.123456+00:00", slot: "blue" } as const;
  const capture = { projectId, reviewerId: admin.internalUserId, editionKey: "estio", origin, environment: "production",
    sessionVerifier: verifier, release } as const;
  const columns = (source = body, context: Parameters<typeof reviewNoteColumns>[1] = capture) => {
    const data = reviewNoteColumns(Buffer.from(source), context);
    assert.ok(data);
    return data;
  };
  const first = columns();
  const create = (data: Columns) => writer.buildReviewNote.create({ data });
  const where = { projectId_eventId: { projectId, eventId } };
  const read = () => writer.buildReviewNote.findUniqueOrThrow({ where });

  await t.test("exact bytes survive normalization as a fingerprint only", () => {
    assert.equal(first.requestFingerprint, createHash("sha256").update(body).digest("hex"));
    for (const variant of [body + "\n", body.replace("0.2504", "0.2501"), body.replace("é", "\\u00e9")]) {
      const row = columns(variant);
      assert.notEqual(row.requestFingerprint, first.requestFingerprint);
      assert.deepEqual({ ...row, requestFingerprint: first.requestFingerprint }, first);
    }
    for (const invalid of [Buffer.from(body.slice(0, -1) + ',"comment":"duplicate"}'),
      Buffer.from(body.replace('"x":', '"\\u0078":0,"x":')), Buffer.from(body.replace('"x":', '"dom":"value","x":')),
      Buffer.concat([Buffer.from(body), Buffer.from([255])]), Buffer.from(body.padEnd(65537))]) {
      assert.equal(reviewNoteColumns(invalid, capture), undefined);
    }
    for (const invalid of [{ at: "unknown" }, { buildId: "" }, { revision: "latest" }, { fingerprint: "" }]) {
      assert.equal(reviewNoteColumns(Buffer.from(body), { ...capture, release: { ...release, ...invalid } }), undefined);
    }
    assert.equal(reviewNoteColumns(Buffer.from(body), { ...capture, sessionVerifier: "" }), undefined);
    for (const value of [verifier, token, grant, tabProof, locationId, session.sessionId, admin.clerkUserId, body]) {
      assert.ok(!JSON.stringify(first).includes(value));
    }
  });

  await t.test("failed insert transaction frees the ID and all authority locks", async () => {
    await assert.rejects(writer.$transaction(async tx => {
      await tx.buildReviewNote.create({ data: first });
      await assert.rejects(db.$queryRaw`SELECT id FROM "BuildProject" WHERE id = ${projectId} FOR UPDATE NOWAIT`, /55P03/);
      await assert.rejects(db.$queryRaw`SELECT role FROM "BuildProjectMember" WHERE "userId" = ${first.reviewerId} FOR UPDATE NOWAIT`, /55P03/);
      throw new Error("rollback note");
    }), /rollback note/);
    assert.equal(await db.buildReviewNote.count(), 0);
  });

  await t.test("simultaneous inserts compete for one project event and one immutable timestamp", async () => {
    let winner: BuildReviewNote | undefined;
    await assert.rejects(blocked(async tx => {
      winner = await tx.buildReviewNote.create({ data: first });
    }, () => create(columns()), async () => {
      // The fixture observed the second insert waiting on this transaction.
      assert.equal(await db.buildReviewNote.count(), 0);
    }), unique);
    const saved = await read();
    assert.deepEqual(saved, winner);
    assert.deepEqual(saved, { ...first, selectionSource: null, recordedAt: saved.recordedAt });
    assert.equal(saved.comment, original.comment);
    assert.equal(saved.goal, original.goal);
    assert.deepEqual([saved.placementKey, saved.placementVersion, saved.pointX, saved.pointY],
      [element.placement.key, 1, 250, 750]);
    assert.ok(Number.isFinite(saved.recordedAt.getTime()));
    await assert.rejects(create(columns()), unique);
    assert.deepEqual(await read(), saved);
    assert.equal(await writer.buildReviewNote.count(), 1);
  });

  await t.test("same event cannot replace text, goal, target, actor, session, edition or publication", async () => {
    const saved = await read();
    const changes = [
      columns(body.replace("0.2504", "0.2501")), columns(body + " "),
      ...[{ comment: "other" }, { goal: undefined }, { selection: page }].map(diff => columns(JSON.stringify({ ...original, ...diff }))),
      columns(body, { ...capture, reviewerId: "another" }),
      columns(body, { ...capture, sessionVerifier: "c".repeat(64) }),
      columns(body, { ...capture, editionKey: "substo", origin: "https://substo.com" }),
      ...[{ revision: "e".repeat(40) }, { fingerprint: "f".repeat(64) }, { buildId: "rebuilt" },
        { at: "2026-12-19T13:00:00.123457+00:00" }, { slot: "green" as const }]
        .map(diff => columns(body, { ...capture, release: { ...release, ...diff } })),
    ];
    for (const change of changes) {
      assert.ok(change.requestFingerprint !== saved.requestFingerprint || change.captureBinding !== saved.captureBinding);
      await assert.rejects(create(change), unique);
    }
    assert.deepEqual(await read(), saved);
  });

  const pageNote = columns(JSON.stringify({ eventId: randomUUID(), comment: "😀".repeat(2000), selection: page }));
  const regionNote = columns(JSON.stringify({ eventId: randomUUID(), comment: "Region", goal: "文".repeat(4000), selection: region }));
  await t.test("SQL rejects missing, mixed and invalid fields even without the codec", async () => {
    for (const diff of [
      { kind: "other" }, { kind: "page" }, { kind: "region" }, { frame: region.frame }, { placementKey: null },
      { placementKey: "studio.library.other" }, { placementVersion: 2 }, { placementVersion: null },
      { pointX: null }, { pointY: null }, { pointX: -1 }, { pointY: 1001 }, { viewportClass: "mobile" },
      { routeTemplate: "/studio/library?q=private" }, { comment: "\r\n\u00a0\uFEFF" }, { comment: pageNote.comment + "x" },
      { goal: " " }, { goal: "😀".repeat(2001) }, { editionKey: "both" }, { environment: "test" },
      { eventId: eventId.toUpperCase() }, { eventId: "00000000-0000-0000-0000-000000000000" },
      { releaseRevision: "latest" }, { sourceFingerprint: "" }, { buildId: "../other" },
      { requestFingerprint: "abcd" }, { captureBinding: "" },
    ]) {
      await assert.rejects(create({ ...first, eventId: randomUUID(), ...diff }), /BuildReviewNote_.*(check|target|event)/);
    }
    for (const diff of [{ frame: null }, { frame: "other" }, { regionLeft: -1 }, { regionLeft: null },
      { regionBottom: 1001 }, { regionRight: 0 }, { regionTop: 1000 }, { regionBottom: null }, { pointY: 1 }]) {
      await assert.rejects(create({ ...regionNote, ...diff }), /BuildReviewNote_target/);
    }
    await assert.rejects(create({ ...pageNote, regionLeft: 0 }), /BuildReviewNote_target/);
    await assert.rejects(create({ ...pageNote, origin: "https://substo.com" }), /Invalid review scope/);
    await assert.rejects(create({ ...pageNote, reviewerId: "outsider" }), /Invalid review scope/);
    assert.equal(await db.buildReviewNote.count(), 1);
  });

  await t.test("page, region and three element placements preserve only their own columns", async () => {
    const changed = columns(JSON.stringify({ eventId: pageNote.eventId, comment: "Changed", selection: region }));
    await assert.rejects(blocked(async tx => {
      await tx.buildReviewNote.create({ data: pageNote });
    }, () => create(changed), async () => {}), unique);
    const savedPage = await writer.buildReviewNote.findUniqueOrThrow({
      where: { projectId_eventId: { projectId, eventId: pageNote.eventId } },
    });
    const savedRegion = await create(regionNote);
    assert.equal(savedPage.comment, pageNote.comment);
    assert.equal(savedPage.goal, null);
    assert.equal(savedPage.placementKey, null);
    assert.equal(savedPage.frame, null);
    assert.equal(savedRegion.goal, regionNote.goal);
    assert.equal(savedRegion.frame, region.frame);
    assert.deepEqual([savedRegion.regionLeft, savedRegion.regionTop, savedRegion.regionRight, savedRegion.regionBottom], [0, 5, 999, 1000]);
    for (const key of ["studio.library.search", "studio.library.add-source"]) {
      const data = columns(JSON.stringify({ ...original, eventId: randomUUID(), selection: { kind: "element",
        placement: { ...element.placement, key, position: { x: 0, y: 1 } } } }));
      assert.notEqual(data.captureBinding, first.captureBinding);
      const row = await create(data);
      assert.deepEqual([row.placementKey, row.pointX, row.pointY], [key, 0, 1000]);
    }
  });

  await t.test("only scoped membership, edition and origin permit reuse in a different project", async () => {
    const other = "other-project";
    const data = columns(body, { ...capture, projectId: other });
    const isolated = (act: (tx: Prisma.TransactionClient) => Promise<void>) => db.$transaction(async tx => {
      await tx.$executeRawUnsafe('ALTER TABLE "BuildProject" DROP CONSTRAINT "BuildProject_pilot_only"');
      await tx.buildProject.create({ data: { id: other, name: "Synthetic only" } });
      await act(tx);
      throw new Error("rollback foreign fixture");
    });
    for (const omitted of ["edition", "member", "origin", "none"]) {
      await assert.rejects(isolated(async tx => {
        if (omitted !== "member") await tx.buildProjectMember.create({
          data: { projectId: other, userId: data.reviewerId, role: "REVIEWER" },
        });
        if (omitted !== "edition") await tx.buildEdition.create({ data: { projectId: other, key: "estio" } });
        if (omitted !== "edition" && omitted !== "origin") await tx.buildOrigin.create({
          data: { projectId: other, editionKey: "estio", origin, environment: "production" },
        });
        await tx.buildReviewNote.create({ data });
        assert.equal((await tx.buildReviewNote.findUniqueOrThrow({ where })).captureBinding, first.captureBinding);
        assert.equal((await tx.buildReviewNote.findUniqueOrThrow({
          where: { projectId_eventId: { projectId: other, eventId } },
        })).captureBinding, data.captureBinding);
        assert.notEqual(first.captureBinding, data.captureBinding);
      }), omitted === "none" ? /rollback foreign fixture/ : /Foreign key|Invalid review scope/);
    }
    assert.equal(await db.buildProject.count(), 1);
    await assert.rejects(db.buildProject.create({ data: { id: other, name: "Rejected" } }), /BuildProject_pilot_only/);
  });

  await t.test("revocation wins a blocked insert, removal and expired ticket purge preserve the receipt", async () => {
    const saved = await read();
    const next = columns(JSON.stringify({ ...original, eventId: randomUUID() }));
    await assert.rejects(blocked('SELECT 1 FROM "BuildProjectMember" FOR UPDATE', () => create(next), async tx => {
      await tx.buildProjectMember.updateMany({ where: { userId: first.reviewerId }, data: { revokedAt: new Date() } });
    }), /Invalid review scope/);
    await assert.rejects(create(next), /Invalid review scope/);
    await db.buildProjectMember.deleteMany({ where: { userId: first.reviewerId } });
    await assert.rejects(create(next), /Invalid review scope/);
    await assert.rejects(db.user.delete({ where: { id: first.reviewerId }, select: { id: true } }), /Foreign key/);
    await assert.rejects(db.buildEdition.updateMany({ data: { key: "moved" }, where: { key: "estio" } }), /Foreign key/);
    run(`UPDATE "BuildReviewTicket" SET "issuedAt" = clock_timestamp() - interval '11 minutes'`);
    assert.equal(await db.$executeRaw`DELETE FROM "BuildReviewTicket" WHERE "issuedAt" <= clock_timestamp() - interval '10 minutes'`, 1);
    assert.deepEqual(await read(), saved);
    run(member);
    await assert.rejects(create(first), unique);
    assert.equal(await writer.buildReviewNote.count(), 5);
  });

  await t.test("custom restore retains notes, privileges and mutation fences through ticket purge", async () => {
    const rows = await writer.buildReviewNote.findMany({ orderBy: { eventId: "asc" } });
    await authority.issueReviewGrant(request(), tabProof);
    const dump = dir + "/notes.dump";
    pg("pg_dump", ...socket, "-Fc", "-f", dump, "postgres");
    pg("createdb", ...socket, "restored");
    pg("pg_restore", ...socket, "-e", "-d", "restored", dump);
    for (const name of ["postgres", "restored"]) {
      const fixture = client("fixture", name);
      assert.equal(await fixture.buildReviewTicket.count(), 1);
      await fixture.$executeRawUnsafe('TRUNCATE public."BuildReviewTicket"');
      assert.equal(await fixture.buildReviewTicket.count(), 0);
      const limited = client("note_writer", name);
      const privileged = client("mutation_test", name);
      await assert.rejects(limited.buildReviewNote.create({
        data: { ...first, eventId: randomUUID(), recordedAt: new Date(0) },
      }), /permission denied/);
      await assert.rejects(limited.buildReviewNote.deleteMany(), /permission denied/);
      await assert.rejects(limited.buildProjectMember.findMany(), /permission denied/);
      await assert.rejects(limited.buildReviewTicket.findMany(), /permission denied/);
      await assert.rejects(limited.buildJob.count(), /permission denied/);
      await assert.rejects(limited.buildMemoryEvent.count(), /permission denied/);
      await assert.rejects(privileged.buildReviewNote.updateMany({ data: { comment: "edit" } }), /append only/);
      await assert.rejects(privileged.buildReviewNote.deleteMany(), /append only/);
      // The new referencing table blocks a single-table truncate before the
      // statement trigger. Include the referencing tables to exercise the trigger too.
      await assert.rejects(privileged.$executeRawUnsafe('TRUNCATE "BuildReviewNote"'), /foreign key constraint/);
      await assert.rejects(privileged.$executeRawUnsafe('TRUNCATE "BuildReviewPinCorrection"'), /append only/);
      await assert.rejects(privileged.$executeRawUnsafe('TRUNCATE "BuildReviewNote", "BuildReviewNoteAssociation", "BuildRoutingInbox", "BuildRoutingAttempt", "BuildRoutingReceipt", "BuildRoutingDispatch", "BuildReviewGuidanceConsent", "BuildReviewGuidanceReview", "BuildRoutingAudit", "BuildReviewPinCorrection"'), /append only/);
      await assert.rejects(limited.buildReviewNote.create({ data: first }), unique);
      await assert.rejects(limited.buildReviewNote.create({ data: { ...first, eventId: randomUUID(), reviewerId: "outsider" } }),
        /Invalid review scope/);
      assert.deepEqual(await limited.buildReviewNote.findMany({ orderBy: { eventId: "asc" } }), rows);
      const next = columns(JSON.stringify({ ...original, eventId: randomUUID(), selection: page }));
      await limited.buildReviewNote.create({ data: next });
      assert.equal(await limited.buildReviewNote.count(), 6);
      for (const count of await Promise.all([fixture.buildMemoryEvent.count(), fixture.buildJob.count(),
        fixture.buildTalk.count(), fixture.buildControl.count(), fixture.buildNode.count(), fixture.buildEdge.count()])) {
        assert.equal(count, 0);
      }
    }
  });
});
