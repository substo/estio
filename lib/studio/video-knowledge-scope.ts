import type { OutlineCitation } from "./knowledge-outline";
import type { SourceAssistRun } from "./source-assist";
import { resolveSourceChatEvidence } from "./source-assistant-policy";
import type { VideoSynthesisConcept } from "./video-synthesis";

export type VideoKnowledgeSelection = {
  outlineId: string;
  synthesisId: string;
  citations?: Record<string, OutlineCitation>;
  concepts: (VideoSynthesisConcept | { title: string; steps: number })[];
};

export type KnowledgeScope = number | "video";

export const videoLabel = "Whole video";
const coverage = "full transcript and slide text";
export const videoDescription = `Link this video and compare the ${coverage}. The subject’s review rules apply.`;

export function scopeLabel(concept: VideoKnowledgeSelection["concepts"][number]) {
  const count = typeof concept.steps === "number" ? concept.steps : concept.steps.length;
  if (count) return `Workflow · ${count} ${count === 1 ? "step" : "steps"}`;
  return "kind" in concept && concept.kind === "method" ? "Method" : "Concept";
}

function words(text: string) {
  return text.toLowerCase().normalize("NFKC").match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

// Match visible options and their saved content only. A matching step or condition
// always points to the original parent index, never a new fragment or a write.
export function suggestKnowledgeScopes(intent: string, concepts: VideoKnowledgeSelection["concepts"]) {
  const terms = new Set(words(intent));
  if (!terms.size) return [];
  const matches: { scope: KnowledgeScope; reason: string; score: number }[] = [];
  function consider(scope: KnowledgeScope, label: string, blocks: { title: string; text?: string; metadata?: boolean }[]) {
    let best = 0;
    let reason = "";
    for (const { title, text, metadata } of blocks) {
      const heading = new Set(words(title));
      const body = new Set(words(text ?? ""));
      const fullTitle = heading.size > 0 && [...heading].every(term => terms.has(term));
      // The broad option needs its full label or multiple words about coverage.
      if (scope === "video" && heading.size && !fullTitle) continue;
      let score = 0;
      for (const term of terms) {
        if (term.length < 4 && !fullTitle) continue;
        if (heading.has(term)) score += 2;
        else if (body.has(term)) score++;
      }
      // Prefer a named part of the method over a generic match on its type.
      if (score >= 2 && !metadata && title) score++;
      if (score > best) {
        best = score;
        reason = title;
      }
    }
    if (best >= 2) matches.push({ scope, reason: reason === label ? "" : reason, score: best });
  }
  concepts.forEach((concept, index) => {
    const blocks = "kind" in concept ? [concept, ...concept.steps, ...concept.details, { title: concept.kind, metadata: true }] : [concept];
    consider(index, concept.title, [...blocks, { title: scopeLabel(concept), metadata: true }]);
  });
  consider("video", videoLabel, [{ title: videoLabel }, { title: "", text: videoLabel + " " + coverage }]);
  const top = Math.max(0, ...matches.map(match => match.score));
  return matches.filter(match => match.score === top);
}

/** Use the last source answer's verified quotes to find complete concepts, including when
 * the creator's question and the saved method use different words. Never broaden to a link. */
export function conceptsFromAnswer(recordId: string, selection?: VideoKnowledgeSelection, answer?: SourceAssistRun | null) {
  if (!selection?.citations || !answer?.result || answer.status !== "done" || answer.stale ||
      answer.sourceId !== recordId || (answer.selectedOutline && answer.selectedOutline !== selection.outlineId)) return [];
  const matched = new Set<string>();
  for (const { unitId, quote } of answer.result.citations) {
    const unit = answer.citationUnits[unitId];
    if (!unit) continue;
    const evidence = { sourceId: recordId, unitIndex: unit.unitIndex, type: unit.evidenceType,
      start: unit.startSeconds, end: unit.endSeconds, quote, stale: false };
    for (const [ref, citation] of Object.entries(selection.citations)) {
      if (resolveSourceChatEvidence(evidence, [citation]) === citation) matched.add(ref);
    }
  }
  return selection.concepts.flatMap((concept, scope) => "kind" in concept &&
    [concept, ...concept.steps, ...concept.details].some(block => block.refs.some(ref => matched.has(ref)))
      ? [{ scope, reason: "", score: 1 }] : []);
}
