import "server-only";
import { isDeepStrictEqual } from "node:util";
import type { Prisma } from "@prisma/client";
import { isEstioAppPath, isEstioWebsiteSessionPath } from "../auth/estio-public-site-policy";
import { classifySubstoRoute, dearBuildRoute, isLegacyWebsitePath } from "../auth/host-routing-policy";
import { edgeSpec, nodeSpec } from "./contract";
import { pageRoute } from "./experience";
import { activePage } from "./pages";
import type { OwnerIdentityRequest } from "./product-identity-api";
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

/** Inside the operator ledger lock. Validate the existing graph before an insert
 * can satisfy a dangling reference. Never repair a partial assignment on retry. */
export async function reviewFeaturePage(tx: Prisma.TransactionClient, actor: BuildAdmin, command: Creation, retry: boolean) {
  const projectId = projectIdOf(adminProject(actor, "write"));
  const { id, pageId, pageRevision, app, name } = command;
  const [page] = await tx.$queryRaw<{ revision: number; spec: unknown }[]>`
    SELECT n.revision, n.spec FROM "BuildNode" n
    JOIN "BuildControl" c ON c."projectId" = n."projectId" AND c.id = 'build'
    WHERE n."projectId" = ${projectId} AND n.id = ${pageId}
      AND c.worker->>'head' ~ '^[a-f0-9]{40}$' AND c.worker->>'scannedAt' IS NOT NULL
    FOR UPDATE OF n`;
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
  requireCondition(key && !parsed.draft?.features.some(f => label(f.name) === key), conflict);
  const siblings = await tx.$queryRaw<{ id: string; spec: unknown; revision: number }[]>`
    SELECT id, spec, revision FROM "BuildNode" WHERE "projectId" = ${projectId}
      AND id <> ${pageId} AND id <> ${id}
      AND (spec ? 'productIdentity' OR COALESCE(spec->>'kind', '') NOT IN ('reference','resource','rule'))`;
  const subjects = new Map<string, Node>();
  for (const row of siblings) {
    workspaceNode(row); // Also checks ID namespaces and confirmation revisions.
    const spec = row.spec as Node;
    if (spec.kind === "page") {
      if (activePage({ id: row.id, spec })) requireCondition(routeKey(spec.route) !== routeKey(route) &&
        !spec.sourceRefs.some(path => routeKey(pageRoute(path)) === routeKey(route)), conflict);
      continue;
    }
    subjects.set(row.id, spec);
    if (app !== "both" && spec.app !== "both" && spec.app !== app) continue;
    requireCondition(label(spec.name) !== key &&
      !spec.productIdentity?.confirmations.some(c => c.aliases.some(alias => label(alias) === key)), conflict);
  }

  // This is an owner statement about a reviewed page, never a source check.
  const link = edgeSpec.parse({ fromId: pageId, toId: id, kind: "contains", evidence: {
    source: "Owner described feature", revision: `${pageId}:${pageRevision}:${sourceRevision}`, coverage: "confirmed",
  } });
  const links = await tx.buildEdge.findMany({ where: { projectId, OR: [
    { fromId: id }, { toId: id }, { kind: "contains", OR: [{ fromId: pageId }, { toId: pageId }] },
  ] }, select: { fromId: true, toId: true, kind: true, evidence: true } });
  let recovered = false;
  for (const edge of links) {
    edgeSpec.parse(edge);
    if (edge.fromId === id || edge.toId === id) {
      requireCondition(retry && !recovered && isDeepStrictEqual(edge, link), conflict);
      recovered = true;
      continue;
    }
    // A linked feature may already describe this intent under another name.
    const target = subjects.get(edge.toId);
    requireCondition(edge.fromId === pageId && target && (target.kind === "process" ||
      (app !== "both" && target.app !== "both" && target.app !== app)), conflict);
  }
  requireCondition(recovered === retry, conflict);
  if (!retry) {
    const references = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM "BuildJob" WHERE "projectId" = ${projectId}
        AND (id = ${id} OR spec->'nodeIds' ? ${id} OR approval #> '{spec,nodeIds}' ? ${id}
             OR approval->'nodes' @> jsonb_build_array(jsonb_build_object('id', ${id}::text)))
      UNION ALL SELECT 1 FROM "BuildTalk" WHERE "projectId" = ${projectId} AND plan #>> '{subject,id}' = ${id}
      LIMIT 1`;
    requireCondition(!references.length, conflict);
  }
  return link;
}
