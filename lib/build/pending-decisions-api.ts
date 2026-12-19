import { z } from "zod";
import { id } from "./contract";
import { ownerMemoryTarget } from "./product-memory-api";

// Future private action. Only the server selects the project and actor.
export const pendingDecisionsRequest = z.object({ action: z.literal("pending-decisions") }).strict();
export type PendingDecisionsRequest = z.infer<typeof pendingDecisionsRequest>;

export const pendingDecisionLimit = 32;
const item = z.object({
  target: ownerMemoryTarget, kind: z.enum(["decision", "goal"]),
  recordId: id, eventId: id, revision: z.number().int().positive().max(2147483647),
  position: z.number().int().positive().safe(),
}).strict();
export type PendingDecision = z.infer<typeof item>;

// A reference locates a fresh review. It contains no review authority or prose.
export const pendingDecisions = z.discriminatedUnion("status", [
  z.object({ status: z.literal("complete"), items: z.array(item).max(pendingDecisionLimit) }).strict(),
  z.object({ status: z.literal("truncated"), items: z.array(item).length(pendingDecisionLimit) }).strict(),
  z.object({ status: z.literal("incomplete"), reason: z.enum(["limit", "evidence"]) }).strict(),
]).refine(result => {
  if (result.status === "incomplete") return true;
  const { items } = result;
  const revisions = new Map<string, number>();
  const events = new Set<string>(), positions = new Set<string>();
  for (const [index, { target, recordId, eventId, revision, position }] of items.entries()) {
    const key = [target.subjectId, target.app, position].join("/");
    // Each proposal follows at least one original feedback event.
    if (position <= revision || (index && items[index - 1].recordId >= recordId) ||
        events.has(eventId) || positions.has(key) ||
        (revisions.has(target.subjectId) && revisions.get(target.subjectId) !== target.nodeRevision)) return false;
    revisions.set(target.subjectId, target.nodeRevision);
    events.add(eventId);
    positions.add(key);
  }
  return true;
});
export type PendingDecisions = z.infer<typeof pendingDecisions>;
