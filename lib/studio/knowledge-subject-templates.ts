import type { KnowledgeLens } from "./knowledge-base-policy";

export const subjectTemplates = {
  platform: { label: "Platform I teach / affiliate", lenses: ["feature", "pricing", "how_to", "change", "offer", "problem"] },
  product: { label: "Our product", lenses: ["feature", "pricing", "problem", "change", "result", "positioning"] },
  market: { label: "Market / niche", lenses: ["offer", "audience", "problem", "tactic", "tool", "result", "statistic", "positioning"] },
  blank: { label: "Blank", lenses: [] },
} as const satisfies Record<string, { label: string; lenses: readonly KnowledgeLens[] }>;
