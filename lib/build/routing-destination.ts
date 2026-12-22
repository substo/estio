import "server-only";
import { createHash, type KeyObject, verify } from "node:crypto";
import { z } from "zod";
import { id } from "./contract";
import { isLibraryReviewEventId } from "./review-note";
import type { ConditionalDestination, Permit } from "./routing-handoff";
import type { Prisma } from "@prisma/client";

const digest = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const uuid = z.string().refine(isLibraryReviewEventId);
const terminal = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("confirmed"), runId: id, receiptId: uuid }).strict(),
  z.object({ outcome: z.literal("rejected"), runId: z.null(), receiptId: uuid }).strict(),
]);
const proof = z.object({
  result: terminal, signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
}).strict();

type Binding = { digest: string; previousRunDigest: string; signer: string; expiresAt: Date };
type Key = { projectId: string; attemptId: string };
export type RoutingPacket = Readonly<{
  protocol: "library-reference-v1"; projectId: string; eventId: string; attemptId: string;
  historyProofId: string; expires: number; signer: string; reference: string;
  condition: Readonly<Omit<Permit,"authorId" | "recordedAt" | "projectId" | "eventId">>;
}>;

// The enrolled service must consume the grant, compare the complete condition
// (including idle and previousRun) and create one immutable result atomically.
// A best-effort send or queue operation cannot implement this contract.
// Only a host that owns the existing discussion in the same PostgreSQL
// transaction may implement append. No network or deferred sends here.
export type TransactionalReceiver = {
  authorize: ConditionalDestination["authorize"];
  receiptKey: KeyObject;
  append(tx: Prisma.TransactionClient, scope: Readonly<Permit>, packet: RoutingPacket): Promise<void>;
};
export type ConditionalReceiver = {
  authorize: ConditionalDestination["authorize"];
  receiptKey: KeyObject;
  compareAndAccept(packet: RoutingPacket): Promise<void>;
};
export type RoutingArchive = {
  receiptKey(fingerprint: string): KeyObject | null;
  lookup(key: Readonly<Key>): Promise<unknown>;
};

export function receiptFingerprint(key: KeyObject) {
  if (key.type !== "public" || key.asymmetricKeyType !== "ed25519") throw new Error("Invalid receipt verifier");
  return digest(key.export({ type: "spki", format: "der" }));
}

// Specify order independently of JSON object insertion order on the receiver.
export function dispatchText(p: RoutingPacket) {
  const c = p.condition;
  return JSON.stringify([p.protocol,p.projectId,p.eventId,p.attemptId,p.historyProofId,p.expires,p.signer,
    p.reference,c.classificationRevision,c.assignmentId,c.admission,c.purposeRevision,c.purposeDigest,
    c.policyRevision,c.workerId,c.talkId,c.threadId,c.previousRun,c.environment,c.remoteProject,c.profile]);
}

export function dispatchDigest(p: RoutingPacket) {
  return digest(dispatchText(p));
}

export function routingReceiptBytes(dispatch: string, result: z.infer<typeof terminal>) {
  return Buffer.from(JSON.stringify(["library-reference-receipt-v1",dispatch,result.outcome,result.receiptId,result.runId]));
}

export function conditionalDestination(receiver: ConditionalReceiver | TransactionalReceiver): ConditionalDestination {
  const signer = receiptFingerprint(receiver.receiptKey);
  return {
    authorize: scope => receiver.authorize(scope),
    async stage(tx, scope, operation, reference, expires) {
      if (expires <= Date.now() || expires > Date.now()+60_000 || receiptFingerprint(receiver.receiptKey)!==signer) return false;
      const { projectId,eventId,authorId: _owner,recordedAt: _original,...condition } = scope;
      const { attemptId,historyProofId } = operation.attempt;
      const packet: RoutingPacket = Object.freeze({ protocol:"library-reference-v1", projectId, eventId, attemptId,
        historyProofId, expires, signer, reference, condition:Object.freeze(condition) });
      const value = dispatchDigest(packet);
      await tx.$executeRaw`INSERT INTO public."BuildRoutingDispatch"
        ("projectId","attemptId",digest,signer,"previousRunDigest","expiresAt")
        VALUES (${projectId},${attemptId}::uuid,${value},${signer},${digest(condition.previousRun)},${new Date(expires)})`;
      if ("append" in receiver) {
        await receiver.append(tx,scope,packet);
        return true;
      }
      let used = false;
      return { async release() {
        if (used || Date.now()>=expires || receiptFingerprint(receiver.receiptKey)!==signer) throw new Error("Dispatch unavailable");
        used = true;
        await receiver.compareAndAccept(packet);
      } };
    },
  };
}

export async function dispatchBinding(tx: Prisma.TransactionClient, key: Key) {
  const rows = await tx.$queryRaw<Binding[]>`SELECT digest,signer,"previousRunDigest","expiresAt" FROM public."BuildRoutingDispatch"
    WHERE "projectId"=${key.projectId} AND "attemptId"=${key.attemptId}::uuid`;
  return rows[0] ?? null;
}

// A signed terminal result remains valid after expiry. Only the original
// receiver may attest that a matching run was newly created, or that it
// permanently refused this attempt. Absence, timeout and busy are not proof.
export async function readRoutingResult(source: RoutingArchive, key: Key, bound: Binding) {
  const parsed = proof.safeParse(await source.lookup(Object.freeze({...key})));
  if (!parsed.success) return null;
  const verifier = source.receiptKey(bound.signer);
  if (!verifier || receiptFingerprint(verifier)!==bound.signer) return null;
  const { result,signature } = parsed.data;
  if (result.runId!==null && digest(result.runId)===bound.previousRunDigest) return null;
  const bytes = Buffer.from(signature,"base64url");
  if (bytes.toString("base64url")!==signature ||
      !verify(null,routingReceiptBytes(bound.digest,result),verifier,bytes)) return null;
  return result;
}
