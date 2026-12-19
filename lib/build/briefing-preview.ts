import "server-only";
import { readAgentBriefing } from "./agent-briefing";
import { ownerBriefingPreview } from "./briefing-preview-api";
import type { BriefingSearchQuery } from "./briefing-search";
import { briefingLimits } from "./briefing-query";
import { ownerCitation } from "./briefing-work";
import type { BuildAdmin } from "./project-access";

// Project only after the agent reader has withheld unsafe or oversized units.
// Removing private citation fields must never make room for additional guidance.
export async function readBriefingPreview(input: BriefingSearchQuery, issued: BuildAdmin) {
  const result = await readAgentBriefing(input, issued);
  if (result.status === "denied") return result;
  const { status, reason, match, incomplete, release, openWork } = result;
  if (status === "unavailable" && reason === "read-failed") return { status, reason } as const;
  const summary = { status, reason, match, incomplete, release, openWork, limits: briefingLimits };
  if (!("subject" in result)) return ownerBriefingPreview.parse(summary);
  return ownerBriefingPreview.parse({
    ...summary, subject: result.subject,
    scopes: result.scopes.map(({ app, accepted, omitted }) => ({
      app, omitted, accepted: accepted.map(({ kind, text, reason, citation, feedbackCitation }) => ({
        kind, text, reason, citation: ownerCitation(citation), feedbackCitation: ownerCitation(feedbackCitation),
      })),
    })),
  });
}
