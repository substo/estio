import type { OwnerOverview } from "@/lib/build/product-overview-api";
import type { ChatSummary, ChatTurn } from "./owner-chat-session";
import { matchesProduct, type LookupProduct } from "./owner-lookup-read";

type Rule = NonNullable<ChatTurn["guidance"]>["rules"][number];
type Approved = OwnerOverview["scopes"][number]["accepted"][number];
export type PlanRules = {
  product: LookupProduct;
  app: ChatSummary["app"];
  match: "explicit" | "advisory";
  rules: Rule[];
};
export type Comparison = {
  overlap: boolean;
  differences: { before?: Rule; now: Approved }[];
};

// Later implementation and verification turns keep the plan's context version.
// Never borrow an older plan when the latest plan lacks supporting evidence.
export function planRules(chat: ChatSummary, turns: ChatTurn[], products: LookupProduct[]): PlanRules | undefined {
  const latest = turns.at(-1);
  const step = latest?.workflow;
  if (!step?.guidanceChanged || !step.result || step.declined || step.stage === "ship" ||
      latest?.status !== "answered" || !step.guidance) return;
  const plan = [...turns].reverse().find(t => t.workflow?.stage === "plan");
  const saved = plan?.workflow?.guidance;
  if (!plan || plan.status !== "answered" || !saved || saved.review || saved.match === "none" ||
      saved.version !== step.guidance.version || step.guidance.review || saved.match !== step.guidance.match ||
      saved.count !== step.guidance.count || saved.label !== step.guidance.label) return;
  const source = plan.guidance;
  const explicit = saved.match === "explicit";
  if (explicit !== !!chat.productId || (!source && (!explicit || saved.count !== 0))) return;
  const id = explicit ? chat.productId : source?.id;
  const revision = explicit ? chat.productRevision : source?.revision;
  const product = products.find(p => p.id === id && p.revision === revision && p.name === saved.label &&
    (p.app === "both" || p.app === chat.app));
  if (!product || (source && (source.id !== id || source.revision !== revision || source.match !== saved.match ||
      source.app !== chat.app || source.name !== product.name || source.rules.length !== saved.count))) return;
  return { product, app:chat.app, match:saved.match, rules:source?.rules ?? [] };
}

const key = (scope: string, id: string) => JSON.stringify([scope,id]);

// Both sets must be complete. An omission, a duplicate or an older read
// cannot establish a removal. The journal only replaces accepted revisions.
export function compareRules(before: PlanRules, current: OwnerOverview): Comparison | undefined {
  if (!matchesProduct(current.subject, before.product, before.app) || current.scopes.some(s => s.omitted)) return;
  const prior = new Map<string,Rule>();
  for (const rule of before.rules) {
    const identity = key(rule.app, rule.decision.recordId);
    if (prior.has(identity)) return;
    prior.set(identity,rule);
  }
  const seen = new Set<string>();
  const differences: Comparison["differences"] = [];
  for (const now of current.scopes.flatMap(scope => scope.accepted)) {
    const identity = key(now.citation.app,now.citation.recordId);
    if (seen.has(identity)) return;
    seen.add(identity);
    const original = prior.get(identity);
    if (original) {
      prior.delete(identity);
      if (original.kind !== now.kind || original.decision.revision > now.citation.revision) return;
      if (original.decision.revision === now.citation.revision) {
        if (original.text !== now.text || original.feedback.recordId !== now.feedbackCitation.recordId ||
            original.feedback.revision !== now.feedbackCitation.revision) return;
        continue;
      }
    }
    differences.push({before:original,now});
  }
  if (prior.size) return;
  return { differences, overlap:current.status === "review" && current.reason === "shared-overlap" };
}
