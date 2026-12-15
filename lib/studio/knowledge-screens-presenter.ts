import type { KnowledgeTopicNode, KnowledgeUpdate } from "./knowledge-base";
import type { KnowledgeLens, KnowledgeUpdateAction } from "./knowledge-base-policy";
import type { KnowledgeEntity, KnowledgeTakeaway, KnowledgeUpdateCard } from "./knowledge-screens-data";
import { isKnowledgeId } from "./knowledge-policy";

export const lensLabels: Record<KnowledgeLens, string> = {
  offer: "Offers", feature: "Features", pricing: "Pricing", how_to: "How-to",
  problem: "Problems", change: "Changes", result: "Results", tactic: "Tactics",
  tool: "Tools", audience: "Audiences", positioning: "Positioning", statistic: "Statistics",
};

export const updateLabels: Record<KnowledgeUpdateAction, string> = {
  add: "New takeaway", corroborate: "Supporting evidence", revise: "Revision",
  contradict: "Contradiction", retire: "Retirement",
};

/** The reading level: 1 headlines, 2 bullets, 3 full text. It lives in the page URL so Back and reload restore it. */
export type ReadingLevel = 1 | 2 | 3;
export function readingLevelParam(value: unknown): ReadingLevel | undefined {
  return value === "1" || value === "2" || value === "3" ? Number(value) as ReadingLevel : undefined;
}
/** The chosen level, or the page default: headlines for all topics, bullets for one topic. */
export function effectiveReadingLevel(chosen: ReadingLevel | undefined, all: boolean): ReadingLevel {
  return chosen ?? (all ? 1 : 2);
}
/** Carry the chosen reading level into a link inside the subject page. */
export function withReadingLevel(href: string, level?: ReadingLevel) {
  if (!level) return href;
  const hashAt = href.indexOf("#");
  const address = hashAt < 0 ? href : href.slice(0, hashAt);
  const hash = hashAt < 0 ? "" : href.slice(hashAt);
  const at = address.indexOf("?");
  const params = new URLSearchParams(at < 0 ? "" : address.slice(at + 1));
  params.set("level", String(level));
  return `${at < 0 ? address : address.slice(0, at)}?${params}${hash}`;
}

export function subjectHref(subjectId: string, topicId?: string, lens?: KnowledgeLens, page = 0, category?: string) {
  const params = new URLSearchParams();
  if (topicId && topicId !== subjectId) params.set("topic", topicId);
  if (lens) params.set("lens", lens);
  if (category) params.set("category", category);
  if (page) params.set("page", String(page));
  return `/studio/knowledge/subjects/${subjectId}${params.size ? `?${params}` : ""}`;
}

export function topicOptions(tree: KnowledgeTopicNode, path: string[] = []): Array<{ node: KnowledgeTopicNode; path: string[] }> {
  return [{ node: tree, path }, ...tree.children.flatMap(child => topicOptions(child, [...path, child.name]))];
}

export function groupTakeaways(takeaways: readonly KnowledgeTakeaway[], lens?: KnowledgeLens) {
  const groups = new Map<string, { entity: KnowledgeEntity | null; takeaways: KnowledgeTakeaway[] }>();
  for (const takeaway of takeaways) {
    if (lens && takeaway.lens !== lens) continue;
    const authors = takeaway.entities.filter(entity => entity.role === "by");
    const subjects = takeaway.entities.filter(entity => entity.role === "about");
    const creators = authors.filter(entity => entity.kind === "creator");
    const attributed = creators.length ? creators : authors.length ? authors : subjects;
    const entities = attributed.length ? attributed : [null];
    for (const entity of new Map(entities.map(item => [item?.id ?? "", item])).values()) {
      const key = entity?.id ?? "";
      const group = groups.get(key) ?? { entity, takeaways: [] };
      group.takeaways.push(takeaway);
      groups.set(key, group);
    }
  }
  return [...groups.values()].sort((a, b) => a.entity && b.entity
    ? a.entity.name.localeCompare(b.entity.name) : Number(!a.entity) - Number(!b.entity));
}

export function parseBriefCitations(text: string): Array<{ text: string } | { id: string }> {
  const parts: Array<{ text: string } | { id: string }> = [];
  let from = 0;
  for (const match of text.matchAll(/\[t:([^\]\s]+)\]/gi)) {
    if (!isKnowledgeId(match[1])) continue;
    const at = match.index ?? 0;
    if (at > from) parts.push({ text: text.slice(from, at) });
    parts.push({ id: match[1].toLowerCase() });
    from = at + match[0].length;
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}

export function updateGroup(action: KnowledgeUpdateAction) {
  if (action === "contradict") return "Conflicts";
  return action === "add" ? "New" : "Changed";
}

export function canEditUpdate(update: KnowledgeUpdate) {
  return update.pilot_change?.input.operation !== "move" && (update.action === "add" || update.action === "revise" || update.action === "contradict");
}

export function undoDisabledReason({ update, target, added }: KnowledgeUpdateCard, canDecide: boolean) {
  if (update.undone_at) return "Already undone";
  if (update.status !== "auto_applied") return "Only automatic updates can be undone";
  if (!canDecide) return "Requires owner or admin access";
  const { decision } = update;
  if (!decision || (decision.newInsightId && (added?.status !== "approved" || added.version !== decision.newVersion))
    || (update.target_insight_id && (!target || target.version !== decision.targetVersion))) {
    return "A takeaway has changed since this update";
  }
  return null;
}

export function presentKnowledgeStatement(statement: string): string {
  const direct = statement.replace(/^\s*(?:(?:the|this)\s+(?:speaker|creator|video|source|presenter|host|author)|(?:he|she|they))\s+(?:(?:also|then)\s+)?(?:says|said|states|claims|argues|suggests|recommends|explains|reports|notes|mentions|emphasizes|describes|asserts|adds|points out)\b(?:[,：:]\s*|\s+(?:that\s+)?)/iu, "").trim();
  return direct && direct !== statement ? direct.replace(/^\p{Ll}/u, letter => letter.toLocaleUpperCase()) : statement;
}
