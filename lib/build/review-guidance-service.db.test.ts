import assert from "node:assert/strict";
import { createSecretKey, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { associationUrl } from "../auth/association-request";
import { BuildForbidden } from "./project-access";
import { origin, reviewFixture } from "./review-authority.test.fixture";
import { sharingEvidence } from "./review-guidance.test.fixture";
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
const conflict = { status: "conflict" }, invalid = { status: "invalid" };

test("original Library owner shares a pending decision on private PostgreSQL", { skip: !bin }, async t => {
  const fixture = await reviewFixture(t, bin!, true);
  const { db, sql, admin, request, select, blocked, session } = fixture;
  const sharing = await sharingEvidence(t, fixture);
  assert.equal(sql("-Atc", "SHOW listen_addresses").toString().trim(), "");
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected network access"));
  select();
  const env = process.env;
  process.env = { ...env, DEARBUILD_OWNER_MEMORY_ENABLED: "1", DEARBUILD_ASSOCIATION_REVIEW_KEY: randomBytes(32).toString("hex") };
  t.after(() => { process.env = env; });
  const { libraryGuidance } = await import("./review-guidance");
  const { libraryNoteAssociation } = await import("./review-note-association");
  const { reviewNoteColumns } = await import("./review-note-storage");
  const { confirmProductIdentity } = await import("./product-identity-store");
  const { readOwnerMemory, writeOwnerMemory, appendOwnerDecisionPair } = await import("./product-memory-store");
  const { readPendingDecisions } = await import("./pending-decisions");
  const { readAgentBriefing } = await import("./agent-briefing");
  const { reconcile } = await import("./store");
  const make = (body: object, url = associationUrl) => request({ url, headers, body: JSON.stringify(body) });
  const serving = { ...release, at: String(release.at) };
  const admission = { open: true as const, generation: "c".repeat(32), serving };
  const deps: GuidanceDependencies = { ...sharing, key: createSecretKey(randomBytes(32)), readAdmission: async tx => {
    if (tx) {
      const [row] = await tx.$queryRaw<{ isolation: string }[]>`
        SELECT current_setting('transaction_isolation') AS isolation FROM effects WHERE id=1 FOR SHARE`;
      assert.equal(row.isolation, "read committed");
    }
    return admission;
  } };
  const send = (body: object) => libraryGuidance(make(body), deps);
  const review = (classificationRevision: number) => ({ action: "review", eventId, classificationRevision, feedback, decision });
  const deny = (task: Promise<unknown>) => assert.rejects(task, BuildForbidden);
  const count = () => Promise.all([db.buildMemoryEvent.count(), db.buildReviewGuidanceConsent.count()]);
  const capture = async (id: string, substo = false) => {
    const data = reviewNoteColumns(Buffer.from(JSON.stringify({ eventId: id, comment: "Private-comment", goal: "Private-goal",
      selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" } })), {
      projectId, reviewerId: admin.internalUserId, editionKey: substo ? "substo" : "estio",
      origin: substo ? "https://substo.com" : origin, environment: "production", sessionVerifier: "d".repeat(64), release,
    });
    assert.ok(data);
    return db.buildReviewNote.create({ data });
  };
  await t.test("the trusted gate precedes the body and private reads", async () => {
    const unread = async (req: Request, evidence = deps) => {
      await deny(libraryGuidance(req, evidence));
      assert.equal(req.bodyUsed, false);
    };
    await unread(make(review(1)));
    sql("-c", `INSERT INTO "User" VALUES ('other','estio','PLATFORM_ADMIN','second');
      INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER'), ('estio-pilot','other','OWNER')`);
    session.actor = {};
    await unread(make(review(1)));
    session.actor = null;
    await unread(make(review(1), "https://substo.com/api/build/review-note-association"));
    await unread(make(review(1), associationUrl + "?actor=other"));
    await unread(make(review(1)), { ...deps, key: createSecretKey(randomBytes(16)) });
    await unread(make(review(1)), { ...deps, readAdmission: async () => null });
    assert.equal(await send(review(1)), null);
    const foreign = await capture(randomUUID(), true);
    assert.equal(await send({ ...review(1), eventId: foreign.eventId }), null);
  });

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
  const effects = () => Promise.all([db.buildJob.findMany(), db.buildTalk.findMany(), db.buildControl.findMany(),
    db.buildReviewTicket.findMany(), db.buildRoutingInbox.findMany(), db.buildRoutingAttempt.findMany(),
    db.buildRoutingReceipt.findMany(), db.buildEdge.findMany({ orderBy: { id: "asc" } })]);
  const before = await effects();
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
  async function prepare(revision: number) {
    const result = await send(review(revision));
    assert.ok(result?.status === "review");
    const { reviewed, reviewRef } = result;
    assert.equal(reviewed.audience, "project");
    assert.equal(reviewed.edition, "estio");
    assert.equal(reviewed.classificationRevision, revision);
    assert.equal(reviewed.eventId, eventId);
    assert.doesNotMatch(JSON.stringify(result), /private[-_]|authorId|captureBinding|evidenceDigest|clerk|session/i);
    return { action: "confirm", consent: "share-with-project", reviewed, reviewRef };
  }

  await t.test("only a current request gives a review. Neither filing nor review shares anything", async () => {
    assert.deepEqual(await send(review(1)), conflict);
    for (const disposition of ["idea", "undecided"]) {
      assert.deepEqual(await send(review(await fileUnder(add, disposition))), conflict);
    }
    const rev = await fileUnder(add);
    const cmd = await prepare(rev);
    assert.deepEqual(await send(review(rev - 1)), conflict);
    await fileUnder(search);
    assert.deepEqual(await send(cmd), conflict);
    const removed = await fileUnder(null);
    assert.deepEqual(await send(review(removed)), conflict);
    assert.deepEqual(await count(), [0, 0]);
  });
  const rev = await fileUnder(add);
  await t.test("exact explicit sharing binds all four strings, identity, audience, session and issuance", async () => {
    const cmd = await prepare(rev);
    const { reviewed } = cmd, f = reviewed.feedback, d = reviewed.decision;
    assert.deepEqual(reviewed.feature, { id: add, revision: 2, app: "both", name: "Add source", purpose: "Add source" });
    for (const patch of [{ consent: undefined }, { consent: true }, { action: "approve" }, { actor: admin },
      { projectId }, { reviewed: { ...reviewed, edition: "substo" } }, { reviewed: { ...reviewed, audience: "private" } },
      { reviewed: { ...reviewed, policyVersion: 2 } }]) assert.deepEqual(await send({ ...cmd, ...patch }), invalid);
    for (const patch of [{ feedback: undefined }, { decision: { ...decision, reason: " " } },
      { feedback: { ...feedback, text: "😀".repeat(2001) } }, { feedback: { ...feedback, reason: "\u0000" } }]) {
      assert.deepEqual(await send({ ...review(rev), ...patch }), invalid);
    }
    const large = { text: "a" + "\u0001".repeat(2700), reason: "b" + "\u0002".repeat(2700) };
    const nearLimit = { ...review(rev), feedback: large, decision: large };
    assert.ok(Buffer.byteLength(JSON.stringify(nearLimit)) < 65536);
    assert.deepEqual(await send(nearLimit), invalid);
    assert.deepEqual(await libraryGuidance(request({ url: associationUrl, headers,
      body: JSON.stringify(cmd).replace("{", '{"consent":"wrong",') }), deps), invalid);
    for (const patch of [{ consentId: randomUUID() }, { classificationRevision: rev - 1 },
      { feedback: { ...f, text: feedback.text.trim() } }, { feedback: { ...f, reason: feedback.reason.normalize() } },
      { feedback: { ...f, submissionId: randomUUID() } }, { decision: { ...d, text: original.goal } },
      { decision: { ...d, reason: "Private-reason" } }, { decision: { ...d, eventId: f.eventId } },
      { feature: { ...reviewed.feature, id: search } }, { feature: { ...reviewed.feature, revision: 3 } }]) {
      assert.deepEqual(await send({ ...cmd, reviewed: { ...reviewed, ...patch } }), conflict);
    }
    assert.deepEqual(await send({ ...cmd, reviewRef: (await prepare(rev)).reviewRef }), conflict);
    assert.deepEqual(await libraryGuidance(make(cmd), { ...deps, key: createSecretKey(randomBytes(32)) }), conflict);
    session.userId = "second";
    assert.equal(await send(cmd), null);
    session.userId = "clerk";
    session.sessionId = "replacement";
    assert.deepEqual(await send(cmd), conflict);
    serving.at = "2026-12-19T13:00:00.123457+00:00";
    session.sessionId = "private-session";
    assert.deepEqual(await send(cmd), conflict);
    serving.at = release.at;
    assert.deepEqual(await count(), [0, 0]);
  });

  await t.test("a wait cannot hide a missing alternative, changed confirmation history or publication", async () => {
    const cmd = await prepare(rev);
    const link = await db.buildEdge.findUniqueOrThrow({ where: { id: "contains-" + search } });
    assert.deepEqual(await blocked(ledger, () => send(cmd), async tx => {
      await tx.buildEdge.delete({ where: { id: link.id } });
    }), conflict);
    assert.deepEqual(await send(review(rev)), conflict);
    await db.buildEdge.create({ data: { ...link, evidence: link.evidence! } });
    const node = await db.buildNode.findUniqueOrThrow({ where: { id: search } });
    sql("-c", `UPDATE "BuildNode" SET spec=jsonb_set(spec,'{productIdentity,confirmations,0,actorId}','"other"')
        WHERE id='feature-search'`);
    assert.deepEqual(await send(cmd), conflict);
    await db.buildNode.update({ where: { id: search }, data: { spec: node.spec! } });
    await deny(blocked(ledger, () => send(cmd), async () => { admission.generation = "d".repeat(32); }));
    admission.generation = "c".repeat(32);
    assert.deepEqual(await count(), [0, 0]);
  });

  await t.test("session, membership and account changes before or after inserts block the entire operation", async () => {
    const cmd = await prepare(rev);
    await deny(blocked(ledger, () => send(cmd), async () => { session.sessionId = "changed"; }));
    session.sessionId = "private-session";
    await deny(blocked(ledger, () => send(cmd), async tx => {
      await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='private-admin'`;
    }));
    await deny(send(cmd));
    sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    assert.deepEqual(await send(cmd), conflict);
    const next = await prepare(rev);
    await deny(blocked('LOCK TABLE "BuildReviewGuidanceConsent" IN SHARE MODE', () => send(next), async tx => {
      await tx.$executeRaw`UPDATE "User" SET "platformRole"='STANDARD' WHERE id='private-admin'`;
    }));
    sql("-c", `UPDATE "User" SET "platformRole"='PLATFORM_ADMIN' WHERE id='private-admin'`);
    assert.deepEqual(await count(), [0, 0]);
  });

  await t.test("failure after each of the four inserts leaves no partial history", async () => {
    const cmd = await prepare(rev);
    // A sequence survives rollback and proves the precise failure point was reached.
    sql("-c", `CREATE SEQUENCE writes;
      CREATE FUNCTION fail_write() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
      BEGIN IF nextval('writes') = TG_ARGV[0]::int THEN RAISE EXCEPTION 'fixture failure'; END IF; RETURN NEW; END $$`);
    for (const n of [1, 2, 3, 4]) {
      sql("-c", `ALTER SEQUENCE writes RESTART;
        CREATE TRIGGER fail_write AFTER INSERT ON guidance_evidence.original FOR EACH ROW EXECUTE FUNCTION fail_write('${n}');
        CREATE TRIGGER fail_write AFTER INSERT ON "BuildMemoryEvent" FOR EACH ROW EXECUTE FUNCTION fail_write('${n}');
        CREATE TRIGGER fail_write AFTER INSERT ON "BuildReviewGuidanceConsent" FOR EACH ROW EXECUTE FUNCTION fail_write('${n}')`);
      try {
        await deny(send(cmd));
        assert.equal(sql("-Atc", "SELECT count(*) FROM guidance_evidence.original").toString().trim(), "0");
        assert.equal(sql("-Atc", "SELECT last_value FROM writes").toString().trim(), String(n));
        assert.deepEqual(await count(), [0, 0]);
      } finally {
        sql("-c", 'DROP TRIGGER fail_write ON guidance_evidence.original; DROP TRIGGER fail_write ON "BuildMemoryEvent"; DROP TRIGGER fail_write ON "BuildReviewGuidanceConsent"');
      }
    }
    let checks = 0;
    await deny(libraryGuidance(make(cmd), { ...deps, readAdmission: async tx => {
      if (tx && ++checks === 2) {
        assert.equal(await tx.buildReviewGuidanceConsent.count(), 1);
        session.sessionId = "late";
      }
      return deps.readAdmission(tx);
    } }));
    assert.equal(checks, 2);
    session.sessionId = "private-session";
    assert.deepEqual(await count(), [0, 0]);
  });

  const submitted = await prepare(rev);
  const { reviewed: { consentId, feedback: f, decision: d } } = submitted;
  await t.test("the internal pair append rejects autocommit and copied grants", async () => {
    await deny(appendOwnerDecisionPair(db, admin, submitted.reviewed.feature, f, d));
    await deny(db.$transaction(tx => appendOwnerDecisionPair(tx, { ...admin }, submitted.reviewed.feature, f, d)));
    assert.deepEqual(await count(), [0, 0]);
  });

  await t.test("concurrent confirmations share one receipt. A changed repeat cannot read it", async () => {
    const [a, b, changed] = await Promise.all([send(submitted), send(submitted), send({ ...submitted,
      reviewed: { ...submitted.reviewed, decision: { ...d, reason: "Changed after review" } } })]);
    assert.deepEqual(changed, conflict);
    assert.deepEqual(a, b);
    const consent = await db.buildReviewGuidanceConsent.findFirstOrThrow();
    assert.deepEqual(a, { status: "saved", consentId, recordedAt: consent.recordedAt.toISOString() });
    assert.equal(consent.classificationRevision, rev);
    assert.equal(consent.feedbackEventId, f.eventId);
    assert.equal(consent.draftEventId, d.eventId);
    assert.deepEqual(await count(), [2, 1]);
    const rows = await db.buildMemoryEvent.findMany({ orderBy: { position: "asc" } });
    assert.deepEqual(rows.map(({ text, reason }) => ({ text, reason })), [feedback, decision]);
    assert.ok(rows.every(r => r.app === "estio" && r.actorId === admin.internalUserId && r.subjectId === add && r.revision === 1));
    assert.equal(rows[1].evidenceRecordId, f.recordId);
    assert.equal(rows[1].evidenceRevision, 1);
    assert.equal(rows[1].kind, "decision");
    assert.equal(rows[1].action, "draft");
  });

  await t.test("even a second authentic review with a colliding consent ID cannot claim the winner", async t => {
    t.mock.method(require("node:crypto"), "randomUUID", () => consentId, { times: 1 });
    const collision = await prepare(rev);
    assert.equal(collision.reviewed.consentId, consentId);
    assert.notEqual(collision.reviewed.decision.eventId, d.eventId);
    const [winner, loser] = await Promise.all([send(submitted), send(collision)]);
    assert.equal(winner?.status, "saved");
    assert.deepEqual(loser, conflict);
    assert.deepEqual(await count(), [2, 1]);
  });

  const target = { subjectId: add, nodeRevision: 2, kind: "feature", app: "estio" } as const;
  const checkPublic = (value: unknown) => {
    const data = JSON.stringify(value);
    assert.doesNotMatch(data, /private[-_]|reviewRef|consent|authorId|actorId|captureBinding|evidenceDigest|clerk/i);
    for (const token of [consentId, eventId, f.submissionId, submitted.reviewRef, original.requestFingerprint]) {
      assert.equal(data.includes(token), false);
    }
  };
  const { POST } = await import("../../app/api/build/product-memory/route");
  type Command = Parameters<typeof writeOwnerMemory>[1]["command"];
  const accept = { action: "accept", eventId: randomUUID(), recordId: d.recordId, reason: "Ordinary review",
    draftEventId: d.eventId, expectedRevision: 1, activeRevision: null } as const;
  const draft = { ...d, action: "draft", kind: "decision", expectedRevision: 0,
    feedbackRecordId: f.recordId, feedbackRevision: 1 } as const;
  const direct = (command: Command, nodeRevision = 2) =>
    writeOwnerMemory(make({}), { target: { ...target, nodeRevision }, command });
  const rejected = { message: "Product memory changed or invalid" };
  async function rejectHttp(command: object, nodeRevision = 2, status = 409) {
    const response = await POST(make({ action: "write", target: { ...target, nodeRevision }, command },
      origin + "/api/build/product-memory"));
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const errors: Record<number, string> = { 400: "Invalid product memory request", 403: "Forbidden",
      409: "Product memory conflict", 503: "Product memory unavailable" };
    assert.deepEqual(await response.json(), { error: errors[status] });
  }

  await t.test("ordinary review, edit, draft replay and new citations fail without disclosing the link", async () => {
    const page = await readOwnerMemory(target, admin);
    const edit = { action: "edit", expectedRevision: 1, eventId: randomUUID(), recordId: d.recordId,
      feedbackRecordId: f.recordId, feedbackRevision: 1, text: "Replace the rule.", reason: "Change" } as const;
    for (const command of [accept, { ...accept, action: "dismiss" }, edit, draft,
      { ...draft, eventId: randomUUID(), recordId: randomUUID() },
      { ...draft, eventId: randomUUID(), recordId: randomUUID(), kind: "goal" }] as const) {
      await Promise.all([assert.rejects(direct(command), rejected), rejectHttp(command)]);
    }
    await rejectHttp({ ...accept, recordId: randomUUID() });
    for (const patch of [{ consentId }, { reviewRef: submitted.reviewRef }, { mode: "new" }, { bypass: true }]) {
      await assert.rejects(direct({ ...accept, ...patch }), rejected);
      await rejectHttp({ ...accept, ...patch }, 2, 400);
    }
    session.userId = "second";
    try { await rejectHttp(accept); }
    finally { session.userId = "clerk"; }
    assert.deepEqual(await readOwnerMemory(target, admin), page);
    assert.deepEqual(await count(), [2, 1]);
    assert.equal((await send(submitted))?.status, "saved");
  });

  await t.test("a blocked lookup cannot expose a conflict after revocation or fall back on missing storage", async () => {
    await blocked('LOCK TABLE "BuildReviewGuidanceConsent" IN ACCESS EXCLUSIVE MODE',
      () => rejectHttp(accept, 2, 403), async tx => {
        await tx.$executeRaw`UPDATE "User" SET "platformRole"='STANDARD' WHERE id='private-admin'`;
      });
    sql("-c", `UPDATE "User" SET "platformRole"='PLATFORM_ADMIN' WHERE id='private-admin';
      ALTER TABLE "BuildReviewGuidanceConsent" RENAME TO fixture_private`);
    try {
      await assert.rejects(direct(accept), { message: "Product memory unavailable" });
      await rejectHttp(accept, 2, 503);
      assert.deepEqual((await readOwnerMemory(target)).items.map(item => item.status), ["recorded", "draft"]);
    } finally { sql("-c", 'ALTER TABLE fixture_private RENAME TO "BuildReviewGuidanceConsent"'); }
  });

  await t.test("pending is visible in Product alone. Neither edition receives new agent guidance", async () => {
    const pending = await readPendingDecisions(admin);
    assert.deepEqual(pending, { status: "complete", items: [{ target, kind: "decision", recordId: d.recordId,
      eventId: d.eventId, revision: 1, position: 2 }] });
    checkPublic(pending);
    const view = await readOwnerMemory(target, admin);
    checkPublic(view);
    assert.deepEqual(view.items.map(item => item.status), ["recorded", "draft"]);
    assert.ok(view.items.every(item => !item.current && item.activeRevision === null));
    for (const app of ["substo", "both"] as const) {
      assert.deepEqual((await readOwnerMemory({ ...target, app }, admin)).items, []);
    }
    for (const app of ["estio", "substo"] as const) {
      const result = await readAgentBriefing({ app, question: "Improve imports.", selection: { id: add, app, revision: 2 } });
      assert.ok("scopes" in result);
      assert.equal(result.reason, "no-accepted-memory");
      assert.deepEqual(result.scopes.flatMap(scope => scope.accepted), []);
      checkPublic(result);
      for (const token of [f.recordId, d.recordId, f.text, d.text, f.reason, d.reason]) {
        assert.equal(result.promptBlock.includes(token), false);
      }
    }
  });

  await t.test("the ordinary writer retains its contract. A new consent never adopts existing events", async () => {
    const write = (body: typeof f, app: "estio" | "substo") => writeOwnerMemory(make({}), {
      target: { ...target, app }, command: { ...body, action: "feedback", expectedRevision: 0 },
    }, admin);
    assert.equal((await write(f, "estio")).duplicate, true);
    await assert.rejects(write({ ...f, reason: "changed" }, "estio"), /Product memory/);
    const same = await prepare(rev);
    assert.equal((await write(same.reviewed.feedback, "estio")).duplicate, false);
    assert.deepEqual(await send(same), conflict);
    const collision = await prepare(rev);
    const other = { ...feedback, submissionId: randomUUID(), recordId: randomUUID(),
      eventId: collision.reviewed.decision.eventId };
    assert.equal((await write(other, "substo")).duplicate, false);
    const prior = await count();
    assert.deepEqual(await Promise.all([send(collision), send(collision)]), [conflict, conflict]);
    assert.deepEqual(await count(), prior);
    assert.equal(await db.buildMemoryEvent.count({ where: { eventId: collision.reviewed.feedback.eventId } }), 0);
    assert.equal((await write(other, "substo")).duplicate, true);
  });

  const lost = await prepare(rev);
  const stale = await prepare(rev);
  await t.test("session replacement during deferred commit suppresses the response while locks protect all histories", async () => {
    sql("-c", `CREATE FUNCTION hold_commit() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN PERFORM pg_advisory_xact_lock(853002); RETURN NEW; END $$;
      CREATE CONSTRAINT TRIGGER hold_commit AFTER INSERT ON "BuildReviewGuidanceConsent"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION hold_commit()`);
    try {
      await deny(blocked("SELECT pg_advisory_xact_lock(853002)", () => send(lost), async tx => {
        for (const table of ["User", "BuildOrigin", "BuildProjectMember", "BuildEdition", "BuildProject", "effects"]) {
          const locked = await tx.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM "${table}" FOR UPDATE SKIP LOCKED`);
          assert.ok(locked.length < Number(sql("-Atc", `SELECT count(*) FROM "${table}"`)));
        }
        session.sessionId = "later-session";
      }));
    } finally { sql("-c", 'DROP TRIGGER hold_commit ON "BuildReviewGuidanceConsent"'); }
    assert.deepEqual(await count(), [6, 2]);
  });

  await t.test("exact authorized recovery survives reconnect, correction, removal, rename and later publication", async () => {
    await db.$disconnect();
    const id = lost.reviewed.consentId;
    const saved = await db.buildReviewGuidanceConsent.findUniqueOrThrow({ where: { projectId_consentId: { projectId, consentId: id } } });
    const receipt = { status: "saved", consentId: id, recordedAt: saved.recordedAt.toISOString() };
    assert.deepEqual(await send(lost), receipt);
    session.userId = "second";
    assert.equal(await send(lost), null);
    session.userId = "clerk";
    await deny(blocked('SELECT 1 FROM "BuildProjectMember" FOR UPDATE', () => send(lost), async tx => {
      await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='private-admin'`;
    }));
    await deny(send(lost));
    sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    await fileUnder(search);
    await fileUnder(null);
    await rename(add, 2, "Import video");
    serving.at = "2026-12-19T13:00:00.123457+00:00";
    assert.deepEqual(await send(stale), conflict);
    assert.deepEqual(await send(lost), receipt);
    assert.deepEqual(await send({ ...lost, reviewed: { ...lost.reviewed, feedback: f } }), conflict);
    assert.deepEqual(await count(), [6, 2]);
    assert.deepEqual(await db.buildReviewNote.findUnique({ where: { projectId_eventId: { projectId, eventId } } }), original);
    assert.deepEqual(await effects(), before);
  });

  await t.test("correction, removal, rename and revoked membership never free the original decision", async () => {
    const receipt = await send(submitted);
    assert.equal(receipt?.status, "saved");
    const pending = await readPendingDecisions(admin);
    const currentTarget = { ...target, nodeRevision: 3 };
    const page = await readOwnerMemory(currentTarget);
    await assert.rejects(direct(accept, 3), rejected);
    await rejectHttp(accept, 3);
    sql("-c", `UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='private-admin'`);
    try {
      await rejectHttp(accept, 3);
      await deny(send(submitted));
    } finally { sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt"=NULL'); }
    assert.deepEqual(await send(submitted), receipt);
    assert.deepEqual(await readPendingDecisions(admin), pending);
    assert.deepEqual(await readOwnerMemory(currentTarget), page);
    for (const app of ["estio", "substo"] as const) {
      const briefing = await readAgentBriefing({ app, question: "Improve imports.", selection: { id: add, app, revision: 3 } });
      assert.ok("scopes" in briefing);
      assert.deepEqual(briefing.scopes.flatMap(scope => scope.accepted), []);
      assert.equal(briefing.promptBlock.includes(d.text), false);
      checkPublic(briefing);
    }
  });

  await t.test("a malformed later event blocks receipt recovery and new appends", async () => {
    const next = await prepare(await fileUnder(add));
    const first = await db.buildMemoryEvent.findUniqueOrThrow({ where: { projectId_eventId: { projectId, eventId: f.eventId } } });
    const sourceId = "owner-v1:" + "a".repeat(64);
    // Structurally valid row with the wrong original owner snapshot.
    await db.buildMemoryEvent.create({ data: { ...first, eventId: randomUUID(), recordId: randomUUID(),
      position: BigInt(6), sourceId, evidenceSourceId: sourceId } });
    await deny(send(lost));
    await deny(send(next));
    assert.deepEqual(await count(), [7, 2]);
  });
  assert.equal(network.mock.callCount(), 0);
});
