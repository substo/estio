import assert from "node:assert/strict";
import { createSecretKey, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient, type BuildReviewGuidanceReview } from "@prisma/client";
import { associationUrl } from "../auth/association-request";
import { BuildForbidden } from "./project-access";
import type { OriginalGuidance, OwnerReviewDependencies } from "./review-guidance-owner";
import { guidanceReviewFixture } from "./review-guidance.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const conflict = { status: "conflict" }, invalid = { status: "invalid" };
const role = "estio_guidance_review";
const grant = `GRANT EXECUTE ON FUNCTION public.build_review_guidance(jsonb) TO ${role}`;

// Disposable cluster only. Owner-defined reads take the exact locks without
// granting UPDATE on identity or project tables. No receipt policy or bypass.
const permissions = `
  CREATE ROLE ${role} LOGIN NOINHERIT;
  ${grant};
  GRANT SELECT (id,"authRealm","clerkId","platformRole",xmin) ON "User" TO ${role};
  GRANT SELECT ("projectId","userId",role,"revokedAt","reviewVersion") ON "BuildProjectMember" TO ${role};
  GRANT SELECT ("projectId",origin,"editionKey",environment,xmin) ON "BuildOrigin" TO ${role};
  GRANT SELECT ("projectId",key,xmin) ON "BuildEdition" TO ${role};
  GRANT SELECT (id,"projectId",revision,spec) ON "BuildNode" TO ${role};
  GRANT SELECT (id,"projectId","fromId","toId",kind,evidence) ON "BuildEdge" TO ${role};
  GRANT SELECT (id,"projectId",worker) ON "BuildControl" TO ${role};
  GRANT SELECT ON "BuildReviewNote","BuildReviewNoteAssociation","BuildReviewGuidanceConsent","BuildMemoryEvent" TO ${role};
  CREATE FUNCTION fixture_project() RETURNS SETOF int LANGUAGE sql SECURITY DEFINER
    SET search_path=pg_catalog,pg_temp SET row_security=off AS $$
    SELECT 1 FROM public."BuildProject" WHERE id='estio-pilot' FOR UPDATE $$;
  CREATE FUNCTION fixture_owner_lock(text) RETURNS SETOF int LANGUAGE sql SECURITY DEFINER
    SET search_path=pg_catalog,pg_temp SET row_security=off AS $$
    SELECT 1 FROM public."BuildProjectMember" m JOIN public."User" u ON u.id=m."userId"
      JOIN public."BuildOrigin" o USING ("projectId") JOIN public."BuildEdition" e USING ("projectId")
      WHERE m."projectId"='estio-pilot' AND u.id=$1 AND o.origin='https://estio.co'
        AND o.environment='production' AND e.key=o."editionKey" AND e.key='estio' FOR SHARE $$;
  CREATE FUNCTION fixture_receipt(uuid) RETURNS SETOF public."BuildReviewGuidanceReview" LANGUAGE sql SECURITY DEFINER
    SET search_path=pg_catalog,pg_temp SET row_security=off AS $$
    SELECT * FROM public."BuildReviewGuidanceReview" WHERE "projectId"='estio-pilot' AND "consentId"=$1 $$;
  ALTER FUNCTION fixture_project() OWNER TO fixture_owner;
  ALTER FUNCTION fixture_owner_lock(text) OWNER TO fixture_owner;
  ALTER FUNCTION fixture_receipt(uuid) OWNER TO fixture_owner;
  REVOKE ALL ON FUNCTION fixture_project(),fixture_owner_lock(text),fixture_receipt(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION fixture_project(),fixture_owner_lock(text),fixture_receipt(uuid) TO ${role};
  CREATE TABLE admission (id int PRIMARY KEY);
  INSERT INTO admission VALUES (1);
  CREATE FUNCTION fixture_admission() RETURNS SETOF int LANGUAGE sql SECURITY DEFINER
    SET search_path=pg_catalog,pg_temp SET row_security=off AS $$
    SELECT id FROM public.admission WHERE id=1 FOR SHARE $$;
  ALTER TABLE admission OWNER TO fixture_owner;
  ALTER FUNCTION fixture_admission() OWNER TO fixture_owner;
  REVOKE ALL ON FUNCTION fixture_admission() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION fixture_admission() TO ${role};`;

test("separate Library owner confirmation uses the restricted login throughout", { skip: !bin }, async t => {
  const { db, sql, admin, request, session, blocked, url, original, fileUnder, make, rename, send, readAgentBriefing,
    writeOwnerMemory, eventId, projectId, add, search, feedback, decision, release, ledger, headers, pageId } =
    await guidanceReviewFixture(t, bin!);
  const { libraryGuidanceOwnerReview } = await import("./review-guidance-owner");
  const { libraryAssociationSnapshot } = await import("./review-note-features");
  const { readLibraryReviewNote } = await import("./review-note-history");
  const authorId = admin.internalUserId;
  sql("-c", permissions);
  const client = new PrismaClient({ datasourceUrl: url.replace("fixture@", role + "@") });
  t.after(() => client.$disconnect());
  const originals = new Map<string, OriginalGuidance>();
  const proofs = new Map<string, Parameters<OwnerReviewDependencies["issue"]>[1]>();
  const admission = { open: true as const, generation: "e".repeat(32), serving: { ...release, at: String(release.at) } };
  const deps: OwnerReviewDependencies = {
    client, key: createSecretKey(randomBytes(32)),
    async readRelease() { return release; },
    async lockProject(tx) {
      return (await tx.$queryRaw<unknown[]>`SELECT * FROM public.fixture_project()`).length === 1;
    },
    async lockOwner(tx, id) {
      return (await tx.$queryRaw<unknown[]>`SELECT * FROM public.fixture_owner_lock(${id})`).length === 1;
    },
    async readReceipt(tx, id) {
      const rows = await tx.$queryRaw<BuildReviewGuidanceReview[]>`SELECT * FROM public.fixture_receipt(${id}::uuid)`;
      assert.ok(rows.length <= 1);
      return rows[0] ?? null;
    },
    async readAdmission(tx) {
      if (tx) {
        const rows = await tx.$queryRaw<unknown[]>`SELECT 1 FROM public.fixture_admission()
          WHERE current_setting('transaction_isolation')='read committed'
            AND current_user=session_user AND session_user='estio_guidance_review'`;
        assert.equal(rows.length, 1);
      }
      return admission;
    },
    async readOriginal(scope, id) {
      assert.deepEqual(scope, { projectId, authorId, eventId, editionKey: "estio" });
      return originals.get(id) ?? null;
    },
    async issue(id, proof) {
      if (proofs.has(id)) return false;
      proofs.set(id, proof);
      return true;
    },
    async lookup(id) { return proofs.get(id) ?? null; },
    async claim(id, issued) {
      const proof = proofs.get(id);
      if (!proof || proof.issued !== issued || proof.claimed) return false;
      proofs.set(id, { ...proof, claimed: true });
      return true;
    },
  };
  const run = (body: object, overrides: Partial<OwnerReviewDependencies> = {}) =>
    libraryGuidanceOwnerReview(make(body), { ...deps, ...overrides });
  const deny = (task: Promise<unknown>) => assert.rejects(task, BuildForbidden);
  const counts = () => Promise.all([db.buildMemoryEvent.count(), db.buildReviewGuidanceReview.count(), db.buildGuidancePermit.count()]);
  await fileUnder(search);
  const classificationRevision = await fileUnder(add);
  const note = await readLibraryReviewNote(eventId);
  assert.ok(note);
  const { identity } = await libraryAssociationSnapshot(db, projectId, note);
  assert.ok(identity);
  const filings = await db.buildReviewNoteAssociation.findMany({ where: { eventId }, orderBy: { revision: "asc" } });
  async function submit(text: string): Promise<OriginalGuidance> {
    const prepared = await send({ action: "review", eventId, classificationRevision, feedback, decision: { ...decision, text } });
    assert.ok(prepared?.status === "review");
    const { reviewed, reviewRef } = prepared;
    assert.equal((await send({ action: "confirm", consent: "share-with-project", reviewed, reviewRef }))?.status, "saved");
    const { feedback: f, draft, ...consent } = await db.buildReviewGuidanceConsent.findFirstOrThrow({
      where: { consentId: reviewed.consentId }, include: { feedback: true, draft: true } });
    const retained = { copy: reviewed, capture: original, filings, identity: identity!, clerkUserId: admin.clerkUserId,
      consent, feedback: f, draft };
    originals.set(draft.eventId, retained);
    return retained;
  }
  const a = await submit(decision.text), d = await submit("Discard the annotations."), pending = await submit("Keep both.");
  const reason = '  Keep "Café", Cafe\u0301 and 📝.\r\n';
  const intent = (row = a, outcome = "accept") => ({ action: "preview", eventId, classificationRevision,
    draftEventId: row.draft.eventId, outcome, reason });
  async function prepare(row = a, outcome = "accept") {
    const preview = await run(intent(row, outcome));
    assert.ok(preview?.status === "preview");
    return { action: "confirm", reviewed: preview.reviewed, consent: "publish-review-reason" };
  }
  const recover = ({ reviewed }: Awaited<ReturnType<typeof prepare>>) => ({ action: "recover", reviewed });

  await t.test("authorize before body and evidence, reject impersonation and a privileged connection", async () => {
    const unread = async (req: Request, overrides: Partial<OwnerReviewDependencies> = {}) => {
      await deny(libraryGuidanceOwnerReview(req, { ...deps, ...overrides }));
      assert.equal(req.bodyUsed, false);
    };
    await unread(make(intent()), { client: db });
    await unread(make(intent()), { readAdmission: async () => null });
    await unread(make(intent()), { readRelease: async () => null });
    await unread(make(intent()), { readRelease: async () => ({ ...release, slot: "green" }) });
    await unread(make(intent(), associationUrl + "?edition=estio"));
    await unread(request({ url: associationUrl, headers: { ...headers, origin: "https://substo.com" } }));
    session.actor = {};
    await unread(make(intent()));
    session.actor = null;
    session.sessionStatus = "pending";
    await unread(make(intent()));
    session.sessionStatus = "active";
    session.userId = "second";
    assert.equal(await run(intent()), null);
    session.userId = "clerk";
    await assert.rejects(client.buildReviewGuidanceReview.findMany(), /permission denied/);
    await assert.rejects(client.buildGuidancePermit.findMany(), /permission denied/);
    await assert.rejects(client.buildMemoryEvent.create({ data: a.draft }), /permission denied/);
    await assert.rejects(client.$executeRaw`UPDATE "User" SET "platformRole"='STANDARD'`, /permission denied/);
    assert.deepEqual(await counts(), [6, 0, 0]);
  });

  await t.test("a replacement session during body reading cannot select the original evidence", async () => {
    let reads = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        session.sessionId = "replaced-during-body";
        controller.enqueue(new TextEncoder().encode(JSON.stringify(intent())));
        controller.close();
      },
    }, { highWaterMark: 0 });
    const req = request({ url: associationUrl, headers, body });
    await deny(libraryGuidanceOwnerReview(req, { ...deps, async readOriginal() { reads++; return a; } }));
    assert.equal(req.bodyUsed, true);
    assert.equal(reads, 0);
    session.sessionId = "private-session";
  });

  await t.test("exact display, original source, pending citation, independent review and no private proof", async () => {
    const cmd = await prepare(), { reviewed: r } = cmd;
    const { submissionId, ...f } = a.copy.feedback;
    assert.deepEqual(r.feedback, { ...f, revision: 1 });
    assert.deepEqual(r.decision, { ...a.copy.decision, revision: 1, kind: "decision", status: "pending",
      citation: { recordId: f.recordId, revision: 1 } });
    assert.equal(r.activeRevision, null);
    assert.equal(r.audience, "project");
    assert.equal(r.reason, reason);
    assert.equal(r.edition, "estio");
    assert.deepEqual(r.feature, a.copy.feature);
    assert.doesNotMatch(JSON.stringify(cmd), /private[-_]|reviewRef|captureBinding|clerk|session|Digest|sourceId/i);
    for (const token of [submissionId, a.consent.consentId, original.captureBinding]) assert.ok(!JSON.stringify(cmd).includes(token));
    for (const patch of [{ outcome: "supersede" }, { reason: " " }, { reason: "\0" }, { actor: admin }, { approved: true }]) {
      assert.deepEqual(await run({ ...intent(), ...patch }), invalid);
    }
    assert.deepEqual(await libraryGuidanceOwnerReview(request({ url: associationUrl, headers,
      body: JSON.stringify(cmd).replace("{", '{"action":"confirm",') }), deps), invalid);
    assert.deepEqual(await run({ ...cmd, consent: undefined }), invalid);
    for (const patch of [{ activeRevision: 2 }, { audience: "private" }, { edition: "substo" }, { outcome: "supersede" }]) {
      assert.deepEqual(await run({ ...cmd, reviewed: { ...r, ...patch } }), invalid);
    }
    for (const patch of [{ outcome: "dismiss" }, { reason: reason.trim() }, { reviewEventId: randomUUID() },
      { classificationRevision: 1 }, { draftEventId: d.draft.eventId }, { feature: { ...r.feature, revision: 3 } },
      { feedback: { ...r.feedback, text: f.text.trim() } }, { feedback: { ...r.feedback, reason: f.reason.normalize() } },
      { decision: { ...r.decision, text: "Other" } }, { decision: { ...r.decision, reason: "Other" } },
      { decision: { ...r.decision, citation: { recordId: randomUUID(), revision: 1 } } }]) {
      assert.deepEqual(await run({ ...cmd, reviewed: { ...r, ...patch } }), conflict);
    }
    assert.deepEqual(await run(recover(cmd)), conflict);
    assert.deepEqual(await run(cmd, { key: createSecretKey(randomBytes(32)) }), conflict);
    assert.deepEqual(await run(cmd, { readOriginal: async () => null }), conflict);
    for (const patch of [{ capture: { ...original, requestFingerprint: "a".repeat(64) } }, { filings: filings.slice(1) },
      { copy: { ...a.copy, feedback: { ...f, submissionId: randomUUID() } } }, { draft: d.draft }]) {
      await deny(run(intent(), { readOriginal: async () => ({ ...a, ...patch }) }));
    }
    assert.deepEqual(await counts(), [6, 0, 0]);
  });

  await t.test("waits cannot hide lost authority, a new generation or a changed release", async () => {
    const cmd = await prepare();
    session.sessionId = "other";
    assert.deepEqual(await run(cmd), conflict);
    session.sessionId = "private-session";
    await deny(blocked(ledger, () => run(cmd), async () => { session.sessionId = "replacement"; }));
    session.sessionId = "private-session";
    await deny(blocked(ledger, () => run(cmd), async () => { admission.generation = "f".repeat(32); }));
    assert.deepEqual(await run(cmd), conflict);
    admission.generation = "e".repeat(32);
    admission.serving.at = "2026-12-19T13:00:00.123457+00:00";
    await deny(run(cmd));
    assert.deepEqual(await run(cmd, { readRelease: async () => admission.serving }), conflict);
    admission.serving.at = release.at;
    await deny(blocked(ledger, () => run(cmd), async tx => {
      await tx.$executeRawUnsafe(`REVOKE EXECUTE ON FUNCTION public.build_review_guidance(jsonb) FROM ${role}`);
    }));
    sql("-c", grant);
    await deny(blocked('SELECT id FROM "BuildProject" FOR UPDATE', () => run(cmd), async tx => {
      await tx.buildProjectMember.updateMany({ where: { userId: authorId }, data: { revokedAt: new Date() } });
    }));
    const unread = make(intent());
    await deny(libraryGuidanceOwnerReview(unread, deps));
    assert.equal(unread.bodyUsed, false);
    sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    assert.deepEqual(await run(cmd), conflict);
    const next = await prepare();
    await deny(blocked('SELECT * FROM admission FOR UPDATE', () => run(next), async tx => {
      await tx.$executeRaw`UPDATE "User" SET "platformRole"='STANDARD' WHERE id=${authorId}`;
    }));
    sql("-c", `UPDATE "User" SET "platformRole"='PLATFORM_ADMIN' WHERE id='private-admin'`);
    assert.deepEqual(await counts(), [6, 0, 0]);
  });

  await t.test("full comparison includes unselected links, page, inventory and invisible confirmation changes", async () => {
    const cmd = await prepare();
    const link = await db.buildEdge.findUniqueOrThrow({ where: { id: "contains-" + search } });
    assert.deepEqual(await blocked(ledger, () => run(cmd), async tx => {
      await tx.buildEdge.delete({ where: { id: link.id } });
    }), conflict);
    assert.deepEqual(await run(intent()), conflict);
    await db.buildEdge.create({ data: { ...link, evidence: link.evidence! } });
    const node = await db.buildNode.findUniqueOrThrow({ where: { id: search } });
    sql("-c", `UPDATE "BuildNode" SET spec=jsonb_set(spec,'{productIdentity,confirmations,0,actorId}','"other"')
        WHERE id='feature-search'`);
    assert.deepEqual(await run(cmd), conflict);
    assert.deepEqual(await run(intent()), conflict);
    await db.buildNode.update({ where: { id: search }, data: { spec: node.spec! } });
    for (const id of [add, pageId]) {
      await db.buildNode.update({ where: { id }, data: { revision: { increment: 1 } } });
      assert.deepEqual(await run(cmd), conflict);
      await db.buildNode.update({ where: { id }, data: { revision: { decrement: 1 } } });
    }
    const control = await db.buildControl.findFirstOrThrow();
    sql("-c", `UPDATE "BuildControl" SET worker=jsonb_set(worker,'{head}','"${"d".repeat(40)}"')`);
    assert.deepEqual(await run(cmd), conflict);
    await db.buildControl.updateMany({ data: { worker: control.worker! } });
    assert.deepEqual(await counts(), [6, 0, 0]);
  });

  await t.test("post-write verification and final authority failures roll back, recovery never appends", async () => {
    for (const failure of ["receipt", "session", "admission"]) {
      const cmd = await prepare();
      let sawWrite = false;
      await deny(run(cmd, {
        async readReceipt(tx, id) {
          const receipt = await deps.readReceipt(tx, id);
          if (receipt) {
            sawWrite = true;
            if (failure === "receipt") return null;
            if (failure === "session") session.sessionId = "late";
            if (failure === "admission") admission.generation = "d".repeat(32);
          }
          return receipt;
        },
      }));
      assert.ok(sawWrite);
      session.sessionId = "private-session";
      admission.generation = "e".repeat(32);
      assert.deepEqual(await run(recover(cmd)), conflict);
      assert.deepEqual(await run(cmd), conflict);
      assert.deepEqual(await counts(), [6, 0, 0]);
    }
  });

  const accept = await prepare(), dismiss = await prepare(d, "dismiss"), other = await prepare(d);
  const reviewEventId = accept.reviewed.reviewEventId;
  await t.test("admission stays locked through commit, delivery denial requires an exact authorized retry", async () => {
    let written = false, held = false;
    await deny(run(accept, {
      async lockOwner(tx, id) {
        await assert.rejects(db.$executeRaw`SELECT id FROM admission FOR UPDATE NOWAIT`, /55P03/);
        held = true;
        return deps.lockOwner(tx, id);
      },
      async readReceipt(tx, id) {
        const receipt = await deps.readReceipt(tx, id);
        if (receipt) written = true;
        return receipt;
      },
      async readAdmission(tx) {
        if (!tx && written) session.sessionId = "after-commit";
        return deps.readAdmission(tx);
      },
    }));
    assert.ok(written && held);
    assert.deepEqual(await counts(), [7, 1, 0]);
    await client.$disconnect();
    const saved = await db.buildMemoryEvent.findFirstOrThrow({ where: { eventId: reviewEventId } });
    const receipt = { status: "saved", reviewEventId, recordedAt: saved.at.toISOString() };
    session.userId = "second";
    assert.equal(await run(recover(accept)), null);
    session.userId = "clerk";
    assert.deepEqual(await run(recover(accept)), receipt);
    assert.deepEqual(await run(accept), receipt);
    assert.deepEqual(await run({ ...recover(accept), reviewed: { ...accept.reviewed, reason: "Changed" } }), conflict);
    assert.deepEqual(await run(recover(accept), { lookup: async () => null }), conflict);
    assert.deepEqual(await run(intent()), conflict);
    assert.deepEqual(await counts(), [7, 1, 0]);
    session.sessionId = "private-session";
  });

  await t.test("concurrent dismissal retries agree, competing approval and supersession fail", async () => {
    const results = await Promise.all([run(dismiss), run(dismiss)]);
    assert.equal(results[0]?.status, "saved");
    assert.deepEqual(...results);
    assert.deepEqual(await run(other), conflict);
    assert.deepEqual(await run(recover(other)), conflict);
    const target = { subjectId: add, nodeRevision: 2, kind: "feature", app: "estio" } as const;
    await assert.rejects(writeOwnerMemory(make({}), { target, command: {
      action: "supersede", eventId: randomUUID(), draftEventId: a.draft.eventId, recordId: a.draft.recordId,
      reason, expectedRevision: 2, activeRevision: 2,
    } }, admin), /changed or invalid/);
    assert.deepEqual(await counts(), [8, 2, 0]);
  });

  async function briefing(revision: number) {
    for (const app of ["estio", "substo"] as const) {
      const result = await readAgentBriefing({ app, question: "Improve imports.", selection: { id: add, app, revision } });
      assert.ok("scopes" in result);
      const common = { projectId, subjectId: add, app };
      assert.deepEqual(result.scopes.flatMap(scope => scope.accepted), app === "substo" ? [] : [{
        kind: "decision", text: decision.text, reason,
        citation: { ...common, recordId: a.draft.recordId, revision: 2 },
        feedbackCitation: { ...common, recordId: a.feedback.recordId, revision: 1 },
      }]);
      for (const marker of [eventId, original.comment, a.consent.consentId, a.copy.feedback.submissionId, d.copy.decision.text,
        "Private-goal", "Private-reason", "Private-outcome", a.consent.consentDigest, reviewEventId]) {
        assert.equal(JSON.stringify(result).includes(marker), false);
      }
    }
  }
  await t.test("real briefing preserves both original citations, excludes dismissal and isolates Substo", () => briefing(2));

  await t.test("a membership revocation after commit withholds even an exact receipt", async () => {
    let checked = false, revoked = false;
    await deny(run(recover(accept), {
      async lockOwner(tx, id) {
        checked = await deps.lockOwner(tx, id);
        return checked;
      },
      async readAdmission(tx) {
        if (checked && !tx) {
          await db.buildProjectMember.updateMany({ where: { userId: authorId }, data: { revokedAt: new Date() } });
          revoked = true;
        }
        return deps.readAdmission(tx);
      },
    }));
    assert.ok(revoked);
    sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    assert.equal((await run(recover(accept)))?.status, "saved");
    assert.deepEqual(await counts(), [8, 2, 0]);
  });

  await t.test("bad later journal entries and missing review evidence block receipts and new reviews", async () => {
    const corrupt = (text: string) => sql("-c", `ALTER TABLE "BuildMemoryEvent" DISABLE TRIGGER build_memory_immutable;
      UPDATE "BuildMemoryEvent" SET reason=$reason$${text}$reason$ WHERE "eventId"='${dismiss.reviewed.reviewEventId}';
      ALTER TABLE "BuildMemoryEvent" ENABLE TRIGGER build_memory_immutable`);
    corrupt("Changed");
    await deny(run(recover(accept)));
    await deny(run(intent(pending)));
    corrupt(reason);
    await deny(run(recover(accept), { readReceipt: async () => null }));
    assert.equal((await run(recover(accept)))?.status, "saved");
  });

  await t.test("correction during wait and removal block both actions, preserve the original decision and receipt", async () => {
    const yes = await prepare(pending), no = await prepare(pending, "dismiss");
    const saved = await run(recover(accept));
    assert.deepEqual(await blocked('SELECT id FROM "BuildProject" FOR UPDATE', () => run(yes), async tx => {
      const { recordedAt, ...row } = filings.at(-1)!;
      await tx.buildReviewNoteAssociation.create({ data: { ...row, revision: 3, expectedRevision: 2,
        changeId: randomUUID(), disposition: "idea" } });
    }), conflict);
    assert.deepEqual(await run(no), conflict);
    await fileUnder(null);
    assert.deepEqual(await run(yes), conflict);
    assert.deepEqual(await run(no), conflict);
    await rename(add, 2, "Import a source");
    admission.generation = "9".repeat(32);
    assert.deepEqual(await run(recover(accept)), saved);
    assert.equal((await run(dismiss))?.status, "saved");
    await briefing(3);
    assert.deepEqual(await counts(), [8, 2, 0]);
    sql("-c", `ALTER TABLE "BuildReviewGuidanceConsent" DISABLE TRIGGER build_guidance_consent_immutable;
      DELETE FROM "BuildReviewGuidanceConsent" WHERE "consentId"='${pending.consent.consentId}';
      ALTER TABLE "BuildReviewGuidanceConsent" ENABLE TRIGGER build_guidance_consent_immutable`);
    await deny(run(yes));
  });
});
