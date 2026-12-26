import { z } from "zod";
import { featureId } from "./contract";
import { readReviewNoteRequest } from "./review-history-api";

export const routingStatusRequest = readReviewNoteRequest.extend({ action: z.literal("read-review-note-routing"), includeAttempts:z.literal(true).optional() });
export type RoutingStatusRequest = z.infer<typeof routingStatusRequest>;

const revision = z.number().int().positive().max(2147483647);
const current = z.object({
  revision, disposition: z.enum(["idea", "request", "undecided"]),
  target: z.object({ id: featureId, revision, comparison: z.enum(["matched", "stale", "unknown"]) }).strict().nullable(),
}).strict().nullable();

export const routingDelivery = z.union([
  z.object({ state: z.literal("unknown"), reason: z.enum(["no-evidence", "held", "inconsistent"]) }).strict(),
  z.object({
    state: z.enum(["possible-send", "verified-rejection", "confirmed"]),
    sequence: revision, classificationRevision: revision, relation: z.enum(["current", "superseded"]),
  }).strict(),
]);

export const attemptLimit=20;
const timestamp=z.string().datetime({precision:3});
const attempt=z.object({
  sequence:revision, classificationRevision:revision,
  state:z.enum(["possible-send","verified-rejection","confirmed"]),
  attemptedAt:timestamp, receivedAt:timestamp.nullable(),
}).strict().refine(row=>(row.receivedAt===null)===(row.state==="possible-send"));

export const waitingStatus = z.object({
  revision, state:z.enum(["waiting","cancelled","held","expired"]),
  until:z.number().int().positive().safe().max(8640000000000000),
}).strict();
const status = z.object({ eventId: routingStatusRequest.shape.eventId, current, delivery: routingDelivery,
  routingFeedback:z.literal(true).optional(),
  attempts:z.array(attempt).min(1).max(attemptLimit).optional(), queue:waitingStatus.optional() }).strict()
  .refine(({ current, delivery, queue, attempts, routingFeedback }) => {
    if (routingFeedback && (!current || (delivery.state==="unknown" && delivery.reason==="inconsistent"))) return false;
    if (attempts) {
      if (delivery.state==="unknown" || attempts.length!==Math.min(delivery.sequence,attemptLimit)) return false;
      if (!attempts.every((item,i)=>item.sequence===delivery.sequence-i &&
        (i===0 ? item.state===delivery.state && item.classificationRevision===delivery.classificationRevision
          : item.state==="verified-rejection" && item.classificationRevision<=attempts[i-1].classificationRevision))) return false;
    }
    if (queue && (!current || queue.revision>current.revision || delivery.state!=="unknown" ||
        delivery.reason==="inconsistent")) return false;
    if (delivery.state === "unknown") return true;
    if (!current) return false;
    return delivery.relation === "superseded" ? delivery.classificationRevision < current.revision :
      delivery.classificationRevision === current.revision && !!current.target && current.disposition === "request";
  });
export type RoutingStatus = z.infer<typeof status>;

export function routingStatusFor(eventId: string, minimumRevision = 0, includeAttempts=false) {
  return status.refine(value => value.eventId === eventId && (value.current?.revision ?? 0) >= minimumRevision &&
    !!value.attempts===(includeAttempts && value.delivery.state!=="unknown")).nullable();
}

// Keep the explanation local. No free text or destination comes over the wire.
export function describeRoutingDelivery({ delivery }: Pick<RoutingStatus, "delivery">) {
  if (delivery.state === "unknown") {
    switch (delivery.reason) {
      case "no-evidence": return "No routing record is available. Delivery is unknown.";
      case "held": return "Routing is on hold. No attempt is recorded. Delivery is unknown.";
      case "inconsistent": return "The routing records disagree. Delivery is unknown.";
    }
  }
  const subject = delivery.relation === "superseded"
    ? `This result applies only to earlier classification ${delivery.classificationRevision}.`
    : `This result applies to classification ${delivery.classificationRevision}.`;
  switch (delivery.state) {
    case "possible-send": return subject + " A reference may have been sent. Check delivery before any retry.";
    case "verified-rejection": return subject + " The destination rejected this attempt. A retry needs a separate decision.";
    case "confirmed": return subject + " Delivery was confirmed. This does not approve work.";
  }
}
