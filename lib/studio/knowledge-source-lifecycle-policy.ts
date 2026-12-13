export interface KnowledgeSourceImpact {
  stamp: string;
  libraryItems: number;
  statements: number;
  citations: number;
  soleSupport: number;
  subjects: number;
  restrictedSources: number;
  activeJobs: number;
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
