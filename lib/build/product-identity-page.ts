import "server-only";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Prisma } from "@prisma/client";
import { isEstioAppPath, isEstioWebsiteSessionPath } from "../auth/estio-public-site-policy";
import { classifySubstoRoute, dearBuildRoute, isLegacyWebsitePath } from "../auth/host-routing-policy";
import { edgeSpec, nodeSpec } from "./contract";
import { pageRoute } from "./experience";
import { activePage } from "./pages";
import { pageFeatureLimit, pageFeatureReview, type OwnerIdentityRequest, type PageFeatureReview,
  type PageFeatureReviewRequest } from "./product-identity-api";
import { adminProject, projectIdOf, type BuildAdmin } from "./project-access";
import { sourceFileId } from "./scanner";
import { requireCondition } from "./store";
import { workspaceNode } from "./workspace-view";

type Node = ReturnType<typeof nodeSpec.parse>;
type Creation = Extract<OwnerIdentityRequest, { action: "create-feature-from-page" }>;

export function scannedPageApp(spec: Node): Node["app"] | undefined {
  const route = spec.route;
  if (spec.kind !== "page" || !route || route === "/" || spec.sourceRefs.length !== 1 ||
      pageRoute(spec.sourceRefs[0]) !== route) return;
  if (isLegacyWebsitePath(route)) return "substo";
  if (isEstioWebsiteSessionPath(route) || /^\/\[domain\](?:\/|$)/.test(route)) return "estio";
  if (!isEstioAppPath(route)) return;
  return classifySubstoRoute(route) === "blocked" ? "estio" : "both";
}

// Ignore presentation differences when deciding whether to stop for review.
const label = (name: string) => name.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{Cf}]+/gu, "");
// Distinct intent requires words or numbers. Do not treat punctuation, symbols,
// marks, invisible characters, case or spacing as a change of purpose.
const purposeKey = (text: string) => text.normalize("NFKD").toUpperCase()
  .replace(/[\p{Default_Ignorable_Code_Point}]/gu, "").replace(/[^\p{L}\p{N}]/gu, "");
const overlaps = (a: Node["app"], b: Node["app"]) => a === "both" || b === "both" || a === b;
const routeKey = (route?: string | null) => route?.replace(/\[[^/]+\]/g, "[]");
const conflict = "Review the page and its features";

// Route groups can coexist with the same visible URL. Exclude interception
// and parallel slots, private directories, non-page roots and old redirects.
function supportedPage(file: string, route: string) {
  if (!/^app\/(?:[a-zA-Z0-9][\w-]*\/|\([\w-]+\)\/|\[\w+\]\/|\[\[\.\.\.[\w-]+\]\]\/)+page\.tsx$/.test(file)) return false;
  if (/^\/(?:admin\/platform\/build|api|actions|fonts|images|v1)(?:\/|$)/.test(route) ||
      dearBuildRoute(route) === "blocked") return false;
  if (isLegacyWebsitePath(route)) return file.startsWith("app/(substo-site)/sites/[siteSlug]/");
  if (route.startsWith("/[domain]")) return /^app\/\(public(?:-site)?\)\/\[domain\]\//.test(file);
  return !/^app\/\((?:public-site|substo-site)\)\//.test(file);
}

type Candidate = PageFeatureReview["features"][number];
type Match = { feature: Candidate; evidence: unknown; aliases: string[] };

function projectReview(actor: BuildAdmin, command: Creation | PageFeatureReviewRequest, page: Node, matches: Match[]) {
  const { id, pageId, pageRevision, app, primaryArea, name, purpose } = command;
  const proposal = { id, pageId, pageRevision, app, primaryArea, name, purpose };
  matches.sort((a, b) => a.feature.id < b.feature.id ? -1 : a.feature.id > b.feature.id ? 1 : 0);
  const features = matches.map(m => m.feature);
  // Edge evidence can change in place without a node revision. Bind it privately
  // to the reviewed scope and operator. The digest never grants authority.
  const fingerprint = createHash("sha256").update(JSON.stringify([
    "distinct-purpose-v1", projectIdOf(actor.project), actor.internalUserId, actor.clerkUserId,
    proposal, page.sourceRevision, page.app, page.route, matches,
  ])).digest("hex");
  const result = pageFeatureReview.safeParse({ proposal, features, fingerprint });
  requireCondition(result.success, conflict);
  return result.data;
}

function checkPurpose(command: Creation, matches: Match[], page: Node) {
  const purpose = purposeKey(command.purpose);
  requireCondition(purpose && !page.draft?.features.some(f => purposeKey(f.purpose) === purpose), conflict);
  for (const [i, { feature, aliases }] of matches.entries()) {
    const current = purposeKey(feature.purpose);
    const names = [feature.name, ...aliases];
    requireCondition(current && current !== purpose && !names.some(name => purposeKey(name) === purpose), conflict);
    const labels = new Set(names.map(label));
    for (const other of matches.slice(0, i)) {
      if (!overlaps(other.feature.app, feature.app)) continue;
      requireCondition(purposeKey(other.feature.purpose) !== current &&
        ![other.feature.name, ...other.aliases].some(name => labels.has(label(name))), conflict);
    }
  }
}

/** A read uses the identity snapshot. Creation and receipt recovery repeat all
 * checks under the operator ledger lock, excluding only the requested ID. */
export async function reviewFeaturePage(tx: Prisma.TransactionClient, actor: BuildAdmin,
  command: Creation | PageFeatureReviewRequest, retry: boolean) {
  const projectId = projectIdOf(adminProject(actor, "write"));
  const { id, pageId, pageRevision, app, name } = command;
  const preview = command.action === "review-page-features";
  const distinct = !preview && command.distinctPurpose;
  const [page] = await tx.$queryRaw<{ revision: number; spec: unknown }[]>`
    SELECT n.revision, n.spec FROM "BuildNode" n
    JOIN "BuildControl" c ON c."projectId" = n."projectId" AND c.id = 'build'
    WHERE n."projectId" = ${projectId} AND n.id = ${pageId}
      AND c.worker->>'head' ~ '^[a-f0-9]{40}$' AND c.worker->>'scannedAt' IS NOT NULL
    ${preview ? Prisma.empty : Prisma.sql`FOR UPDATE OF n`}`;
  requireCondition(page?.revision === pageRevision, conflict);
  const parsed = nodeSpec.parse(page.spec);
  const scope = scannedPageApp(parsed);
  const { sourceRefs: [file], sourceRevision, route } = page.spec as Node;
  // Unchanged files retain the last scan that changed them. Freshness describes
  // implementation evidence and even a newly scanned page starts out stale.
  requireCondition(activePage({ id: pageId, spec: parsed }) && !parsed.watch &&
    parsed.observed.startsWith("Tracked source; ") && /^[a-f0-9]{40}:[a-f0-9]{64}$/.test(sourceRevision) &&
    scope && (scope === "both" || scope === app) && (parsed.app === "both" || parsed.app === app) &&
    file === parsed.sourceRefs[0] && sourceFileId(file) === pageId && route && supportedPage(file, route), conflict);

  const key = label(name);
  if (!preview) requireCondition(key && !parsed.draft?.features.some(f => label(f.name) === key), conflict);
  if (distinct) {
    // Lock the actual targets, including those whose current edition excludes
    // them from this review. Their scope must not change during the inserts.
    await tx.$queryRaw`SELECT n.id FROM "BuildNode" n JOIN "BuildEdge" e
      ON e."projectId" = n."projectId" AND e."toId" = n.id
      WHERE n."projectId" = ${projectId} AND e."fromId" = ${pageId} AND e.kind = 'contains'
      ORDER BY n.id FOR SHARE OF n, e`;
  }
  const siblings = await tx.$queryRaw<{ id: string; spec: unknown; revision: number }[]>`
    SELECT id, spec, revision FROM "BuildNode" WHERE "projectId" = ${projectId}
      AND id <> ${pageId} AND id <> ${id}
      AND (spec ? 'productIdentity' OR COALESCE(spec->>'kind', '') NOT IN ('reference','resource','rule'))`;
  const subjects = new Map<string, { spec: Node; revision: number }>();
  for (const row of siblings) {
    workspaceNode(row); // Also checks ID namespaces and confirmation revisions.
    const spec = row.spec as Node;
    if (spec.kind === "page") {
      if (activePage({ id: row.id, spec })) requireCondition(routeKey(spec.route) !== routeKey(route) &&
        !spec.sourceRefs.some(path => routeKey(pageRoute(path)) === routeKey(route)), conflict);
      continue;
    }
    subjects.set(row.id, { spec, revision: row.revision });
    if (preview || !overlaps(app, spec.app)) continue;
    requireCondition(label(spec.name) !== key &&
      !spec.productIdentity?.confirmations.some(c => c.aliases.some(alias => label(alias) === key)), conflict);
  }

  // Keep the original edge format for ordinary creations. A reviewed edge
  // records the exact review so a retry cannot switch to a different set.
  const revision = `${pageId}:${pageRevision}:${sourceRevision}`;
  // The new feature UUID also identifies its first containment edge. Keep
  // legacy edge IDs untouched and reject a replaced edge on a reviewed retry.
  const firstEdgeId = distinct ? `contains-${id}` : undefined;
  const link = edgeSpec.parse({ fromId: pageId, toId: id, kind: "contains", evidence: {
    source: "Owner described feature", coverage: "confirmed",
    revision: distinct ? `${revision}:distinct-v1:${distinct.review.fingerprint}` : revision,
  } });
  const links = await tx.$queryRaw<{ id: string; fromId: string; toId: string; kind: string; evidence: unknown }[]>`
    SELECT id, "fromId", "toId", kind, evidence FROM "BuildEdge" WHERE "projectId" = ${projectId}
      AND ("fromId" = ${id} OR "toId" = ${id} OR (kind = 'contains' AND ("fromId" = ${pageId} OR "toId" = ${pageId})))
    ${distinct ? Prisma.sql`FOR SHARE` : Prisma.empty}`;
  const matches: Match[] = [];
  let recovered = false;
  for (const { id: edgeId, ...edge } of links) {
    const { evidence } = edgeSpec.parse(edge);
    if (edge.fromId === id || edge.toId === id) {
      requireCondition(retry && !recovered && (!firstEdgeId || edgeId === firstEdgeId) && isDeepStrictEqual(edge, link), conflict);
      recovered = true;
      continue;
    }
    const target = subjects.get(edge.toId);
    requireCondition(edge.fromId === pageId && target, conflict);
    const spec = target.spec;
    if (spec.kind === "process" || !overlaps(app, spec.app)) continue;
    requireCondition((preview || distinct) && spec.kind === "feature" && spec.productIdentity &&
      evidence.coverage === "confirmed" && matches.length < pageFeatureLimit, conflict);
    matches.push({
      feature: { id: edge.toId, revision: target.revision, edgeId, app: spec.app,
        primaryArea: spec.productIdentity.primaryArea, name: spec.name.trim(), purpose: spec.purpose.trim() },
      aliases: spec.productIdentity.confirmations.flatMap(c => c.aliases), evidence: edge.evidence,
    });
  }
  requireCondition(recovered === retry, conflict);
  if (preview) return { review: projectReview(actor, command, parsed, matches), link };
  if (distinct) {
    const current = projectReview(actor, command, parsed, matches);
    requireCondition(isDeepStrictEqual(current, distinct.review), conflict);
    checkPurpose(command, matches, parsed);
  }
  if (!retry) {
    const references = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM "BuildJob" WHERE "projectId" = ${projectId}
        AND (id = ${id} OR spec->'nodeIds' ? ${id} OR approval #> '{spec,nodeIds}' ? ${id}
             OR approval->'nodes' @> jsonb_build_array(jsonb_build_object('id', ${id}::text)))
      UNION ALL SELECT 1 FROM "BuildTalk" WHERE "projectId" = ${projectId} AND plan #>> '{subject,id}' = ${id}
      LIMIT 1`;
    requireCondition(!references.length, conflict);
  }
  return { link: firstEdgeId ? { ...link, id: firstEdgeId } : link };
}
