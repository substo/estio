export const KNOWLEDGE_LENSES = [
  "offer", "feature", "pricing", "how_to", "problem", "change",
  "result", "tactic", "tool", "audience", "positioning", "statistic",
] as const;
export type KnowledgeLens = (typeof KNOWLEDGE_LENSES)[number];

export const KNOWLEDGE_AUTHORITIES = ["official", "internal", "expert", "community"] as const;
export type KnowledgeAuthority = (typeof KNOWLEDGE_AUTHORITIES)[number];

export const KNOWLEDGE_UPDATE_ACTIONS = ["add", "corroborate", "revise", "contradict", "retire"] as const;
export type KnowledgeUpdateAction = (typeof KNOWLEDGE_UPDATE_ACTIONS)[number];

const factualLenses: ReadonlySet<KnowledgeLens> = new Set(["feature", "pricing", "change", "how_to", "statistic"]);

export function isKnowledgeLens(value: unknown): value is KnowledgeLens {
  return typeof value === "string" && (KNOWLEDGE_LENSES as readonly string[]).includes(value);
}

export function isKnowledgeAuthority(value: unknown): value is KnowledgeAuthority {
  return typeof value === "string" && (KNOWLEDGE_AUTHORITIES as readonly string[]).includes(value);
}

export interface KnowledgeAutoApplyInput {
  action: KnowledgeUpdateAction;
  lens: KnowledgeLens | null;
  evidence: readonly {
    authority: KnowledgeAuthority;
    trustAutoApply?: boolean | null;
  }[];
}

/** Keep aligned with the policy recheck in studio_knowledge_update_command. */
export function shouldAutoApplyKnowledgeUpdate({ action, lens, evidence }: KnowledgeAutoApplyInput): boolean {
  if (!evidence.length || evidence.some(({ authority, trustAutoApply }) =>
    !isKnowledgeAuthority(authority) || trustAutoApply === false)) return false;
  if (action === "corroborate") return true;
  if ((action !== "add" && action !== "revise") || !lens || !factualLenses.has(lens)) return false;
  return evidence.every(({ authority, trustAutoApply }) =>
    trustAutoApply === true || authority === "official" || authority === "internal");
}
