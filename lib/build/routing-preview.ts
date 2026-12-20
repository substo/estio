import { z } from "zod";
import { featureId, id, openWorkStages, processId } from "./contract";
import { isLibraryReviewEventId } from "./review-note";
import { talkSubject } from "./talk-subject";

// Private, independently checked projections for one observation. Shape checks
// cannot establish provenance. Never construct these from a client submission.
const subject = talkSubject.extend({ id: z.union([featureId, processId]) });
const revision = subject.shape.revision;
// Keep the subject-discussions-api planning ID exclusions without importing
// the owner memory / store dependency graph into this offline preview.
const planningId = id.refine(value =>
  !/^(?:execution-|job:|external-t3:|thread:)|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/i.test(value));
const event = z.object({
  projectId: id, eventId: z.string().refine(isLibraryReviewEventId), editionKey: subject.shape.app,
}).strict();
const receipt = event.extend({
  status: z.enum(["accepted", "unverified"]), recordedAt: z.string().datetime({ precision: 3 }),
});
const association = event.extend({
  revision, subject, status: z.enum(["proposed", "confirmed", "stale", "conflicting"]),
  disposition: z.enum(["idea", "request", "unknown"]), outcome: z.enum(["verified", "unclear"]),
});
const delivery = z.union([
  event.extend({ state: z.enum(["none", "unknown"]) }),
  event.extend({
    state: z.enum(["pending", "rejected", "uncertain", "delivered"]),
    classificationRevision: revision, talkId: planningId,
  }),
]);

// One row per planning conversation, including its verified linked work.
// Outcome compares this exact classification with the discussion's purpose.
type Stage = (typeof openWorkStages)[keyof typeof openWorkStages];
const stages = new Set<unknown>(Object.values(openWorkStages));
const conversation = z.object({
  projectId: id, talkId: planningId, subject, review: z.boolean(),
  state: z.enum(["idle", "thinking", "queued", "waiting", "error", "archived"]),
  outcome: z.enum(["match", "alternative", "unrelated", "unknown"]),
  destination: z.enum(["verified", "busy", "question", "changed", "denied", "unsupported"]),
  work: z.array(z.custom<Stage>(value => stages.has(value))),
});
const snapshot = event.extend({
  classificationRevision: revision, subject,
  coverage: z.enum(["complete", "stale", "incomplete", "conflicting"]),
  worker: z.enum(["online", "offline", "unknown"]), planning: z.enum(["permitted", "withheld"]),
  conversations: z.array(conversation),
});

export type RoutingPreviewInput = {
  receipt: z.infer<typeof receipt>;
  association: z.infer<typeof association>;
  delivery: z.infer<typeof delivery>;
  snapshot: z.infer<typeof snapshot>;
};

const holds = {
  receipt: "The original save could not be verified.",
  stale: "The selection or its evidence changed. Review the current revision.",
  incomplete: "Some routing evidence is missing. Check the note, delivery history and open work.",
  conflicting: "The records disagree. Check the original note and its links.",
  pending: "This note already has a pending destination.",
  superseded: "The owner changed the selection. Retire the unsent destination before checking again.",
  rejected: "The earlier attempt was rejected. A retry needs a separate decision.",
  delivered: "Delivery was already confirmed for this note.",
  offline: "The worker is offline. Check again when it reconnects.",
  destination: "The current destination cannot be verified.",
  blocked: "The conversation or its existing work needs attention first.",
  planning: "No discussion matches. Permission for a new planning discussion is missing.",
} as const;

function hold(reason: keyof typeof holds) {
  return { kind: "hold", reason, explanation: holds[reason] } as const;
}

export type RoutingPreview =
  | ReturnType<typeof hold>
  | { kind: "clarify"; reason: "subject" | "disposition" | "outcome" | "conversation"; explanation: string; choices: string[] }
  | { kind: "idea" | "plan"; explanation: string }
  | { kind: "suggest" | "wait"; talkId: string; explanation: string }
  | { kind: "reconcile"; previous: { talkId: string; state: "uncertain" | "delivered" }; explanation: string };

function sameEvent(a: z.infer<typeof event>, b: z.infer<typeof event>) {
  return a.projectId === b.projectId && a.editionKey === b.editionKey && a.eventId === b.eventId;
}

/** A description for owner review. No result authorizes a read, send, retry or task. */
export function previewRouting(input: RoutingPreviewInput): RoutingPreview {
  const saved = receipt.safeParse(input.receipt);
  if (!saved.success || saved.data.status !== "accepted") return hold("receipt");
  const note = saved.data;
  const reviewed = association.safeParse(input.association);
  const history = delivery.safeParse(input.delivery);
  if (!reviewed.success || !history.success) return hold("incomplete");
  const selection = reviewed.data, prior = history.data;
  if (!sameEvent(note, selection) || !sameEvent(note, prior) || selection.subject.app !== note.editionKey)
    return hold("conflicting");

  // A correction cannot undo a possible send. Inspect the old attempt first,
  // even when the owner now wants to keep an idea or the worker is offline.
  if (prior.state === "unknown") return hold("incomplete");
  if ("classificationRevision" in prior) {
    if (prior.classificationRevision > selection.revision) return hold("stale");
    const corrected = prior.classificationRevision < selection.revision;
    if (prior.state === "uncertain" || (prior.state === "delivered" && corrected))
      return { kind: "reconcile", previous: { talkId: prior.talkId, state: prior.state },
        explanation: "Check the earlier delivery and its destination before routing this note again." };
    if (prior.state === "pending") return hold(corrected ? "superseded" : "pending");
    return hold(prior.state);
  }

  if (selection.status === "proposed")
    return { kind: "clarify", reason: "subject", explanation: "Which feature or process does this note concern?", choices: [] };
  if (selection.status !== "confirmed") return hold(selection.status);

  const read = snapshot.safeParse(input.snapshot);
  if (!read.success) return hold("incomplete");
  const current = read.data;
  if (!sameEvent(note, current) || current.subject.id !== selection.subject.id || current.subject.app !== note.editionKey)
    return hold("conflicting");
  if (current.subject.revision !== selection.subject.revision || current.classificationRevision !== selection.revision)
    return hold("stale");
  if (selection.disposition === "idea")
    return { kind: "idea", explanation: "Keep this idea with the confirmed subject. It requests no work." };
  if (selection.disposition !== "request")
    return { kind: "clarify", reason: "disposition", explanation: "Is this an idea or a request for a change?", choices: [] };
  if (current.coverage !== "complete") return hold(current.coverage);
  return previewRequest(current, selection.outcome);
}

function previewRequest(current: RoutingPreviewInput["snapshot"], outcome: RoutingPreviewInput["association"]["outcome"]): RoutingPreview {
  const scoped = current.conversations.filter(c => c.projectId === current.projectId &&
    c.subject.id === current.subject.id && c.subject.app === current.editionKey);
  if (new Set(scoped.map(c => c.talkId)).size !== scoped.length) return hold("conflicting");
  if (scoped.some(c => c.state === "archived" && c.work.length)) return hold("conflicting");
  const open = scoped.filter(c => c.state !== "archived");
  if (open.some(c => c.review || c.subject.revision !== current.subject.revision)) return hold("stale");
  if (open.some(c => c.outcome === "unknown")) return hold("incomplete");

  const possible = open.filter(c => c.outcome !== "unrelated");
  if (possible.some(c => c.destination === "changed")) return hold("stale");
  if (possible.some(c => c.destination !== "verified" && c.destination !== "busy" && c.destination !== "question")) return hold("destination");
  const choices = possible.map(c => c.talkId).sort();
  if (outcome !== "verified" || possible.some(c => c.outcome === "alternative"))
    return { kind: "clarify", reason: "outcome", explanation: "Which outcome do you want?", choices };
  if (possible.length > 1)
    return { kind: "clarify", reason: "conversation", explanation: "Which matching discussion should receive this note?", choices };
  if (current.worker === "offline") return hold("offline");
  if (current.worker !== "online") return hold("incomplete");
  const match = possible[0];
  if (!match) {
    if (current.planning !== "permitted") return hold("planning");
    return { kind: "plan", explanation: "No open discussion covers the confirmed request. A planning discussion is permitted." };
  }
  if (match.destination === "question" || match.state === "error" || match.state === "waiting" ||
      match.work.some(stage => stage === "blocked" || stage === "awaiting-review")) return hold("blocked");
  if (match.destination === "busy" || match.state === "queued" || match.state === "thinking" ||
      match.work.some(stage => stage !== "proposal"))
    return { kind: "wait", talkId: match.talkId, explanation: "The matching discussion is busy. Wait for it to become available." };
  return { kind: "suggest", talkId: match.talkId,
    explanation: "One verified open discussion matches the confirmed subject, edition and outcome." };
}
