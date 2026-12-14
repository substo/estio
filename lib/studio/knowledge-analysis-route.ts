import "server-only";
import { AiRoutingError, resolveLocationAiRoute } from "@/lib/ai/routing-service";
import { admitUnattendedRoute } from "@/lib/ai/routing";
import { analysisRouteSummary, CHAT_ROUTE_WORDING, waitingRouteSummary, type AnalysisRouteSummary } from "./knowledge-analysis-route-policy";
import { getStudioAccess } from "./access";

/** Which AI will analyse watch evidence: the Research family of the Location's AI order, resolved for the signed-in Account. */
export async function describeKnowledgeAnalysisRoute(locationId: string, agent = false): Promise<AnalysisRouteSummary> {
  const access = await getStudioAccess(locationId);
  if (!access) return analysisRouteSummary(null, "You do not have access to this workspace.");
  try {
    if (agent) {
      // Unattended learning waits for an eligible connection. It never falls back to a paid API on its own.
      const route = await resolveLocationAiRoute(access.locationId, "knowledge_agent", { access, background: true, authorizedBackgroundMac: true });
      const admission = admitUnattendedRoute(route);
      return admission.state === "run" ? analysisRouteSummary({ ...route, candidates: [admission.candidate] }) : waitingRouteSummary(admission.reasons);
    }
    const route = await resolveLocationAiRoute(access.locationId, "knowledge_curate", { access, background: true, authorizedBackgroundMac: true });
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
