import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient, type Prisma } from "@prisma/client";
import { origin, reviewFixture } from "./review-authority.test.fixture";
import type { AssociationChange, AssociationReview } from "./review-note-association-storage";
import { scanSources, sourceFileId } from "./scanner";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const projectId = "estio-pilot", eventId = randomUUID();
const file = "app/(main)/studio/(tenant)/library/page.tsx", pageId = sourceFileId(file);
const release = { revision: "a".repeat(40), buildId: "fixture", fingerprint: "b".repeat(64),
  at: "2026-12-19T13:00:00.123456+00:00", slot: "blue" } as const;
const unique = { code: "P2002" };

test("Library owner association storage on private PostgreSQL", { skip: !bin }, async t => {
  const { db, sql, pg, dir, socket, url, admin, blocked, ambient } = await reviewFixture(t, bin!);
  const { associationEvidenceDigest: digest, appendReviewNoteAssociation: append, AssociationConflict,
    latestReviewNoteAssociation: latest, reviewNoteAssociationHistory: history,
    reviewNoteAssociationRetry: retry } = await import("./review-note-association-storage");
  const { reviewNoteColumns } = await import("./review-note-storage");
  const { suggestLibraryNoteFeatures } = await import("./review-note-features");
  const { reconcile } = await import("./store");
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  const authorId = admin.internalUserId;
  const owner = { projectId, eventId, authorId, editionKey: "estio" } as const;
  const capture = { projectId, reviewerId: authorId, editionKey: "estio", origin,
    environment: "production", sessionVerifier: "d".repeat(64), release } as const;
  const body = Buffer.from(JSON.stringify({ eventId, comment: "  Import video  ", goal: "Keep my notes",
    selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" } }));
  const note = reviewNoteColumns(body, capture);
  assert.ok(note);
  run(`INSERT INTO "User" (id) VALUES ('other');
    INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER'), ('estio-pilot','other','OWNER');
    CREATE ROLE association_writer LOGIN;
    GRANT SELECT, INSERT ("projectId","eventId",revision,"expectedRevision","changeId","authorId","editionKey",
      disposition,reason,outcome,"evidenceDigest","inventoryHead","pageId","pageRevision","pageSourceRevision",
      "featureId","featureRevision","edgeId","edgeSource","edgeRevision") ON "BuildReviewNoteAssociation" TO association_writer;
    GRANT UPDATE, DELETE, TRUNCATE ON "BuildReviewNoteAssociation" TO association_writer;
    GRANT TRUNCATE ON "BuildRoutingAttempt", "BuildRoutingReceipt", "BuildRoutingDispatch", "BuildReviewGuidanceConsent", "BuildReviewGuidanceReview", "BuildRoutingAudit" TO association_writer`);
  const original = await db.buildReviewNote.create({ data: note });
  const client = (name = "postgres") => {
    const connection = new PrismaClient({ datasourceUrl: url.replace("fixture@", "association_writer@")
      .replace("/postgres?", "/" + name + "?") });
    t.after(() => connection.$disconnect());
    return connection;
  };
  const writer = client();
  await reconcile(admin.project, scanSources(release.revision, [file], () => "fixture"));
  const page = await db.buildNode.findUniqueOrThrow({ where: { id: pageId } });
  const pageSourceRevision = (page.spec as { sourceRevision: string }).sourceRevision;
  const features = ["Import video", "Search saved sources"].map((name, i) => ({
    projectId, id: "feature-" + i, revision: i + 2, spec: {
      kind: "feature", coverage: "confirmed", naming: "owner", name, purpose: name, app: i ? "both" : "estio",
      product: "studio", intent: name, observed: "fixture", journey: name, sourceRefs: [], sourceRevision: "unobserved",
      freshness: "unknown", checks: [], productIdentity: { version: 1, primaryArea: "Studio",
        confirmations: [{ actorId: authorId, at: "2026-12-19T13:00:00.000Z", revision: 1, aliases: [], priorKeys: [] }] },
    },
  }));
  const links = features.map(({ id }) => ({
    id: "contains-" + id, fromId: pageId, toId: id, kind: "contains" as const,
    evidence: { coverage: "confirmed" as const, source: "Owner described feature",
      revision: [pageId, page.revision, pageSourceRevision].join(":") },
  }));
  await db.buildNode.createMany({ data: features });
  await db.buildEdge.createMany({ data: links.map(link => ({ ...link, projectId })) });
  const headers = ambient();
  headers.set("x-forwarded-host", "estio.co");
  headers.set("x-forwarded-proto", "https");
  headers.set("sec-fetch-site", "same-origin");
  const match = await suggestLibraryNoteFeatures(eventId);
  assert.equal(match?.candidates.length, 2);
  assert.ok(match && !match.partial);
  const review: AssociationReview = { choices: { eventId, ...match }, inventoryHead: release.revision,
    pageId, pageRevision: page.revision, pageSourceRevision, links };
  const [add, search] = features.map(({ id, revision }) => ({ id, revision }));
  const first: AssociationChange = { changeId: randomUUID(), expectedRevision: 0, target: add, disposition: "idea",
    reason: " \tCafe\u0301 📝\r\n ", outcome: "Keep notes", evidenceDigest: digest(owner, review) };
  const next: AssociationChange = { ...first, changeId: randomUUID(), expectedRevision: 1, target: search,
    disposition: "request", outcome: "Find previous notes" };
  const remove: AssociationChange = { changeId: randomUUID(), expectedRevision: 2, target: null,
    disposition: "undecided", evidenceDigest: first.evidenceDigest };
  const save = (command: AssociationChange, fresh = review) => writer.$transaction(tx => append(tx, owner, command, fresh));
  const otherState = async () => Promise.all([db.buildReviewNote.findMany(), db.buildMemoryEvent.findMany(),
    db.buildTalk.findMany(), db.buildJob.findMany(), db.buildControl.findMany(), db.buildReviewTicket.findMany(),
    db.buildNode.findMany({ orderBy: { id: "asc" } }), db.buildEdge.findMany({ orderBy: { id: "asc" } })]);
  const initial = await otherState();

  await t.test("unfiled by default, strict scope, explicit disposition and complete directed evidence", async () => {
    assert.equal(await latest(writer, owner), null);
    assert.deepEqual(await history(writer, owner), []);
    assert.equal(await retry(writer, owner, first), null);
    for (const patch of [{ changeId: "invalid" }, { expectedRevision: -1 }, { expectedRevision: 2147483647 },
      { target: { ...add, revision: 1 } }, { target: { ...add, id: "other" } }, { target: undefined },
      { disposition: "done" }, { outcome: " " }, { reason: "\uD800" }, { reason: "😀".repeat(2001) }, { job: "start" }]) {
      await assert.rejects(save({ ...first, ...patch } as AssociationChange));
    }
    for (const mutate of [
      (r: AssociationReview) => { r.choices.eventId = randomUUID(); },
      (r: AssociationReview) => { r.choices.partial = true; r.choices.reason = "incomplete-links"; },
      (r: AssociationReview) => { r.links.reverse(); },
      (r: AssociationReview) => { r.links[0].fromId = add.id; },
      (r: AssociationReview) => { r.links[0].id = r.links[1].id; },
      (r: AssociationReview) => { r.links.pop(); },
    ]) {
      const bad = structuredClone(review);
      mutate(bad);
      assert.throws(() => digest(owner, bad), AssociationConflict);
    }
    for (const mutate of [
      (r: AssociationReview) => { r.links[1].evidence.revision += " "; },
      (r: AssociationReview) => { r.links[0].id += "-replacement"; },
      (r: AssociationReview) => { r.choices.candidates[1].purpose += " changed"; },
      (r: AssociationReview) => { r.inventoryHead = "f".repeat(40); },
      (r: AssociationReview) => { r.pageRevision++; },
    ]) {
      const changed = structuredClone(review);
      mutate(changed);
      assert.notEqual(digest(owner, changed), first.evidenceDigest);
      await assert.rejects(save(first, changed), AssociationConflict);
    }
    assert.equal(await latest(writer, owner), null);
  });

  await t.test("aborted writes release the position and retry ID", async () => {
    await assert.rejects(writer.$transaction(async tx => {
      await append(tx, owner, first, review);
      await assert.rejects(db.$queryRaw`SELECT id FROM "BuildProject" FOR UPDATE NOWAIT`, /55P03/);
      await assert.rejects(db.$queryRaw`SELECT id FROM "BuildEdge" WHERE id = ${links[0].id} FOR UPDATE NOWAIT`, /55P03/);
      throw new Error("rollback association");
    }), /rollback association/);
    assert.equal(await retry(writer, owner, first), null);
  });

  await t.test("membership revocation and target revision changes during lock waits veto insertion", async () => {
    await assert.rejects(blocked('SELECT 1 FROM "BuildProjectMember" FOR UPDATE', () => save(first), async tx => {
      await tx.buildProjectMember.updateMany({ where: { userId: authorId }, data: { revokedAt: new Date() } });
    }), /Invalid association scope/);
    await db.buildProjectMember.updateMany({ where: { userId: authorId }, data: { revokedAt: null, role: "REVIEWER" } });
    await assert.rejects(save(first), /Invalid association scope/);
    await db.buildProjectMember.updateMany({ where: { userId: authorId }, data: { role: "OWNER" } });
    await assert.rejects(blocked('SELECT 1 FROM "BuildNode" FOR UPDATE', () => save(first), async tx => {
      await tx.buildNode.update({ where: { id: add.id }, data: { revision: { increment: 1 } } });
    }), /Invalid association target/);
    await db.buildNode.update({ where: { id: add.id }, data: { revision: add.revision, updatedAt: initial[6].find(n => n.id === add.id)!.updatedAt } });
    assert.equal(await latest(writer, owner), null);
  });

  await t.test("simultaneous exact retry has one winner and one durable receipt", async () => {
    await assert.rejects(blocked(async tx => { await append(tx, owner, first, review); }, () => save(first),
      async () => { assert.equal(await latest(writer, owner), null); }), unique);
    const saved = await latest(writer, owner);
    assert.ok(saved);
    assert.deepEqual(await retry(writer, owner, first), saved);
    assert.equal(saved.reason, first.reason);
    assert.equal(saved.revision, 1);
    assert.equal(saved.featureRevision, add.revision);
    assert.equal(saved.edgeId, links[0].id);
    assert.equal(saved.edgeRevision, links[0].evidence.revision);
    assert.ok(Number.isFinite(saved.recordedAt.getTime()));
    for (const patch of [{ expectedRevision: 1 }, { disposition: "request" as const }, { target: search },
      { reason: first.reason!.trim() }, { outcome: undefined }, { evidenceDigest: "library-v1:" + "0".repeat(64) }]) {
      await assert.rejects(retry(writer, owner, { ...first, ...patch }), AssociationConflict);
    }
    for (const wrong of [{ ...owner, authorId: "other" }, { ...owner, eventId: randomUUID() }]) {
      await assert.rejects(retry(writer, wrong, first), AssociationConflict);
      assert.equal(await latest(writer, wrong), null);
    }
    await assert.rejects(save({ ...next, changeId: first.changeId }), unique);
  });

  const confirmed = await latest(writer, owner);
  assert.ok(confirmed);
  const { recordedAt, ...stored } = confirmed;
  const raw = { ...stored, changeId: randomUUID(), expectedRevision: 1, revision: 2 };
  await t.test("SQL rejects gaps, mismatched notes, malformed targets and invalid evidence without TypeScript", async () => {
    for (const patch of [
      { revision: 4, expectedRevision: 3 }, { expectedRevision: 0 }, { authorId: "other" }, { eventId: randomUUID() },
      { editionKey: "substo" }, { featureRevision: null }, { featureId: null }, { featureId: pageId },
      { featureId: "missing" }, { featureRevision: add.revision + 1 }, { pageRevision: page.revision + 1 },
      { edgeId: links[1].id }, { edgeSource: "Another source" }, { edgeRevision: null }, { edgeRevision: "wrong" },
      { disposition: "accepted" }, { evidenceDigest: "unknown" }, { changeId: "123" }, { reason: " " },
      { outcome: "😀".repeat(2001) }, { inventoryHead: "latest" },
    ]) {
      await assert.rejects(writer.buildReviewNoteAssociation.create({ data: { ...raw, ...patch } }),
        /Invalid association|Missing association predecessor|BuildReviewNoteAssociation_.*(check|target)/);
    }
    await assert.rejects(writer.buildReviewNoteAssociation.create({ data: { ...raw, recordedAt } }), /permission denied/);
    await assert.rejects(writer.buildJob.count(), /permission denied/);
    await assert.rejects(db.buildNode.delete({ where: { id: add.id } }), /Foreign key/);
    assert.deepEqual(await latest(writer, owner), confirmed);
  });

  await t.test("a second project cannot borrow a note, feature, predecessor or receipt", async () => {
    const foreign = { ...owner, projectId: "foreign" };
    const isolated = (act: (tx: Prisma.TransactionClient) => Promise<void>, withNote = true) => db.$transaction(async tx => {
      await tx.$executeRawUnsafe('ALTER TABLE "BuildProject" DROP CONSTRAINT "BuildProject_pilot_only"');
      const projectId = foreign.projectId;
      await tx.buildProject.create({ data: { id: projectId, name: "Synthetic only" } });
      await tx.buildProjectMember.create({ data: { projectId, userId: authorId, role: "OWNER" } });
      await tx.buildEdition.create({ data: { projectId, key: "estio" } });
      await tx.buildOrigin.create({ data: { projectId, editionKey: "estio", origin, environment: "production" } });
      if (withNote) await tx.buildReviewNote.create({ data: reviewNoteColumns(body, { ...capture, projectId })! });
      assert.equal(await latest(tx, foreign), null);
      assert.equal(await retry(tx, foreign, first), null);
      await act(tx);
      throw new Error("rollback foreign fixture");
    });
    const empty: AssociationReview = { ...review, links: [],
      choices: { eventId, status: "review", reason: "no-feature", partial: false, candidates: [] } };
    const unfiled = { ...first, target: null, evidenceDigest: digest(foreign, empty) };
    const write = async (tx: Prisma.TransactionClient) => { await append(tx, foreign, unfiled, empty); };
    await assert.rejects(isolated(write, false), /Invalid association scope/);
    await assert.rejects(isolated(async tx => {
      await append(tx, foreign, { ...first, evidenceDigest: digest(foreign, review) }, review);
    }), /Invalid association target/);
    await assert.rejects(isolated(async tx => {
      await append(tx, foreign, { ...unfiled, expectedRevision: 1 }, empty);
    }), /Missing association predecessor/);
    await assert.rejects(isolated(async tx => {
      await write(tx);
      assert.equal((await retry(tx, foreign, unfiled))?.featureId, null);
      assert.deepEqual(await retry(tx, owner, first), confirmed);
    }), /rollback foreign fixture/);
    assert.equal(await db.buildProject.count(), 1);
    await assert.rejects(db.buildProject.create({ data: { id: "foreign", name: "Denied" } }), /BuildProject_pilot_only/);
  });

  await t.test("simultaneous corrections cannot branch history, removal never restores a former feature", async () => {
    const competing = { ...next, changeId: randomUUID(), target: null };
    await assert.rejects(blocked(async tx => { await append(tx, owner, next, review); }, () => save(competing),
      async () => { assert.deepEqual(await latest(writer, owner), confirmed); }), unique);
    assert.equal(await retry(writer, owner, competing), null);
    const correction = await retry(writer, owner, next);
    assert.ok(correction);
    assert.equal(correction.featureId, search.id);
    assert.equal(correction.disposition, "request");
    assert.equal(correction.outcome, next.outcome);
    const removed = await save(remove);
    assert.equal(removed.featureId, null);
    assert.equal(removed.edgeId, null);
    assert.equal(removed.revision, 3);
    assert.equal(removed.disposition, "undecided");
    assert.deepEqual(await latest(writer, owner), removed);
    assert.deepEqual(await retry(writer, owner, first), confirmed);
    assert.deepEqual(await history(writer, owner), [removed, correction, confirmed]);
    assert.deepEqual(await history(writer, owner, 3), [correction, confirmed]);
    assert.deepEqual(await otherState(), initial);
  });

  await t.test("indexed head, paginated history, exact retry and historical feature reads", async () => {
    // A three-row fixture can use any index for the project prefix. Give the
    // planner a selective retry and feature lookup, with ordinary scan settings.
    await assert.rejects(db.$transaction(async tx => {
      await tx.$executeRaw`INSERT INTO "BuildReviewNoteAssociation"
        ("projectId","eventId",revision,"expectedRevision","changeId","authorId","editionKey",disposition,
          "evidenceDigest","inventoryHead","pageId","pageRevision","pageSourceRevision")
        SELECT "projectId","eventId",i,i-1,gen_random_uuid()::text,"authorId","editionKey",disposition,
          "evidenceDigest","inventoryHead","pageId","pageRevision","pageSourceRevision"
        FROM "BuildReviewNoteAssociation" CROSS JOIN generate_series(4,1003) i
        WHERE "projectId" = ${projectId} AND "eventId" = ${eventId} AND revision = 3 ORDER BY i`;
      await tx.$executeRawUnsafe('ANALYZE "BuildReviewNoteAssociation"');
      const plan = async (tail: string) => {
        const rows = await tx.$queryRawUnsafe<{ "QUERY PLAN": string }[]>(
          `EXPLAIN (COSTS OFF) SELECT * FROM "BuildReviewNoteAssociation" WHERE "projectId" = 'estio-pilot' AND ${tail}`);
        return rows.map(row => row["QUERY PLAN"]).join("\n");
      };
      for (const tail of ["ORDER BY revision DESC LIMIT 1", "AND revision < 984 ORDER BY revision DESC LIMIT 20"]) {
        const result = await plan(`"eventId" = '${eventId}' AND "authorId" = '${authorId}' AND "editionKey" = 'estio' ${tail}`);
        assert.match(result, /Index Scan Backward using "BuildReviewNoteAssociation_pkey"/);
        assert.doesNotMatch(result, /Sort/);
      }
      assert.match(await plan(`"changeId" = '${first.changeId}'`), /BuildReviewNoteAssociation_projectId_changeId_key/);
      assert.match(await plan(`"featureId" = '${add.id}'`), /BuildReviewNoteAssociation_projectId_featureId_idx/);
      const slice = await history(tx, owner);
      assert.equal(slice.length, 20);
      assert.equal(slice[0].revision, 1003);
      assert.equal((await history(tx, owner, slice[19].revision))[0].revision, 983);
      throw new Error("rollback index fixture");
    }), /rollback index fixture/);
    assert.equal((await latest(writer, owner))?.revision, 3);
  });

  await t.test("historical receipts survive rename, edge removal, role loss and a custom dump restore", async () => {
    const rows = await history(writer, owner);
    await db.buildEdge.delete({ where: { id: links[0].id } });
    await assert.rejects(db.buildNode.delete({ where: { id: add.id } }), /Foreign key/);
    await db.buildNode.update({ where: { id: add.id }, data: { revision: { increment: 1 },
      spec: { ...features[0].spec, name: "Import from URL" } } });
    await assert.rejects(save({ ...first, expectedRevision: 3, changeId: randomUUID() }), /Invalid association target/);
    await db.buildProjectMember.deleteMany({ where: { userId: authorId } });
    assert.deepEqual(await history(writer, owner), rows);
    run(`INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER');
      INSERT INTO "BuildReviewTicket" VALUES ('estio-pilot',repeat('1',64),'session',now())`);
    const dump = dir + "/association.dump";
    pg("pg_dump", ...socket, "-Fc", "-f", dump, "postgres");
    pg("createdb", ...socket, "restored");
    pg("pg_restore", ...socket, "-e", "-d", "restored", dump);
    for (const name of ["postgres", "restored"]) {
      const fixture = new PrismaClient({ datasourceUrl: url.replace("/postgres?", "/" + name + "?") });
      t.after(() => fixture.$disconnect());
      assert.equal((await fixture.buildReviewTicket.deleteMany()).count, 1);
      assert.equal(await fixture.buildReviewTicket.count(), 0);
      assert.deepEqual(await fixture.buildReviewNote.findMany(), [original]);
      const limited = client(name);
      assert.deepEqual(await history(limited, owner), rows);
      assert.deepEqual(await retry(limited, owner, first), confirmed);
      await assert.rejects(limited.buildReviewNoteAssociation.updateMany({ data: { disposition: "idea" } }), /append only/);
      await assert.rejects(limited.buildReviewNoteAssociation.deleteMany(), /append only/);
      await assert.rejects(limited.$executeRawUnsafe('TRUNCATE "BuildRoutingAudit"'), /append only/);
      await assert.rejects(limited.$executeRawUnsafe('TRUNCATE "BuildReviewNoteAssociation", "BuildRoutingAttempt", "BuildRoutingReceipt", "BuildRoutingDispatch", "BuildReviewGuidanceConsent", "BuildReviewGuidanceReview", "BuildRoutingAudit"'), /append only/);
      await assert.rejects(limited.buildReviewNoteAssociation.create({ data: { ...raw, revision: 5, expectedRevision: 4 } }),
        /Missing association predecessor/);
      const refreshed: AssociationReview = { ...review, links: [links[1]], choices: {
        ...review.choices, candidates: [review.choices.candidates[1]],
      } };
      const refile = { ...next, changeId: randomUUID(), expectedRevision: 3, evidenceDigest: digest(owner, refreshed) };
      const fourth = await limited.$transaction(tx => append(tx, owner, refile, refreshed));
      assert.equal(fourth.revision, 4);
      assert.deepEqual(await history(limited, owner), [fourth, ...rows]);
      assert.equal(await fixture.buildJob.count() + await fixture.buildTalk.count() + await fixture.buildMemoryEvent.count(), 0);
    }
  });
});
