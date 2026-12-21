import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { classifySubstoRoute, dearBuildRoute, isLegacyWebsitePath } from "../auth/host-routing-policy";
import { isEstioAppPath, isEstioWebsiteSessionPath } from "../auth/estio-public-site-policy";
import { edgeSpec, featureId, id, nodeSpec, primaryArea, productName } from "./contract";
import { pageRoute } from "./experience";
import { activePage, removedObservation } from "./pages";
import { resolveProductIdentity } from "./product-identity";
import { pageFeatureLimit } from "./product-identity-api";
import type { Publication } from "./release-publication";
import type { Scan } from "./scanner";

// The caller supplies an independent, complete historical projection for EACH
// publication. BuildEdge has no timestamp. A present-day join cannot supply it.
type Row = { projectId: string; id: string; revision: number; spec: unknown };
type Edge = { projectId: string; id: string } & ReturnType<typeof edgeSpec.parse>;
export type ImpactAssociations = {
  publication: Publication;
  nodes: readonly Row[];
  edges: readonly Edge[];
};

type File = Scan["files"][number];
type Edition = "estio" | "substo";
type Subject = {
  id: string;
  revision: number;
  edgeId: string;
  basis: "owner-described" | "verified-link";
};
type Finding = {
  pageId: string;
  app: Edition;
  state: "unknown" | "ambiguous" | "linked" | "limit";
  subjects: Subject[];
};

// Keep UTC microseconds. A Date alone would round a later publication down.
export function instant(at: string) {
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(?:Z|\+00:00)$/.exec(at);
  if (!match || new Date(at).toISOString().slice(0, 19) !== match[1]) throw new Error();
  return match[1] + "." + (match[2] ?? "").padEnd(6, "0");
}

// Use the same supported page forms as reviewFeaturePage. A scanner default
// of "both" cannot grant a second edition or resolve a route collision.
function editions(path: string, route: string): Edition[] {
  if (!/^app\/(?:[a-zA-Z0-9][\w-]*\/|\([\w-]+\)\/|\[\w+\]\/|\[\[\.\.\.[\w-]+\]\]\/)+page\.tsx$/.test(path)) return [];
  if (isLegacyWebsitePath(route)) return path.startsWith("app/(substo-site)/sites/[siteSlug]/") ? ["substo"] : [];
  if (route.startsWith("/[domain]")) return /^app\/\(public(?:-site)?\)\/\[domain\]\//.test(path) ? ["estio"] : [];
  if (/^app\/\((?:public-site|substo-site)\)\//.test(path)) return [];
  if (isEstioWebsiteSessionPath(route)) return ["estio"];
  if (!isEstioAppPath(route) || /^\/(?:api|admin\/platform\/build|actions|fonts|images|v1)(?:\/|$)/.test(route) ||
      dearBuildRoute(route) === "blocked") return [];
  return classifySubstoRoute(route) === "blocked" ? ["estio"] : ["estio", "substo"];
}

export function freezeImpactEvidence<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeImpactEvidence(child);
    Object.freeze(value);
  }
  return value;
}

// V1 keeps only the facts used by association checks and the confirmed
// feature label at this revision. Never retain check text or attribution.
const revision = z.number().int().positive().max(2147483647);
const source = z.string().min(1).max(4000);
export const impactRowEvidence = z.object({
  projectId: id, id, revision,
  spec: z.object({
    kind: z.enum(["page", "feature", "process", "resource", "rule", "reference"]),
    app: z.enum(["both", "estio", "substo"]),
    coverage: z.enum(["unknown", "inferred", "confirmed"]), watch: z.boolean(),
    observed: z.enum(["Tracked source; ", removedObservation, ""]),
    route: z.string().max(400).nullable(), sourceRefs: z.array(source).max(40), sourceRevision: source,
    freshness: z.enum(["unknown", "stale", "verified"]), evidenceRevision: source.nullable(),
    checks: z.object({ length: z.number().int().min(0).max(30) }).strict(),
    productIdentity: z.object({
      name: productName, primaryArea,
      confirmations: z.array(z.object({ at: z.string().datetime(), revision }).strict()).min(1).max(32),
    }).strict().nullable(),
  }).strict(),
}).strict().superRefine(({ spec }, ctx) => {
  const identity = spec.productIdentity;
  if ((identity && (spec.kind !== "feature" || spec.coverage !== "confirmed" || spec.watch ||
      identity.confirmations.some((c, i, all) => i && c.revision <= all[i - 1].revision))) ||
      (spec.freshness === "verified" && (!spec.checks.length || spec.evidenceRevision !== spec.sourceRevision)))
    ctx.addIssue({ code: "custom", message: "Invalid association evidence" });
});

function projectSpec(raw: unknown) {
  const { kind, app, name, coverage, productIdentity, watch, observed, route, sourceRefs,
    sourceRevision, freshness, evidenceRevision, checks } = nodeSpec.parse(raw);
  return { kind, app, coverage, watch: !!watch,
    observed: observed.startsWith("Tracked source; ") ? "Tracked source; " : observed === removedObservation ? removedObservation : "",
    route: route ?? null, sourceRefs, sourceRevision, freshness, evidenceRevision: evidenceRevision ?? null,
    checks: { length: checks.length },
    productIdentity: kind === "feature" && productIdentity ? {
      name, primaryArea: productIdentity.primaryArea,
      confirmations: productIdentity.confirmations.map(({ at, revision }) => ({ at, revision })),
    } : null };
}

export function inspectImpactRow({ projectId, id, revision, spec }: Row) {
  return { projectId, id, revision, spec: projectSpec(spec) };
}

const projected = new WeakMap<Row, ReturnType<typeof projectSpec>>();

// Only verified historical inputs take this path. Raw preview inputs still
// have to satisfy nodeSpec. Neither row handles nor their WeakMap are stored.
export function projectImpactRow(input: z.infer<typeof impactRowEvidence>): Row {
  const { projectId, id, revision, spec } = impactRowEvidence.parse(input);
  const row = Object.freeze({ projectId, id, revision, spec: null });
  projected.set(row, freezeImpactEvidence(spec));
  return row;
}

function node(row: Row | undefined) {
  if (!row || !Number.isSafeInteger(row.revision) || row.revision < 1) throw new Error();
  const spec = projected.get(row) ?? projectSpec(row.spec);
  return { id: row.id, revision: row.revision,
    spec: { ...spec, route: spec.route ?? undefined, evidenceRevision: spec.evidenceRevision ?? undefined } };
}

function association(projectId: string, app: Edition, page: ReturnType<typeof node>, edge: Edge,
  target: ReturnType<typeof node>, at: string): Subject | undefined {
  const { kind, coverage, productIdentity, app: scope } = target.spec;
  if (kind !== "feature" || !productIdentity || !featureId.safeParse(target.id).success) throw new Error();
  if (scope !== "both" && scope !== app) return;
  const { confirmations, primaryArea, name } = productIdentity;
  if (confirmations.at(-1)!.revision > target.revision) throw new Error();
  let last = "";
  for (const confirmation of confirmations) {
    const time = instant(confirmation.at);
    if (time < last || time > at) throw new Error();
    last = time;
  }
  const { fromId, toId, kind: relation, evidence } = edgeSpec.parse({
    fromId: edge.fromId, toId: edge.toId, kind: edge.kind, evidence: edge.evidence,
  });
  if (fromId !== page.id || toId !== target.id || relation !== "contains" ||
      evidence.coverage !== "confirmed" || evidence.source === "build-static-import") throw new Error();

  const match = resolveProductIdentity({ projectId, app }, [{
    projectId, app: scope, kind, name, primaryArea, nodeId: target.id, coverage,
    links: [{ projectId, app, id: page.id, spec: { ...page.spec, kind: "page" }, relation, evidence }],
  }], { id: target.id });
  if (match.status !== "matched" || match.links.length !== 1) throw new Error();

  // Match review-note-features. An owner description binds a particular page
  // revision without certifying its implementation. Never fall back on failure.
  const described = evidence.source === "Owner described feature";
  if (described) {
    const revision = `${page.id}:${page.revision}:${page.spec.sourceRevision}`;
    const prefix = revision + ":distinct-v1:";
    if (evidence.revision !== revision && !(edge.id === "contains-" + target.id &&
        evidence.revision.startsWith(prefix) && /^[a-f0-9]{64}$/.test(evidence.revision.slice(prefix.length)))) throw new Error();
  } else if (match.links[0].state !== "verified") throw new Error();
  return { id: target.id, revision: target.revision, edgeId: edge.id, basis: described ? "owner-described" : "verified-link" };
}

const routeKey = (route: string) => route.replace(/\[[^/]+\]/g, "[]");

export function impactPages(projectId: string, publication: Publication, files: Map<string, File>,
  pageIds: string[], product: ImpactAssociations | null, previous?: { files: Map<string, File>; head: string }) {
  const routes = new Set<string>(), conflicts = new Set<string>();
  for (const file of files.values()) {
    const route = pageRoute(file.path);
    if (!route) continue;
    const key = routeKey(route);
    if (routes.has(key)) conflicts.add(key);
    routes.add(key);
  }

  const rows = new Map<string, Row | undefined>(), links = new Map<string, Edge[]>();
  const seen = new Set<string>(), duplicates = new Set<string>();
  if (!isDeepStrictEqual(product?.publication, publication)) product = null;
  const limited = !!product && (product.nodes.length > 5000 || product.edges.length > 5000);
  if (product && !limited) {
    for (const row of product.nodes) {
      if (row.projectId === projectId) rows.set(row.id, rows.has(row.id) ? undefined : row);
    }
    for (const edge of product.edges) {
      if (edge.projectId !== projectId || edge.kind !== "contains") continue;
      if (seen.has(edge.id)) duplicates.add(edge.id);
      seen.add(edge.id);
      // Include reversed containment for review. Never reinterpret its direction.
      for (const key of [edge.fromId, edge.toId]) {
        if (!links.has(key)) links.set(key, []);
        links.get(key)!.push(edge);
      }
    }
  }

  const findings: Finding[] = [];
  const unknownPages: string[] = [];
  for (const pageId of pageIds) {
    const file = files.get(pageId)!;
    const route = pageRoute(file.path)!;
    const apps = editions(file.path, route);
    if (!apps.length || conflicts.has(routeKey(route))) {
      unknownPages.push(pageId);
      continue;
    }
    const edges = links.get(pageId) ?? [];
    for (const app of apps) {
      if (limited || edges.length > pageFeatureLimit) {
        findings.push({ pageId, app, state: "limit", subjects: [] });
        continue;
      }
      try {
        const page = node(rows.get(pageId));
        const spec = page.spec;
        // Reconcile keeps the last changing head for an unchanged page.
        // Accept an older prefix only if this comparison checks those bytes too.
        const retained = previous?.files.get(pageId);
        if (!activePage(page) || spec.watch || !spec.observed.startsWith("Tracked source; ") ||
            spec.route !== route || spec.sourceRefs.length !== 1 || spec.sourceRefs[0] !== file.path ||
            (spec.sourceRevision !== publication.revision + ":" + file.hash &&
              !(retained?.hash === file.hash && spec.sourceRevision === previous?.head + ":" + file.hash))) throw new Error();
        if (spec.app !== "both" && spec.app !== app) {
          if (apps.length === 1) throw new Error();
          continue;
        }
        const subjects: Subject[] = [];
        const targets = new Set<string>();
        for (const edge of edges) {
          if (!id.safeParse(edge.id).success || duplicates.has(edge.id) || targets.has(edge.toId)) throw new Error();
          targets.add(edge.toId);
          const subject = association(projectId, app, page, edge, node(rows.get(edge.toId)), instant(publication.at));
          if (subject) subjects.push(subject);
        }
        subjects.sort((a, b) => a.id < b.id ? -1 : 1);
        findings.push({ pageId, app, state: !subjects.length ? "unknown" : subjects.length > 1 ? "ambiguous" : "linked", subjects });
      } catch {
        // A broken sibling must not turn a choice into a single match.
        findings.push({ pageId, app, state: "unknown", subjects: [] });
      }
    }
  }
  return { findings, unknownPages };
}

// Current research uses the same explicit link and edition checks as impact
// analysis. This does not certify that the link existed at publication time.
export function confirmedResearchLink(project: string, app: Edition, page: Row, edge: Edge, feature: Row, now: Date) {
  const item = node(page);
  const path = item.spec.sourceRefs[0], route = path && pageRoute(path);
  return page.projectId === project && edge.projectId === project && feature.projectId === project &&
    !!route && route === item.spec.route && item.spec.sourceRefs.length === 1 && editions(path,route).includes(app) &&
    item.spec.kind === "page" && item.spec.observed !== removedObservation &&
    (item.spec.app === "both" || item.spec.app === app) &&
    !!association(project,app,item,edge,node(feature),instant(now.toISOString()));
}
