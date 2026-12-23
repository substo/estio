import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { guidanceUrl } from "../auth/association-request";
import { BuildForbidden } from "./project-access";
import type { OwnerReviewDependencies } from "./review-guidance-owner";
import { fixtureKeys, guidanceReviewFixture } from "./review-guidance.test.fixture";
import { approvalGate, grant, reviewReads, role } from "./review-guidance-admission.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const conflict = { status: "conflict" }, invalid = { status: "invalid" };

test("separate Library owner confirmation uses the restricted login throughout", { skip: !bin }, async t => {
  const fixture = await guidanceReviewFixture(t, bin!);
  const { db, sql, admin, request, session, blocked, original, fileUnder, make, rename, send, readAgentBriefing,
    writeOwnerMemory, eventId, projectId, add, search, feedback, decision, release, ledger, headers, pageId } = fixture;
  const { libraryGuidanceOwnerReview } = await import("./review-guidance-owner");
  const authorId = admin.internalUserId;
  const { client, proofClient, operator, app, close, open, reopen, generation, setup, waitForLock, restart, restore,
    sampleGrant, revokeSample, install } = await approvalGate(t, fixture);
  const deps: OwnerReviewDependencies = {
    ...reviewReads, client, proofClient, originals: fixture.sharing.originals, proofs: fixtureKeys("proof-1"),
    async readRelease() { return release; },
  };
  const run = (body: object, overrides: Partial<OwnerReviewDependencies> = {}) =>
    libraryGuidanceOwnerReview(make(body), { ...deps, ...overrides });
  async function freshProcess(body: object, discard = false, sessionId = "private-session") {
    const child = spawn(process.execPath, ["--import", "tsx", "lib/build/review-guidance-process.test.fixture.ts"],
      { stdio: ["pipe", "pipe", "ignore"] });
    const output: Buffer[] = [];
    child.stdout.on("data", chunk => output.push(chunk));
    const done = new Promise<void>((resolve, reject) => {
      child.on("error", reject);
      child.on("close", code => code === 0 ? resolve() : reject(new Error("Fixture process failed")));
    });
    child.stdin.end(JSON.stringify({ body, discard, sessionId, release, dir: fixture.dir,
      original: deps.originals.active.key.export().toString("hex"), proof: deps.proofs.active.key.export().toString("hex") }));
    await done;
    const bytes = Buffer.concat(output).toString();
    if (discard) { assert.equal(bytes, ""); return null; }
    return JSON.parse(bytes) as Awaited<ReturnType<typeof run>>;
  }
  const deny = (task: Promise<unknown>) => assert.rejects(task, BuildForbidden);
  const counts = () => Promise.all([db.buildMemoryEvent.count(), db.buildReviewGuidanceReview.count(), db.buildGuidancePermit.count()]);
  await fileUnder(search);
  const classificationRevision = await fileUnder(add);
  const filings = await db.buildReviewNoteAssociation.findMany({ where: { eventId }, orderBy: { revision: "asc" } });
  async function submit(text: string) {
    const prepared = await send({ action: "review", eventId, classificationRevision, feedback, decision: { ...decision, text } });
    assert.ok(prepared?.status === "review");
    const { reviewed, reviewRef } = prepared;
    assert.equal((await send({ action: "confirm", consent: "share-with-project", reviewed, reviewRef }))?.status, "saved");
    const { feedback: f, draft, ...consent } = await db.buildReviewGuidanceConsent.findFirstOrThrow({
      where: { consentId: reviewed.consentId }, include: { feedback: true, draft: true } });
    return { copy: reviewed, consent, feedback: f, draft };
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

  await t.test("originals and one-use records have separate restricted logins and no private prose", async () => {
    const share = fixture.sharing.client;
    for (const other of [share, client, app, operator]) {
      await assert.rejects(other.$queryRaw`SELECT * FROM guidance_evidence.issuance`, /permission denied/);
      await assert.rejects(other.$queryRaw`SELECT * FROM guidance_evidence.claim`, /permission denied/);
    }
    for (const other of [app, operator, proofClient]) {
      await assert.rejects(other.$queryRaw`SELECT * FROM guidance_evidence.original`, /permission denied/);
    }
    await assert.rejects(proofClient.buildMemoryEvent.findMany(), /permission denied/);
    await assert.rejects(proofClient.buildReviewNote.findMany(), /permission denied/);
    await assert.rejects(client.$executeRaw`INSERT INTO guidance_evidence.original DEFAULT VALUES`, /permission denied/);
    await assert.rejects(share.$queryRaw`SELECT public.build_review_guidance('{}')`, /permission denied/);
    setup("GRANT SELECT ON guidance_evidence.claim TO estio_guidance_review");
    try { await deny(run(intent())); }
    finally { setup("REVOKE SELECT ON guidance_evidence.claim FROM estio_guidance_review"); }
    setup("GRANT estio_guidance_proof TO serving");
    try { await deny(run(intent())); }
    finally { setup("REVOKE estio_guidance_proof FROM serving"); }
    assert.equal(setup("SELECT count(*) FROM guidance_evidence.original"), "3");
    assert.equal(setup("SELECT has_table_privilege('serving','guidance_evidence.original','SELECT')"), "f");
    const privateRows = setup("SELECT row_to_json(o) FROM guidance_evidence.original o");
    for (const marker of [original.comment, original.goal!, "Private-reason", "Private-outcome", feedback.text,
      decision.text, admin.clerkUserId, admin.internalUserId, session.sessionId]) assert.ok(!privateRows.includes(marker));
    for (const table of ["original", "issuance", "claim"]) {
      await assert.rejects(db.$executeRawUnsafe("DELETE FROM guidance_evidence." + table), /append only/);
    }
  });

  await t.test("signed original rejects missing or altered evidence without minting a replacement", async () => {
    const id = a.consent.consentId;
    const patch = (change: string) => setup(`SET LOCAL session_replication_role=replica;
      UPDATE guidance_evidence.original SET ${change} WHERE consent='${id}'`);
    for (const column of ["comparison", "seal", "submission", "name", "purpose", "app", "key_id"]) {
      const was = setup(`SELECT quote_literal(${column}) FROM guidance_evidence.original WHERE consent='${id}'`);
      const replacement = column === "submission" ? "gen_random_uuid()" : column === "app" ? "'estio'" :
        ["comparison","seal"].includes(column) ? "repeat('a',64)" : "'changed'";
      patch(column + "=" + replacement);
      try { await deny(run(intent())); } finally { patch(column + "=" + was); }
    }
    setup(`ALTER POLICY review ON guidance_evidence.original USING (false)`);
    try { await deny(run(intent())); } finally { setup("ALTER POLICY review ON guidance_evidence.original USING (true)"); }
    assert.equal(setup("SELECT count(*) FROM guidance_evidence.issuance"), "0");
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
    await unread(make(intent(), guidanceUrl + "?edition=estio"));
    await unread(request({ url: guidanceUrl, headers: { ...headers, origin: "https://substo.com" } }));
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
    const issued = () => setup("SELECT count(*) FROM guidance_evidence.issuance");
    const before = issued();
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        session.sessionId = "replaced-during-body";
        controller.enqueue(new TextEncoder().encode(JSON.stringify(intent())));
        controller.close();
      },
    }, { highWaterMark: 0 });
    const req = request({ url: guidanceUrl, headers, body });
    await deny(libraryGuidanceOwnerReview(req, deps));
    assert.equal(req.bodyUsed, true);
    assert.equal(issued(), before);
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
    assert.deepEqual(await libraryGuidanceOwnerReview(request({ url: guidanceUrl, headers,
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
    assert.deepEqual(await run(cmd, { proofs: fixtureKeys("proof-1") }), conflict);
    await deny(run(intent(), { originals: fixtureKeys("original-1") }));
    await deny(run(intent(), { proofClient: client }));
    await deny(run(intent(), { proofClient: db }));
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

  await t.test("parallel previews issue independent IDs, expiry and rotation prevent new claims", async () => {
    const [first, second] = await Promise.all([prepare(), prepare()]);
    assert.notEqual(first.reviewed.reviewEventId, second.reviewed.reviewEventId);
    const rotated = { active: fixtureKeys("proof-2").active, verifyOnly: [deps.proofs.active] };
    assert.deepEqual(await run(first, { proofs: rotated }), conflict);
    const id = second.reviewed.reviewEventId;
    setup(`SET LOCAL session_replication_role=replica;
      UPDATE guidance_evidence.issuance SET issued_at=issued_at+interval '1 second' WHERE event='${id}'`);
    assert.deepEqual(await run(second), conflict);

    // Advance only the age of a valid signed issuance. The real claim query
    // still uses PostgreSQL wall time and the stored, authenticated timestamp.
    const older = proofClient.$extends({ query: {
      async $queryRaw({ args, query }) {
        const rows = await query(args);
        if (Array.isArray(rows) && rows[0]?.now instanceof Date) rows[0].now = new Date(Date.now() - 601000);
        return rows;
      },
    } });
    const preview = await run(intent(), { proofClient: older as typeof proofClient });
    assert.ok(preview?.status === "preview");
    assert.deepEqual(await run({ ...first, reviewed: preview.reviewed }), conflict);
    assert.equal(setup("SELECT count(*) FROM guidance_evidence.claim"), "0");
    assert.deepEqual(await counts(), [6, 0, 0]);
  });

  await t.test("issuance and claim each have one winner without a project lock", async () => {
    const { reviewAttempt } = await import("./review-guidance-evidence");
    const attempt = { event: randomUUID(), original: "f".repeat(64), display: { fixture: true }, command: {},
      authority: "synthetic", admission: {} };
    const issue = () => reviewAttempt(proofClient, deps.proofs, attempt, "issue");
    const results = await Promise.allSettled([issue(), issue()]);
    assert.equal(results.filter(r => r.status === "fulfilled" && r.value).length, 1);
    const claim = () => reviewAttempt(proofClient, deps.proofs, attempt, "claim");
    assert.deepEqual((await Promise.all([claim(), claim()])).sort(), [false, true]);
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
      assert.equal(setup(`SELECT count(*) FROM guidance_evidence.claim WHERE event='${cmd.reviewed.reviewEventId}'`), "1");
      if (failure === "receipt") assert.deepEqual(await freshProcess(cmd), conflict);
      session.sessionId = "private-session";
      sql("-c", sampleGrant);
      assert.deepEqual(await run(recover(cmd)), conflict);
      assert.deepEqual(await run(cmd), conflict);
      assert.deepEqual(await counts(), [6, 0, 0]);
    }
  });

  const cold = await freshProcess({ action: "pending", eventId });
  assert.ok(cold?.status === "pending");
  assert.deepEqual(new Set(cold.proposals.map(p => p.draftEventId)), new Set([a, d, pending].map(p => p.draft.eventId)));
  const reopened = await freshProcess(intent());
  assert.ok(reopened?.status === "preview");
  const accept = { action: "confirm", reviewed: reopened.reviewed, consent: "publish-review-reason" };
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
    assert.deepEqual(await freshProcess(recover(accept), false, "renewed-session"), receipt);
    assert.deepEqual(await run(recover(accept), locked), receipt);
    assert.deepEqual(await run(recover(accept), {
      originals: { active: fixtureKeys("original-2").active, verifyOnly: [deps.originals.active] },
      proofs: { active: fixtureKeys("proof-2").active, verifyOnly: [deps.proofs.active] },
    }), receipt);
    assert.deepEqual(await run(accept), receipt);
    assert.deepEqual(await run({ ...recover(accept), reviewed: { ...accept.reviewed, reason: "Changed" } }), conflict);
    assert.deepEqual(await run(recover(accept), { proofs: fixtureKeys("unknown") }), conflict);
    setup("ALTER POLICY claim ON guidance_evidence.claim USING (false)");
    try {
      assert.deepEqual(await run(recover(accept)), conflict);
      assert.deepEqual(await run(accept), conflict);
    } finally { setup("ALTER POLICY claim ON guidance_evidence.claim USING (true)"); }
    assert.deepEqual(await run(intent()), conflict);
    assert.deepEqual(await counts(), [7, 1, 0]);
    session.sessionId = "private-session";
  });

  const dismiss = await prepare(d, "dismiss"), other = await prepare(d);
  await t.test("concurrent dismissal retries agree, competing approval and supersession fail", async () => {
    const [lost, saved] = await Promise.all([freshProcess(dismiss, true), freshProcess(dismiss)]);
    assert.equal(lost, null);
    assert.equal(saved?.status, "saved");
    assert.deepEqual(await freshProcess(recover(dismiss), false, "replacement"), saved);
    assert.equal(setup(`SELECT count(*) FROM guidance_evidence.claim WHERE event='${dismiss.reviewed.reviewEventId}'`), "1");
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
    await restore(denied, async () => {
      await deny(run(intent(pending)));
      await deny(run(recover(accept)));
    });
    const share = await readGuidanceAdmission({ client: fixture.sharing.client }, "share");
    assert.equal(share?.generation, await generation());
    // The operator restored approval only. Admission cannot give back missing lock grants.
    const { evidenceLogin } = await import("./review-guidance-evidence");
    await deny(evidenceLogin(fixture.sharing.client, "estio_guidance_share"));
    setup(`GRANT EXECUTE ON FUNCTION guidance_evidence.share_lock_project(),
      guidance_evidence.share_lock_feature(text,integer),guidance_evidence.share_lock_owner(text,text) TO estio_guidance_share`);
    await evidenceLogin(fixture.sharing.client, "estio_guidance_share");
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
    const alter = (query: string) => setup("SET LOCAL session_replication_role=replica; " + query);
    for (const [table, column, filter] of [
      ['"BuildReviewNote"', 'comment', `"eventId"='${eventId}'`],
      ['"BuildReviewNoteAssociation"', 'reason', 'revision=1'],
      ['"BuildReviewGuidanceConsent"', '"consentDigest"', `"consentId"='${a.consent.consentId}'`],
      ['guidance_evidence.claim', 'seal', `event='${reviewEventId}'`],
      ['guidance_evidence.issuance', 'fresh', `event='${reviewEventId}'`],
    ]) {
      const was = setup(`SELECT quote_literal(${column}) FROM ${table} WHERE ${filter}`);
      const value = column === '"consentDigest"' ? "'guidance-v1:'||repeat('f',64)" : "repeat('f',64)";
      alter(`UPDATE ${table} SET ${column}=${value} WHERE ${filter}`);
      try {
        if (table.startsWith("guidance_evidence")) assert.deepEqual(await run(recover(accept)), conflict);
        else await deny(run(recover(accept)));
      } finally { alter(`UPDATE ${table} SET ${column}=${was} WHERE ${filter}`); }
      assert.deepEqual(await run(recover(accept)), saved);
    }
    assert.deepEqual(await counts(), [8, 2, 0]);
    sql("-c", `SET LOCAL session_replication_role = replica;
      ALTER TABLE "BuildReviewGuidanceConsent" DISABLE TRIGGER build_guidance_consent_immutable;
      DELETE FROM "BuildReviewGuidanceConsent" WHERE "consentId"='${pending.consent.consentId}';
      ALTER TABLE "BuildReviewGuidanceConsent" ENABLE TRIGGER build_guidance_consent_immutable`);
    assert.deepEqual(await run(yes), conflict);
  });
});
