import "server-only";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { BuildRoutingAttempt, Prisma } from "@prisma/client";
import { z } from "zod";
import { id } from "./contract";
import { BuildForbidden } from "./project-access";
import { isLibraryReviewEventId } from "./review-note";
import { associationEvidenceDigest } from "./review-note-association-storage";
import { libraryAssociationSnapshot } from "./review-note-features";
import { pinRoutingOwner, type SavedNote } from "./review-note-history";
import { discussionWindow } from "./subject-discussions";
import { dispatchBinding, readRoutingResult, type RoutingArchive } from "./routing-destination";
import { planningId } from "./subject-discussions-api";

// Private server evidence only. Neither an HTTP payload nor a dispatch permit.
// The producer must independently verify history (including after a restore),
// policy, worker and destination ownership. Never mint proof from an empty read.
const uuid = z.string().refine(isLibraryReviewEventId);
const revision = z.number().int().positive().max(2147483647);
const event = z.object({
  projectId: z.literal("estio-pilot"), editionKey: z.literal("estio"), eventId: uuid,
  recordedAt: z.string().datetime({ precision: 3 }),
}).strict();
const attempt = z.object({
  attemptId: uuid, classificationRevision: revision, policyRevision: revision,
  talkId: planningId, threadDigest: z.string().regex(/^[0-9a-f]{64}$/), workerId: id,
  historyProofId: uuid, previousReceiptId: uuid.nullable(),
}).strict();
const attemptOperation = event.extend({
  action: z.literal("attempt"), attempt, history: z.enum(["verified-unsent", "verified-rejection"]),
});
const operation = z.discriminatedUnion("action", [
  event.extend({ action: z.literal("inspect") }),
  event.extend({ action: z.literal("recover") }),
  attemptOperation,
  event.extend({ action: z.literal("receipt"), attempt, receiptId: uuid, outcome: z.enum(["confirmed", "rejected"]) }),
]);
export type RoutingOperation = z.infer<typeof operation>;
type Binding = z.infer<typeof attempt>;
type Tx = Prisma.TransactionClient;

function matches(saved: BuildRoutingAttempt, expected: Binding) {
  return (Object.keys(expected) as (keyof Binding)[]).every(key => saved[key] === expected[key]);
}

// Rebuild the complete comparison inside the writer transaction. The earlier
// routing preview can predate a correction, removal, new inventory or Talk move.
async function currentDestination(tx: Tx, note: SavedNote, projectId: string, authorId: string, input: Binding) {
  const owner = { projectId, eventId: note.eventId, authorId, editionKey: note.edition };
  const head = await tx.buildReviewNoteAssociation.findFirst({
    where: { projectId, eventId: note.eventId }, orderBy: { revision: "desc" },
    select: { revision: true, authorId: true, editionKey: true, disposition: true, featureId: true,
      featureRevision: true, evidenceDigest: true },
  });
  if (!head || head.revision !== input.classificationRevision || head.authorId !== authorId ||
      head.editionKey !== note.edition || head.disposition !== "request" || !head.featureId || !head.featureRevision)
    return false;
  const { review } = await libraryAssociationSnapshot(tx, projectId, note);
  if (!review || associationEvidenceDigest(owner, review) !== head.evidenceDigest ||
      !review.choices.candidates.some(c => c.id === head.featureId && c.revision === head.featureRevision)) return false;

  const subject = { id: head.featureId, app: note.edition, revision: head.featureRevision };
  const window = await discussionWindow(tx, projectId, subject, head.featureRevision);
  const talk = window.eligible.find(t => t.id === input.talkId);
  return !window.truncated && !window.cards.failure && window.eligible.length === window.count &&
    !!talk?.threadId && talk.state === "idle" && !window.plans.get(talk.id)?.plan.subjectReview &&
    createHash("sha256").update(talk.threadId).digest("hex") === input.threadDigest;
}

async function observe(tx: Tx, note: SavedNote, authorId: string, projectId: string, op: RoutingOperation, verifiedDispatch?: string) {
  if (projectId !== op.projectId || note.edition !== op.editionKey || note.eventId !== op.eventId ||
      note.recordedAt !== op.recordedAt) return null;
  const key = { projectId, eventId: note.eventId };
  const inbox = await tx.buildRoutingInbox.findUnique({ where: { projectId_eventId: key } });
  if (!inbox) {
    if (op.action !== "recover") return null;
    await tx.buildRoutingInbox.create({ data: key });
  }
  const last = await tx.buildRoutingAttempt.findFirst({
    where: key, orderBy: { sequence: "desc" }, include: { receipt: true },
  });
  if (op.action === "attempt") {
    const proposed = op.attempt;
    if ((op.history === "verified-unsent") !== (proposed.previousReceiptId === null)) return null;
    if (last?.attemptId === proposed.attemptId) {
      // An exact replay only reads existing evidence. It cannot start a send.
      if (!matches(last, proposed)) return null;
    } else {
      if (last ? last.receipt?.outcome !== "rejected" || last.receipt.receiptId !== proposed.previousReceiptId
        : proposed.previousReceiptId !== null) return null;
      if (!await currentDestination(tx, note, projectId, authorId, proposed)) return null;
      const saved = await tx.buildRoutingAttempt.create({
        data: { ...key, ...proposed, sequence: (last?.sequence ?? 0) + 1 },
      });
      return { state: "uncertain", attempt: saved, receipt: null } as const;
    }
  }
  if (op.action === "receipt") {
    // A correction never erases a possible send. Accept proof for the exact
    // outstanding historical attempt, even if its Talk or feature has changed.
    if (!last || !matches(last, op.attempt)) return null;
    // The legacy receipt API may only close an unbound attempt.
    const bound = await dispatchBinding(tx, last);
    if (bound?.digest !== verifiedDispatch) return null;
    if (last.receipt) {
      if (last.receipt.receiptId !== op.receiptId || last.receipt.outcome !== op.outcome) return null;
    } else {
      last.receipt = await tx.buildRoutingReceipt.create({ data: {
        projectId, attemptId: last.attemptId, receiptId: op.receiptId, outcome: op.outcome,
      } });
    }
  }
  // Held means no local attempt evidence. It never means verified unsent.
  if (!last) return { state: "held", attempt: null, receipt: null } as const;
  const { receipt, ...saved } = last;
  const state = receipt ? z.enum(["confirmed", "rejected"]).parse(receipt.outcome) : "uncertain";
  return { state, attempt: saved, receipt } as const;
}

/** One authorized author's event. The request supplies authority only.
 * A null result, failure or lost reply requires fresh inspection. No caller
 * may translate a successful write, replay or held state into a send. */
export async function libraryRoutingInbox(request: Request, evidence: RoutingOperation) {
  try {
    const op = operation.parse(evidence);
    const run = await pinRoutingOwner(request);
    // Always use the Build writer lock and project lock, including inspection.
    return await run(op.eventId, true, (tx, note, author, project) => observe(tx, note, author, project, op));
  } catch {
    throw new BuildForbidden();
  }
}

const dispatch = z.object({
  operation: attemptOperation, admission: id, messageDigest: z.string().regex(/^[0-9a-f]{64}$/),
  destination: z.object({
    projectId: id, talkId: planningId, threadId: id, environment: id, remoteProject: id,
    workerId: id, profile: id, previousRun: id, owned: z.literal(true), idle: z.literal(true),
  }).strict(),
}).strict();
const history = z.object({
  complete: z.literal(true),
  dispatches: z.tuple([dispatch]),
  receipts: z.tuple([z.object({ attemptId: uuid, runId: id, receiptId: uuid }).strict()]),
  acceptances: z.tuple([dispatch.extend({ outcome: z.literal("confirmed"), runId: id, receiptId: uuid })]),
}).strict();

type Lookup = Readonly<{ projectId: string; eventId: string; attemptId: string }>;

/** Disconnected. The trusted reader must independently authenticate the original
 * dispatch and the destination's complete, immutable run/receipt history. It
 * gets no session, note or send capability. Shape alone cannot prove origin. */
export async function reconcileLibraryRouting(request: Request, eventId: string,
  readVerifiedHistory: (key: Lookup) => Promise<unknown>) {
  try {
    uuid.parse(eventId);
    const run = await pinRoutingOwner(request);
    const pending = await run(eventId, true, async (tx, note, author, projectId) => {
      const key = event.parse({ projectId, editionKey: note.edition, eventId, recordedAt: note.recordedAt });
      const saved = await observe(tx, note, author, projectId, { ...key, action: "inspect" });
      if (saved?.state === "confirmed") return "confirmed" as const;
      if (saved?.state !== "uncertain" || !saved.attempt) return null;
      const { sequence, recordedAt: _time, projectId: project, eventId: original, ...binding } = saved.attempt;
      if (project !== projectId || original !== eventId || (sequence === 1) !== (binding.previousReceiptId === null))
        return null;
      if (await dispatchBinding(tx, saved.attempt)) return null;
      return { key, binding };
    });
    if (!pending || pending === "confirmed") return pending ?? "held";

    // No database lock across the read. Keep the same pinned owner, session and
    // membership versions for the second transaction, even after a correction.
    const { key, binding } = pending;
    const evidence = history.safeParse(await readVerifiedHistory({
      projectId: key.projectId, eventId, attemptId: binding.attemptId,
    }));
    if (!evidence.success) return "held";
    const { dispatches: [sent], acceptances: [accepted], receipts: [ack] } = evidence.data;
    const { receiptId, runId, outcome, ...received } = accepted;
    const { destination, operation: op } = sent;
    if (ack.receiptId !== receiptId || ack.runId !== runId || ack.attemptId !== binding.attemptId ||
        !isDeepStrictEqual(sent, received) || runId === destination.previousRun ||
        !isDeepStrictEqual(op, { ...key, action: "attempt", attempt: binding,
          history: binding.previousReceiptId === null ? "verified-unsent" : "verified-rejection" }) ||
        destination.projectId !== key.projectId || destination.talkId !== binding.talkId ||
        destination.workerId !== binding.workerId ||
        createHash("sha256").update(destination.threadId).digest("hex") !== binding.threadDigest) return "held";
    const receipt = await run(eventId, true, (tx, note, author, projectId) =>
      observe(tx, note, author, projectId, { ...key, action: "receipt", attempt: binding, receiptId, outcome }));
    return receipt?.state === "confirmed" ? "confirmed" : "held";
  } catch {
    throw new BuildForbidden();
  }
}

// Read exactly one historical result. No send method or payload is available.
// Keep the original author and session pinned across the independent read.
export async function recoverRoutingReceipt(request: Request, eventId: string, archive: RoutingArchive) {
  try {
    uuid.parse(eventId);
    const run = await pinRoutingOwner(request,"receipt");
    const pending = await run(eventId, true, async (tx, note, author, projectId) => {
      const key = event.parse({projectId, editionKey: note.edition, eventId, recordedAt: note.recordedAt});
      const saved = await observe(tx, note, author, projectId, {...key, action:"inspect"});
      if (!saved?.attempt) return null;
      const bound = await dispatchBinding(tx, saved.attempt);
      if (!bound || saved.attempt.sequence!==1 || saved.attempt.previousReceiptId!==null) return null;
      if (saved.state==="confirmed" || saved.state==="rejected") return saved.state;
      const { sequence: _sequence, recordedAt: _time, projectId: _project, eventId: _event, ...binding } = saved.attempt;
      return {key,bound,binding};
    });
    if (!pending || typeof pending==="string") return pending ?? "held";
    const {key,bound,binding} = pending;
    const answer = await readRoutingResult(archive, {projectId:key.projectId,attemptId:binding.attemptId}, bound)
      .catch(()=>null);
    const saved = await run(eventId, true, async (tx, note, author, projectId) => {
      if (!answer) return null;
      const { receiptId,outcome } = answer;
      return observe(tx, note, author, projectId, { ...key, action:"receipt", attempt:binding, receiptId,outcome }, bound.digest);
    });
    return saved?.state==="confirmed" || saved?.state==="rejected" ? saved.state : "held";
  } catch {
    throw new BuildForbidden();
  }
}

// Both the inbox and the conditional destination must commit in the same
// transaction. Never call a remote sender or infer acceptance from a timeout.
export async function stageRoutingReference(request: Request, raw:unknown, authority:string,
  stage:(tx:Tx)=>Promise<boolean>,pending?:(tx:Tx,event:string)=>Promise<boolean>) {
  const op=attemptOperation.parse(raw);
  if(op.history!=="verified-unsent" || op.attempt.previousReceiptId!==null) return false;
  const run=await pinRoutingOwner(request,"stage");
  return run(op.eventId,true,async(tx,note,author,project,current)=>{
    if(current!==authority) throw new BuildForbidden();
    // A competing busy instruction is a normal conflict. Check it before
    // inserting an attempt, so it cannot produce a false access denial.
    if(await pending?.(tx,op.eventId)) return false;
    return firstReference(tx,note,author,project,op,stage);
  });
}

// Call under the exclusive project and ledger locks, after authorization.
export async function firstReference(tx:Tx,note:SavedNote,author:string,project:string,
  raw:unknown,stage:(tx:Tx)=>Promise<boolean>) {
    const op=attemptOperation.parse(raw);
    if(op.history!=="verified-unsent" || op.attempt.previousReceiptId!==null) return false;
    const first=await observe(tx,note,author,project,{...op,action:"recover"});
    if(first?.state!=="held") return false;
    const saved=await observe(tx,note,author,project,op);
    if(saved?.state!=="uncertain" || saved.attempt?.attemptId!==op.attempt.attemptId ||
        !await stage(tx)) throw new BuildForbidden();
    return true;
}
