import "server-only";
import { AiRoutingError, resolveLocationAiRoute } from "@/lib/ai/routing-service";
import { analysisRouteSummary, CHAT_ROUTE_WORDING, type AnalysisRouteSummary } from "./knowledge-analysis-route-policy";
import { getStudioAccess } from "./access";

/** Which AI will analyse watch evidence: the Research family of the Location's AI order, resolved for the signed-in Account. */
export async function describeKnowledgeAnalysisRoute(locationId: string, localProject: boolean | "learn" = false): Promise<AnalysisRouteSummary> {
  const access = await getStudioAccess(locationId);
  if (!access) return analysisRouteSummary(null, "You do not have access to this workspace.");
  try {
    const route = await resolveLocationAiRoute(access.locationId, localProject === "learn" ? "knowledge_learn_project" : localProject ? "knowledge_local_project" : "knowledge_curate", { access });
    const summary = analysisRouteSummary(route);
    return localProject === "learn" && summary.ready && !route.candidates[0]?.model
      ? { ...summary, text: summary.text.replace(" (Research", " · subscription default model (Research") }
      : summary;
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
