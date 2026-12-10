import "server-only";
import { AiRoutingError, resolveLocationAiRoute } from "@/lib/ai/routing-service";
import { analysisRouteSummary, CHAT_ROUTE_WORDING, type AnalysisRouteSummary } from "./knowledge-analysis-route-policy";
import { getStudioAccess } from "./access";

/** Which AI will analyse watch evidence: the Research family of the Location's AI order, resolved for the signed-in Account. */
export async function describeKnowledgeAnalysisRoute(locationId: string, agent = false): Promise<AnalysisRouteSummary> {
  const access = await getStudioAccess(locationId);
  if (!access) return analysisRouteSummary(null, "You do not have access to this workspace.");
  try {
    const route = await resolveLocationAiRoute(access.locationId, agent ? "knowledge_agent" : "knowledge_curate", { access });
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
