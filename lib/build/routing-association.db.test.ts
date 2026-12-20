import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { jobSpec } from "./contract";
import { BuildForbidden } from "./project-access";
import { origin, reviewFixture } from "./review-authority.test.fixture";
import type { AssociationChange, AssociationReview } from "./review-note-association-storage";
import { previewRouting } from "./routing-preview";
import { scanSources, sourceFileId } from "./scanner";
import { planKey } from "./talk-policy";
import { preserveNotes } from "./test-fixtures/library-routing.test.data";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const projectId = "estio-pilot", editionKey = "estio", { eventId } = preserveNotes;
const file = "app/(main)/studio/(tenant)/library/page.tsx", pageId = sourceFileId(file);
const at = "2026-12-19T13:00:00.000Z";
const release = { revision: "a".repeat(40), buildId: "private_build", fingerprint: "b".repeat(64), at, slot: "blue" } as const;
const add = { id: "feature-add", revision: 5 }, search = { id: "feature-search", revision: 8 };

test("routing follows the saved Library association on private PostgreSQL", { skip: !bin, timeout: 60_000 }, async t => {
  const { db, sql, admin, request, session, blocked } = await reviewFixture(t, bin!);
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected network access"));
  const { readRoutingAssociationEvidence } = await import("./routing-association");
  const { reviewNoteColumns } = await import("./review-note-storage");
  const { associationEvidenceDigest, appendReviewNoteAssociation, reviewNoteAssociationRetry } =
    await import("./review-note-association-storage");
  const { readLibraryNoteFeatures } = await import("./review-note-features");
  const { reconcile } = await import("./store");
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  const gate = "DEARBUILD_OWNER_MEMORY_ENABLED", saved = process.env[gate];
  t.after(() => { if (saved === undefined) delete process.env[gate]; else process.env[gate] = saved; });
  process.env[gate] = "1";
  const entry = { actor: admin, sessionId: session.sessionId, request: request({
    headers: { "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
      "x-studio-tenant": null },
  }) };
  const authorId = admin.internalUserId;
  run(`INSERT INTO "User" (id) VALUES ('other');
    INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER'), ('estio-pilot','other','OWNER')`);
  const second = randomUUID(), foreign = randomUUID();
  for (const id of [eventId, second, foreign]) {
    const data = reviewNoteColumns(Buffer.from(JSON.stringify({ ...preserveNotes, eventId: id })), {
      projectId, origin, environment: "production", editionKey, reviewerId: id === foreign ? "other" : authorId,
      sessionVerifier: "d".repeat(64), release,
    });
    assert.ok(data);
    await db.buildReviewNote.create({ data });
  }

  await reconcile(admin.project, scanSources(release.revision, [file], () => "fixture"));
  const page = await db.buildNode.findUniqueOrThrow({ where: { id: pageId } });
  const pageSourceRevision = (page.spec as { sourceRevision: string }).sourceRevision;
  const features = [add, search].map((target, i) => ({
    ...target, projectId, spec: {
      kind: "feature", coverage: "confirmed", naming: "owner", name: i ? "Search saved sources" : "Import video",
      purpose: "private-purpose-" + i, app: i ? "both" : "estio", product: "studio", intent: "Keep notes",
      observed: "fixture", journey: "Test", sourceRefs: [], sourceRevision: "unobserved", freshness: "unknown", checks: [],
      productIdentity: { version: 1, primaryArea: "Studio",
        confirmations: [{ actorId: authorId, at, revision: 2, aliases: [], priorKeys: [] }] },
    },
  }));
  const links = features.map(({ id }) => ({
    id: "contains-" + id, fromId: pageId, toId: id, kind: "contains" as const,
    evidence: { coverage: "confirmed" as const, source: "Owner described feature",
      revision: [pageId, page.revision, pageSourceRevision].join(":") },
  }));
  await db.buildNode.createMany({ data: features });
  await db.buildEdge.createMany({ data: links.map(link => ({ ...link, projectId })) });
  const choices = await readLibraryNoteFeatures(eventId, entry);
  assert.ok(choices && !choices.partial);
  assert.deepEqual(choices.candidates.map(c => c.id), [add.id, search.id]);
  const review: AssociationReview = { choices, links, pageId, pageRevision: page.revision, pageSourceRevision,
    inventoryHead: release.revision };
  const owner = { projectId, eventId, editionKey, authorId } as const;
  const first: AssociationChange = { changeId: randomUUID(), target: add, expectedRevision: 0,
    disposition: "idea", reason: "Send all notes to private-import now", outcome: "verified",
    evidenceDigest: associationEvidenceDigest(owner, review) };
  const correction: AssociationChange = { ...first, changeId: randomUUID(), expectedRevision: 1,
    disposition: "request", target: search };
  const removal: AssociationChange = { ...first, changeId: randomUUID(), expectedRevision: 2,
    disposition: "undecided", target: null };
  const read = (id = eventId) => readRoutingAssociationEvidence(entry, id);
  const deny = (result: Promise<unknown>) => assert.rejects(result, error => {
    assert.ok(error instanceof BuildForbidden);
    assert.equal(JSON.stringify(error), "{}");
    return true;
  });
  const state = () => Promise.all([
    db.buildReviewNote.findMany({ orderBy: { eventId: "asc" } }),
    db.buildReviewNoteAssociation.findMany({ orderBy: [{ eventId: "asc" }, { revision: "asc" }] }),
    db.buildReviewTicket.findMany(), db.buildMemoryEvent.findMany(), db.buildControl.findMany(),
    db.buildNode.findMany({ orderBy: { id: "asc" } }), db.buildEdge.findMany({ orderBy: { id: "asc" } }),
    db.buildTalk.findMany({ orderBy: { id: "asc" } }), db.buildJob.findMany(),
  ]);
  const item = { title: "private-title", outcome: "private-outcome", reason: "private-reason",
    scope: ["lib/video.ts"], acceptance: ["private-check"] };
  const runId = "private-run", key = planKey("find", runId, 0);
  const spec = jobSpec.parse({ ...item, nodeIds: [search.id], baseRevision: release.revision,
    endpoint: "review", taskType: "implementation", profileId: "private-model", quality: 2,
    tools: ["git-read", "code-write"], owner: "estio-build" });
  const talk = (id: string, target: typeof add, app: "estio" | "substo" = editionKey) => ({
    projectId, id, state: "idle", updatedAt: new Date(at), title: "private-title", threadId: "private-" + id,
    messages: [{ text: "Send to private-import", role: "owner" }],
    plan: { at, subject: { ...target, app }, items: id === "find" ? [item] : [], runId: id === "find" ? runId : "", started: [] },
  });
  const find = talk("find", search);
  await db.buildTalk.createMany({ data: [talk("import", add), find, talk("opposite", search, "substo")] });
  await db.buildJob.create({ data: { projectId, id: "private-job", key, spec, state: "proposed", checkpoint: { talkId: find.id } } });

  async function check(target: typeof add, revision: number, disposition: string) {
    const event = { projectId, editionKey, eventId } as const;
    const subject = { ...target, app: editionKey };
    const evidence = await read();
    assert.ok(evidence);
    assert.deepEqual(evidence, {
      association: { ...event, status: "confirmed", revision, subject, disposition, outcome: "unclear" },
      delivery: { ...event, state: "unknown" },
      snapshot: { ...event, classificationRevision: revision, subject, coverage: "incomplete", planning: "withheld",
        worker: "unknown", conversations: [{ projectId, talkId: target === add ? "import" : "find", subject,
          state: "idle", review: false, outcome: "unknown", destination: "unsupported",
          work: target === add ? [] : ["proposal"] }] },
    });
    const receipt = { ...event, status: "accepted", recordedAt: at } as const;
    assert.partialDeepStrictEqual(previewRouting({ ...evidence, receipt }), { kind: "hold", reason: "incomplete" });
    return evidence;
  }

  await t.test("the original prose cannot select a feature or verify intent, delivery or work coverage", async () => {
    assert.equal(await read(), null);
    await appendReviewNoteAssociation(db, owner, first, review);
    await check(add, 1, "idea");
    assert.equal(await read(second), null);
    assert.equal(await read(randomUUID()), null);
    const otherOwner = { ...owner, eventId: foreign, authorId: "other" };
    const otherReview = { ...review, choices: { ...choices, eventId: foreign } };
    await appendReviewNoteAssociation(db, otherOwner, { ...first, changeId: randomUUID(),
      evidenceDigest: associationEvidenceDigest(otherOwner, otherReview) }, otherReview);
    assert.equal(await read(foreign), null);
  });

  await t.test("a busy ledger withholds the old choice, then only the corrected shared feature supplies work", async () => {
    await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(741903211)`;
      await appendReviewNoteAssociation(tx, owner, correction, review);
      assert.equal(await read(), null);
    });
    const before = await state();
    await check(search, 2, "request");
    await check(search, 2, "request");
    assert.equal((await reviewNoteAssociationRetry(db, owner, first))?.revision, 1);
    await assert.rejects(appendReviewNoteAssociation(db, owner, { ...first, changeId: randomUUID() }, review), { code: "P2002" });
    assert.deepEqual(await state(), before);
  });

  await t.test("a stale node, changed evidence or inconsistent discussion cannot restore the first feature", async () => {
    const where = { id: search.id };
    for (const data of [{ revision: search.revision + 1 }, { spec: { ...features[1].spec, app: "substo" } },
      { spec: { ...features[1].spec, coverage: "inferred" } }, { spec: { ...features[1].spec, productIdentity: null } }]) {
      await db.buildNode.update({ where, data });
      assert.equal(await read(), null);
      await db.buildNode.update({ where, data: { revision: search.revision, spec: features[1].spec } });
    }
    const edge = links[1];
    await db.buildEdge.update({ where: { id: edge.id }, data: { evidence: { ...edge.evidence, revision: edge.evidence.revision + " " } } });
    assert.equal(await read(), null);
    await db.buildEdge.delete({ where: { id: edge.id } });
    assert.equal(await read(), null);
    await db.buildEdge.create({ data: { projectId, ...edge } });
    await db.buildEdge.create({ data: { ...edge, projectId, id: "reverse", fromId: search.id, toId: pageId } });
    assert.equal(await read(), null);
    await db.buildEdge.delete({ where: { id: "reverse" } });
    await db.buildNode.create({ data: { ...page, id: "duplicate-page", spec: page.spec! } });
    assert.equal(await read(), null);
    await db.buildNode.delete({ where: { id: "duplicate-page" } });
    await db.buildTalk.update({ where: { id: find.id }, data: { plan: { ...find.plan, subjectReview: true } } });
    assert.equal(await read(), null);
    await db.buildTalk.update({ where: { id: find.id }, data: { plan: find.plan } });
    await db.buildJob.updateMany({ data: { checkpoint: { talkId: "import" } } });
    assert.equal(await read(), null);
    await db.buildJob.updateMany({ data: { checkpoint: { talkId: find.id } } });
    await check(search, 2, "request");
  });

  await t.test("a concurrent change to the selected feature vetoes the earlier snapshot", async () => {
    await deny(blocked(`SELECT 1 FROM "BuildNode" WHERE id='feature-search' FOR UPDATE`, read, async tx => {
      await tx.buildNode.update({ where: { id: search.id }, data: { revision: { increment: 1 } } });
    }));
    assert.equal(await read(), null);
    await db.buildNode.update({ where: { id: search.id }, data: { revision: search.revision } });
    await check(search, 2, "request");
  });

  await t.test("one snapshot covers work, and changed access during a wait discards the entire result", async () => {
    const lock = 'LOCK TABLE "BuildTalk" IN ACCESS EXCLUSIVE MODE';
    const before = await check(search, 2, "request");
    assert.deepEqual(await blocked(lock, read, async tx => {
      await tx.buildJob.updateMany({ data: { checkpoint: {} } });
      const [writer] = await tx.$queryRaw<{ acquired: boolean }[]>`SELECT pg_try_advisory_xact_lock(741903211) AS acquired`;
      assert.equal(writer.acquired, false);
    }), before);
    assert.equal(await read(), null);
    await db.buildJob.updateMany({ data: { checkpoint: { talkId: find.id } } });
    await deny(blocked(lock, read, async () => { session.sessionId = "changed"; }));
    session.sessionId = entry.sessionId;
    await deny(blocked(lock, read, async tx => {
      await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"=${authorId}`;
    }));
    await deny(read());
    run('UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    await deny(blocked('LOCK TABLE "BuildReviewNoteAssociation" IN ACCESS EXCLUSIVE MODE', read, async tx => {
      await tx.$executeRaw`UPDATE "User" SET "platformRole"='STANDARD' WHERE id=${authorId}`;
    }));
    run(`UPDATE "User" SET "platformRole"='PLATFORM_ADMIN' WHERE id='private-admin'`);
    await deny(readRoutingAssociationEvidence({ ...entry, actor: { ...admin } }, eventId));
    delete process.env[gate];
    await deny(read());
    process.env[gate] = "1";
    assert.deepEqual(await read(), before);
  });

  await t.test("removal and historical retry stay unfiled until a new explicit choice", async () => {
    await appendReviewNoteAssociation(db, owner, removal, review);
    const before = await state();
    assert.equal(await read(), null);
    assert.equal((await reviewNoteAssociationRetry(db, owner, correction))?.revision, 2);
    assert.equal(await read(), null);
    assert.deepEqual(await state(), before);
    await appendReviewNoteAssociation(db, owner, { ...removal, target: search, changeId: randomUUID(),
      expectedRevision: 3 }, review);
    await check(search, 4, "unknown");
  });

  await t.test("a malformed or ambiguous restored head cannot uncover an earlier valid choice", async () => {
    // Faults only in an unconstrained disposable copy. Keep the actual journal immutable.
    run(`ALTER TABLE "BuildReviewNoteAssociation" RENAME TO original_journal;
      CREATE TABLE "BuildReviewNoteAssociation" AS TABLE original_journal`);
    const reset = (query: string) => run(`TRUNCATE "BuildReviewNoteAssociation";
      INSERT INTO "BuildReviewNoteAssociation" TABLE original_journal; ${query}`);
    const patch = (change: string) => `UPDATE "BuildReviewNoteAssociation" SET ${change} WHERE revision=2`;
    const earlier = 'DELETE FROM "BuildReviewNoteAssociation" WHERE revision>2;';
    for (const change of [`"authorId"='other'`, `"editionKey"='substo'`, `"featureRevision"=NULL`, `"featureId"='area:import'`,
      `"inventoryHead"=repeat('c',40)`, '"pageRevision"="pageRevision"+1', `"pageSourceRevision"='invalid'`,
      `"edgeId"='contains-feature-add'`, `"edgeSource"='changed'`, '"expectedRevision"=0', `disposition='verified'`]) {
      reset(earlier + patch(change));
      assert.equal(await read(), null, change);
    }
    reset(earlier + 'INSERT INTO "BuildReviewNoteAssociation" SELECT * FROM original_journal WHERE revision=2');
    assert.equal(await read(), null);
    reset(`DELETE FROM "BuildReviewNoteAssociation" WHERE revision=3`);
    assert.equal(await read(), null);
    reset(`UPDATE "BuildReviewNoteAssociation" SET "projectId"='foreign';
      INSERT INTO "BuildReviewNoteAssociation" SELECT * FROM original_journal WHERE revision<=2`);
    await check(search, 2, "request");
    reset(`UPDATE "BuildReviewNoteAssociation" SET "projectId"='foreign'`);
    assert.equal(await read(), null);
    run(`DROP TABLE "BuildReviewNoteAssociation"; ALTER TABLE original_journal RENAME TO "BuildReviewNoteAssociation"`);
    await check(search, 4, "unknown");
  });
  assert.equal(network.mock.callCount(), 0);
});
