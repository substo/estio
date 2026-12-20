import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import type { BuildAdmin } from "../project-access";
import type { RoutingOperation } from "../routing-inbox";
import { routingStatusFor } from "../routing-owner-status-api";
import { previewRouting } from "../routing-preview";

const origin = "https://estio.co";
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
type Attempt = Extract<RoutingOperation, { action: "attempt" }>;
type Event = Omit<Extract<RoutingOperation, { action: "inspect" }>, "action">;
type Subject = { id: string; revision: number; app: "estio" };
type Journal = {
  dispatch(binding: object, message: string): void;
  accept(proof: { operation: Attempt; runId: string; receiptId: string }): void;
};

// Shared only by the two offline rehearsals. Never import this transport from the server.
export async function routingConsumer(admin: BuildAdmin, sessionId: string,
  make: (body?: object, url?: string) => Request, event: Event, subject: Subject, journal?: Journal) {
  const { default: db } = await import("../../db");
  const { POST: memory } = await import("../../../app/api/build/product-memory/route");
  const { readRoutingAssociationEvidence } = await import("../routing-association");
  const { libraryRoutingInbox } = await import("../routing-inbox");
  const inbox = (op: RoutingOperation) => libraryRoutingInbox(make(), op);
  const { projectId, eventId } = event;
  const talkId = "import", threadId = "private-thread";

  const observe = () => readRoutingAssociationEvidence({ request: make(), actor: admin, sessionId }, eventId);
  async function status() {
    const response = await memory(make({ action: "read-review-note-routing", eventId }, origin + "/api/build/product-memory"));
    assert.equal(response.status, 200);
    const result = routingStatusFor(eventId, 1).parse(await response.json());
    assert.ok(result);
    return result;
  }
  const inspect = () => inbox({ ...event, action: "inspect" });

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
  async function prepare(afterInspect?: () => Promise<void>) {
    if ((await inspect())?.state !== "held") return null;
    await afterInspect?.();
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
    journal?.dispatch({ operation, messageDigest: digest(message), admission: external.worker.admission,
      destination: external.destination }, message);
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
      journal?.accept(accepted[0]);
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
  return { observe, status, inspect, external, required, prepare,
    attempts, accepted, reconcileProof, dispatches: () => dispatches };
}
