import assert from "node:assert/strict";
import { createHash, createSecretKey, randomBytes, randomUUID } from "node:crypto";
import { PrismaClient, type Prisma } from "@prisma/client";
import test from "node:test";
import { associationUrl } from "../auth/association-request";
import { origin, reviewFixture } from "./review-authority.test.fixture";
import type { GuidanceDependencies } from "./review-guidance";
import { scanSources, sourceFileId } from "./scanner";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const projectId = "estio-pilot", eventId = randomUUID(), add = "feature-import", search = "feature-search";
const file = "app/(main)/studio/(tenant)/library/page.tsx", pageId = sourceFileId(file);
const release = { revision: "a".repeat(40), buildId: "private_build", fingerprint: "b".repeat(64),
  at: "2026-12-19T13:00:00.123456+00:00", slot: "blue" } as const;
const headers = { "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
  "x-studio-tenant": null };
const ledger = "SELECT pg_advisory_xact_lock(741903211)";
const feedback = { text: '  Duplicate "URL" 📝\r\n', reason: "  Café and Cafe\u0301. " };
const decision = { text: "Reuse the existing source.", reason: "Keep annotations.\tDo not replace them." };

test("guarded original-owner review of a consented decision", { skip: !bin }, async t => {
  const { db, sql, admin, request, select, blocked, url, pg, socket, dir } = await reviewFixture(t, bin!, true);
  assert.equal(sql("-Atc", "SHOW listen_addresses").toString().trim(), "");
  t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected network access"));
  select();
  const env = process.env;
  process.env = { ...env, DEARBUILD_OWNER_MEMORY_ENABLED: "1", DEARBUILD_ASSOCIATION_REVIEW_KEY: randomBytes(32).toString("hex") };
  t.after(() => { process.env = env; });
  const { libraryGuidance } = await import("./review-guidance");
  const { libraryNoteAssociation } = await import("./review-note-association");
  const { reviewNoteColumns } = await import("./review-note-storage");
  const { confirmProductIdentity } = await import("./product-identity-store");
  const { readOwnerMemory, writeOwnerMemory } = await import("./product-memory-store");
  const { readAgentBriefing } = await import("./agent-briefing");
  const { reconcile } = await import("./store");
  const make = (body: object, url = associationUrl) => request({ url, headers, body: JSON.stringify(body) });
  const serving = { ...release, at: String(release.at) };
  const deps: GuidanceDependencies = { key: createSecretKey(randomBytes(32)), readAdmission: async () => ({
    open: true, generation: "c".repeat(32), serving,
  }) };
  const send = (body: object) => libraryGuidance(make(body), deps);
  const capture = async (id: string) => {
    const data = reviewNoteColumns(Buffer.from(JSON.stringify({ eventId: id, comment: "Private-comment", goal: "Private-goal",
      selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" } })), {
      projectId, reviewerId: admin.internalUserId, editionKey: "estio",
      origin, environment: "production", sessionVerifier: "d".repeat(64), release,
    });
    assert.ok(data);
    return db.buildReviewNote.create({ data });
  };
  sql("-c", `INSERT INTO "User" VALUES ('other','estio','PLATFORM_ADMIN','second');
      INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER'), ('estio-pilot','other','OWNER')`);
  const original = await capture(eventId);
  await reconcile(admin.project, scanSources(release.revision, [file], () => "fixture"));
  const page = await db.buildNode.findUniqueOrThrow({ where: { id: pageId } });
  const source = (page.spec as { sourceRevision: string }).sourceRevision;
  const rename = (id: string, revision: number, name: string) => confirmProductIdentity(make({}), {
    action: "confirm-feature", id, revision, name, app: "both", primaryArea: "Studio", aliases: [], priorKeys: [],
  }, admin);
  for (const id of [add, search]) {
    const name = id === add ? "Add source" : "Search sources";
    await db.buildNode.create({ data: { projectId, id, spec: { name, kind: "feature", app: "both", product: "studio",
      purpose: name, intent: name, journey: name, observed: "fixture", sourceRefs: [], sourceRevision: "unobserved",
      freshness: "unknown", checks: [], coverage: "inferred" } } });
    await rename(id, 1, name);
    await db.buildEdge.create({ data: { projectId, id: "contains-" + id, fromId: pageId, toId: id,
      kind: "contains", evidence: { coverage: "confirmed", source: "Owner described feature",
        revision: [pageId, page.revision, source].join(":") } } });
  }
  async function fileUnder(id: string | null, disposition = "request") {
    const result = await libraryNoteAssociation(make({ action: "review", eventId }));
    assert.ok(result?.status === "review");
    const option = result.options.find(o => (o.target?.id ?? null) === id);
    assert.ok(option);
    const saved = await libraryNoteAssociation(make({ ...option, eventId, disposition,
      reason: "Private-reason", outcome: "Private-outcome" }));
    assert.ok(saved?.status === "saved");
    return saved.revision;
  }

  const classificationRevision = await fileUnder(add);
  const a = await db.buildReviewNoteAssociation.findFirstOrThrow({ where: { eventId } });
  const submit = async (text: string, action: "accept" | "dismiss") => {
    const prepared = await send({ action: "review", eventId, classificationRevision, feedback, decision: { ...decision, text } });
    assert.ok(prepared?.status === "review");
    const { reviewed, reviewRef } = prepared;
    const input = { action: "confirm", consent: "share-with-project", reviewed, reviewRef };
    const receipt = await send(input);
    assert.ok(receipt?.status === "saved");
    const c = await db.buildReviewGuidanceConsent.findFirstOrThrow({ where: { consentId: reviewed.consentId },
      include: { feedback: true, draft: true } });
    const command = {
      projectId, consentId: c.consentId, consentDigest: c.consentDigest, authorId: c.authorId, editionKey: "estio",
      eventId, classificationRevision, changeId: a.changeId, evidenceDigest: a.evidenceDigest,
      captureBinding: original.captureBinding, featureId: add, featureRevision: 2,
      feedbackEventId: c.feedbackEventId, feedbackRecordId: c.feedback.recordId, feedbackRevision: 1,
      feedbackSnapshot: c.feedback.sourceRevision, draftEventId: c.draftEventId, recordId: c.draft.recordId,
      draftSnapshot: c.draft.sourceId, expectedRevision: 1, activeRevision: null,
      reviewEventId: randomUUID(), action, reason: '  Keep "Café", Cafe\u0301 and 📝.\r\n',
    };
    return { command, c, input, receipt };
  };
  const first = await submit(decision.text, "accept"), accept = first.command;
  const dismiss = (await submit("Never keep a duplicate.", "dismiss")).command;
  const stale = (await submit("Another proposed change.", "accept")).command;
  const pending = (await submit("Use the existing URL.", "dismiss")).command;
  const role = "estio_guidance_review", fn = "public.build_review_guidance(jsonb)";
  const client = (name: string, database = "postgres", Client = PrismaClient) => {
    const connection = new Client({ datasourceUrl: url.replace("fixture@", name + "@").replace("/postgres?", "/" + database + "?") });
    t.after(() => connection.$disconnect());
    return connection;
  };
  sql("-c", `CREATE ROLE ${role} LOGIN NOINHERIT;
    CREATE ROLE rollback_client LOGIN;
    CREATE ROLE old_writers;
    GRANT SELECT, INSERT ON "BuildMemoryEvent" TO old_writers;
    GRANT old_writers TO rollback_client`);
  const trusted = client(role), app = client("serving");
  const Prior = require(process.env.DEARBUILD_TEST_PRE_CONSENT_CLIENT!).PrismaClient as typeof PrismaClient;
  const old = client("rollback_client", "postgres", Prior);
  async function review(input: object, tx: Prisma.TransactionClient = trusted) {
    const [row] = await tx.$queryRaw<{ at: Date }[]>`SELECT public.build_review_guidance(${JSON.stringify(input)}::jsonb) AS at`;
    return row.at;
  }
  const counts = () => Promise.all([db.buildMemoryEvent.count(), db.buildReviewGuidanceReview.count(), db.buildGuidancePermit.count()]);
  const raw = { ...first.c.draft, eventId: accept.reviewEventId, position: BigInt(9), revision: 2, expectedRevision: 1,
    at: new Date(), action: "accept", source: "review", kind: null, text: null, evidenceRecordId: null, evidenceRevision: null };
  const invalid = /Invalid review|query returned no rows/;
  const denied = /Review unavailable|permission denied/;
  const grant = `GRANT EXECUTE ON FUNCTION ${fn} TO ${role}`;

  await t.test("no default authority, typed login only, no inherited or extra grants", async () => {
    for (const caller of [trusted, app, old, db]) await assert.rejects(review(accept, caller), denied);
    sql("-c", `${grant}; GRANT ${role} TO serving`);
    await assert.rejects(review(accept, app), denied);
    await assert.rejects(app.$transaction(async tx => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
      return review(accept, tx);
    }), denied);
    await assert.rejects(review(accept), denied);
    sql("-c", `REVOKE ${role} FROM serving; GRANT EXECUTE ON FUNCTION ${fn} TO serving`);
    await assert.rejects(review(accept, app), denied);
    await assert.rejects(review(accept), denied);
    sql("-c", `REVOKE EXECUTE ON FUNCTION ${fn} FROM serving`);
    await assert.rejects(trusted.$transaction(tx => review(accept, tx), { isolationLevel: "RepeatableRead" }), denied);
    await assert.rejects(trusted.buildMemoryEvent.create({ data: raw }), denied);
    sql("-c", `GRANT SELECT, INSERT ON "BuildMemoryEvent" TO ${role}`);
    await assert.rejects(review(accept), denied);
    await assert.rejects(trusted.buildMemoryEvent.create({ data: raw }), /Invalid guidance write/);
    sql("-c", `REVOKE SELECT, INSERT ON "BuildMemoryEvent" FROM ${role}`);
    for (const caller of [old, app]) await assert.rejects(caller.buildMemoryEvent.create({ data: raw }), /Invalid guidance write/);
    await assert.rejects(app.$transaction(async tx => {
      await tx.$executeRawUnsafe("SET LOCAL dearbuild.review = 'approved'");
      await tx.$executeRawUnsafe('CREATE TEMP TABLE "BuildGuidancePermit" AS SELECT pg_current_xact_id()::text AS "transactionId"');
      await tx.buildMemoryEvent.create({ data: raw });
    }), /Invalid guidance write/);
    await assert.rejects(app.buildGuidancePermit.create({ data: { transactionId: "1", consentId: accept.consentId, payload: {} } }),
      /row-level security/);
    await assert.rejects(app.buildReviewGuidanceReview.create({ data: { projectId, consentId: accept.consentId,
      eventId: accept.draftEventId, reviewDigest: "review-v1:" + "a".repeat(64) } }), /row-level security/);
    assert.deepEqual(await counts(), [8, 0, 0]);
  });

  await t.test("each immutable field is required, including explicit null predecessor and exact owner snapshots", async () => {
    for (const key of Object.keys(accept)) await assert.rejects(review({ ...accept, [key]: undefined }), invalid);
    for (const patch of [{ consentId: dismiss.consentId }, { authorId: "other" }, { editionKey: "both" },
      { projectId: "other" }, { featureRevision: 3 }, { featureId: search }, { classificationRevision: 2 },
      { evidenceDigest: "" }, { feedbackSnapshot: dismiss.feedbackSnapshot }, { draftSnapshot: dismiss.draftSnapshot },
      { feedbackRecordId: stale.feedbackRecordId }, { recordId: stale.recordId }, { expectedRevision: 2 },
      { activeRevision: 1 }, { reason: " " }, { reason: "😀".repeat(2001) }, { reason: 7 }, { action: "edit" },
      { action: "supersede" }, { approved: true }, { reviewEventId: "" }]) {
      await assert.rejects(review({ ...accept, ...patch }), invalid);
    }
    await assert.rejects(review(first.receipt), invalid);
    await assert.rejects(review({ ...accept, reviewEventId: accept.draftEventId }), /23505/);
    assert.deepEqual(await counts(), [8, 0, 0]);
  });

  await t.test("revocation and feature changes during waits block new reviews", async () => {
    await assert.rejects(blocked(ledger, () => review(accept), async tx => {
      await tx.$executeRawUnsafe(`REVOKE EXECUTE ON FUNCTION ${fn} FROM ${role}`);
    }), denied);
    sql("-c", grant);
    await assert.rejects(blocked(ledger, () => review(accept), async tx => {
      await tx.buildProjectMember.updateMany({ where: { userId: accept.authorId }, data: { revokedAt: new Date() } });
    }), denied);
    sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    await assert.rejects(blocked(ledger, () => review(accept), async tx => {
      await tx.$executeRaw`UPDATE "User" SET "platformRole"='STANDARD' WHERE id=${accept.authorId}`;
    }), denied);
    sql("-c", `UPDATE "User" SET "platformRole"='PLATFORM_ADMIN' WHERE id='private-admin'`);
    await assert.rejects(blocked('SELECT id FROM "BuildProject" FOR UPDATE', () => review(accept), async tx => {
      await tx.buildNode.update({ where: { id: add }, data: { revision: 3 } });
    }), invalid);
    sql("-c", `UPDATE "BuildNode" SET revision=2 WHERE id='${add}'`);
    const edge = await db.buildEdge.delete({ where: { id: a.edgeId! } });
    try { await assert.rejects(review(accept), invalid); }
    finally { await db.buildEdge.create({ data: { ...edge, evidence: edge.evidence! } }); }
    assert.deepEqual(await counts(), [8, 0, 0]);
  });

  await t.test("missing, changed or unconsumed permits and late exceptions abort the operation", async () => {
    for (const [table, body] of [
      ["BuildGuidancePermit", "RETURN NULL;"],
      ["BuildGuidancePermit", "NEW.payload := '{}'::jsonb; RETURN NEW;"],
      ["BuildMemoryEvent", "NEW.reason := 'other'; RETURN NEW;"],
      ["BuildReviewGuidanceReview", `NEW."reviewDigest" := 'review-v1:' || repeat('0',64); RETURN NEW;`],
      ["BuildMemoryEvent", "RAISE EXCEPTION 'fixture abort';"],
      ["BuildReviewGuidanceReview", "RAISE EXCEPTION 'fixture abort';"],
    ]) {
      sql("-c", `CREATE FUNCTION fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${body} END $$;
        CREATE TRIGGER z_fault BEFORE INSERT ON "${table}" FOR EACH ROW EXECUTE FUNCTION fault()`);
      try { await assert.rejects(review(accept), /Invalid guidance write|Invalid review|fixture abort/); }
      finally { sql("-c", `DROP TRIGGER z_fault ON "${table}"; DROP FUNCTION fault()`); }
      assert.deepEqual(await counts(), [8, 0, 0]);
    }
    sql("-c", 'ALTER TABLE "BuildMemoryEvent" DISABLE TRIGGER build_guard_guidance_memory');
    try { await assert.rejects(review(accept), invalid); }
    finally { sql("-c", 'ALTER TABLE "BuildMemoryEvent" ENABLE TRIGGER build_guard_guidance_memory'); }
    await assert.rejects(trusted.$transaction(async tx => {
      await review(accept, tx);
      throw new Error("final check");
    }), /final check/);
    assert.deepEqual(await counts(), [8, 0, 0]);
  });

  await t.test("concurrent exact retries record one event, one receipt and no remaining permit", async () => {
    const results = await Promise.all([review(accept), review(accept)]);
    assert.deepEqual(results[0], results[1]);
    await trusted.$disconnect();
    assert.deepEqual(await review(accept), results[0]);
    for (const patch of [{ action: "dismiss" }, { reason: accept.reason.trim() }, { reviewEventId: randomUUID() }]) {
      await assert.rejects(review({ ...accept, ...patch }), invalid);
    }
    const e = await db.buildMemoryEvent.findFirstOrThrow({ where: { eventId: accept.reviewEventId } });
    const r = await db.buildReviewGuidanceReview.findFirstOrThrow();
    const digest = createHash("sha256").update(JSON.stringify([accept.consentDigest, accept.captureBinding,
      accept.changeId, accept.evidenceDigest, accept.feedbackSnapshot, accept.draftSnapshot, e.sourceId, 1, 2, 9])).digest("hex");
    assert.deepEqual(r, { projectId, consentId: accept.consentId, eventId: e.eventId, reviewDigest: "review-v1:" + digest });
    assert.deepEqual(e.at, results[0]);
    assert.deepEqual(await counts(), [9, 1, 0]);
    assert.deepEqual(await app.buildReviewGuidanceReview.findMany(), []);
    assert.deepEqual(await send(first.input), first.receipt);
  });

  await t.test("dismissal beats competing acceptance under the ledger lock", async () => {
    let competitor!: Promise<Date>;
    const at = await trusted.$transaction(async tx => {
      const result = await review(dismiss, tx);
      competitor = review({ ...dismiss, action: "accept" });
      void competitor.catch(() => {});
      for (let i = 0; i < 200; i++) {
        const waits = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        if (waits.length) return result;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Competing review did not wait");
    });
    await assert.rejects(competitor, invalid);
    assert.deepEqual(await review(dismiss), at);
    assert.deepEqual(await counts(), [10, 2, 0]);
  });

  const target = { subjectId: add, nodeRevision: 2, kind: "feature", app: "estio" } as const;
  const verify = async () => {
    const view = await readOwnerMemory(target, admin);
    assert.deepEqual(view.items.filter(i => i.current).map(i => i.eventId), [accept.reviewEventId]);
    assert.deepEqual(view.items.filter(i => i.status === "dismissed").map(i => i.eventId), [dismiss.reviewEventId]);
    for (const app of ["estio", "substo"] as const) {
      const result = await readAgentBriefing({ app, question: "Improve imports.", selection: { id: add, app, revision: 2 } });
      assert.ok("scopes" in result);
      const accepted = result.scopes.flatMap(scope => scope.accepted);
      const common = { projectId, subjectId: add, app };
      assert.deepEqual(accepted, app === "substo" ? [] : [{
        kind: "decision", text: decision.text, reason: accept.reason,
        citation: { ...common, recordId: accept.recordId, revision: 2 },
        feedbackCitation: { ...common, recordId: accept.feedbackRecordId, revision: 1 },
      }]);
      for (const marker of [eventId, accept.consentId, accept.feedbackSnapshot!, accept.draftSnapshot, a.evidenceDigest,
        "Never keep a duplicate.", "Private-comment"]) assert.equal(JSON.stringify(result).includes(marker), false);
    }
  };
  await t.test("real owner replay and Estio briefing retain both citations without exposing private evidence", verify);

  await t.test("no receipt permits an ordinary writer to continue the chain", async () => {
    await assert.rejects(writeOwnerMemory(make({}), { target, command: { action: "edit", eventId: randomUUID(),
      expectedRevision: 2, recordId: accept.recordId, reason: "Changed", text: "Other",
      feedbackRecordId: accept.feedbackRecordId, feedbackRevision: 1 } }, admin), /changed or invalid/);
    const edit = { ...first.c.draft, revision: 3, expectedRevision: 2, eventId: randomUUID(), at: new Date(),
      action: "edit", kind: null, position: BigInt(11) };
    for (const caller of [app, old]) await assert.rejects(caller.buildMemoryEvent.create({ data: edit }), /Invalid guidance write/);
    await assert.rejects(db.buildReviewGuidanceReview.deleteMany(), /append only/);
    await assert.rejects(db.buildReviewGuidanceReview.updateMany({ data: { eventId: "other" } }), /append only/);
    await assert.rejects(db.$executeRawUnsafe('TRUNCATE "BuildReviewGuidanceReview"'), /append only/);
  });

  await t.test("ACL-free owner restore denies blanket grants and preserves evidence, replay and pending decisions", async () => {
    const dump = dir + "/review.dump";
    pg("pg_dump", ...socket, "-Fc", "-f", dump, "postgres");
    pg("createdb", ...socket, "-O", "fixture_owner", "restored");
    const setup = (query: string) => pg("psql", "-XqAt", ...socket, "-d", "restored", "-v", "ON_ERROR_STOP=1",
      "-c", query).toString().trim();
    setup("REVOKE CREATE ON SCHEMA public FROM PUBLIC; CREATE SCHEMA studio AUTHORIZATION fixture_owner");
    pg("pg_restore", ...socket, "--single-transaction", "--exit-on-error", "--no-owner", "--no-acl",
      "--schema=public", "--schema=studio", "--role=fixture_owner", "-d", "restored", dump);
    assert.equal(setup(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO serving;
      ALTER DEFAULT PRIVILEGES FOR ROLE fixture_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO serving;
      GRANT SELECT, INSERT ON "BuildMemoryEvent" TO old_writers;
      SELECT has_function_privilege('serving','${fn}','EXECUTE')
        AND has_table_privilege('serving','"BuildGuidancePermit"','INSERT')
        AND NOT pg_has_role('serving','fixture_owner','MEMBER')`), "t");
    const restored = client("fixture", "restored"), runtime = client("serving", "restored");
    const reviewer = client(role, "restored"), prior = client("rollback_client", "restored", Prior);
    const history = (connection: PrismaClient) => Promise.all([
      connection.buildReviewGuidanceReview.findMany({ orderBy: { eventId: "asc" } }),
      connection.buildReviewGuidanceConsent.findMany({ orderBy: { consentId: "asc" } }),
      connection.buildMemoryEvent.findMany({ orderBy: { position: "asc" } }),
      connection.buildReviewNoteAssociation.findMany(), connection.buildReviewNote.findMany(),
      connection.buildGuidancePermit.count(),
    ]);
    assert.deepEqual(await history(restored), await history(db));
    assert.deepEqual(await prior.buildMemoryEvent.findMany({ orderBy: { position: "asc" } }), (await history(db))[2]);
    for (const caller of [runtime, prior, reviewer]) {
      await assert.rejects(review(pending, caller), denied);
      await assert.rejects(review(accept, caller), denied);
    }
    const direct = { ...raw, position: BigInt(11), recordId: pending.recordId, eventId: pending.reviewEventId };
    for (const caller of [runtime, prior]) await assert.rejects(caller.buildMemoryEvent.create({ data: direct }), /Invalid guidance write/);
    assert.deepEqual(await runtime.buildReviewGuidanceReview.findMany(), []);
    await assert.rejects(runtime.buildGuidancePermit.create({ data: { transactionId: "1", consentId: pending.consentId,
      payload: {} } }), /row-level security/);
    await assert.rejects(runtime.$transaction(async tx => {
      await tx.$executeRawUnsafe('CREATE TEMP TABLE fake (LIKE public."BuildMemoryEvent")');
      await tx.$executeRawUnsafe("CREATE TRIGGER fake BEFORE INSERT ON fake FOR EACH ROW EXECUTE FUNCTION public.build_guard_guidance_memory()");
      await tx.$executeRawUnsafe('INSERT INTO fake SELECT * FROM public."BuildMemoryEvent" LIMIT 1');
    }), /Invalid guidance write/);
    setup(grant);
    await assert.rejects(review(pending, reviewer), denied); // PUBLIC still has EXECUTE.
    setup(`REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
      REVOKE ALL ON "BuildGuidancePermit", "BuildReviewGuidanceReview", "BuildReviewGuidanceConsent" FROM serving`);
    assert.deepEqual(await review(accept, reviewer), await review(accept));
    assert.deepEqual(await history(restored), await history(db));
    setup('ALTER TABLE "BuildGuidancePermit" DISABLE ROW LEVEL SECURITY');
    await assert.rejects(review(pending, reviewer), denied);
    setup('ALTER TABLE "BuildGuidancePermit" ENABLE ROW LEVEL SECURITY');
    await review(pending, reviewer);
    assert.equal(await restored.buildReviewGuidanceReview.count(), 3);
    assert.equal(await restored.buildGuidancePermit.count(), 0);

    // Incomplete recovery: never promote a preexisting accepted event to proof.
    setup(`ALTER TABLE "BuildReviewGuidanceReview" DISABLE TRIGGER build_guidance_review_immutable;
      DELETE FROM "BuildReviewGuidanceReview" WHERE "consentId"='${accept.consentId}';
      ALTER TABLE "BuildReviewGuidanceReview" ENABLE TRIGGER build_guidance_review_immutable`);
    await assert.rejects(review(accept, reviewer), invalid);
    setup(`ALTER TABLE "BuildMemoryEvent" DISABLE TRIGGER build_memory_immutable;
      UPDATE "BuildMemoryEvent" SET reason='Changed after restore' WHERE "eventId"='${stale.feedbackEventId}';
      ALTER TABLE "BuildMemoryEvent" ENABLE TRIGGER build_memory_immutable`);
    await assert.rejects(review(stale, reviewer), invalid);
    setup(`ALTER TABLE "BuildReviewGuidanceConsent" DISABLE TRIGGER build_guidance_consent_immutable;
      DELETE FROM "BuildReviewGuidanceConsent" WHERE "consentId"='${stale.consentId}';
      ALTER TABLE "BuildReviewGuidanceConsent" ENABLE TRIGGER build_guidance_consent_immutable`);
    await assert.rejects(review(stale, reviewer), invalid);
    assert.equal(await restored.buildMemoryEvent.count(), 11);
  });

  await t.test("correction during a wait and removal close fresh reviews without undoing decisions or retries", async () => {
    await assert.rejects(blocked('SELECT id FROM "BuildProject" FOR UPDATE', () => review(stale), async tx => {
      const { recordedAt, ...row } = a;
      await tx.buildReviewNoteAssociation.create({ data: { ...row, revision: 2, expectedRevision: 1, changeId: randomUUID(),
        disposition: "idea" } });
    }), invalid);
    await fileUnder(null);
    await assert.rejects(review(stale), invalid);
    await assert.rejects(review(pending), invalid);
    assert.deepEqual(await review(accept), (await db.buildMemoryEvent.findFirstOrThrow({ where: { eventId: accept.reviewEventId } })).at);
    assert.deepEqual(await send(first.input), first.receipt);
    await verify();
    assert.deepEqual(await counts(), [10, 2, 0]);
  });
});
