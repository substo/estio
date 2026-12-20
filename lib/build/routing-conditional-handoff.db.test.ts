import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { associationUrl } from "../auth/association-request";
import { BuildForbidden } from "./project-access";
import { origin, reviewFixture } from "./review-authority.test.fixture";
import { associationCommandFor, associationReceiptFor, associationReviewFor } from "./review-note-association-api";
import type { RoutingOperation } from "./routing-inbox";
import { restartFixture } from "./test-fixtures/routing-restart.test.fixture";
import { routingConsumer } from "./test-fixtures/routing-consumer.test.fixture";
import { previewRouting } from "./routing-preview";
import { scanSources, sourceFileId } from "./scanner";
import { preserveNotes } from "./test-fixtures/library-routing.test.data";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const projectId = "estio-pilot", editionKey = "estio", talkId = "import", threadId = "private-thread";
const file = "app/(main)/studio/(tenant)/library/page.tsx";
const release = { revision: "a".repeat(40), buildId: "fixture", fingerprint: "b".repeat(64),
  at: "2026-12-19T13:00:00.123Z", slot: "blue" } as const;
const digest = (text: string) => createHash("sha256").update(text).digest("hex");

test("offline conditional handoff of one filed Library request", { skip: !bin, timeout: 120000 }, async t => {
  const { db, sql, admin, request, session, select, dir } = await reviewFixture(t, bin!);
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected network access"));
  const { POST: filing } = await import("../../app/api/build/review-note-association/route");
  const { libraryRoutingInbox, reconcileLibraryRouting } = await import("./routing-inbox");
  const { reviewNoteColumns } = await import("./review-note-storage");
  const { confirmProductIdentity, readPageFeatures } = await import("./product-identity-store");
  const { reconcile } = await import("./store");
  assert.equal(sql("-Atc", "SHOW listen_addresses").toString().trim(), "");
  select();
  for (const [name, value] of Object.entries({ DEARBUILD_OWNER_MEMORY_ENABLED: "1",
    DEARBUILD_OWNER_IDENTITY_ENABLED: "1", DEARBUILD_ASSOCIATION_REVIEW_KEY: randomBytes(32).toString("hex") })) {
    const saved = process.env[name];
    process.env[name] = value;
    t.after(() => { if (saved === undefined) delete process.env[name]; else process.env[name] = saved; });
  }
  sql("-c", `INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER')`);
  const make = (body: object = {}, url = associationUrl) => request({ url, body: JSON.stringify(body), headers: {
    "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https", "x-studio-tenant": null,
  } });
  async function post(body: object) {
    const response = await filing(make(body));
    assert.equal(response.status, 200);
    return response.json();
  }
  const inbox = (op: RoutingOperation) => libraryRoutingInbox(make(), op);
  await reconcile(admin.project, scanSources(release.revision, [file], () => "fixture"));
  const feature = (name: string, purpose: string) => ({ id: "feature-" + randomUUID(), app: editionKey,
    primaryArea: "Studio", pageId: sourceFileId(file), pageRevision: 1, name, purpose } as const);
  const add = feature("Import video", "Add video URLs"), search = feature("Search sources", "Find sources by title");
  await confirmProductIdentity(make(), { action: "create-feature-from-page", ...add }, admin);
  const review = await readPageFeatures(make(), { action: "review-page-features", ...search }, admin);
  await confirmProductIdentity(make(), { action: "create-feature-from-page", ...search,
    distinctPurpose: { confirmation: "different-purpose", review } }, admin);
  const subject = { id: add.id, revision: 1, app: editionKey } as const;
  const talk = await db.buildTalk.create({ data: { projectId, id: talkId, threadId, state: "idle",
    title: "Private discussion", messages: [], plan: { at: release.at, subject, items: [], runId: "", started: [] } } });
  const control = await db.buildControl.findMany();

  // Each counterfactual has its own original. Never rewind the journal or clear a possible send.
  async function scenario() {
    const eventId = randomUUID();
    const data = reviewNoteColumns(Buffer.from(JSON.stringify({ ...preserveNotes, eventId })), {
      projectId, editionKey, reviewerId: admin.internalUserId, origin, environment: "production",
      sessionVerifier: "d".repeat(64), release,
    });
    assert.ok(data);
    const original = await db.buildReviewNote.create({ data });
    const event = { projectId, editionKey, eventId, recordedAt: original.recordedAt.toISOString() } as const;
    async function fileUnder(id: string | null) {
      const current = associationReviewFor(eventId).parse(await post({ action: "review", eventId }));
      assert.ok(current);
      const option = current.options.find(o => (o.target?.id ?? null) === id);
      assert.ok(option);
      const command = associationCommandFor(current).parse({ ...option, eventId,
        disposition: id ? "request" : "undecided", outcome: "Keep my notes" });
      const receipt = associationReceiptFor(command).parse(await post(command));
      assert.ok(receipt);
      return receipt.revision;
    }
    assert.equal(await fileUnder(add.id), 1);
    const recover = () => inbox({ ...event, action: "recover" });
    return { original, event, fileUnder, recover, ...await routingConsumer(admin, session.sessionId, make, event, subject) };
  }

  await t.test("the filing, a missing marker and a recovered marker supply no delivery authority", async () => {
    const s = await scenario();
    const evidence = await s.observe();
    assert.ok(evidence);
    assert.partialDeepStrictEqual(previewRouting({ ...evidence, receipt: { ...s.event, status: "accepted" } }),
      { kind: "hold", reason: "incomplete" });
    assert.equal(await s.inspect(), null);
    s.external.history.result = "verified-unsent";
    assert.equal(await s.prepare(), null);
    s.external.history.result = "unknown";
    assert.equal((await s.recover())?.state, "held");
    assert.equal(await s.prepare(), null);
    for (const change of [
      { history: { ...s.required.history, result: "uncertain" } },
      { history: { ...s.required.history, result: "delivered" } },
      { authority: { ...s.required.authority, capability: "owner-read" } },
      { authority: { ...s.required.authority, projectId: "foreign" } },
      { purpose: { ...s.required.purpose, editionKey: "substo" } },
      { history: { ...s.required.history, eventId: randomUUID() } },
      { purpose: { ...s.required.purpose, outcome: "warn-on-duplicate" } },
      { purpose: { ...s.required.purpose, classificationRevision: 2 } },
      { coverage: { ...s.required.coverage, complete: false } },
      { coverage: { ...s.required.coverage, openWork: 1 } },
      { policy: { ...s.required.policy, allowReference: false } },
      { worker: { ...s.required.worker, online: false } },
      { destination: { ...s.required.destination, owned: false } },
    ]) {
      Object.assign(s.external, structuredClone(s.required), change);
      assert.equal(await s.prepare(), null);
    }
    assert.equal(s.attempts.length, 0);
    assert.equal(s.dispatches(), 0);
  });

  async function ready() {
    const s = await scenario();
    assert.equal((await s.recover())?.state, "held");
    s.external.history.result = "verified-unsent";
    const reserve = await s.prepare();
    assert.ok(reserve);
    return { ...s, reserve };
  }

  await t.test("a crash after reservation cannot reconstruct the one-use permission from the inbox", async () => {
    const s = await ready();
    assert.ok(await s.reserve());
    await db.$disconnect();
    assert.equal((await inbox(s.attempts[0]))?.state, "uncertain");
    assert.equal(await s.reserve(), null);
    assert.equal(await s.prepare(), null);
    assert.equal(s.dispatches(), 0);
  });

  type Ready = Awaited<ReturnType<typeof ready>>;
  const changes: Record<string, (s: Ready) => unknown> = {
    correction: s => s.fileUnder(search.id),
    removal: s => s.fileUnder(null),
    "owner revocation": () => db.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='private-admin'`,
    "relay grant revoked": s => { s.external.authority.capability = "none"; },
    "policy changed": s => { s.external.policy.revision++; },
    "worker replaced": s => { s.external.worker.admission = "other-admission"; },
    "worker offline": s => { s.external.worker.online = false; },
    "destination reassigned": s => { s.external.destination.threadId = "other-thread"; },
    "destination busy": s => { s.external.destination.idle = false; },
    "history gap": s => { s.external.history.result = "unknown"; },
  };
  for (const [label, change] of Object.entries(changes)) {
    await t.test("conditional refusal after reservation — " + label, async () => {
      const s = await ready();
      const send = await s.reserve();
      assert.ok(send);
      const dispatch = () => send(() => change(s));
      if (label === "owner revocation") {
        try { await assert.rejects(dispatch(), BuildForbidden); }
        finally { await db.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=NULL WHERE "userId"='private-admin'`; }
      } else assert.equal(await dispatch(), "refused");
      assert.equal(await send(), "held");
      assert.equal(s.dispatches(), 1);
      assert.equal(s.accepted.length, 0);
      assert.equal((await s.inspect())?.state, "uncertain");
      assert.equal(await s.prepare(), null);
    });
  }

  await t.test("two consumers race, one reply is lost, only the original attempt receives late confirmation", async () => {
    const s = await ready();
    const second = await s.prepare();
    assert.ok(second);
    // Both have made their independent decisions before either takes the writer lock.
    const results = await Promise.all([s.reserve(), second()]);
    assert.equal(results.filter(Boolean).length, 1);
    const send = results.find(Boolean);
    assert.ok(send);
    assert.equal(s.attempts.length, 2);
    const [winner, loser] = results[0] ? s.attempts : [...s.attempts].reverse();
    assert.notEqual(winner.attempt.attemptId, loser.attempt.attemptId);
    assert.notEqual(winner.attempt.historyProofId, loser.attempt.historyProofId);
    assert.equal(await db.buildRoutingAttempt.count({ where: { projectId, eventId: s.event.eventId } }), 1);
    await assert.rejects(send(), /Lost transport reply/);
    await db.$disconnect();
    const possible = { state: "possible-send", classificationRevision: 1, sequence: 1, relation: "current" };
    assert.deepEqual((await s.status()).delivery, possible);
    assert.equal((await s.recover())?.state, "uncertain");
    assert.equal((await inbox(winner))?.state, "uncertain");
    assert.equal(await inbox(loser), null);
    assert.equal(await s.prepare(), null);
    assert.equal(await s.reserve(), null);
    assert.equal(await second(), null);
    assert.equal(await send(), "held");
    assert.equal(s.accepted.length, 1);
    const proof = structuredClone(s.accepted[0]);
    assert.deepEqual(proof.operation, winner);
    assert.equal(proof.messageDigest, digest(JSON.stringify({ kind: "library-request-reference", ...s.event,
      classificationRevision: 1, subject, talkId, outcome: "retain-notes-on-reimport" })));
    assert.equal(await s.fileUnder(search.id), 2);
    const current = { revision: 2, disposition: "request", target: { id: search.id, revision: 1, comparison: "matched" } };
    const previous = { ...possible, relation: "superseded" };
    assert.deepEqual(await s.status(), { eventId: s.event.eventId, current, delivery: previous });
    for (const patch of [{ operation: loser }, { runId: randomUUID() }, { messageDigest: digest("different") },
      { admission: "other" }, { destination: { ...proof.destination, remoteProject: "other" } },
      { receiptId: randomUUID() }, { outcome: "rejected" }]) {
      assert.equal(await s.reconcileProof({ ...proof, ...patch }), null);
    }
    const report = { ...s.event, action: "receipt", receiptId: proof.receiptId, outcome: "confirmed" } as const;
    for (const patch of [{ attemptId: loser.attempt.attemptId }, { classificationRevision: 2 },
      { threadDigest: digest("other") }, { workerId: "other-worker" }, { policyRevision: 8 }]) {
      assert.equal(await inbox({ ...report, attempt: { ...winner.attempt, ...patch } }), null);
    }
    assert.equal((await s.inspect())?.receipt, null);
    const confirmation = await s.reconcileProof(proof);
    assert.equal(confirmation?.state, "confirmed");
    assert.equal(confirmation?.receipt?.attemptId, winner.attempt.attemptId);
    assert.deepEqual(await s.reconcileProof(proof), confirmation);
    assert.equal(await inbox({ ...report, attempt: winner.attempt, outcome: "rejected" }), null);
    assert.deepEqual(await s.status(), { eventId: s.event.eventId, current, delivery: { ...previous, state: "confirmed" } });
    assert.equal(await s.prepare(), null);
    assert.equal(s.dispatches(), 1);
    assert.equal(s.accepted.length, 1);
    assert.deepEqual(await db.buildReviewNote.findMany({ where: { eventId: s.event.eventId } }), [s.original]);
  });
  assert.equal(await db.buildRoutingReceipt.count(), 1);

  for (const stop of ["reserved", "dispatched", "accepted"] as const) {
    await t.test("hard stop after " + stop + " and cold reconciliation", async () => {
      const s = await scenario();
      const { eventId } = s.event;
      const remote = restartFixture(dir, eventId);
      assert.equal((await s.recover())?.state, "held");
      await remote.race(stop, s.required);
      const frozen = remote.snapshot();
      const where = { projectId, eventId };
      const attempts = await db.buildRoutingAttempt.findMany({ where });
      assert.equal(attempts.length, 1);
      const [winner] = attempts;
      const possible = { state: "possible-send", classificationRevision: 1, sequence: 1, relation: "current" };
      assert.deepEqual((await s.status()).delivery, possible);
      const history = remote.history();
      assert.equal(history.dispatches.length, stop === "reserved" ? 0 : 1);
      assert.equal(history.acceptances.length, stop === "accepted" ? 1 : 0);
      if (stop !== "reserved") {
        const { binding, message } = remote.read("dispatch");
        assert.deepEqual(JSON.parse(message), { kind: "library-request-reference", ...s.event,
          classificationRevision: 1, subject, talkId, outcome: "retain-notes-on-reimport" });
        assert.equal(binding.messageDigest, digest(message));
        assert.equal(binding.operation.attempt.attemptId, winner.attemptId);
      }
      for (const prose of [preserveNotes.comment, preserveNotes.goal, "Keep my notes", talk.title])
        assert.ok(!JSON.stringify(frozen).includes(prose));

      if (stop === "accepted") {
        assert.equal(await s.fileUnder(search.id), 2);
        const current = { revision: 2, disposition: "request",
          target: { id: search.id, revision: 1, comparison: "matched" } };
        const delivery = { ...possible, relation: "superseded" };
        assert.deepEqual(await s.status(), { eventId, current, delivery });
        const check = (read: () => Promise<unknown>) => reconcileLibraryRouting(make(), eventId, read);
        const [proof] = history.acceptances;
        const { operation, destination } = proof;
        const hold = async (evidence: unknown) => assert.equal(await check(async () => evidence), "held");
        for (const invalid of [null, { ...history, complete: false }, { ...history, receipts: [] },
          { ...history, dispatches: [] }, { ...history, acceptances: [] },
          { ...history, acceptances: [proof, { ...proof, outcome: "rejected" }] },
          { ...history, receipts: [...history.receipts, { ...history.receipts[0], receiptId: randomUUID() }] }])
          await hold(invalid);
        for (const patch of [{ receiptId: randomUUID() }, { runId: randomUUID() }, { outcome: "rejected" },
          { admission: "other" }, { messageDigest: digest("different") }, { destination: { ...destination, remoteProject: "other" } },
          { destination: { ...destination, environment: "other" } }, { destination: { ...destination, profile: "other" } },
          { operation: { ...operation, eventId: randomUUID() } }])
          await hold({ ...history, acceptances: [{ ...proof, ...patch }] });

        // Even mutually consistent outside records cannot replace the local binding.
        for (const patch of [{ classificationRevision: 2 }, { attemptId: randomUUID() }, { historyProofId: randomUUID() },
          { talkId: "search" }, { policyRevision: 8 }, { workerId: "other" }, { threadDigest: digest("other") }]) {
          const changed = { ...operation, attempt: { ...operation.attempt, ...patch } };
          await hold({ ...history, dispatches: [{ ...history.dispatches[0], operation: changed }],
            acceptances: [{ ...proof, operation: changed }] });
        }
        const moved = { ...destination, threadId: "new-thread" };
        await hold({ ...history, dispatches: [{ ...history.dispatches[0], destination: moved }],
          acceptances: [{ ...proof, destination: moved }] });
        await assert.rejects(check(async () => { throw new Error("offline"); }), BuildForbidden);
        const initial = session.sessionId;
        try {
          await assert.rejects(check(async () => { session.sessionId = randomUUID(); return history; }), BuildForbidden);
        } finally { session.sessionId = initial; }
        let reads = 0;
        try {
          await assert.rejects(check(async () => {
            await db.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='private-admin'`;
            return history;
          }), BuildForbidden);
          await assert.rejects(check(async () => { reads++; return history; }), BuildForbidden);
          assert.equal(reads, 0);
        } finally {
          await db.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=NULL WHERE "userId"='private-admin'`;
        }
        assert.equal((await s.inspect())?.state, "uncertain");
        await Promise.all([remote.inspect(), remote.inspect()]);
        const receipt = (await s.inspect())?.receipt;
        assert.equal(receipt?.attemptId, winner.attemptId);
        assert.equal(receipt?.receiptId, proof.receiptId);
        assert.deepEqual(await s.status(), { eventId, current, delivery: { ...delivery, state: "confirmed" } });
      } else {
        await remote.inspect();
        await remote.inspect();
        assert.equal((await s.inspect())?.state, "uncertain");
        assert.deepEqual((await s.status()).delivery, possible);
      }
      s.external.history.result = "verified-unsent";
      assert.equal(await s.prepare(), null);
      assert.deepEqual(remote.snapshot(), frozen);
      assert.deepEqual(await db.buildRoutingAttempt.findMany({ where }), attempts);
      assert.deepEqual(await db.buildReviewNote.findMany({ where }), [s.original]);
    });
  }
  assert.equal(await db.buildRoutingReceipt.count(), 2);
  assert.deepEqual(await db.buildTalk.findMany(), [talk]);
  assert.deepEqual(await db.buildControl.findMany(), control);
  assert.equal(await db.buildJob.count(), 0);
  assert.equal(await db.buildMemoryEvent.count(), 0);
  assert.equal(network.mock.callCount(), 0);
});
