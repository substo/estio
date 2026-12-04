import type { KnowledgeAuthority, KnowledgeLens, KnowledgeUpdateAction } from "./knowledge-base-policy";
import type { KnowledgeUpdateEvidence } from "./knowledge-screens-data";

/** One pending update, placed on the takeaway or topic it changes. */
export type InlineUpdate = {
  id: string;
  action: KnowledgeUpdateAction;
  topicId: string;
  topicName: string;
  /** The takeaway this update changes, retires or supports. Null for a new takeaway. */
  targetInsightId: string | null;
  before: string | null;
  after: string | null;
  evidence: KnowledgeUpdateEvidence[];
  reasoning: string;
  unconfirmed: boolean;
  authority: KnowledgeAuthority;
  lens: KnowledgeLens | null;
  canEdit: boolean;
  href: string;
};

export function inlineUpdateHref(subjectId: string, topicId: string | null | undefined, updateId: string) {
  const params = new URLSearchParams();
  if (topicId && topicId !== subjectId) params.set("topic", topicId);
  params.set("update", updateId);
  return `/studio/knowledge/subjects/${subjectId}?${params}`;
}

/** What the update does to the saved text, in the words used on the in-place card. */
export const inlineUpdateHeading: Record<KnowledgeUpdateAction, string> = {
  add: "New takeaway", revise: "Proposed change", corroborate: "Another source supports this",
  contradict: "Conflicts with a source", retire: "Proposed removal",
};

/** Updates that change the saved text start the cascade. A corroboration only adds evidence. */
export const inlineUpdateChangesText = (action: KnowledgeUpdateAction) => action !== "corroborate";
