import db from "@/lib/db";
import { createStudioDb } from "@/lib/studio/db";
import { getAiConnections } from "./connections";
import { getLocationAiBudget, readLocationAiRouting, toAiRouteBudget } from "./routing-store";
import { resolveAiRoute, type AiRouteDecision } from "./routing";
import { AI_DEVICE_ADAPTERS, type AiConnectionKind, type AiRoutedOperation } from "./workflow-capabilities";

// The hosted worker imports this router without Next.js.
const studioDb = createStudioDb(db);

export class AiRoutingError extends Error {
  constructor(message: string, public readonly status = 400) { super(message); }
}

/** Estimated reservation for one paid Studio text batch. */
export const DEFAULT_PAID_ESTIMATE_MICROS = 10_000;

export interface LocationAiRouteOptions {
  background?: boolean;
  estimateMicros?: number;
  only?: readonly AiConnectionKind[];
  requiredDeviceId?: string;
  localOnly?: boolean;
  pasteSubjectId?: string;
}

/** The caller has already authorized the Location. Background work without recorded consent gets no personal routes. */
export async function resolveLocationAiRoute(locationId: string, operation: AiRoutedOperation,
  options: LocationAiRouteOptions & ({ actorId: string; authorizedBackgroundMac?: boolean } | { background: true; actorId?: never; authorizedBackgroundMac?: false })): Promise<AiRouteDecision> {
  const [{ settings: saved }, ai, budget, owners] = await Promise.all([
    readLocationAiRouting(locationId), getAiConnections(locationId, operation), getLocationAiBudget(locationId),
    AI_DEVICE_ADAPTERS[operation]?.teamSubscription && options.background && options.pasteSubjectId
      ? studioDb.call<boolean>("studio_knowledge_paste_can_delegate", { p_location: locationId, p_subject: options.pasteSubjectId })
        .then(allowed => allowed ? studioDb.call<string[]>("studio_knowledge_subscription_optin_owners", { p_location: locationId }) : [])
      : [],
  ]);
  const settings = options.only ? { ...saved, chain: saved.chain.filter(step => options.only?.includes(step.kind)) } : saved;
  return resolveAiRoute({
    operation, settings, connections: ai.connections ?? [],
    background: options.background, optedInOwners: owners,
    requiredDeviceId: options.requiredDeviceId, localOnly: options.localOnly,
    requester: options.actorId && (!options.background || options.authorizedBackgroundMac) ? { userId: options.actorId } : null,
    budget: toAiRouteBudget(budget, options.estimateMicros ?? DEFAULT_PAID_ESTIMATE_MICROS),
  });
}

const STUDIO_TEXT_KINDS = new Set(["device_codex", "device_claude", "openai_key"]);
/** The ordered candidates passed to studio_enqueue_routed_text_run for atomic admission and fallback. */
export function toStudioTextRoute(decision: AiRouteDecision) {
  const candidates = decision.candidates.filter(candidate => STUDIO_TEXT_KINDS.has(candidate.kind)).slice(0, 5)
    .map(candidate => ({ kind: candidate.kind, model: candidate.model, ...(candidate.deviceId ? { deviceId: candidate.deviceId } : {}) }));
  if (!candidates.length) throw new AiRoutingError(decision.stopReason ?? "No AI connection in this Location's order can run this now.", 409);
  return { ...(decision.requested ? { requested: decision.requested } : {}), candidates,
    skipped: decision.skipped.slice(0, 8).map(step => ({ kind: step.kind, reason: step.reason.slice(0, 300) })) };
}
