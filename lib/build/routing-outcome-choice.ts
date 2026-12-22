import "server-only";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { z } from "zod";
import type { ReviewHistoryEntry } from "./review-note-history";
import { confirmReference, clarificationAnswer, clarificationLimit, purposeLine, routingClarification, type RoutingClarification } from "./routing-clarification-api";
import { inspectRoutingCandidate } from "./routing-inspection";
import { adviceForDecision, readRoutingPreviewBasis, type RoutingBasis } from "./routing-owner-preview";
import { describeRoutingPreview, routingPreviewRequest, type RoutingAdvice, type RoutingPreviewRequest } from "./routing-owner-preview-api";
import { previewRouting, type RoutingPreviewInput } from "./routing-preview";
import { currentInspection, type InspectionAuthority, type InspectionProbe } from "./talk-destination";

const purpose = z.enum(["reuse-video", "warn-duplicate"]);
const descriptions = {
  "reuse-video": "Reuse the existing video and keep the notes people added.",
  "warn-duplicate": "Warn me before importing a video URL that is already in the Library.",
} as const;

// Private authenticated readers only. Each must reject ambiguous, revoked or
// incomplete records independently. No production issuer or client input.
export type OutcomeReaders = {
  history(eventId: string): unknown;
  requested(eventId: string): unknown;
  coverage(eventId: string): unknown;
  purpose(talkId: string): unknown;
  eligibility(talkId: string): unknown;
  inspection(talkId: string): { local: InspectionAuthority; probe: InspectionProbe };
};

export type ClarificationReaders = Omit<OutcomeReaders, "requested" | "purpose"> & {
  confirmedPurpose(talkId: string): unknown;
};
type Source = { kind: "catalog"; readers: OutcomeReaders } | { kind: "owner"; readers: ClarificationReaders };
const confirmation = z.object({
  state: z.literal("owner-confirmed"), confirmedBy: z.string(), revision: z.number().int().positive().safe(), text: purposeLine,
}).strict();

const proof = z.object({
  scope: z.unknown(), verified: z.literal(true), expiresAtMs: z.number().int().safe(), value: z.unknown(),
}).strict();

export function verified(raw: unknown, scope: object) {
  const result = proof.safeParse(raw);
  if (!result.success || !same(result.data.scope, scope) || result.data.expiresAtMs <= Date.now()) return;
  return result.data.value;
}

function hold<T extends RoutingAdvice | "history-unknown" | "purpose-unknown" | "stale-choice">(advice: T) {
  return { advice };
}

// Compare the independent inventory with the whole window, including work on
// discussions that may turn out to have a different purpose.
function evidence(basis: RoutingBasis, authorId: string, source: Source) {
  const { readers } = source;
  const { projectId, editionKey, eventId, classificationRevision, subject } = basis.input.snapshot;
  const scope = { projectId, editionKey, eventId, authorId, classificationRevision, subject,
    recordedAt: basis.input.receipt.recordedAt };
  const history = verified(readers.history?.(eventId), scope);
  if (history === "possible-send") return hold("delivery");
  if (history !== "verified-unsent") return hold("history-unknown");
  let goals: z.infer<typeof purpose>[] = [];
  if (source.kind === "catalog") {
    const result = z.array(purpose).min(1).max(2).safeParse(verified(source.readers.requested?.(eventId), scope));
    if (!result.success || new Set(result.data).size !== result.data.length) return hold("incomplete");
    goals = result.data;
  }
  const open = [...basis.bindings].sort((a, b) => a.talkId < b.talkId ? -1 : a.talkId > b.talkId ? 1 : 0);
  const limit = source.kind === "catalog" ? 2 : clarificationLimit;
  if (open.length > limit || !same(verified(readers.coverage?.(eventId), scope), { complete: true, open }))
    return hold("incomplete");

  const candidates = [];
  for (const work of open) {
    const { talkId, threadId } = work;
    const { local, probe } = readers.inspection(talkId);
    const assignment = currentInspection(local, talkId);
    if (assignment.threadId !== threadId || probe.capability !== "talk-metadata-v1") return hold("destination");
    const { assignmentId, admissionId, latestRunId, policyRevision, binding } = assignment;
    const target = { ...scope, talkId, threadId, assignmentId, admissionId, latestRunId, policyRevision,
      workerId: binding.workerId, environmentId: binding.environmentId, t3ProjectId: binding.t3ProjectId };
    let text: string, revision = 0, match = false;
    if (source.kind === "catalog") {
      const goal = purpose.safeParse(verified(source.readers.purpose?.(talkId), target));
      if (!goal.success) return hold("incomplete");
      text = descriptions[goal.data];
      match = goals.includes(goal.data);
    } else {
      const version = basis.versions.find(v => v.talkId === talkId)!.version;
      const record = confirmation.safeParse(verified(source.readers.confirmedPurpose?.(talkId), { ...target, work, version }));
      if (!record.success || record.data.confirmedBy !== authorId) return hold("purpose-unknown");
      ({ text, revision } = record.data);
    }
    const readiness = verified(readers.eligibility?.(talkId), target);
    if (readiness === "offline") return hold("offline");
    if (readiness !== "eligible-online") return hold("destination");
    candidates.push({ talkId, assignment, text, revision, match,
      local, probe, metadataOnly: probe.metadataOnly });
  }
  if (new Set(candidates.map(c => c.text.normalize())).size !== candidates.length)
    return hold(source.kind === "catalog" ? "conflicting" : "purpose-unknown");
  return { goals, candidates };
}

function check(basis: RoutingBasis, authorId: string, source: Source) {
  try { return evidence(basis, authorId, source); }
  catch { return hold("destination"); }
}

// The queue uses the same independent inventory, history and purpose checks
// as interactive comparisons. The database supplies a fresh basis each time.
export function queueCandidates(basis:RoutingBasis,authorId:string,readers:ClarificationReaders) {
  const result=check(basis,authorId,{kind:"owner",readers});
  if (!("advice" in result)) return result.candidates;
}

type Comparison = {
  basis: RoutingBasis; authorId: string; sessionId: string;
  purposes: { assignment: ReturnType<typeof currentInspection>; text: string; revision: number }[];
};

async function compare(request: RoutingPreviewRequest, entry: ReviewHistoryEntry, source: Source,
  answer?: { comparison: Comparison; talkId: string } | null) {
  const input = routingPreviewRequest.parse(request);
  const pinned = { ...entry };
  const read = () => readRoutingPreviewBasis(input, pinned);
  const basis = await read();
  if (!basis || typeof basis === "string") return basis;
  if ("advice" in basis) return hold(basis.advice);

  const { receipt, snapshot, association } = basis.input;
  const { eventId, classificationRevision, subject } = snapshot;
  if (snapshot.projectId !== "estio-pilot" || snapshot.editionKey !== "estio" || subject.app !== "estio")
    return hold("conflicting");
  const authorId = pinned.actor.internalUserId;
  const inspect = () => check(basis, authorId, source);
  const start = inspect();
  if ("advice" in start) return start;
  const comparison: Comparison = { basis, authorId, sessionId: pinned.sessionId,
    purposes: start.candidates.map(({ assignment, text, revision }) => ({ assignment, text, revision })) };
  // Even an invalid reply must pass the owner gate and yield to evidence
  // of a possible send. Reject it before any metadata operation.
  if (answer === null || (answer && !same(answer.comparison, comparison))) return hold("stale-choice");
  const asking = source.kind === "owner" && !answer;
  const conversations: RoutingPreviewInput["snapshot"]["conversations"] = [];
  for (const { talkId, local, probe, assignment, match } of start.candidates) {
    // A replacement assignment must never inherit the purpose or eligibility
    // of the one we checked, even if the original returns after the probe.
    const authority: InspectionAuthority = {
      binding: () => local.binding(), admission: () => local.admission(),
      assignment: id => same(local.assignment(id), assignment) ? assignment : null,
    };
    const result = await inspectRoutingCandidate(pinned, {
      projectId: "estio-pilot", editionKey: "estio", eventId, classificationRevision,
      subject: { ...subject, app: "estio" }, talkId,
    }, authority, probe);

    // Reauthorize and read the complete ledger again even after a failed
    // probe. A new attempt or correction takes priority over an idle result.
    const now = await read();
    if (!now || typeof now === "string") return now;
    if ("advice" in now) return hold(now.advice);
    if (!same(now, basis)) return hold("stale");
    const fresh = inspect();
    if ("advice" in fresh) return fresh;
    if (!same(start, fresh)) return hold(source.kind === "owner" ? "stale-choice" : "stale");
    if (result.status === "unavailable" || result.status === "unsupported") return hold("destination");
    const row = snapshot.conversations.find(c => c.talkId === talkId)!;
    const selected = answer ? answer.talkId === talkId : match;
    conversations.push({ ...row, destination: result.destination,
      outcome: asking ? "alternative" : selected ? "match" : "unrelated" });
  }

  const decision = previewRouting({
    receipt, association: { ...association, outcome: asking ? "unclear" : "verified" },
    delivery: { projectId: snapshot.projectId, editionKey: snapshot.editionKey, eventId, state: "none" },
    snapshot: { ...snapshot, coverage: "complete", worker: "online", conversations },
  });
  return { comparison, decision };
}

/** The original two-outcome fixture retains its closed vocabulary. */
export async function readRoutingOutcomeChoice(request: RoutingPreviewRequest, entry: ReviewHistoryEntry, readers: OutcomeReaders) {
  const result = await compare(request, entry, { kind: "catalog", readers });
  if (!result || typeof result === "string") return result;
  const show = (advice: RoutingAdvice, purposes: string[] = []) =>
    ({ advice, purposes, explanation: describeRoutingPreview({ advice }) });
  if ("advice" in result) {
    if (result.advice === "history-unknown") return {
      ...show("incomplete"), explanation: "DearBuild cannot verify whether this comment was sent before.",
    };
    return show(result.advice === "purpose-unknown" || result.advice === "stale-choice" ? "incomplete" : result.advice);
  }
  const { decision, comparison } = result;
  const ids = decision.kind === "clarify" ? decision.choices
    : decision.kind === "suggest" || decision.kind === "wait" ? [decision.talkId] : [];
  return show(adviceForDecision(decision), comparison.purposes.filter(c => ids.includes(c.assignment.talkId)).map(c => c.text).sort());
}

// One private, short-lived instance per owner view. Only the opaque answer
// crosses back. Neither the order nor the displayed text resolves a choice.
type Recommendation = {comparison:Comparison;talkId:string};
function clarification(readers: ClarificationReaders, remember?:(value:Recommendation|null)=>void) {
  const source = { kind: "owner", readers } as const;
  let generation = 0;
  let pending: { comparison: Comparison; choices: Map<string, string> } | undefined;

  async function review(request: RoutingPreviewRequest, entry: ReviewHistoryEntry, reply?: { raw: unknown }):
    Promise<RoutingClarification | "changed" | "busy" | null> {
    remember?.(null);
    const current = ++generation;
    const previous = pending;
    pending = undefined;
    const parsed = reply && clarificationAnswer.safeParse(reply.raw);
    const talkId = parsed?.success && previous?.choices.get(parsed.data.choice);
    const answer = previous && talkId ? { comparison: previous.comparison, talkId } : reply ? null : undefined;
    const result = await compare(request, entry, source, answer);
    if (!result || typeof result === "string") return result;
    if (current !== generation) return hold("stale-choice");
    if ("advice" in result) return routingClarification.parse(result);
    const { comparison, decision } = result;
    if (!answer && decision.kind === "clarify" && decision.reason === "outcome") {
      const keys = new Map<string, string>();
      const choices = comparison.purposes.map(({ assignment, text }) => {
        const choice = randomUUID();
        keys.set(choice, assignment.talkId);
        return { choice, purpose: text };
      });
      const view = routingClarification.parse({ advice: "outcome", choices });
      pending = { comparison, choices: keys };
      return view;
    }
    const advice = adviceForDecision(decision);
    if (answer && (advice === "suggest" || advice === "wait" || advice === "blocked")) {
      const selected = comparison.purposes.find(c => c.assignment.talkId === answer.talkId);
      if (!selected || ("talkId" in decision && decision.talkId !== answer.talkId)) return hold("stale-choice");
      // A busy discussion can issue only another single-use choice. Keep the
      // complete comparison so a new assignment, filing or purpose stops it.
      if (advice==="wait" && remember) {
        const recheck=randomUUID();
        pending={comparison,choices:new Map([[recheck,answer.talkId]])};
        return {advice,purpose:selected.text,recheck};
      }
      if (advice==="suggest") remember?.({comparison:structuredClone(comparison),talkId:answer.talkId});
      return { advice, purpose: selected.text };
    }
    return routingClarification.parse({ advice });
  }

  return {
    waiting(token:string) {
      const talkId=pending?.choices.get(token);
      if(!pending || !talkId || pending.choices.size!==1) return;
      return {comparison:pending.comparison,talkId};
    },
    compare: (request: RoutingPreviewRequest, entry: ReviewHistoryEntry) => review(request, entry),
    choose: (request: RoutingPreviewRequest, entry: ReviewHistoryEntry, raw: unknown) => review(request, entry, { raw }),
  };
}

export function createRoutingClarification(readers:ClarificationReaders) {
  return clarification(readers);
}

// Server-only continuation. Ordinary comparison and choosing a purpose can
// never authorize a send. A fresh confirmation repeats the complete inspection.
export function createRoutingReview(readers:ClarificationReaders) {
  let generation=0;
  let pending:{selection:Recommendation;token:string;expires:number}|null=null;
  const view=clarification(readers,value=>{
    generation++;
    pending=value ? {selection:value,token:randomUUID(),expires:Date.now()+60_000}:null;
  });
  return {
    compare:view.compare,
    waiting:view.waiting,
    async choose(input:RoutingPreviewRequest,entry:ReviewHistoryEntry,raw:unknown) {
      const expected=generation+2;
      const result=await view.choose(input,entry,raw);
      if(!result || typeof result==="string" || result.advice!=="suggest") return result;
      if(expected!==generation || !pending) return hold("stale-choice");
      return {...result,confirmation:pending.token};
    },
    async consume(input:RoutingPreviewRequest,entry:ReviewHistoryEntry,raw:unknown) {
      const held=pending;
      if(!held) return null;
      pending=null;
      const current=++generation;
      const reply=confirmReference.safeParse(raw);
      if(!reply.success || held.token!==reply.data.confirmation || held.expires<=Date.now()) return null;
      const result=await compare(input,entry,{kind:"owner",readers},held.selection);
      if(!result || typeof result==="string" || !("decision" in result) || result.decision.kind!=="suggest" ||
          result.decision.talkId!==held.selection.talkId || generation!==current || held.expires<=Date.now()) return null;
      const purpose=result.comparison.purposes.find(c=>c.assignment.talkId===held.selection.talkId);
      if(!purpose) return null;
      const {basis,authorId,sessionId}=result.comparison;
      const currentEvidence=()=>{
        if(generation!==current || held.expires<=Date.now()) return false;
        const actual=check(basis,authorId,{kind:"owner",readers});
        return !("advice" in actual) && same(actual.candidates.map(({assignment,text,revision})=>
          ({assignment,text,revision})),held.selection.comparison.purposes);
      };
      return {purpose,basis,authorId,sessionId,currentEvidence};
    }
  };
}
