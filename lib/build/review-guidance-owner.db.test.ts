import assert from "node:assert/strict";
import { createSecretKey, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import type { BuildReviewGuidanceReview } from "@prisma/client";
import { associationUrl } from "../auth/association-request";
import { BuildForbidden } from "./project-access";
import type { OriginalGuidance, OwnerReviewDependencies } from "./review-guidance-owner";
import { guidanceReviewFixture } from "./review-guidance.test.fixture";
import { approvalGate, grant, role } from "./review-guidance-admission.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const conflict = { status: "conflict" }, invalid = { status: "invalid" };

test("separate Library owner confirmation uses the restricted login throughout", { skip: !bin }, async t => {
  const fixture = await guidanceReviewFixture(t, bin!);
  const { db, sql, admin, request, session, blocked, original, fileUnder, make, rename, send, readAgentBriefing,
    writeOwnerMemory, eventId, projectId, add, search, feedback, decision, release, ledger, headers, pageId } = fixture;
  const { libraryGuidanceOwnerReview } = await import("./review-guidance-owner");
  const { libraryAssociationSnapshot } = await import("./review-note-features");
  const { readLibraryReviewNote } = await import("./review-note-history");
  const authorId = admin.internalUserId;
  const { client, operator, app, close, open, reopen, generation, setup, waitForLock, restart, restore,
    sampleGrant, revokeSample, install } = await approvalGate(t, fixture);
  const originals = new Map<string, OriginalGuidance>();
  const proofs = new Map<string, Parameters<OwnerReviewDependencies["issue"]>[1]>();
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

  const { readGuidanceAdmission } = await import("./review-guidance-admission");
  await t.test("only the approval login can sample, with no switch, table or impersonation rights", async () => {
    await deny(run(intent()));
    await install();
    assert.equal(await readGuidanceAdmission({ tx: client }), null);
    assert.equal(await client.$transaction(tx => readGuidanceAdmission({ tx }), { isolationLevel: "RepeatableRead" }), null);
    for (const caller of [client, app]) {
      await assert.rejects(close(caller), /permission denied/);
      await assert.rejects(open(randomUUID(), release, caller), /permission denied/);
      for (const statement of ["SELECT * FROM review_admission.gate", "UPDATE review_admission.gate SET generation=NULL",
        "DELETE FROM review_admission.gate", "INSERT INTO review_admission.gate DEFAULT VALUES",
        "TRUNCATE review_admission.gate"]) await assert.rejects(caller.$executeRawUnsafe(statement), /permission denied/);
      const [row] = await caller.$queryRaw<{ isolated: boolean }[]>`
        SELECT NOT EXISTS (SELECT FROM pg_roles WHERE rolname IN
          ('estio_review_operator','estio_review_app','estio_guidance_review','fixture_owner')
          AND rolname <> session_user AND pg_has_role(session_user,oid,'SET')) AS isolated`;
      assert.ok(row.isolated);
    }
    await assert.rejects(app.$queryRaw`SELECT review_admission.sample_guidance()`, /permission denied/);
    await assert.rejects(operator.$queryRaw`SELECT review_admission.sample_guidance()`, /permission denied/);
    await assert.rejects(app.$queryRaw`SELECT public.build_review_guidance('{}')`, /permission denied/);
    await assert.rejects(client.$queryRaw`SELECT review_admission.sample(true)`, /permission denied/);
    const original = await generation();
    for (const [give, take] of [
      ["EXECUTE ON FUNCTION review_admission.sample_guidance()", "PUBLIC"],
      ["EXECUTE ON FUNCTION review_admission.sample_guidance()", "estio_review_app"],
      ["EXECUTE ON FUNCTION public.build_review_guidance(jsonb)", "serving"],
      ["EXECUTE ON FUNCTION review_admission.sample(boolean)", role],
      ["EXECUTE ON FUNCTION review_admission.close_gate()", role],
      ["UPDATE (challenge) ON review_admission.gate", "serving"],
      ["USAGE ON SCHEMA review_admission", "PUBLIC"],
      [role, "estio_review_app"], ["estio_review_app", role],
    ]) {
      setup(`GRANT ${give} TO ${take}`);
      await deny(run(intent()));
      if (give.includes("close_gate")) await assert.rejects(close(client), /Admission unavailable/);
      if (give.includes("sample_guidance")) {
        await assert.rejects(app.$queryRaw`SELECT review_admission.sample_guidance()`, /Admission unavailable/);
      }
      setup(`REVOKE ${give} FROM ${take}`);
      assert.equal(await generation(), original);
    }
    setup(sampleGrant + " WITH GRANT OPTION");
    await deny(run(intent()));
    setup(revokeSample + "; " + sampleGrant);
    assert.equal(await generation(), original);
  });

  await t.test("authorize before body and evidence, reject impersonation and a privileged connection", async () => {
    const unread = async (req: Request, overrides: Partial<OwnerReviewDependencies> = {}) => {
      await deny(libraryGuidanceOwnerReview(req, { ...deps, ...overrides }));
      assert.equal(req.bodyUsed, false);
    };
    await unread(make(intent()), { client: db });
    await unread(make(intent()), { client: app });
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
    await deny(blocked(ledger, () => run(cmd), reopen));
    assert.deepEqual(await run(cmd), conflict);
    const later = { ...release, at: "2026-12-19T13:00:00.123457+00:00" };
    await open(await close(), later);
    await deny(run(cmd));
    assert.deepEqual(await run(cmd, { readRelease: async () => later }), conflict);
    await reopen();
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
    await deny(blocked('SELECT * FROM review_admission.gate FOR UPDATE', () => run(next), async tx => {
      await tx.$executeRaw`UPDATE "User" SET "platformRole"='STANDARD' WHERE id=${authorId}`;
    }));
    sql("-c", `UPDATE "User" SET "platformRole"='PLATFORM_ADMIN' WHERE id='private-admin'`);
    assert.deepEqual(await counts(), [6, 0, 0]);
  });

  await t.test("close wins after preflight and blocks the exact transaction until commit", async () => {
    const cmd = await prepare(), before = await generation();
    let pending!: Promise<void>;
    const token = await operator.$transaction(async operatorTx => {
      let ticket: string | undefined, backend: number | undefined;
      pending = deny(run(cmd, { async lockProject(tx) {
        const result = await deps.lockProject(tx);
        const [row] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
        backend = row.pid;
        ticket = await close(operatorTx);
        return result;
      } }));
      const wait = await waitForLock(role, "estio_review_operator");
      assert.equal(wait.waiter, backend);
      assert.ok(ticket);
      assert.deepEqual(await counts(), [6, 0, 0]);
      return ticket;
    });
    await pending;
    await deny(run(intent()));
    await assert.rejects(operator.$transaction(async tx => {
      await open(token, release, tx);
      throw new Error("interrupted");
    }), /interrupted/);
    await deny(run(cmd));
    await open(token);
    assert.notEqual(await generation(), before);
    assert.deepEqual(await run(cmd), conflict);
    assert.deepEqual(await counts(), [6, 0, 0]);
  });

  await t.test("privilege loss during a gate wait blocks the locked read", async () => {
    await deny(blocked('SELECT * FROM review_admission.gate FOR UPDATE', () => run(intent()), async tx => {
      await tx.$executeRawUnsafe(revokeSample);
    }));
    setup(sampleGrant);
    await generation();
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
            if (failure === "admission") sql("-c", revokeSample);
          }
          return receipt;
        },
      }));
      assert.ok(sawWrite);
      session.sessionId = "private-session";
      sql("-c", sampleGrant);
      assert.deepEqual(await run(recover(cmd)), conflict);
      assert.deepEqual(await run(cmd), conflict);
      assert.deepEqual(await counts(), [6, 0, 0]);
    }
  });

  const accept = await prepare();
  const reviewEventId = accept.reviewed.reviewEventId;
  await t.test("admission stays locked through commit, delivery denial requires an exact authorized retry", async () => {
    const before = await generation();
    setup(`CREATE FUNCTION hold_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_advisory_xact_lock(9017); RETURN NEW; END $$;
      CREATE CONSTRAINT TRIGGER hold_receipt AFTER INSERT ON "BuildReviewGuidanceReview"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION hold_receipt()`);
    let closing: Promise<string> | undefined, backend: number | undefined;
    const save = () => run(accept, { async lockOwner(tx, id) {
      const [row] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      backend = row.pid;
      return deps.lockOwner(tx, id);
    } });
    await deny(blocked("SELECT pg_advisory_xact_lock(9017)", save, async () => {
      closing = close();
      const wait = await waitForLock("estio_review_operator", role);
      assert.equal(wait.blocker, backend);
      assert.deepEqual(await counts(), [6, 0, 0]);
    }));
    assert.ok(closing);
    const ticket = await closing;
    setup('DROP TRIGGER hold_receipt ON "BuildReviewGuidanceReview"; DROP FUNCTION hold_receipt()');
    await deny(run(recover(accept)));
    await open(ticket);
    assert.notEqual(await generation(), before);
    assert.deepEqual(await counts(), [7, 1, 0]);
    await client.$disconnect();
    const saved = await db.buildMemoryEvent.findFirstOrThrow({ where: { eventId: reviewEventId } });
    const receipt = { status: "saved", reviewEventId, recordedAt: saved.at.toISOString() };
    session.userId = "second";
    assert.equal(await run(recover(accept)), null);
    session.userId = "clerk";
    session.sessionId = "fresh-session";
    const locked = { async lockOwner(tx, id) {
      await assert.rejects(db.$executeRaw`SELECT singleton FROM review_admission.gate FOR UPDATE NOWAIT`, /55P03/);
      return deps.lockOwner(tx, id);
    } } satisfies Partial<OwnerReviewDependencies>;
    assert.equal((await run(intent(pending), locked))?.status, "preview");
    assert.deepEqual(await run(recover(accept), locked), receipt);
    assert.deepEqual(await run(accept), receipt);
    assert.deepEqual(await run({ ...recover(accept), reviewed: { ...accept.reviewed, reason: "Changed" } }), conflict);
    assert.deepEqual(await run(recover(accept), { lookup: async () => null }), conflict);
    assert.deepEqual(await run(intent()), conflict);
    assert.deepEqual(await counts(), [7, 1, 0]);
    session.sessionId = "private-session";
  });

  const dismiss = await prepare(d, "dismiss"), other = await prepare(d);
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
    let checked = false, revoked = false, finalRead = false;
    await deny(run(recover(accept), {
      async lockOwner(tx, id) {
        checked = await deps.lockOwner(tx, id);
        return checked;
      },
      async readRelease() {
        if (finalRead) {
          await db.buildProjectMember.updateMany({ where: { userId: authorId }, data: { revokedAt: new Date() } });
          revoked = true;
        }
        finalRead = checked;
        return release;
      },
    }));
    assert.ok(revoked);
    sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    assert.equal((await run(recover(accept)))?.status, "saved");
    assert.deepEqual(await counts(), [8, 2, 0]);
  });

  await t.test("restart and filtered restore require fresh admission and preserve both receipts", async () => {
    const preview = await prepare(pending);
    const saved = await run(recover(accept)), rejected = await run(recover(dismiss));
    assert.equal(saved?.status, "saved");
    assert.equal(rejected?.status, "saved");
    const denied = async () => {
      assert.equal(await readGuidanceAdmission({ client }), null);
      await deny(run(intent(pending)));
      await deny(run(preview));
      await deny(run(recover(accept)));
    };
    const verify = async (before: string) => {
      assert.notEqual(await generation(), before);
      assert.deepEqual(await run(preview), conflict);
      assert.deepEqual(await run(recover(accept)), saved);
      assert.deepEqual(await run(recover(dismiss)), rejected);
      assert.deepEqual(await counts(), [8, 2, 0]);
      await briefing(2);
    };
    const initial = await generation();
    await restart();
    await denied();
    await reopen();
    await verify(initial);
    const next = await generation();
    const pendingAtRestore = await prepare(pending);
    await restore(denied);
    assert.deepEqual(await run(pendingAtRestore), conflict);
    await verify(next);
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
    await reopen();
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
