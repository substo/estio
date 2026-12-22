import "server-only";
import { createHash, createPublicKey, randomUUID, sign, type KeyObject } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { isLibraryReviewEventId } from "./review-note";
import {
  dispatchDigest, dispatchText, receiptFingerprint, routingReceiptBytes,
  type RoutingArchive, type TransactionalReceiver,
} from "./routing-destination";
import type { Permit } from "./routing-handoff";

type Reader = Pick<PrismaClient, "$queryRaw">;
type Grant = { historyProofId: string; expires: bigint; limitPerDay: number };
type Receipt = { receipt: string; run: string; signature: string };

// The independent host derives this binding from its own approved assignment.
// Never send private note content, the owner ID or the question to the thread.
export function routingPermitDigest(s: Readonly<Permit>) {
  return createHash("sha256").update(JSON.stringify([
    "library-reference-permit-v1", s.projectId, s.eventId, s.classificationRevision, s.recordedAt,
    s.authorId, s.assignmentId, s.admission, s.purposeRevision, s.purposeDigest, s.policyRevision,
    s.workerId, s.talkId, s.threadId, s.previousRun, s.environment, s.remoteProject, s.profile,
  ])).digest("hex");
}

// Only for a native host sharing the caller's PostgreSQL transaction. The
// signature is private until the native run and result commit together.
const nativeGenerations = new WeakMap<TransactionalReceiver,string>();
export function receiverGeneration(receiver:TransactionalReceiver) { return nativeGenerations.get(receiver); }

export function postgresRoutingReceiver(db: Reader, generation: string, signing: KeyObject): TransactionalReceiver {
  if (!isLibraryReviewEventId(generation) || signing.type !== "private" || signing.asymmetricKeyType !== "ed25519") {
    throw new Error("Invalid routing enrollment");
  }
  const receiptKey = createPublicKey(signing);
  const signer = receiptFingerprint(receiptKey);
  const receiver:TransactionalReceiver = {
    receiptKey,
    async authorize(scope) {
      const binding = routingPermitDigest(scope);
      const grants = await db.$queryRaw<Grant[]>`
        SELECT proof::text AS "historyProofId", expires, daily_limit AS "limitPerDay"
        FROM dearbuild_destination.reserve(${generation}::uuid, ${signer}, ${binding})`;
      if (grants.length !== 1) return null;
      const { historyProofId, expires: deadline, limitPerDay } = grants[0];
      const expires = Number(deadline);
      const now = Date.now();
      if (!isLibraryReviewEventId(historyProofId) || !Number.isSafeInteger(expires) ||
          expires <= now || expires > now + 60_000 || !Number.isInteger(limitPerDay) ||
          limitPerDay < 1 || limitPerDay > 100) return null;
      return { historyProofId, expires, limitPerDay };
    },
    async append(tx, scope, packet) {
      if (packet.signer !== signer) throw new Error("Routing signer changed");
      const binding = routingPermitDigest(scope);
      const digest = dispatchDigest(packet);
      const result = { outcome: "confirmed" as const, runId: randomUUID(), receiptId: randomUUID() };
      const signature = sign(null, routingReceiptBytes(digest, result), signing).toString("base64url");
      const rows = await tx.$queryRaw<{run: string}[]>`
        SELECT dearbuild_destination.accept(
          ${generation}::uuid, ${signer}, ${binding}, ${packet.attemptId}::uuid,
          ${digest}, ${dispatchText(packet)}, ${JSON.stringify(packet)}::jsonb,
          ${result.runId}::uuid, ${result.receiptId}::uuid, ${signature}
        ) AS run`;
      if (rows.length !== 1 || rows[0].run !== result.runId) throw new Error("Reference not accepted");
    },
  };
  nativeGenerations.set(receiver,generation);
  return receiver;
}

// A restarted reader needs only the public keys, including retired signers.
// readRoutingResult verifies the signature against the original dispatch.
export function postgresRoutingArchive(db: Reader, keys: readonly KeyObject[]): RoutingArchive {
  const ring = new Map(keys.map(key => [receiptFingerprint(key), key]));
  return {
    receiptKey: fingerprint => ring.get(fingerprint) ?? null,
    async lookup({ projectId, attemptId }) {
      const rows = await db.$queryRaw<Receipt[]>`
        SELECT receipt::text, run, signature FROM dearbuild_destination.read_result(${projectId}, ${attemptId}::uuid)`;
      if (rows.length !== 1) return null;
      const { receipt, run, signature } = rows[0];
      return { result: { outcome: "confirmed", runId: run, receiptId: receipt }, signature };
    },
  };
}
