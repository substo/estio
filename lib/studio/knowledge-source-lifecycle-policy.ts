export interface KnowledgeSourceImpact {
  stamp: string;
  libraryItems: number;
  statements: number;
  citations: number;
  soleSupport: number;
  subjects: number;
  restrictedSources: number;
  activeJobs: number;
  pendingChanges?: number;
}

export type KnowledgeSourceAction = "off" | "on" | "detach" | "reattach" | "bin" | "forever";

export const sourceActionLabels = {
  off: "Turn off",
  on: "Turn on",
  detach: "Remove from subject",
  reattach: "Reattach",
  bin: "Move to Bin",
  forever: "Delete forever",
} satisfies Record<KnowledgeSourceAction, string>;

export interface SourceRetentionChoices {
  keepLibrary: boolean;
  keepKnowledge: boolean;
}

export type KnowledgeSourceTarget = "watch" | "paste";

export interface KnowledgePasteOriginal {
  id: string;
  name: string;
  detached: boolean;
  canOpen: boolean;
}

export const knowledgePasteHref = (subjectId: string, pasteId: string, ordinal = 0) =>
  `/studio/knowledge/subjects/${subjectId}/pastes/${pasteId}${ordinal ? `?section=${ordinal + 1}` : ""}`;
