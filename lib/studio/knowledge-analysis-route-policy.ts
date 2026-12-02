import type { AiRouteDecision } from "@/lib/ai/routing";

export const ANALYSIS_SETTINGS_HREF = "/settings/ai#research";
export interface AnalysisRouteSummary { ready: boolean; text: string; family: "Research"; changeHref: string }

/** Plain words for the resolved route, e.g. "Codex on your paired Mac". */
export function analysisRouteSummary(decision: AiRouteDecision | null, reason?: string): AnalysisRouteSummary {
  const step = decision?.candidates[0];
  if (!step) {
    return { ready: false, family: "Research", changeHref: ANALYSIS_SETTINGS_HREF,
      text: `No AI is ready to analyse this. ${reason ?? decision?.stopReason ?? "Connect one in AI settings."}`.replace(/\s+/g, " ").trim() };
  }
  const where = step.kind === "device_codex" || step.kind === "device_claude" ? `${step.label} on your paired Mac`
    : `${step.label}${step.paid ? " (paid)" : ""}`;
  return { ready: true, family: "Research", changeHref: ANALYSIS_SETTINGS_HREF,
    text: `Analysed by: ${where}${step.model ? ` · ${step.model}` : ""} (Research in AI settings)` };
}
