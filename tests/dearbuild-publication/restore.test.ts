import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { shareUrl } from "../../lib/auth/association-request";
import { BuildForbidden } from "../../lib/build/project-access";
import { approvalGate, grant, reviewReads, role } from "../../lib/build/review-guidance-admission.test.fixture";
import { fixtureKeys, guidanceReviewFixture } from "../../lib/build/review-guidance.test.fixture";
import { admissionGrants, blue, green, purgeEphemeral, rehearsal } from "./operator.fixture";

test("approval commit, filtered recovery and exact read-only receipt", async t => {
  const fixture = await guidanceReviewFixture(t, process.env.DEARBUILD_TEST_PG_BIN!);
  const { dir, db, pg, socket, installAdmission, installGuidanceAdmission, blocked, session, eventId, make } = fixture;
  const { operator, app, client, proofClient, setup, waitForLock, sampleGrant, close } = await approvalGate(t, fixture);
  const { libraryGuidanceOwnerReview } = await import("../../lib/build/review-guidance-owner");
  const { readGuidanceAdmission } = await import("../../lib/build/review-guidance-admission");
  const { evidenceLogin } = await import("../../lib/build/review-guidance-evidence");
  const configureClosed = async () => {
    setup(admissionGrants);
    assert.deepEqual(await app.$queryRaw`SELECT review_admission.sample(true)`, [{ sample: null }]);
    installGuidanceAdmission();
    setup(`GRANT USAGE ON SCHEMA review_admission TO ${role}; ${sampleGrant}`);
    assert.equal(await readGuidanceAdmission({ client }), null);
  };
  // The sharing fixture already installed and opened the gate. Drain it before setup.
  await close();
  await configureClosed();

  // Compare all rows, including exact timestamps, claims and accepted history.
  // Never emit even synthetic evidence in the report.
  const snapshot = (tables: string[]) => {
    const hash = createHash("sha256");
    for (const table of tables) {
      hash.update(table).update(setup(`SELECT to_jsonb(r)::text FROM ${table} r ORDER BY 1`));
    }
    return hash.digest("hex");
  };
  const history = () => snapshot(['"BuildReviewNote"', '"BuildReviewNoteAssociation"', '"BuildReviewGuidanceConsent"',
    '"BuildReviewGuidanceReview"', '"BuildMemoryEvent"', '"BuildProjectMember"']);
  const evidence = () => snapshot(["guidance_evidence.original", "guidance_evidence.issuance", "guidance_evidence.claim"]);
  let archive: { history: string; evidence: string } | undefined;
  const rig = await rehearsal(t, dir, operator, app, async () => {
    if (!archive) return;
    assert.equal(await db.buildReviewLaunch.count() + await db.buildReviewTicket.count(), 0, "Restored tickets");
    assert.equal(setup("SELECT to_regnamespace('guidance_evidence') IS NOT NULL"), "t", "Missing private evidence");
    assert.equal(history(), archive.history);
    assert.equal(evidence(), archive.evidence);
    await client.$transaction(tx => evidenceLogin(tx, role));
    await proofClient.$transaction(tx => evidenceLogin(tx, "estio_guidance_proof"));
  });
  const lease = rig.acquire();
  await lease.close();
  await lease.publish(blue);
  await lease.routeTo("blue");
  const first = await lease.open(blue);
  const deps = { ...reviewReads, client, proofClient, originals: fixture.sharing.originals,
    proofs: fixtureKeys("proof-1"), readRelease: rig.local };
  const review = (body: object) => libraryGuidanceOwnerReview(make(body), deps);
  const { libraryGuidance } = await import("../../lib/build/review-guidance");
  const submit = (body: object) => libraryGuidance(make(body, shareUrl), { ...fixture.shareDeps, readRelease: rig.local });
  const readShare = () => readGuidanceAdmission({ client: fixture.sharing.client }, "share");
  const classificationRevision = await fixture.fileUnder(fixture.add);
  async function prepare(text: string) {
    assert.deepEqual(await readShare(), await readGuidanceAdmission({ client }));
    const sharing = await submit({ action: "review", eventId, classificationRevision,
      feedback: fixture.feedback, decision: { ...fixture.decision, text } });
    assert.ok(sharing?.status === "review");
    const { reviewed, reviewRef } = sharing;
    assert.equal((await submit({ action: "confirm", consent: "share-with-project", reviewed, reviewRef }))?.status, "saved");
    const { draftEventId } = await db.buildReviewGuidanceConsent.findFirstOrThrow({ where: { consentId: reviewed.consentId } });
    const preview = await review({ action: "preview", eventId, classificationRevision, draftEventId,
      outcome: "accept", reason: "Preserve annotations." });
    assert.ok(preview?.status === "preview");
    return { action: "confirm", reviewed: preview.reviewed, consent: "publish-review-reason" };
  }
  const accept = await prepare(fixture.decision.text);
  const recover = { action: "recover", reviewed: accept.reviewed };
  await t.test("closure waits for a decision, suppresses the reply and blocks premature mutation", async () => {
    setup(`CREATE FUNCTION hold_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_advisory_xact_lock(9017); RETURN NEW; END $$;
      CREATE CONSTRAINT TRIGGER hold_receipt AFTER INSERT ON "BuildReviewGuidanceReview"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION hold_receipt()`);
    let closing: Promise<string> | undefined;
    const before = [...rig.mutations];
    await assert.rejects(blocked("SELECT pg_advisory_xact_lock(9017)", () => review(accept), async () => {
      closing = lease.close();
      await waitForLock("estio_review_operator", role);
      await assert.rejects(lease.publish(green), /Operation pending/);
      await assert.rejects(lease.routeTo("green"), /Operation pending/);
      assert.deepEqual(rig.mutations, before);
      assert.equal(await db.buildReviewGuidanceReview.count(), 0);
    }), BuildForbidden);
    assert.ok(closing);
    await closing;
    setup('DROP TRIGGER hold_receipt ON "BuildReviewGuidanceReview"; DROP FUNCTION hold_receipt()');
    assert.equal(await db.buildReviewGuidanceReview.count(), 1);
    assert.equal(await rig.sample(), null);
    await assert.rejects(review(recover), BuildForbidden);
  });

  await lease.switchTo(green);
  const next = await lease.open(green);
  assert.notEqual(next, first);
  session.userId = "second";
  assert.equal(await review(recover), null);
  session.userId = "clerk";
  session.sessionId = "renewed";
  const receipt = await review(recover);
  assert.ok(receipt?.status === "saved");
  assert.equal(receipt.reviewEventId, accept.reviewed.reviewEventId);
  const pending = await prepare("A second proposal.");
  // Dummy unspent rows simulate a snapshot with valid-looking authority.
  setup(`INSERT INTO "BuildReviewLaunch" ("projectId",commitment,binding,state)
      VALUES ('estio-pilot',repeat('a',64),repeat('b',64),'reserved');
    INSERT INTO "BuildReviewTicket" ("projectId",verifier,kind)
      VALUES ('estio-pilot',repeat('c',64),'session')`);
  await lease.close();
  archive = { history: history(), evidence: evidence() };
  const dump = dir + "/snapshot.dump";
  const restore = (...schemas: string[]) => pg("pg_restore", ...socket, "--single-transaction", "--exit-on-error",
    "--no-owner", "--no-acl", "--role=fixture_owner", ...schemas.map(s => "--schema=" + s), "-d", "postgres", dump);

  await t.test("public and studio restore omits both private schemas and retains ephemeral rows", async () => {
    await lease.change("isolated-restore", async () => {
      pg("pg_dump", ...socket, "-Fc", "-f", dump, "postgres");
      await Promise.all([db, operator, app, client, proofClient, fixture.sharing.client].map(c => c.$disconnect()));
      pg("psql", "-X", ...socket, "-d", "template1", "-v", "ON_ERROR_STOP=1",
        "-c", "ALTER DATABASE postgres RENAME TO before_restore");
      pg("createdb", ...socket, "-O", "fixture_owner", "postgres");
      setup("CREATE SCHEMA studio AUTHORIZATION fixture_owner");
      restore("public", "studio");
    });
    assert.equal(setup(`SELECT to_regnamespace('review_admission') IS NULL
      AND to_regnamespace('guidance_evidence') IS NULL`), "t");
    assert.equal(history(), archive!.history);
    assert.equal(await db.buildReviewLaunch.count(), 1);
    assert.equal(await db.buildReviewTicket.count(), 1);
    await assert.rejects(app.$queryRaw`SELECT review_admission.sample(false)`, /does not exist/);
    await assert.rejects(review(recover), BuildForbidden);
    // --no-acl loses the revocation on the public definer. Repair in isolation.
    assert.equal(setup("SELECT has_function_privilege('serving','public.build_review_guidance(jsonb)','EXECUTE')"), "t");
    setup(`REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
      ${grant};
      GRANT SELECT (id,"authRealm","clerkId","platformRole",xmin) ON "User" TO ${role};
      GRANT SELECT ON "BuildProjectMember","BuildOrigin","BuildEdition","BuildNode","BuildEdge","BuildControl",
        "BuildReviewNote","BuildReviewNoteAssociation","BuildReviewGuidanceConsent","BuildMemoryEvent" TO ${role};
      GRANT EXECUTE ON FUNCTION fixture_project(),fixture_owner_lock(text),fixture_receipt(uuid) TO ${role}`);
    installAdmission();
    await configureClosed();
    await lease.close();
    await assert.rejects(lease.open(green), /Restored tickets/);
    await lease.close();
    await lease.change("purge", () => purgeEphemeral(db));
    await assert.rejects(lease.open(green), /Missing private evidence/);
    assert.equal(await rig.sample(), null);
    await assert.rejects(review(recover), BuildForbidden);
  });

  await t.test("only matching private data and fresh admission restore exact receipt access", async () => {
    await lease.close();
    await lease.change("private-restore", async () => {
      setup("CREATE SCHEMA guidance_evidence AUTHORIZATION fixture_owner");
      restore("guidance_evidence");
      // A filtered restore omits the private function ACL as well as the table grants.
      const sharePrivilege = "SELECT has_function_privilege('serving','guidance_evidence.sample_share()','EXECUTE')";
      const locks = "guidance_evidence.share_lock_project(),guidance_evidence.share_lock_feature(text,integer)," +
        "guidance_evidence.share_lock_owner(text,text)";
      const shareLogin = () => evidenceLogin(fixture.sharing.client, "estio_guidance_share");
      assert.equal(setup(sharePrivilege), "t");
      setup(`REVOKE ALL ON FUNCTION guidance_evidence.sample_share(),${locks} FROM PUBLIC, serving;
        GRANT USAGE ON SCHEMA guidance_evidence TO estio_guidance_share;
        GRANT EXECUTE ON FUNCTION guidance_evidence.sample_share() TO estio_guidance_share`);
      assert.equal(setup(sharePrivilege), "f");
      await assert.rejects(shareLogin(), BuildForbidden);
      setup(`GRANT EXECUTE ON FUNCTION ${locks} TO estio_guidance_share`);
      await shareLogin();
      await assert.rejects(client.$queryRaw`SELECT * FROM guidance_evidence.share_lock_project()`, /permission denied/);
      assert.equal(await readShare(), null);
      setup(`GRANT USAGE ON SCHEMA guidance_evidence TO estio_guidance_review, estio_guidance_proof;
        GRANT SELECT ON guidance_evidence.original TO estio_guidance_review;
        GRANT SELECT, INSERT ON guidance_evidence.issuance, guidance_evidence.claim TO estio_guidance_proof`);
    });
    await assert.rejects(review(recover), BuildForbidden);
    await lease.close();
    assert.notEqual(await lease.open(green), next);
    assert.deepEqual(await readShare(), await readGuidanceAdmission({ client }));
    assert.deepEqual(await review(pending), { status: "conflict" });
    session.sessionId = "after-restore";
    assert.deepEqual(await review(recover), receipt);
    assert.equal(history(), archive!.history);
    assert.equal(evidence(), archive!.evidence);
    await lease.close();
    await lease.switchTo(blue);
    assert.notEqual(await lease.open(blue), first);
    assert.deepEqual(await readShare(), await readGuidanceAdmission({ client }));
    assert.deepEqual(await review(recover), receipt);
    assert.equal(history(), archive!.history);
    await lease.close();
    lease.lose();
  });
});
