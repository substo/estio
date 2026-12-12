import "server-only";
import { AiRoutingError, resolveLocationAiRoute } from "@/lib/ai/routing-service";
import { admitUnattendedRoute } from "@/lib/ai/routing";
import { analysisRouteSummary, CHAT_ROUTE_WORDING, waitingRouteSummary, type AnalysisRouteSummary } from "./knowledge-analysis-route-policy";
import { getStudioAccess } from "./access";
import { studioDb } from "./studio-db";

/** Accounts in this Location that explicitly allowed their own subscription to run other members' unattended Knowledge jobs. */
export async function listKnowledgeSubscriptionOptIns(locationId: string): Promise<string[]> {
  const rows = await studioDb.call<unknown>("studio_knowledge_subscription_optin_owners", { p_location: locationId });
  return Array.isArray(rows) ? rows.filter((id): id is string => typeof id === "string") : [];
}

/** Which AI will analyse watch evidence: the Research family of the Location's AI order, resolved for the signed-in Account. */
export async function describeKnowledgeAnalysisRoute(locationId: string, agent = false): Promise<AnalysisRouteSummary> {
  const access = await getStudioAccess(locationId);
  if (!access) return analysisRouteSummary(null, "You do not have access to this workspace.");
  try {
    if (agent) {
      // Unattended learning waits for an eligible connection. It never falls back to a paid API on its own.
      const route = await resolveLocationAiRoute(access.locationId, "knowledge_agent", { access, optedInOwners: await listKnowledgeSubscriptionOptIns(access.locationId) });
      const admission = admitUnattendedRoute(route);
      return admission.state === "run" ? analysisRouteSummary({ ...route, candidates: [admission.candidate] }) : waitingRouteSummary(admission.reasons);
    }
    const route = await resolveLocationAiRoute(access.locationId, "knowledge_curate", { access });
    return analysisRouteSummary(route);
  } catch (error) {
    if (error instanceof AiRoutingError) return analysisRouteSummary(null, error.message);
    return analysisRouteSummary(null, "The AI route could not be checked.");
  }
}

/** Which AI answers the Library record chat (source assistant), resolved for the signed-in Account. */
export async function describeRecordChatRoute(locationId: string): Promise<AnalysisRouteSummary> {
  const access = await getStudioAccess(locationId);
  if (!access) return analysisRouteSummary(null, "You do not have access to this workspace.", CHAT_ROUTE_WORDING);
  try {
    return analysisRouteSummary(await resolveLocationAiRoute(access.locationId, "source_assist", { access }), undefined, CHAT_ROUTE_WORDING);
  } catch (error) {
    return analysisRouteSummary(null, error instanceof AiRoutingError ? error.message : "The AI route could not be checked.", CHAT_ROUTE_WORDING);
  }
}
