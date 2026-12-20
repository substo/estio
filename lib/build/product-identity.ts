import { id as buildId, type edgeSpec, type nodeSpec } from "./contract";
import type { App, Area } from "./features";
import { removedSource } from "./pages";

type Scope = { projectId: string; app: App };
type NodeSpec = ReturnType<typeof nodeSpec.parse>;
type Edge = ReturnType<typeof edgeSpec.parse>;

/** A scoped, joined BuildEdge and the related node. Operations use existing resources. */
type ProductLink = Scope & {
  id: string;
  spec: Pick<NodeSpec, "observed" | "route" | "freshness" | "sourceRevision" | "evidenceRevision"> &
    { checks: Pick<NodeSpec["checks"], "length">; kind: "page" | "resource" | "rule" };
  relation: Edge["kind"];
  evidence: Edge["evidence"];
};

/** One authorized projection per subject. Display keys come from Product and can collide. */
export type ProductSubject = Scope & {
  name: string;
  primaryArea: Area;
  displayKey?: string;
  confirmedKeys?: readonly string[];
  confirmedAliases?: readonly string[];
  links?: readonly ProductLink[];
} & (
  | { kind: "feature"; nodeId: string; coverage: NodeSpec["coverage"] }
  | { kind: "process"; assignedId: string }
);

type Query = { id?: string; key?: string; name?: string; primaryArea?: Area; route?: string };
type LinkResult = {
  id: string;
  kind: ProductLink["spec"]["kind"];
  relation: Edge["kind"];
  state: "historical" | "evidence" | "verified";
};
export type ProductResolution =
  | { status: "matched"; reason: "id" | "confirmed-key" | "confirmed-alias"; id: string;
      kind: ProductSubject["kind"]; primaryArea: Area; links: LinkResult[] }
  | { status: "review"; reason: "duplicate-id" | "ambiguous" | "conflict" | "evidence-only"; candidateIds: string[] }
  | { status: "unknown"; reason: "invalid-scope" | "no-match" };

const label = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();

function describeLink({ id, spec, relation, evidence }: ProductLink): LinkResult {
  const applicable = spec.kind === "page" ? relation === "contains" :
    spec.kind === "rule" ? relation === "governed-by" : ["uses", "reads", "writes"].includes(relation);
  const verified = applicable && evidence.coverage === "confirmed" && evidence.revision === spec.sourceRevision &&
    spec.freshness === "verified" && spec.evidenceRevision === spec.sourceRevision && spec.checks.length > 0;
  return { id, kind: spec.kind, relation, state: removedSource({ id, spec }) ? "historical" : verified ? "verified" : "evidence" };
}

function compareLinks(a: LinkResult, b: LinkResult) {
  for (const field of ["id", "kind", "relation", "state"] as const) {
    if (a[field] !== b[field]) return a[field] < b[field] ? -1 : 1;
  }
  return 0;
}

/** Scope must come from the authorized reader. This function never assigns IDs or grants access. */
export function resolveProductIdentity(
  scope: { projectId: string; app: "estio" | "substo" },
  subjects: readonly ProductSubject[],
  query: Query,
): ProductResolution {
  if (!scope.projectId.trim() || (scope.app !== "estio" && scope.app !== "substo"))
    return { status: "unknown", reason: "invalid-scope" };
  const visible = (row: Scope) => row.projectId === scope.projectId && (row.app === "both" || row.app === scope.app);
  const name = label(query.name ?? "");
  const seen = new Set<string>(), duplicates = new Set<string>();
  const candidates = [];
  for (const subject of subjects) {
    if (!visible(subject)) continue;
    if (subject.kind === "feature" && subject.coverage !== "confirmed") continue;
    const id = subject.kind === "feature" ? subject.nodeId : subject.assignedId;
    if (!buildId.safeParse(id).success || (subject.kind === "process" && /^(file-|(process|area|job|page|tech):)/.test(id))) continue;
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);

    const links = subject.links?.filter(visible) ?? [];
    const exact = query.id === id || query.key === id;
    const priorKey = !!query.key?.trim() && subject.confirmedKeys?.includes(query.key);
    const keyed = query.key === id || priorKey || (!!query.key?.trim() && query.key === subject.displayKey);
    const alias = !!name && subject.confirmedAliases?.some(a => label(a) === name);
    const named = alias || (!!name && label(subject.name) === name);
    const route = !!query.route && links.some(l => l.spec.kind === "page" && l.spec.route === query.route);
    if (!exact && !keyed && !named && !route) continue;

    // A route may contradict a match, but must never break a tie between subjects.
    const consistent = (query.id === undefined || query.id === id) &&
      (query.key === undefined || keyed) &&
      (query.name === undefined || named);
    const reason = exact ? "id" : priorKey ? "confirmed-key" : alias ? "confirmed-alias" : undefined;
    candidates.push({ id, subject, links, consistent, reason, route, keyed } as const);
  }

  if (!candidates.length) return { status: "unknown", reason: "no-match" };
  const candidateIds = [...new Set(candidates.map(c => c.id))].sort();
  if (candidateIds.some(id => duplicates.has(id))) return { status: "review", reason: "duplicate-id", candidateIds };
  // Product fragments share one namespace. An area or a matching label cannot repair a reused key.
  const keyed = candidates.filter(c => c.keyed);
  if (keyed.length > 1) return { status: "review", reason: "ambiguous", candidateIds: keyed.map(c => c.id).sort() };
  const inArea = candidates.filter(c => query.primaryArea === undefined || query.primaryArea === c.subject.primaryArea);
  const agreed = inArea.filter(c => c.consistent);
  if (!agreed.length || inArea.some(c => c.reason && !c.consistent))
    return { status: "review", reason: "conflict", candidateIds };
  if (agreed.length > 1) return { status: "review", reason: "ambiguous", candidateIds: agreed.map(c => c.id).sort() };
  const { id, subject, reason, links, route } = agreed[0];
  if (query.route !== undefined && !route) return { status: "review", reason: "conflict", candidateIds };
  if (!reason) return { status: "review", reason: "evidence-only", candidateIds: [id] };
  return {
    status: "matched", reason, id, kind: subject.kind, primaryArea: subject.primaryArea,
    links: links.map(describeLink).sort(compareLinks),
  };
}
