import "server-only";
import type { ReviewHistoryEntry } from "./review-note-history";
import { currentRoutingSelection } from "./routing-association";
import type { RoutingAdvice, RoutingPreviewRequest } from "./routing-owner-preview-api";
import type { RoutingStatus } from "./routing-owner-status-api";
import { withRoutingStatus } from "./routing-owner-status";
import { previewRouting, type RoutingPreview, type RoutingPreviewInput } from "./routing-preview";
import { projectRoutingWork } from "./routing-work-evidence";

// Only independently verified fixtures have complete routing inputs. Never
// forward a private Talk ID, candidate list, historical destination or prose.
export function routingAdvice(input: RoutingPreviewInput): RoutingAdvice {
  return adviceForDecision(previewRouting(input));
}

export function adviceForDecision(result: RoutingPreview): RoutingAdvice {
  switch (result.kind) {
    case "reconcile": return "delivery";
    case "clarify": return result.reason === "subject" ? "review-filing" : result.reason;
    case "hold":
      switch (result.reason) {
        case "pending": case "superseded": case "rejected": case "delivered": return "delivery";
        case "receipt": return "incomplete";
        default: return result.reason;
      }
    default: return result.kind;
  }
}

type Preview = Pick<RoutingStatus, "eventId" | "delivery"> & { classificationRevision: number; advice: RoutingAdvice };

export async function readRoutingPreview(request: RoutingPreviewRequest, entry: ReviewHistoryEntry) {
  const basis = await readRoutingPreviewBasis(request, entry);
  if (!basis || typeof basis === "string" || "advice" in basis) return basis;
  // The POST has no independent issuer. Neither an empty ledger nor a marker proves no send.
  const { eventId, classificationRevision } = basis.input.snapshot;
  return { eventId, classificationRevision, delivery: basis.delivery, advice: routingAdvice(basis.input) };
}

type Observed = Extract<Awaited<ReturnType<typeof projectRoutingWork>>, { status: "observed" }>;
export type RoutingBasis = Pick<Observed, "bindings" | "versions"> & {
  input: RoutingPreviewInput; delivery: RoutingStatus["delivery"]; authority: readonly string[];
};

// Private to the two server readers. Never serialize the basis or await a probe under these locks.
export function readRoutingPreviewBasis({ eventId, classificationRevision }: RoutingPreviewRequest, entry: ReviewHistoryEntry) {
  return withRoutingStatus<Preview | RoutingBasis | "changed">(eventId, entry, async (tx, scope, recordedAt, status, authority) => {
    const { current, delivery } = status;
    if ((current?.revision ?? 0) !== classificationRevision) return "changed";
    const show = (advice: RoutingAdvice) => ({ eventId, classificationRevision, delivery, advice });

    // An earlier attempt takes priority even after removal or reclassification.
    // Local history cannot identify an authorized historical destination.
    if (delivery.state !== "unknown" || delivery.reason === "inconsistent") return show("delivery");
    if (!current) return show("unfiled");
    if (!current.target) return show("removed");
    if (current.target.comparison !== "matched") return show("review-filing");

    const event = { projectId: scope.projectId, editionKey: scope.editionKey, eventId };
    const filing = await currentRoutingSelection(tx, event, scope.authorId);
    if (!filing || filing.selection.revision !== classificationRevision ||
        filing.selection.subject.id !== current.target.id || filing.selection.subject.revision !== current.target.revision ||
        filing.disposition !== (current.disposition === "undecided" ? "unknown" : current.disposition)) return show("review-filing");

    // Explain the owner's explicit filing even when delivery is unknown.
    // These descriptions require no access to a discussion.
    if (filing.disposition === "idea") return show("idea");
    if (filing.disposition === "unknown") return show("disposition");

    const work = await projectRoutingWork(tx, event, filing.selection);
    if (work.status !== "observed") return show(work.status);
    return { delivery, authority, versions: work.versions, bindings: work.bindings, input: {
      receipt: { ...event, recordedAt, status: "accepted" },
      association: { ...filing.selection, disposition: filing.disposition, outcome: "unclear" },
      delivery: { ...event, state: "unknown" },
      snapshot: work.snapshot,
    } };
  });
}
