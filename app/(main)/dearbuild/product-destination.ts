import { identityAdditions } from "@/lib/build/contract";
import { defaultFilters, matches, type Feature, type Filters, type ProductMap } from "@/lib/build/features";
import { productDisplayKey, productLinkQuery, type ProductLinkQuery, type ProductLinkResult } from "@/lib/build/product-links";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import type { Job } from "./progress";

export type ProductSnapshot = { map: ProductMap; jobs: Job[]; nodes: WorkspaceNode[] };
export type Lookup = { query: ProductLinkQuery; displayOnly?: boolean };
export type Destination =
  | { kind: "entry"; entry: Feature; jobId?: string }
  | { kind: "summary"; job: Extract<ProductLinkResult, { kind: "job" }> }
  | { kind: "choose-app" | "review" | "unknown" | "filtered" };

const review = { kind: "review" } as const;

function uniqueEntry(map: ProductMap, id: string) {
  const entries = map.features.filter(f => f.id === id);
  return entries.length === 1 && map.byId.get(id) === entries[0] ? entries[0] : undefined;
}

/** The server selects a destination. Local data can only veto it. */
export function productDestination({ query, displayOnly }: Lookup, result: ProductLinkResult,
  { map, jobs, nodes }: ProductSnapshot, filters: Filters): Destination {
  // Parse a copy for comparison only. The POST always carries the original fragment.
  const parsed = productLinkQuery.safeParse(query);
  if (!parsed.success || query.app !== filters.app) return review;
  const fragment = "hash" in parsed.data ? parsed.data.hash : undefined;
  if (result.kind === "unknown" || result.kind === "review") return result;
  if (result.kind === "choose-app") return query.app || fragment?.kind === "job" ? review : result;
  if (displayOnly && result.kind !== "display") return review;

  const reveal = (entry: Feature, jobId?: string): Destination => {
    // The submitted former name replaces local text search. All other filters still apply.
    // Direct links can expose Done in the initial view. Respect explicit status choices.
    if (!filters.statuses.includes(entry.status) && filters.statuses !== defaultFilters.statuses) return { kind: "filtered" };
    if (!matches(entry, { ...filters, q: fragment ? filters.q : undefined })) return { kind: "filtered" };
    return { kind: "entry", entry, jobId };
  };
  if (result.kind === "job") {
    if (!fragment || fragment.kind === "subject" || fragment.id !== result.id) return review;
    const owner = map.byJob.get(result.id);
    const current = jobs.filter(j => j.id === result.id);
    if (current.length > 1 || current.some(j => j.spec.title !== result.title || j.state !== result.state)) return review;
    const listed = map.features.filter(f => f.jobIds.includes(result.id));
    if (!current.length || result.state === "revoked") {
      if (!current.length && (owner || listed.length)) return review;
      return { kind: "summary", job: result };
    }
    const entry = owner && uniqueEntry(map, owner);
    if (!entry || listed.length !== 1 || listed[0] !== entry || entry.jobIds.filter(id => id === result.id).length !== 1) return review;
    return reveal(entry, result.id);
  }

  if (fragment?.kind === "job") return review;
  if (fragment?.kind === "legacy" && (jobs.some(j => j.id === fragment.id) || map.byJob.has(fragment.id))) return review;
  const entry = uniqueEntry(map, result.id);
  if (!entry) return review;
  const records = nodes.filter(n => n.id === result.id);
  const spec = records[0]?.spec;
  const managed = (spec?.kind === "feature" || spec?.kind === "process") && !!spec.primaryArea;
  if (result.kind === "display") {
    if (fragment?.kind !== "legacy" || fragment.id !== result.id || productDisplayKey(map, result.id) !== "present" || managed) return review;
    return reveal(entry);
  }

  if (fragment && fragment.id !== result.id) {
    if (fragment.kind !== "legacy" || !identityAdditions.shape.priorKeys.element.safeParse(fragment.id).success ||
      !fragment.id.startsWith(entry.kind === "process" ? "process:" : "area:") || productDisplayKey(map, fragment.id) !== "absent") return review;
  }
  if (records.length !== 1 || !managed || !["estio", "substo", "both"].includes(entry.app) || spec.primaryArea !== result.primaryArea ||
    entry.nodeId !== result.id || entry.kind !== spec.kind || entry.app !== spec.app ||
    entry.areas.length !== 1 || entry.areas[0] !== result.primaryArea ||
    map.features.filter(f => f.nodeId === result.id && (f.kind === "feature" || f.kind === "process")).length !== 1) return review;
  return reveal(entry);
}
