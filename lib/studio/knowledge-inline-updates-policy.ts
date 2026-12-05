import type { PilotChange } from "./knowledge-base";
import type { KnowledgeAuthority, KnowledgeLens, KnowledgeUpdateAction } from "./knowledge-base-policy";
import type { KnowledgeUpdateEvidence } from "./knowledge-screens-data";
import type { ReadingLevels } from "./knowledge-reading-levels-policy";

/** The headline and bullets prepared with a proposal, against the ones saved for the takeaway it changes. */
export type UpdateLevels = {
  /** none: the agent wrote none (older proposal). ready: written with the proposal. */
  state: "none" | "ready";
  proposed: ReadingLevels | null;
  before: ReadingLevels | null;
  reason: string | null;
};

/** One pending update, placed on the takeaway or topic it changes. */
export type InlineUpdate = {
  id: string;
  action: KnowledgeUpdateAction;
  operation?: PilotChange["input"]["operation"];
  previousTopicName?: string;
  retiring?: string[];
  linked?: PilotChange["linked"];
  topicId: string;
  topicName: string;
  /** The takeaway this update changes, retires or supports. Null for a new takeaway. */
  targetInsightId: string | null;
  before: string | null;
  after: string | null;
  evidence: KnowledgeUpdateEvidence[];
  reasoning: string;
  /** One plain line saying what this is about. Falls back to the first sentence of the proposed text. */
  summary: string;
  /** Topic names from just below the subject down to where the update lands. Empty for the subject overview. */
  path: string[];
  /** The saved text already in that topic, in reading order. Only for a new takeaway, so the card can show where it would go. */
  context: string[];
  unconfirmed: boolean;
  authority: KnowledgeAuthority;
  lens: KnowledgeLens | null;
  canEdit: boolean;
  href: string;
  /** Prepared bullets. Absent for updates that never change a takeaway's text. */
  levels?: UpdateLevels;
};

export function inlineUpdateHref(subjectId: string, topicId: string | null | undefined, updateId: string) {
  const params = new URLSearchParams();
  if (topicId && topicId !== subjectId) params.set("topic", topicId);
  params.set("update", updateId);
  return `/studio/knowledge/subjects/${subjectId}?${params}`;
}

/** Updates that change the saved text start the cascade. A corroboration only adds evidence. */
export const inlineUpdateChangesText = (action: KnowledgeUpdateAction) => action !== "corroborate";

const CLEAN = (text: string) => text.replace(/\s+/g, " ").trim();

/** The first sentence of a passage, cut at a word boundary when it is long. */
export function summarisePassage(text: string | null | undefined, limit = 140): string {
  const clean = CLEAN(text ?? "");
  const sentence = /^.*?[.!?](?=\s|$)/.exec(clean)?.[0] ?? clean;
  if (sentence.length <= limit) return sentence;
  return `${sentence.slice(0, limit).replace(/\s+\S*$/, "").replace(/[,;:\s]+$/, "")}…`;
}

/** Where an update lands, in plain words: "Knowledge › Review and control", or the subject name for the overview. */
export function updatePlace(update: Pick<InlineUpdate, "path">, subjectName: string): string {
  return update.path.length ? update.path.join(" › ") : subjectName;
}

/** Numbers (from 1) of the paragraphs whose text differs between two versions of the same takeaway. */
export function changedParagraphs(before: string, after: string): number[] {
  const split = (text: string) => text.split(/\n\s*\n/).map(part => CLEAN(part)).filter(Boolean);
  const a = split(before), b = split(after);
  if (a.length < 2 && b.length < 2) return [];
  const changed: number[] = [];
  for (let index = 0; index < Math.max(a.length, b.length); index++) if (a[index] !== b[index]) changed.push(index + 1);
  return changed;
}

const paragraphLabel = (numbers: number[]) =>
  !numbers.length ? "" : numbers.length === 1 ? ` paragraph ${numbers[0]}` : ` paragraphs ${numbers[0]}–${numbers.at(-1)}`;

/** The card title: what the update does and to which part of Knowledge, never a clipped copy of the new text. */
export function updateTitle(update: Pick<InlineUpdate, "action" | "path" | "before" | "after" | "topicName" | "operation" | "previousTopicName">, subjectName: string): string {
  const place = updatePlace(update, subjectName);
  if (update.operation === "link") return `Links two takeaways in ${place}`;
  if (update.operation === "merge") return `Merges takeaways in ${place}`;
  if (update.operation === "move") return `Moves a takeaway${update.previousTopicName ? ` from ${update.previousTopicName}` : ""} to ${place}`;
  if (update.operation === "create_topic") return `Creates a topic under ${place}`;
  switch (update.action) {
    case "add": return `Adds a takeaway to ${place}`;
    case "revise": return `Revises “${update.topicName}”${paragraphLabel(changedParagraphs(update.before ?? "", update.after ?? ""))}`;
    case "retire": return `Removes a takeaway from ${place}`;
    case "corroborate": return `Adds a source to a takeaway in ${place}`;
    case "contradict": return `Conflicts with a takeaway in ${place}`;
  }
}

/** The line under the outline entry of an update that has no takeaway of its own yet. */
export function updateHeadline(update: Pick<InlineUpdate, "action" | "summary">): string {
  const prefix = update.action === "add" ? "Proposed addition" : update.action === "retire" ? "Proposed removal" : update.action === "revise" ? "Proposed change" : "Proposed update";
  return `${prefix}: ${update.summary}`;
}
