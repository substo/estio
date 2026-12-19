import { pageRoute } from "./experience";
import type { Scan } from "./scanner";

type InventoryIdentity = { projectId: string; repositoryId: string };

export type AtlasPageMetadata = {
  id: string;
  sourcePath?: string | null;
  route?: string | null;
  revision?: string | null;
  analyzedAt?: string | null;
  sourceDigest?: string | null;
  analyzedDigest?: string | null;
  active?: boolean | null;
};

type InventoryInput = {
  atlas: { identity: InventoryIdentity; pages: readonly AtlasPageMetadata[] };
  scan: { identity: InventoryIdentity; head: Scan["head"]; files: readonly Scan["files"][number][] };
  asOf: string;
};

type BuildPage = {
  fileId: string;
  sourcePath: string;
  route: string;
  uncertainImports: boolean;
};

type EvidenceIssue =
  | "revision-unknown" | "revision-changed"
  | "source-time-unknown" | "source-time-in-future"
  | "analysis-digest-unknown" | "analysis-digest-changed"
  | "activity-unknown" | "inactive";

type IdentityStatus = "unchanged" | "possible-move" | "ambiguous" | "missing" | "unknown";

const gitRevision = /^[a-f0-9]{40}$/i;
const unsafePathCharacters = /[\x00-\x1f\x7f\\?#]/;
const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

function validScopeId(value: string) {
  return typeof value === "string" && /^[a-z0-9][a-z0-9._:/-]*$/i.test(value) && !value.includes("://");
}

function validSegments(value: string) {
  return !unsafePathCharacters.test(value) &&
    value.split("/").every(segment => segment && segment !== "." && segment !== "..");
}

function normalizeSourcePath(value: string | null | undefined) {
  const path = value?.replace(/^\.\//, "");
  return path && validSegments(path) ? path : null;
}

function normalizeRoute(value: string | null | undefined) {
  if (!value?.startsWith("/") || value.startsWith("//")) return null;
  if (value === "/") return value;
  const path = value.slice(1).replace(/\/$/, "");
  return validSegments(path) ? "/" + path : null;
}

// Use route shapes as supporting evidence. Match pageRoute's optional catch-all convention.
function routeKey(route: string) {
  return route.split("/")
    .filter(segment => !/^\[\[\.\.\.[^\[\]/]+\]\]$/.test(segment))
    .map(segment => {
      if (/^\[\.\.\.[^\[\]/]+\]$/.test(segment)) return "[...]";
      if (/^\[[^.\[\]/][^\[\]/]*\]$/.test(segment)) return "[]";
      return segment;
    }).join("/") || "/";
}

function timestamp(value: string | null | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return null;
  const ms = Date.parse(value);
  const iso = value.replace(/(?:\.(\d{1,3}))?Z$/, (_, fraction = "") => "." + fraction.padEnd(3, "0") + "Z");
  return Number.isFinite(ms) && new Date(ms).toISOString() === iso ? ms : null;
}

function atlasEvidence(page: AtlasPageMetadata, head: string, asOf: number) {
  const revision = page.revision && gitRevision.test(page.revision) ? page.revision.toLowerCase() : null;
  const analyzedAt = page.analyzedAt ?? null;
  const time = timestamp(analyzedAt);
  const active = page.active ?? null;
  const issues: EvidenceIssue[] = [];

  if (revision === null) issues.push("revision-unknown");
  else if (revision !== head) issues.push("revision-changed");
  if (time === null) issues.push("source-time-unknown");
  else if (time > asOf) issues.push("source-time-in-future");
  if (!page.sourceDigest?.trim() || !page.analyzedDigest?.trim()) issues.push("analysis-digest-unknown");
  else if (page.sourceDigest !== page.analyzedDigest) issues.push("analysis-digest-changed");
  if (active === null) issues.push("activity-unknown");
  else if (!active) issues.push("inactive");

  const stale = issues.some(issue =>
    issue === "revision-changed" || issue === "analysis-digest-changed" || issue === "inactive");
  return {
    sourcePath: normalizeSourcePath(page.sourcePath),
    route: normalizeRoute(page.route),
    revision,
    analyzedAt: time === null ? null : analyzedAt,
    ageMs: time === null || time > asOf ? null : asOf - time,
    active,
    freshness: stale ? "stale" as const : issues.length ? "unknown" as const : "current" as const,
    issues,
  };
}

type AtlasEvidence = ReturnType<typeof atlasEvidence>;

function identityStatus(evidence: AtlasEvidence[], candidates: BuildPage[], shared: boolean): IdentityStatus {
  if (evidence.length > 1 || candidates.length > 1 || shared) return "ambiguous";
  const [old] = evidence;
  if (old.sourcePath === null || old.route === null) return "unknown";
  const [current] = candidates;
  if (!current) return "missing";
  if (routeKey(old.route) !== routeKey(current.route)) return "unknown";
  return old.sourcePath === current.sourcePath ? "unchanged" : "possible-move";
}

/** Compare caller-validated inventory snapshots. The result is evidence for review. */
export function compareAtlasInventory({ atlas, scan, asOf }: InventoryInput) {
  const { projectId, repositoryId } = atlas.identity;
  if (!validScopeId(projectId) || !validScopeId(repositoryId) ||
      projectId !== scan.identity.projectId || repositoryId !== scan.identity.repositoryId) {
    throw new Error("Atlas and Build inventory identities must match");
  }
  const comparisonTime = timestamp(asOf);
  if (comparisonTime === null || !gitRevision.test(scan.head)) {
    throw new Error("Inventory comparison requires a valid scan revision and comparison time");
  }
  const head = scan.head.toLowerCase();
  const pages: BuildPage[] = [];
  const byRoute = new Map<string, BuildPage[]>();
  const byPath = new Map<string, BuildPage>();
  for (const file of scan.files) {
    const route = pageRoute(file.path);
    if (route === null) continue;
    const page = { fileId: file.id, sourcePath: file.path, route, uncertainImports: file.uncertain };
    pages.push(page);
    byPath.set(page.sourcePath, page);
    const key = routeKey(route);
    const group = byRoute.get(key) ?? [];
    group.push(page);
    byRoute.set(key, group);
  }

  const bySourceId = new Map<string, Map<string, AtlasEvidence>>();
  for (const page of atlas.pages) {
    if (!page.id || page.id !== page.id.trim() || /[\x00-\x1f\x7f]/.test(page.id)) {
      throw new Error("Atlas page requires a stable source ID");
    }
    const evidence = atlasEvidence(page, head, comparisonTime);
    const group = bySourceId.get(page.id) ?? new Map<string, AtlasEvidence>();
    group.set(JSON.stringify(evidence), evidence);
    bySourceId.set(page.id, group);
  }

  const candidateCounts = new Map<string, number>();
  const observations = [...bySourceId.entries()].sort(([a], [b]) => compareText(a, b)).map(([sourceId, group]) => {
    const evidence = [...group.entries()].sort(([a], [b]) => compareText(a, b)).map(([, item]) => item);
    const matches = new Set<BuildPage>();
    for (const item of evidence) {
      const pathMatch = item.sourcePath === null ? undefined : byPath.get(item.sourcePath);
      if (pathMatch) matches.add(pathMatch);
      const routeMatches = item.route === null ? [] : byRoute.get(routeKey(item.route)) ?? [];
      for (const match of routeMatches) matches.add(match);
    }
    const candidates = [...matches].sort((a, b) => compareText(a.sourcePath, b.sourcePath));
    for (const page of candidates) {
      candidateCounts.set(page.fileId, (candidateCounts.get(page.fileId) ?? 0) + 1);
    }
    return { sourceId, sourceKey: JSON.stringify(["atlas", projectId, repositoryId, sourceId]), evidence, candidates };
  });

  return {
    scanRevision: head,
    asOf,
    observations: observations.map(item => ({
      ...item,
      status: identityStatus(item.evidence, item.candidates,
        item.candidates.some(page => (candidateCounts.get(page.fileId) ?? 0) > 1)),
    })),
    additions: pages.filter(page => !candidateCounts.has(page.fileId))
      .sort((a, b) => compareText(a.sourcePath, b.sourcePath)),
  };
}
