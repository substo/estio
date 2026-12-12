import { getAiConnections } from "./connections";
import { getLocationAiBudget, readLocationAiRouting } from "./routing-store";
import { resolveAiRoute, type AiRouteDecision } from "./routing";
import type { AiConnectionKind, AiRoutedOperation } from "./workflow-capabilities";

export class AiRoutingError extends Error {
  constructor(message: string, public readonly status = 400) { super(message); }
}

/** Estimated reservation for one paid Studio text batch. */
export const DEFAULT_PAID_ESTIMATE_MICROS = 10_000;

export interface LocationAiRouteOptions {
  background?: boolean;
  estimateMicros?: number;
  only?: readonly AiConnectionKind[];
  first?: AiConnectionKind | null;
  /** Accounts that allowed their own subscription to run unattended Location jobs. */
  optedInOwners?: readonly string[];
}

/** The caller has already authorized the Location. Background work without recorded consent gets no personal routes. */
export async function resolveLocationAiRoute(locationId: string, operation: AiRoutedOperation,
  options: LocationAiRouteOptions & ({ actorId: string; authorizedBackgroundMac?: boolean } | { background: true; actorId?: never; authorizedBackgroundMac?: false })): Promise<AiRouteDecision> {
  const [{ settings: saved }, ai, budget] = await Promise.all([
    readLocationAiRouting(locationId), getAiConnections(locationId, operation), getLocationAiBudget(locationId),
  ]);
  let settings = saved;
  if (options.only) {
    const chain = settings.chain.filter(step => options.only?.includes(step.kind));
    const lead = chain.find(step => step.kind === options.first);
    settings = { ...settings, chain: lead ? [lead, ...chain.filter(step => step !== lead)] : chain };
  }
  return resolveAiRoute({
    operation, settings, connections: ai.connections ?? [],
    preferPersonal: options.background && options.authorizedBackgroundMac, optedInOwners: options.optedInOwners,
    requester: options.actorId && (!options.background || options.authorizedBackgroundMac) ? { userId: options.actorId } : null,
    budget: { capMicros: budget.capMicros, usedMicros: budget.spentMicros + budget.heldMicros,
      estimateMicros: options.estimateMicros ?? DEFAULT_PAID_ESTIMATE_MICROS },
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
