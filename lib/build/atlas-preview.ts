import { z } from "zod";
import { compareAtlasInventory } from "./atlas-inventory";
import { id } from "./contract";
import { scanSpec } from "./scanner";

const pilot = { projectId: "estio-pilot", repositoryId: "estio-repository" };
const identity = z.object({ projectId: id, repositoryId: id }).strict();
const revision = z.string().regex(/^[a-f0-9]{40}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);

const utcTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/)
  .transform((value, ctx) => {
    const time = Date.parse(value);
    const iso = value.replace(/(?:\.(\d{1,3}))?Z$/, (_, fraction = "") => `.${fraction.padEnd(3, "0")}Z`);
    if (Number.isFinite(time) && new Date(time).toISOString() === iso) return iso;
    ctx.addIssue({ code: "custom", message: "Invalid UTC time" });
    return z.NEVER;
  });

function safeSegments(path: string) {
  return path.split("/").every(segment => /^[a-z0-9._@()[\]-]+$/i.test(segment) && segment !== "." && segment !== "..");
}

const sourcePath = z.string().max(400).transform(value => value.replace(/^\.\//, ""))
  .refine(value => /^(app|components|lib)\//.test(value) && /\.(tsx?|css)$/.test(value) && safeSegments(value));
const route = z.string().max(400).transform(value => value.length > 2 ? value.replace(/\/$/, "") : value)
  .refine(value => value === "/" || (value.startsWith("/") && safeSegments(value.slice(1))));

const page = z.object({
  id,
  sourcePath: sourcePath.nullish(),
  route: route.nullish(),
  revision: revision.nullish(),
  analyzedAt: utcTime.nullish(),
  sourceDigest: digest.nullish(),
  analyzedDigest: digest.nullish(),
  active: z.boolean().nullish(),
}).strict();

export const atlasSelection = z.object({
  atlas: z.object({ identity, pages: z.array(page).max(500) }).strict(),
  selectedSourceIds: z.array(id).min(1).max(100),
}).strict();
export const previewSpec = atlasSelection.extend({
  asOf: utcTime,
  expectedRevision: revision,
  scan: z.object({ identity, snapshot: scanSpec }).strict(),
}).strict();

type PreviewErrorCode = "invalid-metadata" | "scope-mismatch" | "revision-mismatch" | "selection-not-found" | "too-many-matches";

export class AtlasPreviewError extends Error {
  constructor(readonly code: PreviewErrorCode) {
    super(code);
  }
}

/** Review selected observations in memory. The caller verifies the provenance of both snapshots. */
export function previewAtlasInventory(input: unknown) {
  const parsed = previewSpec.safeParse(input);
  if (!parsed.success) throw new AtlasPreviewError("invalid-metadata");
  const { atlas, scan, asOf, expectedRevision, selectedSourceIds } = parsed.data;
  for (const binding of [atlas.identity, scan.identity]) {
    if (binding.projectId !== pilot.projectId || binding.repositoryId !== pilot.repositoryId) {
      throw new AtlasPreviewError("scope-mismatch");
    }
  }
  if (scan.snapshot.head !== expectedRevision) throw new AtlasPreviewError("revision-mismatch");
  if (scan.snapshot.files.some(file => !safeSegments(file.path))) throw new AtlasPreviewError("invalid-metadata");

  const digests = new Map<string, { source: string | null; analyzed: string | null; conflict: boolean }>();
  for (const item of atlas.pages) {
    const source = item.sourceDigest ?? null;
    const analyzed = item.analyzedDigest ?? null;
    const previous = digests.get(item.id);
    if (!previous) digests.set(item.id, { source, analyzed, conflict: false });
    else if (previous.source !== source || previous.analyzed !== analyzed) previous.conflict = true;
  }
  const selected = new Set(selectedSourceIds);
  if ([...selected].some(sourceId => !digests.has(sourceId))) throw new AtlasPreviewError("selection-not-found");

  const scanFiles = new Map(scan.snapshot.files.map(file => [file.id, file]));
  const comparison = compareAtlasInventory({ atlas, scan: { identity: scan.identity, ...scan.snapshot }, asOf });
  const byStatus = { unchanged: 0, "possible-move": 0, ambiguous: 0, missing: 0, unknown: 0 };
  let matchCount = 0;
  const observations = comparison.observations.filter(item => selected.has(item.sourceId)).map(item => {
    matchCount += item.candidates.length;
    if (matchCount > 10_000) throw new AtlasPreviewError("too-many-matches");

    // The comparison projects away raw digests. Preserve disagreement even when it yields identical issues.
    const { source, conflict } = digests.get(item.sourceId)!;
    const status = conflict ? "ambiguous" : item.status;
    const [candidate] = item.candidates;
    const scanDigest = !conflict && item.evidence.length === 1 && item.candidates.length === 1 && source
      ? (scanFiles.get(candidate.fileId)?.hash === source ? "match" : "mismatch")
      : "unknown";
    const uncertainImports = item.candidates.some(file => file.uncertainImports);
    const currentMatch = scanDigest === "match" && item.evidence[0].freshness === "current";
    const confidence = currentMatch && status === "unchanged" && !uncertainImports ? "high"
      : currentMatch && (status === "unchanged" || status === "possible-move") ? "medium" : "low";

    const pendingReviewReasons = new Set<string>(["manual-review-required"]);
    if (status !== "unchanged") pendingReviewReasons.add(status);
    for (const evidence of item.evidence) {
      for (const issue of evidence.issues) pendingReviewReasons.add(issue);
    }
    if (item.evidence.length > 1) pendingReviewReasons.add("conflicting-source-evidence");
    if (item.candidates.length > 1) pendingReviewReasons.add("multiple-scan-matches");
    if (item.status === "ambiguous" && item.evidence.length === 1 && item.candidates.length === 1) {
      pendingReviewReasons.add("shared-scan-match");
    }
    if (conflict) pendingReviewReasons.add("conflicting-source-digests");
    if (scanDigest !== "match") pendingReviewReasons.add(`scan-digest-${scanDigest}`);
    if (uncertainImports) pendingReviewReasons.add("uncertain-imports");

    byStatus[status]++;
    return { ...item, status, scanDigest, confidence, reviewStatus: "pending" as const, pendingReviewReasons: [...pendingReviewReasons] };
  });

  return {
    mode: "dry-run" as const,
    identity: atlas.identity,
    scanRevision: comparison.scanRevision,
    asOf: comparison.asOf,
    counts: {
      suppliedAtlasSources: comparison.observations.length,
      selected: observations.length,
      byStatus,
      unmatchedScanPages: comparison.additions.length,
      selectedWithUncertainImports: observations.filter(item => item.candidates.some(file => file.uncertainImports)).length,
    },
    observations,
  };
}
