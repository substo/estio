import "server-only";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Prisma, type BuildMemoryEvent } from "@prisma/client";
import { z } from "zod";
import { getHostBrandConfig, getHostOrigin, resolveHostBrand } from "../auth/host-brand";
import db from "../db";
import { featureId, id, nodeSpec, processId } from "./contract";
import { requirePairWriter } from "./owner-filing-access";
import { requestParams } from "./http";
import { adminProject, BuildForbidden, getAdminProject, projectIdOf, refreshReadAdmin, type BuildAdmin } from "./project-access";
import { BuildConflict, checkOperator, finishAsOperator, mutateAsOperator, requireCondition } from "./store";
import {
  readProductMemory, reviseProductMemory, type ProductMemoryCommand, type ProductMemoryEvent,
  type ProductMemoryScope,
} from "./product-memory";

const revision = z.number().int().positive().max(2147483647);
const target = z.object({
  subjectId: id, kind: z.enum(["feature", "process"]), nodeRevision: revision,
  app: z.enum(["both", "estio", "substo"]),
}).strict();
const query = target.extend({ afterPosition: z.number().int().nonnegative().safe().optional() });
const base = z.object({ recordId: id, eventId: id, reason: z.string().max(4000) }).strict();
const message = base.extend({ text: z.string().max(4000) });
const proposal = message.extend({ feedbackRecordId: id, feedbackRevision: z.literal(1) });
const review = base.extend({ expectedRevision: revision, draftEventId: id });
const command = z.discriminatedUnion("action", [
  message.extend({ action: z.literal("feedback"), submissionId: id, expectedRevision: z.literal(0) }),
  proposal.extend({ action: z.literal("draft"), kind: z.enum(["decision", "goal"]), expectedRevision: z.literal(0) }),
  proposal.extend({ action: z.literal("edit"), expectedRevision: revision }),
  review.extend({ action: z.literal("accept"), activeRevision: z.null() }),
  review.extend({ action: z.literal("dismiss"), activeRevision: revision.nullable() }),
  review.extend({ action: z.literal("supersede"), activeRevision: revision }),
]);
const submission = z.object({ target, command }).strict();
const unavailable = "Product memory unavailable";
const conflict = "Product memory changed or invalid";
const evidenceRequired = "Requires original owner feedback. Other sources need a verified adapter.";

async function lockScope(tx: Prisma.TransactionClient, actor: BuildAdmin, input: z.infer<typeof target>,
  mode: "ordinary" | "submission" = "ordinary"): Promise<ProductMemoryScope> {
  const projectId = projectIdOf(actor.project);
  const { subjectId, nodeRevision, kind, app } = input;
  if (mode === "submission") {
    if (projectId !== "estio-pilot" || app !== "estio" || kind !== "feature") throw new BuildForbidden();
    const locked = await tx.$queryRaw<unknown[]>`
      SELECT * FROM guidance_evidence.share_lock_feature(${subjectId},${nodeRevision}::integer)`;
    requireCondition(locked.length === 1, conflict);
  }
  const rows = await tx.$queryRaw<{ spec: unknown }[]>`
    SELECT spec FROM "BuildNode"
    WHERE "projectId" = ${projectId} AND id = ${subjectId} AND revision = ${nodeRevision}
      AND spec->>'kind' = ${kind} AND spec->>'app' IN (${app}, 'both')
    ${mode === "ordinary" ? Prisma.sql`FOR SHARE` : Prisma.empty}`;
  await checkOperator(tx, actor, "before");
  requireCondition(rows.length === 1, conflict);
  const spec = nodeSpec.parse(rows[0].spec);
  requireCondition(spec.productIdentity && spec.productIdentity.confirmations.at(-1)!.revision <= nodeRevision, conflict);
  const common = { projectId, name: spec.name, app: spec.app, primaryArea: spec.productIdentity.primaryArea };
  const subjects = [kind === "feature"
    ? { ...common, kind, nodeId: featureId.parse(subjectId), coverage: spec.coverage }
    : { ...common, kind, assignedId: processId.parse(subjectId) }];
  return { projectId, subjectId, app, subjects };
}

function encode({ change, at, ...event }: ProductMemoryEvent, position: bigint): BuildMemoryEvent {
  const evidence = "evidence" in change ? change.evidence : null;
  return {
    ...event, at: new Date(at), position, eventId: change.eventId, recordId: change.recordId,
    expectedRevision: change.expectedRevision, reason: change.reason, action: change.action,
    kind: "kind" in change ? change.kind : null, text: "text" in change ? change.text : null,
    supersedes: "supersedes" in change ? change.supersedes : null,
    evidenceSourceId: evidence?.kind === "source" ? evidence.id : null,
    sourceRevision: evidence?.kind === "source" ? evidence.revision : null,
    evidenceRecordId: evidence?.kind === "memory" ? evidence.recordId : null,
    evidenceRevision: evidence?.kind === "memory" ? evidence.revision : null,
  };
}

// The offline replay parses every field. Round-trip its parsed result below to
// reject unused columns, mixed citations and gaps rather than normalizing them.
function decode(row: BuildMemoryEvent) {
  const { projectId, subjectId, app, actor, actorId, source, sourceId, at, revision, eventId, recordId, action,
    reason, expectedRevision, kind, text, evidenceRecordId, evidenceRevision, evidenceSourceId, sourceRevision, supersedes } = row;
  return { projectId, subjectId, app, actor, actorId, source, sourceId, at: at.toISOString(), revision,
    change: { eventId, recordId, action, reason, expectedRevision,
      ...(kind !== null && { kind }), ...(supersedes !== null && { supersedes }),
      ...(text !== null && { text, evidence: evidenceRecordId === null
        ? { kind: "source", id: evidenceSourceId, revision: sourceRevision }
        : { kind: "memory", recordId: evidenceRecordId, revision: evidenceRevision } }),
    } } as ProductMemoryEvent;
}

// The immutable event IS the first-party message. These are versioned snapshot
// references, not signatures or a way to authenticate external content.
function digest(...parts: unknown[]) {
  return "owner-v1:" + createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}
type Stamp = Pick<ProductMemoryEvent, "projectId" | "subjectId" | "app" | "actorId" | "at">;
type FeedbackBody = Omit<Extract<ProductMemoryCommand, { action: "record" }>, "evidence">;
function snapshot(s: Stamp, c: ProductMemoryCommand | FeedbackBody, ...links: unknown[]) {
  return digest(s.projectId, s.subjectId, s.app, s.actorId, s.at, c.action, c.recordId, c.eventId,
    c.expectedRevision, c.reason, "kind" in c && c.kind, "text" in c && c.text, ...links);
}

// Keep the predecessor as it was at each draft, including historical retries.
// Build IDs cannot contain '/'.
const draftKey = (recordId: string, revision: number) => recordId + "/" + revision;
function ownerSources() {
  const originals = new Map<string, string>();
  const drafts = new Map<string, { event: ProductMemoryEvent; active: number | null }>();
  const accepted = new Map<string, number>();
  function reference(s: Stamp, c: ProductMemoryCommand) {
    if (c.action === "draft" || c.action === "edit") {
      const link = c.evidence;
      requireCondition(link.kind === "memory" && link.revision === 1, evidenceRequired);
      const original = originals.get(link.recordId);
      requireCondition(original, evidenceRequired);
      return snapshot(s, c, link.recordId, link.revision, original);
    }
    const draft = drafts.get(draftKey(c.recordId, c.expectedRevision));
    requireCondition(draft, conflict);
    return snapshot(s, c, draft.event.sourceId, draft.active);
  }
  function verify(event: ProductMemoryEvent) {
    const { change: c, sourceId } = event;
    requireCondition(event.actor === "owner", unavailable);
    if (c.action === "record") {
      const link = c.evidence;
      requireCondition(c.kind === "feedback" && /^owner-v1:[0-9a-f]{64}$/.test(sourceId) &&
        link.kind === "source" && link.id === sourceId && link.revision === snapshot(event, c, sourceId), unavailable);
      originals.set(c.recordId, link.revision);
      return;
    }
    requireCondition(sourceId === reference(event, c), unavailable);
    if (c.action === "draft" || c.action === "edit") {
      drafts.set(draftKey(c.recordId, event.revision), { event, active: accepted.get(c.recordId) ?? null });
    } else if (c.action !== "dismiss") accepted.set(c.recordId, event.revision);
  }
  return { verify, reference, drafts };
}

async function journal(tx: Prisma.TransactionClient, scope: ProductMemoryScope) {
  const { subjects, ...where } = scope;
  const rows = await tx.buildMemoryEvent.findMany({ where, orderBy: { position: "asc" } });
  return { ...verifyOwnerJournal(scope, rows), where };
}

/** Pure verification only. The caller must authorize and load the complete exact scope. */
export function verifyOwnerJournal(scope: ProductMemoryScope, rows: BuildMemoryEvent[]) {
  try {
    const { revisions, current } = readProductMemory(scope, rows.map(decode));
    const links = ownerSources();
    const heads = new Map<string, number>();
    const events = revisions.map(({ event }, i) => {
      requireCondition(isDeepStrictEqual(encode(event, BigInt(i + 1)), rows[i]), unavailable);
      links.verify(event);
      heads.set(event.change.recordId, event.revision);
      return event;
    });
    return { revisions, current, heads, events, links };
  } catch {
    throw new BuildConflict(unavailable);
  }
}

type Journal = Awaited<ReturnType<typeof journal>>;
export function ownerFeedbackSourceId(submissionId: string) {
  return digest("submission", submissionId);
}

function prepare(state: Journal, input: z.infer<typeof command>, actorId: string) {
  const { action, eventId, recordId, reason, expectedRevision } = input;
  // A retry must reproduce the original reference even after later reviews.
  const prior = state.events.find(e => e.change.eventId === eventId);
  const at = prior?.at ?? new Date().toISOString();
  const stamp = { ...state.where, actorId, at };
  const base = { eventId, recordId, reason };
  if (action === "feedback") {
    const sourceId = ownerFeedbackSourceId(input.submissionId);
    const body: FeedbackBody = { ...base, action: "record", kind: "feedback", expectedRevision, text: input.text };
    const change = { ...body, evidence: { kind: "source", id: sourceId, revision: snapshot(stamp, body, sourceId) } } as const;
    return { source: "feedback", sourceId, change, at } as const;
  }
  if (action === "draft" || action === "edit") {
    const body = { ...base, text: input.text,
      evidence: { kind: "memory" as const, recordId: input.feedbackRecordId, revision: input.feedbackRevision } };
    const change: ProductMemoryCommand = action === "draft"
      ? { ...body, action, expectedRevision, kind: input.kind } : { ...body, action, expectedRevision };
    return { source: "conversation", sourceId: state.links.reference(stamp, change), change, at } as const;
  }
  const draft = state.links.drafts.get(draftKey(recordId, expectedRevision));
  requireCondition(draft?.event.change.eventId === input.draftEventId && draft.active === input.activeRevision, conflict);
  const change: ProductMemoryCommand = action === "supersede" ? { ...base, action, expectedRevision, supersedes: input.activeRevision }
    : { ...base, action, expectedRevision };
  return { source: "review", sourceId: state.links.reference(stamp, change), change, at } as const;
}

function revise(scope: ProductMemoryScope, state: Journal, input: z.infer<typeof command>, actorId: string) {
  const { change, ...source } = prepare(state, input, actorId);
  try {
    return reviseProductMemory(scope, state.events, { ...source, actor: "owner", actorId }, change);
  } catch {
    throw new BuildConflict(conflict);
  }
}

function failure(error: unknown): never {
  if (error instanceof BuildForbidden || error instanceof BuildConflict) throw error;
  throw new Error(unavailable);
}

// Reuse the direct command schema at the HTTP boundary.
export { command as ownerMemoryCommand };

// A streamed request must retain its entry actor. Direct calls still run the
// normal gate. A fresh gate can veto an issued actor, never replace it.
export async function ownerMemoryActor(request?: Request, issued?: BuildAdmin) {
  const fresh = issued && !request ? await refreshReadAdmin(issued) : await getAdminProject(request);
  if (!fresh) throw new BuildForbidden();
  if (!issued) return fresh;
  if (adminProject(issued, request ? "write" : "read") !== fresh.project ||
      issued.internalUserId !== fresh.internalUserId || issued.clerkUserId !== fresh.clerkUserId)
    throw new BuildForbidden();
  return issued;
}

export function isOwnerMemoryConflict(error: unknown) {
  return error instanceof BuildConflict && (error.message === conflict || error.message === evidenceRequired);
}

/** Private pilot view. Paging limits disclosure, never the history used for replay. */
export async function readOwnerMemory(input: z.input<typeof query>, issued?: BuildAdmin) {
  try {
    const actor = await ownerMemoryActor(undefined, issued);
    const parsed = query.safeParse(input);
    requireCondition(parsed.success, conflict);
    const { afterPosition = 0, ...target } = parsed.data;
    return await db.$transaction(async tx => {
      await checkOperator(tx, actor, "before");
      return finishAsOperator(tx, actor, async () => {
        const scope = await lockScope(tx, actor, target);
        const { revisions, current, heads } = await journal(tx, scope);
        const active = new Map(current.map(r => [r.recordId, r.revision]));
        requireCondition(afterPosition <= revisions.length, conflict);
        const item = (r: typeof revisions[number], position: number) => ({
          position, recordId: r.recordId, revision: r.revision,
          eventId: r.event.change.eventId, at: r.event.at, action: r.event.change.action,
          kind: r.kind, status: r.status, text: r.text, reason: r.event.change.reason,
          feedback: r.evidence.kind === "memory" ? { recordId: r.evidence.recordId, revision: r.evidence.revision } : null,
          head: heads.get(r.recordId) === r.revision, activeRevision: active.get(r.recordId) ?? null,
          current: active.get(r.recordId) === r.revision,
        });
        const window = revisions.slice(afterPosition, afterPosition + 20);
        const items = window.map((r, i) => item(r, afterPosition + i + 1));
        const end = afterPosition + items.length;
        const page = { target, items, nextPosition: end < revisions.length ? end : null };
        if (!issued) return page;

        // Include only this page's accepted guidance and the originals cited
        // by either. Use the same replay even when an edit cites a new note.
        const records = new Set(window.map(r => r.recordId));
        const related = new Set(current.filter(r => records.has(r.recordId)));
        const originals = new Set<string>();
        for (const r of [...window, ...related]) {
          if (r.evidence.kind === "memory") originals.add(r.evidence.recordId);
        }
        return { ...page, related: revisions.flatMap((r, i) =>
          (i < afterPosition || i >= end) && (related.has(r) || originals.has(r.recordId))
            ? [item(r, i + 1)] : []) };
      });
    }, { isolationLevel: "ReadCommitted" });
  } catch (error) { return failure(error); }
}

// A later edit can change the citation. Check the entire verified record and
// every original it has used, including the proposed citation. Never project
// private provenance or depend on the current filing, author or feature name.
async function requireUnlinkedProposal(tx: Prisma.TransactionClient, state: Journal, input: z.infer<typeof command>) {
  // Feedback is immutable. Its only retry is the exact original submission.
  if (input.action === "feedback") return;
  const records = new Set([input.recordId]);
  if ("feedbackRecordId" in input) records.add(input.feedbackRecordId);
  for (const { recordId, evidence } of state.revisions) {
    if (recordId === input.recordId && evidence.kind === "memory") records.add(evidence.recordId);
  }
  const ids = state.events.filter(e => records.has(e.change.recordId)).map(e => e.change.eventId);
  // Row filtering could make a protected record appear unlinked.
  const [result] = await tx.$queryRaw<{ allowed: boolean }[]>`
    SELECT NOT pg_catalog.row_security_active('public."BuildReviewGuidanceConsent"'::regclass)
      AND NOT EXISTS (
        SELECT FROM public."BuildReviewGuidanceConsent"
        WHERE "projectId" = ${state.where.projectId}
          AND ("draftEventId" = ANY(${ids}::text[]) OR "feedbackEventId" = ANY(${ids}::text[]))
      ) AS allowed`;
  requireCondition(result?.allowed === true, conflict);
}

async function saveEvent(tx: Prisma.TransactionClient, scope: ProductMemoryScope, input: z.infer<typeof command>,
  actorId: string, mode: "write" | "receipt" | "new") {
  const state = await journal(tx, scope);
  const { event, duplicate } = revise(scope, state, input, actorId);
  await requireUnlinkedProposal(tx, state, input);
  requireCondition(!duplicate || mode !== "new", conflict);
  if (!duplicate) {
    requireCondition(mode !== "receipt", conflict);
    await tx.buildMemoryEvent.create({ data: encode(event, BigInt(state.events.length + 1)), select: { eventId: true } });
  }
  return { eventId: event.change.eventId, recordId: event.change.recordId, revision: event.revision, at: event.at, duplicate };
}

// Only for the original owner's locked filing transaction. Never adopt an
// existing submission or draft. The caller must append consent or roll back.
type Message = { eventId: string; recordId: string; text: string; reason: string };
export async function appendOwnerDecisionPair(tx: Prisma.TransactionClient, actor: BuildAdmin,
  feature: { id: string; revision: number }, feedback: Message & { submissionId: string }, draft: Message) {
  requirePairWriter(tx,actor);
  if ("$transaction" in tx) throw new BuildForbidden(); // Never autocommit an isolated event.
  const scope = await lockScope(tx, actor, target.parse({
    subjectId: feature.id, nodeRevision: feature.revision, kind: "feature", app: "estio",
  }), "submission");
  const original = command.parse({ ...feedback, action: "feedback", expectedRevision: 0 });
  const proposal = command.parse({ ...draft, action: "draft", kind: "decision", expectedRevision: 0,
    feedbackRecordId: original.recordId, feedbackRevision: 1 });
  await saveEvent(tx, scope, original, actor.internalUserId, "new");
  await saveEvent(tx, scope, proposal, actor.internalUserId, "new");
}

/** Internal only. A proposal is the signed-in owner's own message, never a Talk import. */
export async function writeOwnerMemory(request: Request, input: z.input<typeof submission>, issued?: BuildAdmin) {
  try {
    if (request?.method !== "POST") throw new BuildForbidden();
    const actor = await ownerMemoryActor(request, issued);
    const host = request.headers.get("host");
    if (resolveHostBrand(host, getHostBrandConfig()) !== "estio" ||
        request.headers.get("origin") !== getHostOrigin(host)) throw new BuildForbidden();
    requestParams(request);
    const parsed = submission.safeParse(input);
    requireCondition(parsed.success, conflict);
    const { target, command } = parsed.data;
    const run = (receiptOnly: boolean) => mutateAsOperator(actor, async tx => {
      // Take the project lock after the ledger, before the node. KEY SHARE
      // excludes consent's FOR UPDATE through commit but lets a concurrent
      // rename finish its own KEY SHARE trigger. Read links after the wait.
      const projects = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM public."BuildProject" WHERE id = ${projectIdOf(actor.project)} FOR KEY SHARE`;
      requireCondition(projects.length === 1, conflict);
      const scope = await lockScope(tx, actor, target);
      return saveEvent(tx, scope, command, actor.internalUserId, receiptOnly ? "receipt" : "write");
    });
    try {
      return await run(false);
    } catch (error) {
      // A writer outside the shared lock may win a unique index. Never retry
      // the append or read an unscoped receipt from the aborted transaction.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
      await ownerMemoryActor(request, actor);
      return await run(true);
    }
  } catch (error) { return failure(error); }
}

// Called exclusively by the opt-in setup transaction after its pinned owner
// and catalog checks. The browser submits the owner's own text and reason.
// The catalog proposal is never copied into an original or a draft here.
export async function appendPilotSetupDecision(tx: Prisma.TransactionClient, actor: BuildAdmin,
  input: Extract<import("./pilot/setup-api").SetupRequest, { action: "approve-decision" }>) {
  const { pilotSetupEnabled } = await import("./pilot/setup-gate");
  const { pilotCatalog } = await import("./pilot/setup-catalog");
  if (!pilotSetupEnabled() || "$transaction" in tx) throw new BuildForbidden();
  const proposal = pilotCatalog.decisions.find(entry => entry.id === input.decisionId);
  requireCondition(proposal && input.digest === pilotCatalog.digest, conflict);
  const { id, app, subjectId } = proposal;
  const scope = await lockScope(tx, actor, { subjectId, app, kind: "feature", nodeRevision: 1 });
  const { text, reason } = input;
  const recordId = id + "-original";
  const draftEventId = id + "-draft";
  await saveEvent(tx, scope, command.parse({
    action: "feedback", submissionId: recordId, recordId, eventId: recordId, text, reason, expectedRevision: 0,
  }), actor.internalUserId, "write");
  await saveEvent(tx, scope, command.parse({
    action: "draft", kind: "decision", recordId: id, eventId: draftEventId, text, reason, expectedRevision: 0,
    feedbackRecordId: recordId, feedbackRevision: 1,
  }), actor.internalUserId, "write");
  await saveEvent(tx, scope, command.parse({
    action: "accept", recordId: id, eventId: id + "-accept", reason, expectedRevision: 1, draftEventId, activeRevision: null,
  }), actor.internalUserId, "write");
}

// A separate, opt-in action for the enrolled owner. It accepts a new
// first-party submission only. It cannot adopt a pending or linked proposal.
export async function runProductRule(value: import("./pilot/rule-api").RuleRequest, actor: BuildAdmin, check: () => Promise<void>) {
  const { productRulesEnabled } = await import("./pilot/setup-gate");
  const { checkSetupOwner } = await import("./pilot/setup-store");
  const { ruleRequest, ruleResult, recordFor } = await import("./pilot/rule-api");
  const { lockBuildLedger } = await import("./store");
  if (!productRulesEnabled()) throw new BuildForbidden();
  const projectId = projectIdOf(adminProject(actor,"read"));
  const input = ruleRequest.parse(value);
  const { draft } = input;
  const { target: selected, requestId, kind, replaces, text, reason } = draft;
  const recordId = recordFor(draft);
  const original = "direct-original-" + requestId;
  const proposal = "direct-draft-" + requestId;
  const acceptance = "direct-accept-" + requestId;
  const actorId = actor.internalUserId;
  const hash = (data:unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
  try {
    return await db.$transaction(async tx => {
      await lockBuildLedger(tx);
      const project = await tx.$queryRaw<unknown[]>`SELECT 1 FROM "BuildProject" WHERE id=${projectId} FOR UPDATE`;
      requireCondition(project.length === 1, conflict);
      await check();
      const owner = await checkSetupOwner(tx,actor,projectId,true);
      const scope = await lockScope(tx,actor,selected);
      requireCondition(scope.subjects[0].name === draft.name, conflict);
      const state = await journal(tx,scope);
      const prior = state.current.find(r => r.recordId === recordId);
      const receipt = state.events.find(e => e.change.eventId === acceptance);
      if (!receipt) {
        requireCondition(input.action !== "check-rule", conflict);
        if (replaces) {
          requireCondition(prior && prior.revision === replaces.revision && prior.kind === kind &&
            state.heads.get(recordId) === prior.revision && prior.event.actorId === actorId &&
            prior.event.change.eventId.startsWith("direct-accept-") && prior.text === replaces.text &&
            prior.event.change.reason === replaces.reason && (text !== replaces.text || reason !== replaces.reason), conflict);
        } else requireCondition(!state.heads.has(recordId), conflict);
        requireCondition(!state.current.some(r => r.recordId !== recordId && r.kind === kind && r.text.trim() === text.trim()), conflict);
        // Include shared guidance when reviewing an edition-specific change.
        const shared = scope.subjects[0].app === "both"
          ? await journal(tx,{...scope,app:"both"}) : undefined;
        const {ruleImpact}=await import("./pilot/rule-impact");
        const impact=await ruleImpact(tx,draft,state,shared);
        const version = hash(["direct-review-v2",projectId,owner,draft,state.events,shared?.events,impact]);
        if (input.action === "review-rule") {
          await check();
          if (!productRulesEnabled()) throw new BuildForbidden();
          return ruleResult.parse({status:"review",version,draft,impact});
        }
        requireCondition(input.version === version && impact.entry !== "history-limit", conflict);
      }
      requireCondition(input.action !== "review-rule", conflict);
      // A receipt check never inserts. Validate all three original events,
      // including the reviewed content and owner, even after a later correction.
      const mode = receipt ? "receipt" : "new";
      const { version } = input;
      // The reviewed version already binds the original account row. A profile
      // update must invalidate a pending approval, but not a committed receipt.
      const submissionId = hash(["direct-feedback-v1",owner.userId,owner.membership,version,draft]);
      const expectedRevision = replaces?.revision ?? 0;
      await saveEvent(tx,scope,command.parse({action:"feedback",recordId:original,eventId:original,
        submissionId,text,reason,expectedRevision:0}),actorId,mode);
      await saveEvent(tx,scope,command.parse({
        ...(replaces ? {action:"edit"} : {action:"draft",kind}),recordId,eventId:proposal,
        feedbackRecordId:original,feedbackRevision:1,text,reason,expectedRevision,
      }),actorId,mode);
      const result = await saveEvent(tx,scope,command.parse({
        action:replaces ? "supersede" : "accept",recordId,eventId:acceptance,
        draftEventId:proposal,expectedRevision:expectedRevision+1,activeRevision:replaces?.revision ?? null,reason,
      }),actorId,mode);
      await check();
      if (!productRulesEnabled()) throw new BuildForbidden();
      return ruleResult.parse({status:"recorded",version,draft,recordId,revision:result.revision,at:result.at,
        current:!receipt || prior?.revision === result.revision});
    },{isolationLevel:"ReadCommitted",timeout:8000});
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code==="P2002") throw new BuildConflict(conflict);
    return failure(error);
  }
}
