import { parseA2ui } from "./a2ui";
import { ideaLabel, readIdeaCard } from "./idea-cards";
import type { AgentFinal } from "./agent-policy";
import { StudioCommandError } from "./command-error";

export type Pitch = { title: string; text: string; brief: string };
export function brainstormIdeas(result: AgentFinal): Pitch[] {
  const ideas: Pitch[] = [];
  for (const proposal of result.proposals) {
    if (proposal.stage !== "Concept" || proposal.replaces) continue;
    const card = readIdeaCard(proposal.text);
    const checks = proposal.verify.length ? "\n\nCheck before filming\n" + proposal.verify.join("\n") : "";
    ideas.push({
      title: ideaLabel(proposal.text),
      text: card ? card.Premise : proposal.rationale,
      brief: proposal.text + checks,
    });
  }
  if (ideas.length) return ideas;
  // Models can also return validated interactive cards. Never infer an option from a numbered sentence.
  return parseA2ui(result.reply).components.flatMap(c => c.type === "cards" ? c.items.flatMap(item =>
    item.body ? [{ title: item.title, text: item.body, brief: item.title + "\n\n" + item.body }] : []) : []);
}

export function readBriefChoice(input: unknown) {
  const { recordId, turnId, idea } = (input ?? {}) as Record<string, unknown>;
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  if (typeof recordId !== "string" || !uuid.test(recordId) || typeof turnId !== "string" || !uuid.test(turnId)
    || (idea !== undefined && (typeof idea !== "number" || !Number.isSafeInteger(idea) || idea < 0 || idea >= 20))) {
    throw new StudioCommandError("Choose a saved idea or reply.");
  }
  return { recordId, turnId, idea };
}

export function selectedBrief(result: AgentFinal, idea?: number) {
  const text = idea === undefined ? parseA2ui(result.reply).text.trim() : brainstormIdeas(result)[idea]?.brief.trim();
  if (!text || text.length > 4000) throw new StudioCommandError("Choose a complete idea or a shorter reply.");
  return text;
}
