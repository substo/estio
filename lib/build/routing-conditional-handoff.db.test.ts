import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { isDeepStrictEqual as same } from "node:util";
import { associationUrl } from "../auth/association-request";
import { BuildForbidden } from "./project-access";
import { origin, reviewFixture } from "./review-authority.test.fixture";
import { associationCommandFor, associationReceiptFor, associationReviewFor } from "./review-note-association-api";
import type { RoutingOperation } from "./routing-inbox";
import { routingStatusFor } from "./routing-owner-status-api";
import { previewRouting } from "./routing-preview";
import { scanSources, sourceFileId } from "./scanner";
import { preserveNotes } from "./test-fixtures/library-routing.test.data";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const projectId = "estio-pilot", editionKey = "estio", talkId = "import", threadId = "private-thread";
const file = "app/(main)/studio/(tenant)/library/page.tsx";
const release = { revision: "a".repeat(40), buildId: "fixture", fingerprint: "b".repeat(64),
  at: "2026-12-19T13:00:00.123Z", slot: "blue" } as const;
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
type Attempt = Extract<RoutingOperation, { action: "attempt" }>;

test("offline conditional handoff of one filed Library request", { skip: !bin, timeout: 60000 }, async t => {
  const { db, sql, admin, request, session, select } = await reviewFixture(t, bin!);
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected network access"));
  const { POST: filing } = await import("../../app/api/build/review-note-association/route");
  const { POST: memory } = await import("../../app/api/build/product-memory/route");
  const { readRoutingAssociationEvidence } = await import("./routing-association");
  const { libraryRoutingInbox } = await import("./routing-inbox");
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
    const sessionId = session.sessionId;
    const observe = () => readRoutingAssociationEvidence({ request: make(), actor: admin, sessionId }, eventId);
    async function status() {
      const response = await memory(make({ action: "read-review-note-routing", eventId }, origin + "/api/build/product-memory"));
      assert.equal(response.status, 200);
      const result = routingStatusFor(eventId, 1).parse(await response.json());
      assert.ok(result);
      return result;
    }
    const inspect = () => inbox({ ...event, action: "inspect" });
    const recover = () => inbox({ ...event, action: "recover" });

    // Synthetic external records for this exact operation. Never derive them from
    // prose, a local Talk link, a successful owner POST or an empty inbox.
    const scope = { ...event, classificationRevision: 1, subject, talkId, outcome: "retain-notes-on-reimport" };
    const required = {
      history: { ...event, result: "verified-unsent" },
      coverage: { ...scope, complete: true, openWork: 0 },
      purpose: { ...scope, match: true },
      policy: { ...scope, revision: 7, allowReference: true },
      authority: { ...scope, owner: admin.internalUserId, capability: "relay-reference-once" },
      worker: { projectId, workerId: "fixture-mac", admission: "fixture-admission", online: true },
      destination: { projectId, talkId, threadId, environment: "fixture", remoteProject: "private-project",
        workerId: "fixture-mac", profile: "read-only", previousRun: "prior-run", owned: true, idle: true },
    };
    const external = structuredClone(required);
    external.history.result = "unknown";
    const reference = JSON.stringify({ kind: "library-request-reference", ...scope });
    const attempts: Attempt[] = [];
    type Proof = { operation: Attempt; messageDigest: string; receiptId: string; runId: string; outcome: string;
      admission: string; destination: typeof required.destination };
    const accepted: Proof[] = [];
    let dispatches = 0;

    // No interface accepts an existing operation as a new claim. Each consumer
    // needs a fresh proof and a separate, nonrecoverable one-use continuation.
    async function prepare() {
      if ((await inspect())?.state !== "held") return null;
      const observed = await observe();
      if (!observed || !same(external, required)) return null;
      const { association, snapshot } = observed;
      const [discussion] = snapshot.conversations;
      if (association.revision !== scope.classificationRevision || !same(association.subject, subject) ||
          snapshot.conversations.length !== 1 || discussion.talkId !== talkId || discussion.work.length) return null;
      const decision = previewRouting({
        receipt: { ...event, status: "accepted" }, association: { ...association, outcome: "verified" },
        delivery: { ...observed.delivery, state: "none" },
        snapshot: { ...snapshot, coverage: "complete", worker: "online",
          conversations: [{ ...discussion, outcome: "match", destination: "verified" }] },
      });
      if (decision.kind !== "suggest" || decision.talkId !== talkId) return null;
      const operation: Attempt = { ...event, action: "attempt", history: "verified-unsent", attempt: {
        attemptId: randomUUID(), historyProofId: randomUUID(), previousReceiptId: null,
        classificationRevision: association.revision, talkId: decision.talkId, threadDigest: digest(threadId),
        workerId: external.worker.workerId, policyRevision: external.policy.revision,
      } };
      let fresh = true;
      return async function reserve() {
        if (!fresh) return null;
        fresh = false;
        attempts.push(structuredClone(operation));
        const recorded = await inbox(operation);
        if (recorded?.state !== "uncertain" || recorded.attempt?.attemptId !== operation.attempt.attemptId) return null;
        let unused = true;
        return async function conditionalSend(interleave: () => unknown = () => {}) {
          if (!unused) return "held";
          unused = false;
          return fakeTransport(operation, observed, reference, interleave);
        };
      };
    }

    async function fakeTransport(operation: Attempt, observed: NonNullable<Awaited<ReturnType<typeof observe>>>,
      message: string, interleave: () => unknown) {
      dispatches++;
      await interleave();
      // Test-only stand-in for atomic conditional acceptance. Freeze the disposable
      // ledger through the final authorized reads and synchronous fake append.
      const result = await db.$transaction(async tx => {
        await tx.$executeRaw`LOCK TABLE "User", "BuildProjectMember", "BuildOrigin", "BuildEdition",
          "BuildControl", "BuildNode", "BuildEdge", "BuildTalk", "BuildJob", "BuildReviewNoteAssociation",
          "BuildRoutingAttempt", "BuildRoutingReceipt" IN SHARE MODE NOWAIT`;
        if (!same(await observe(), observed)) return "refused";
        const { current, delivery } = await status();
        const local = await tx.buildTalk.findUnique({ where: { projectId, id: talkId },
          select: { threadId: true, state: true } });
        const saved = await tx.buildRoutingAttempt.findUnique({
          where: { projectId_eventId_sequence: { projectId, eventId, sequence: 1 } },
        });
        if (current?.target?.comparison !== "matched" || delivery.state !== "possible-send" ||
            delivery.relation !== "current" || delivery.sequence !== 1 || !saved ||
            !same(saved, { projectId, eventId, sequence: 1, recordedAt: saved.recordedAt, ...operation.attempt }) ||
            local?.threadId !== threadId || local.state !== "idle" || !same(external, required) ||
            message !== reference || accepted.length)
          return "refused";
        accepted.push({ operation: structuredClone(operation), messageDigest: digest(message),
          admission: external.worker.admission, destination: structuredClone(external.destination),
          receiptId: randomUUID(), runId: randomUUID(), outcome: "confirmed" });
        external.history.result = "delivered";
        return "accepted";
      });
      // Drop the reply after acceptance. Only later, read-only inspection can recover it.
      if (result === "accepted") throw new Error("Lost transport reply");
      return result;
    }

    // Check independent destination evidence before writing a terminal inbox receipt.
    // Never reconstruct a receipt from the mutable current filing or Talk.
    async function reconcileProof(proof: Proof) {
      if (!same(proof, accepted[0]) || proof.outcome !== "confirmed") return null;
      return inbox({ ...event, action: "receipt", attempt: proof.operation.attempt,
        receiptId: proof.receiptId, outcome: "confirmed" });
    }
    return { original, event, fileUnder, observe, status, inspect, recover, external, required, prepare,
      attempts, accepted, reconcileProof, dispatches: () => dispatches };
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
  assert.deepEqual(await db.buildTalk.findMany(), [talk]);
  assert.deepEqual(await db.buildControl.findMany(), control);
  assert.equal(await db.buildJob.count(), 0);
  assert.equal(await db.buildMemoryEvent.count(), 0);
  assert.equal(network.mock.callCount(), 0);
});
