import type { AiRouteDecision } from "@/lib/ai/routing";

export const ANALYSIS_SETTINGS_HREF = "/settings/ai#ai-task-research";
export interface AnalysisRouteSummary { ready: boolean; text: string; family: string; changeHref: string }
export interface RouteWording { family: string; anchor: string; verb: string }
const RESEARCH: RouteWording = { family: "Research", anchor: "ai-task-research", verb: "Analysed by" };
/** Library record chat: the source assistant follows the Writing and review family. */
export const CHAT_ROUTE_WORDING: RouteWording = { family: "Writing and review", anchor: "ai-task-text", verb: "Answered by" };

/** Plain words for the resolved route, e.g. "Codex on your paired Mac". */
export function analysisRouteSummary(decision: AiRouteDecision | null, reason?: string, wording: RouteWording = RESEARCH): AnalysisRouteSummary {
  const changeHref = `/settings/ai#${wording.anchor}`;
  const step = decision?.candidates[0];
  if (!step) {
    return { ready: false, family: wording.family, changeHref,
      text: `No AI is ready to ${wording.verb === "Answered by" ? "answer this" : "analyse this"}. ${reason ?? decision?.stopReason ?? "Connect one in AI settings."}`.replace(/\s+/g, " ").trim() };
  }
  const where = step.kind === "device_codex" || step.kind === "device_claude" ? `${step.label} on your paired Mac`
    : `${step.label}${step.paid ? " (paid)" : ""}`;
  return { ready: true, family: wording.family, changeHref,
    text: `${wording.verb}: ${where}${step.model ? ` · ${step.model}` : ""} (${wording.family} in AI settings)` };
}
