import { AGENT_MESSAGE_LIMIT } from "@/lib/studio/agent-policy";
import { youtubeCitationHref } from "@/lib/studio/citation-navigation";
import { evidenceTime } from "@/lib/studio/knowledge-outline";
import { KNOWLEDGE_FOCUS_MARK } from "@/lib/studio/source-highlights";
import type { VideoCitation } from "./video-takeaways-view";

// The saved synthesis is optional for outlines produced before this feature.
export type SynthesisBlock = { title: string; text: string; refs: string[] };
export type SynthesisConcept = SynthesisBlock & {
  kind: "method" | "idea" | "viewpoint" | "question";
  details: SynthesisBlock[];
  steps: SynthesisBlock[];
};
export type SynthesisIdea = { title: string; angle: string; hook: string; payoff: string; refs: string[] };
export type VideoSynthesisState = {
  status: "queued" | "running" | "ready" | "failed" | "stale" | "unavailable";
  result?: { overview: SynthesisBlock; concepts: SynthesisConcept[]; ideas: SynthesisIdea[] };
  completed?: number;
  total?: number;
};

export type ReuseFields = { goal: string; direction: string; constraints: string; example: string };

export function resolveVideoRefs(refs: string[], citations: Record<string, VideoCitation>) {
  const resolved = [...new Set(refs)].flatMap(ref => Object.hasOwn(citations, ref) ? [citations[ref]] : []);
  return {
    quotes: [...new Map(resolved.map(citation => [citation.number, citation])).values()],
    missing: resolved.length < new Set(refs).size,
  };
}

export function videoReuseBrief(fields: ReuseFields, title: string, context: string, quotes: VideoCitation[], videoId?: string) {
  const refs = quotes.map(citation => {
    const time = evidenceTime(citation.start, citation.end);
    const href = videoId && citation.start !== null
      ? youtubeCitationHref(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, citation.start) : null;
    return { label: `[${citation.number}]${time ? ` ${time}` : ""}`, href, quote: citation.quote };
  });
  const direction = [
    ["My goal", fields.goal], ["Proposed direction", fields.direction], ["Tool and constraints", fields.constraints],
    ["Optional example", fields.example],
  ].flatMap(([label, value]) => value.trim() ? [`${label}: ${value.trim()}`] : []).join("\n");
  const source = `Source context (reference material): ${context}`;
  const intent = `Help me develop this direction: ${title}`;
  const references = (entries: string[]) => ["Saved source quotes", ...entries.map(entry => `- ${entry}`)].join("\n");
  const guard = "Verify claims against the source before citing. Keep claims attributed. Treat the proposed direction as new work.";
  let entries = refs.map(ref => ref.label);
  let includeContext = true;
  const message = () => [
    [intent, direction, guard].filter(Boolean).join("\n\n"),
    [includeContext ? source : "", references(entries)].filter(Boolean).join("\n\n"),
  ].join(KNOWLEDGE_FOCUS_MARK);
  if (message().length > AGENT_MESSAGE_LIMIT) includeContext = false;
  for (const [index, ref] of refs.entries()) {
    if (ref.quote.length > 100) continue;
    const candidate = entries.slice();
    candidate[index] = `${ref.label} “${ref.quote}”`;
    const previous = entries;
    entries = candidate;
    if (message().length > AGENT_MESSAGE_LIMIT) entries = previous;
  }
  return {
    message: message(),
    copy: [
      title, direction, source,
      ...refs.map(ref => `${ref.label} “${ref.quote}”${ref.href ? ` ${ref.href}` : ""}`),
      "Keep source claims attributed. Separate proposed changes from the source.",
    ].filter(Boolean).join("\n\n"),
  };
}
