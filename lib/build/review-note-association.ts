import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { Prisma, type BuildReviewNoteAssociation } from "@prisma/client";
import { z } from "zod";
import { readOwnerRequest } from "./owner-request";
import { BuildForbidden, validBuildCredential } from "./project-access";
import { readReviewNoteRequest } from "./review-history-api";
import {
  appendReviewNoteAssociation, associationCommand, AssociationConflict, associationEvidenceDigest,
  latestReviewNoteAssociation, reviewNoteAssociationHistory, reviewNoteAssociationRetry,
  type AssociationChange, type AssociationScope,
} from "./review-note-association-storage";
import { libraryAssociationSnapshot } from "./review-note-features";
import { pinLibraryAssociationOwner, type SavedNote } from "./review-note-history";

const eventId = readReviewNoteRequest.shape.eventId;
// Base64url of a 12-byte nonce, 16-byte tag, 75-byte v1 digest and 32-byte freshness hash.
const command = associationCommand.extend({
  eventId, reviewRef: z.string().length(180).regex(/^[A-Za-z0-9_-]+$/),
});
const requestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("review"), eventId }).strict(),
  z.object({ action: z.literal("history"), eventId,
    beforeRevision: z.number().int().positive().max(2147483647).optional() }).strict(),
  command.extend({ action: z.literal("file"), target: command.shape.target.unwrap() }),
  command.extend({ action: z.literal("unfile"), target: z.null() }),
]);
export type LibraryAssociationRequest = z.infer<typeof requestSchema>;
type Target = AssociationChange["target"];
type Action = { action: "file"; target: NonNullable<Target> } | { action: "unfile"; target: null };
type Option = Action & { changeId: string; expectedRevision: number };
type Context = { secret: Buffer; scope: AssociationScope; note: SavedNote; authority: string };
type Row = BuildReviewNoteAssociation;

function visible(row: Row) {
  const { featureId, featureRevision, revision, recordedAt, disposition, reason, outcome } = row;
  return { revision, recordedAt: recordedAt.toISOString(),
    target: featureId === null ? null : { id: featureId, revision: featureRevision! },
    disposition: associationCommand.shape.disposition.parse(disposition), reason, outcome };
}

function receipt({ eventId, changeId, revision, recordedAt }: Row) {
  return { status: "saved", eventId, changeId, revision, recordedAt: recordedAt.toISOString() } as const;
}

// A reference authenticates one offered action, never an identity or permission.
// Keep the original v1 digest recoverable without exposing it or reading today's
// graph on retry. Only a NEW append must match the current session and snapshot.
function key() {
  const value = process.env.DEARBUILD_ASSOCIATION_REVIEW_KEY;
  if (!validBuildCredential(value)) throw new BuildForbidden();
  return Buffer.from(value, "hex");
}

function binding({ scope, note }: Context, { action, target, changeId, expectedRevision }: Option) {
  return Buffer.from(JSON.stringify(["library-association-v1", scope, note, action, target, changeId, expectedRevision]));
}

function freshness(context: Context, head: Row | null, identity: unknown[]) {
  return createHash("sha256").update(JSON.stringify([context.authority, head, identity])).digest();
}

function offer(context: Context, head: Row | null, proof: Buffer, target: Target) {
  const option: Option = { changeId: randomUUID(), expectedRevision: head?.revision ?? 0,
    ...(target ? { action: "file", target } as const : { action: "unfile", target: null } as const) };
  const nonce = randomBytes(12);
  const seal = createCipheriv("aes-256-gcm", context.secret, nonce);
  seal.setAAD(binding(context, option));
  const body = Buffer.concat([seal.update(proof), seal.final()]);
  const reviewRef = Buffer.concat([nonce, seal.getAuthTag(), body]).toString("base64url");
  return { ...option, reviewRef };
}

function verify(context: Context, option: Option & { reviewRef: string }) {
  const bytes = Buffer.from(option.reviewRef, "base64url");
  const open = createDecipheriv("aes-256-gcm", context.secret, bytes.subarray(0, 12));
  open.setAuthTag(bytes.subarray(12, 28));
  open.setAAD(binding(context, option));
  try {
    const proof = Buffer.concat([open.update(bytes.subarray(28)), open.final()]);
    return { evidenceDigest: proof.subarray(0, -32).toString(), freshness: proof.subarray(-32) };
  } catch {
    throw new AssociationConflict();
  }
}

async function operate(tx: Prisma.TransactionClient, context: Context, input: LibraryAssociationRequest, retryOnly: boolean) {
  const { scope, note } = context;
  const { eventId } = scope;
  if (input.action === "history") {
    const rows = await reviewNoteAssociationHistory(tx, scope, input.beforeRevision);
    const oldest = rows.at(-1)?.revision;
    return { status: "history", eventId, items: rows.map(visible), beforeRevision: oldest && oldest > 1 ? oldest : null } as const;
  }
  if (input.action === "review") {
    const head = await latestReviewNoteAssociation(tx, scope);
    const { choices, review, identity } = await libraryAssociationSnapshot(tx, scope.projectId, note);
    const options: ReturnType<typeof offer>[] = [];
    if (review && identity && head?.revision !== 2147483647) {
      const digest = associationEvidenceDigest(scope, review);
      const proof = Buffer.concat([Buffer.from(digest), freshness(context, head, identity)]);
      for (const { id, revision } of choices.candidates) options.push(offer(context, head, proof, { id, revision }));
      options.push(offer(context, head, proof, null));
    }
    return { status: "review", eventId, current: head && visible(head), choices, options } as const;
  }

  const proof = verify(context, input);
  const { changeId, expectedRevision, target, disposition, reason, outcome } = input;
  const change = { changeId, expectedRevision, target, disposition, reason, outcome, evidenceDigest: proof.evidenceDigest };
  const prior = await reviewNoteAssociationRetry(tx, scope, change);
  if (prior) return receipt(prior);
  if (retryOnly) throw new AssociationConflict();

  const head = await latestReviewNoteAssociation(tx, scope);
  if ((head?.revision ?? 0) !== expectedRevision) throw new AssociationConflict();
  const { review, identity } = await libraryAssociationSnapshot(tx, scope.projectId, note);
  if (!review || !identity || !freshness(context, head, identity).equals(proof.freshness)) throw new AssociationConflict();
  // Storage compares the original digest with every fresh choice and directed
  // link, then checks the exact selected permanent ID and node revision.
  return receipt(await appendReviewNoteAssociation(tx, scope, change, review));
}

/** Single server-only entry. Pass the untouched POST before reading any bytes. */
export async function libraryNoteAssociation(request: Request) {
  try {
    const run = await pinLibraryAssociationOwner(request);
    const secret = key();
    let input: LibraryAssociationRequest;
    try { input = await readOwnerRequest(request, requestSchema); }
    catch {
      await run(null, false, async () => null);
      return { status: "invalid" } as const;
    }
    const write = input.action === "file" || input.action === "unfile";
    const attempt = (retryOnly: boolean) => run(input.eventId, write, async (tx, note, authorId, projectId, authority) => {
      const scope = { projectId, authorId, eventId: note.eventId, editionKey: note.edition };
      try { return await operate(tx, { secret, scope, note, authority }, input, retryOnly); }
      catch (error) {
        if (error instanceof AssociationConflict) return { status: "conflict" } as const;
        throw error;
      }
    });
    try { return await attempt(false); }
    catch (error) {
      if (!write || !(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
      // The failed transaction is gone. Check the original owner again and
      // recover only an exact winner. Never reissue the insert.
      return await attempt(true);
    }
  } catch {
    throw new BuildForbidden();
  }
}
export type LibraryAssociationResult = Awaited<ReturnType<typeof libraryNoteAssociation>>;
