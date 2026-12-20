import "server-only";
import { isDeepStrictEqual as same } from "node:util";
import { z } from "zod";
import type { ReviewHistoryEntry } from "./review-note-history";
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

const proof = z.object({
  scope: z.unknown(), verified: z.literal(true), expiresAtMs: z.number().int().safe(), value: z.unknown(),
}).strict();

function verified(raw: unknown, scope: object) {
  const result = proof.safeParse(raw);
  if (!result.success || !same(result.data.scope, scope) || result.data.expiresAtMs <= Date.now()) return;
  return result.data.value;
}

type Description = (typeof descriptions)[keyof typeof descriptions];

function advice(reason: RoutingAdvice, purposes: Description[] = []) {
  return { advice: reason, explanation: describeRoutingPreview({ advice: reason }), purposes };
}

// Compare the independent inventory with the whole window, including work on
// discussions that may turn out to have a different purpose.
function evidence(basis: RoutingBasis, authorId: string, readers: OutcomeReaders) {
  const { projectId, editionKey, eventId, classificationRevision, subject } = basis.input.snapshot;
  const scope = { projectId, editionKey, eventId, authorId, classificationRevision, subject,
    recordedAt: basis.input.receipt.recordedAt };
  const history = verified(readers.history?.(eventId), scope);
  if (history === "possible-send") return advice("delivery");
  if (history !== "verified-unsent") return {
    ...advice("incomplete"), explanation: "DearBuild cannot verify whether this comment was sent before.",
  };
  const goals = z.array(purpose).min(1).max(2).safeParse(verified(readers.requested?.(eventId), scope));
  if (!goals.success || new Set(goals.data).size !== goals.data.length) return advice("incomplete");
  const open = [...basis.bindings].sort((a, b) => a.talkId < b.talkId ? -1 : a.talkId > b.talkId ? 1 : 0);
  if (open.length > 2 || !same(verified(readers.coverage?.(eventId), scope), { complete: true, open }))
    return advice("incomplete");

  const candidates = [];
  for (const { talkId, threadId } of open) {
    const { local, probe } = readers.inspection(talkId);
    const assignment = currentInspection(local, talkId);
    if (assignment.threadId !== threadId || probe.capability !== "talk-metadata-v1") return advice("destination");
    const { assignmentId, admissionId, latestRunId, policyRevision, binding } = assignment;
    const target = { ...scope, talkId, threadId, assignmentId, admissionId, latestRunId, policyRevision,
      workerId: binding.workerId, environmentId: binding.environmentId, t3ProjectId: binding.t3ProjectId };
    const goal = purpose.safeParse(verified(readers.purpose?.(talkId), target));
    if (!goal.success) return advice("incomplete");
    const readiness = verified(readers.eligibility?.(talkId), target);
    if (readiness === "offline") return advice("offline");
    if (readiness !== "eligible-online") return advice("destination");
    candidates.push({ talkId, assignment, goal: goal.data, match: goals.data.includes(goal.data),
      local, probe, metadataOnly: probe.metadataOnly });
  }
  if (new Set(candidates.map(c => c.goal)).size !== candidates.length) return advice("conflicting");
  return { goals: goals.data, candidates };
}

function check(basis: RoutingBasis, authorId: string, readers: OutcomeReaders) {
  try { return evidence(basis, authorId, readers); }
  catch { return advice("destination"); }
}

/** Offline, advisory only. No IDs, copied text, actionable handles or permission
 * leave this reader. The existing POST continues to use readRoutingPreview. */
export async function readRoutingOutcomeChoice(request: RoutingPreviewRequest, entry: ReviewHistoryEntry, readers: OutcomeReaders) {
  const input = routingPreviewRequest.parse(request);
  const pinned = { ...entry };
  const read = () => readRoutingPreviewBasis(input, pinned);
  const basis = await read();
  if (!basis || typeof basis === "string") return basis;
  if ("advice" in basis) return advice(basis.advice);

  const { receipt, snapshot, association } = basis.input;
  const { eventId, classificationRevision, subject } = snapshot;
  if (snapshot.projectId !== "estio-pilot" || snapshot.editionKey !== "estio" || subject.app !== "estio")
    return advice("conflicting");
  const inspect = () => check(basis, pinned.actor.internalUserId, readers);
  const start = inspect();
  if ("advice" in start) return start;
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
    if ("advice" in now) return advice(now.advice);
    if (!same(now, basis)) return advice("stale");
    const fresh = inspect();
    if ("advice" in fresh) return fresh;
    if (!same(start, fresh)) return advice("stale");
    if (result.status === "unavailable" || result.status === "unsupported") return advice("destination");
    const row = snapshot.conversations.find(c => c.talkId === talkId)!;
    conversations.push({ ...row, destination: result.destination, outcome: match ? "match" : "unrelated" });
  }

  const decision = previewRouting({
    receipt, association: { ...association, outcome: "verified" },
    delivery: { projectId: snapshot.projectId, editionKey: snapshot.editionKey, eventId, state: "none" },
    snapshot: { ...snapshot, coverage: "complete", worker: "online", conversations },
  });
  const ids = decision.kind === "clarify" ? decision.choices
    : decision.kind === "suggest" || decision.kind === "wait" ? [decision.talkId] : [];
  const labels = start.candidates.filter(c => ids.includes(c.talkId)).map(c => descriptions[c.goal]).sort();
  return advice(adviceForDecision(decision), labels);
}
