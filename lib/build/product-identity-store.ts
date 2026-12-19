import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import db from "../db";
import { requestParams } from "./http";
import { checkOperator, json, mutateAsOperator, requireCondition } from "./store";
import { Prisma } from "@prisma/client";
import { isEstioAppPath, isEstioWebsiteSessionPath } from "../auth/estio-public-site-policy";
import { classifySubstoRoute, isLegacyWebsitePath } from "../auth/host-routing-policy";
import { edgeSpec, featureId, id, identityAdditions, nodeSpec, primaryArea, processId, productName } from "./contract";
import { pageRoute } from "./experience";
import { resolveProductIdentity, type ProductSubject } from "./product-identity";
import { adminProject, BuildForbidden, getAdminProject, projectIdOf, type BuildAdmin, type BuildProjectContext } from "./project-access";

type Node = ReturnType<typeof nodeSpec.parse>;
type Link = NonNullable<ProductSubject["links"]>[number];
type Edition = "estio" | "substo";

// Scanner defaults are not edition evidence. Only a corroborated page route can
// narrow that default. An unscoped import or queue file supplies no such proof.
function evidenceApp(nodeId: string, spec: Node): Node["app"] | undefined {
  if (spec.app !== "both") return spec.app;
  if (!nodeId.startsWith("file-") && spec.naming !== "derived" && !spec.observed.startsWith("Drafted by review ")) return "both";
  const route = spec.route;
  if (spec.kind !== "page" || !route || route === "/" || spec.sourceRefs.length !== 1 ||
      pageRoute(spec.sourceRefs[0]) !== route) return;
  if (isLegacyWebsitePath(route)) return "substo";
  if (isEstioWebsiteSessionPath(route) || /^\/\[domain\](?:\/|$)/.test(route)) return "estio";
  if (!isEstioAppPath(route)) return;
  return classifySubstoRoute(route) === "blocked" ? "estio" : "both";
}

// Match Product's process display convention. A slug is only a review hint.
function displayKey(name: string) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/ /g, "-");
  return slug ? "process:" + slug : undefined;
}

/** Pure projection of a scoped row. No lookup or authority. */
export function confirmedProductSubject(projectId: string, row: { id: string; spec: unknown; revision: number },
  related: Link[] = []): ProductSubject {
  const { kind, name, app, coverage, productIdentity } = nodeSpec.parse(row.spec);
  if (!productIdentity || productIdentity.confirmations.at(-1)!.revision > row.revision)
    throw new Error("Invalid product confirmation");
  const common = {
    projectId, app, name, primaryArea: productIdentity.primaryArea, links: related,
    confirmedAliases: productIdentity.confirmations.flatMap(c => c.aliases),
    confirmedKeys: productIdentity.confirmations.flatMap(c => c.priorKeys),
  };
  return kind === "process"
    ? { ...common, kind, assignedId: processId.parse(row.id), displayKey: displayKey(name) }
    : { ...common, kind: "feature", nodeId: featureId.parse(row.id), coverage };
}

/** Internal projection. Call only inside the authorized reader's snapshot. */
async function productSubjects(tx: Prisma.TransactionClient, project: BuildProjectContext, app: Edition) {
  const projectId = projectIdOf(project);
  const rows = await tx.$queryRaw<{ id: string; spec: unknown; revision: number }[]>`
    SELECT id, spec, revision FROM "BuildNode"
    WHERE "projectId" = ${projectId} AND spec->>'app' IN (${app}, 'both') AND spec ? 'productIdentity'`;
  const links = new Map<string, Link[]>();
  const subjects: ProductSubject[] = rows.map(row => {
    const related: Link[] = [];
    links.set(row.id, related);
    return confirmedProductSubject(projectId, row, related);
  });
  if (!subjects.length) return subjects;

  // Keep the edge direction. Never follow imports transitively or infer a link from a route.
  const edges = await tx.$queryRaw<{ fromId: string; toId: string; kind: string; evidence: unknown; spec: unknown }[]>`
    SELECT e."fromId", e."toId", e.kind, e.evidence, n.spec
    FROM "BuildEdge" e
    JOIN "BuildNode" s ON s."projectId" = e."projectId"
      AND s.id = CASE WHEN e.kind = 'contains' THEN e."toId" ELSE e."fromId" END
    JOIN "BuildNode" n ON n."projectId" = e."projectId"
      AND n.id = CASE WHEN e.kind = 'contains' THEN e."fromId" ELSE e."toId" END
    WHERE e."projectId" = ${projectId} AND s.spec ? 'productIdentity'
      AND s.spec->>'app' IN (${app}, 'both') AND n.spec->>'app' IN (${app}, 'both')
      AND ((e.kind = 'contains' AND n.spec->>'kind' = 'page')
        OR (e.kind IN ('uses','reads','writes') AND n.spec->>'kind' = 'resource')
        OR (e.kind = 'governed-by' AND n.spec->>'kind' = 'rule'))`;
  for (const { spec: raw, ...edge } of edges) {
    const spec = nodeSpec.parse(raw);
    const { kind } = spec;
    if (kind !== "page" && kind !== "resource" && kind !== "rule") continue;
    const relatedId = kind === "page" ? edge.fromId : edge.toId;
    const scope = evidenceApp(relatedId, spec);
    if (scope !== "both" && scope !== app) continue;
    const parsed = edgeSpec.parse(edge);
    const { observed, route, freshness, sourceRevision, evidenceRevision, checks } = spec;
    links.get(kind === "page" ? edge.toId : edge.fromId)!.push({
      projectId, app: scope, id: relatedId, relation: parsed.kind, evidence: parsed.evidence,
      spec: { kind, observed, route, freshness, sourceRevision, evidenceRevision, checks },
    });
  }
  return subjects;
}

const edition = z.enum(["estio", "substo"]);
const lookup = z.object({
  app: edition, id: id.optional(), key: id.optional(), name: productName.optional(),
  primaryArea: primaryArea.optional(), route: z.string().min(1).max(400).optional(),
}).strict();
const change = identityAdditions.extend({
  app: z.enum(["estio", "substo", "both"]), primaryArea, name: productName,
}).strict();
const revision = z.number().int().positive().max(2147483646);
const confirmation = z.discriminatedUnion("action", [
  change.extend({ action: z.literal("confirm-feature"), id: featureId, revision }),
  change.extend({ action: z.literal("assign-process"), id: processId, revision: z.literal(0),
    purpose: z.string().trim().min(1).max(1000) }),
  change.extend({ action: z.literal("edit-process"), id: processId, revision }),
]);

/** Allocate once per intended process. Reuse on retry, even after a lost response. */
export function newProcessId() { return "op-" + randomUUID(); }

/** Server readers share one operator recheck and snapshot. Resolve lazily so
 * a direct job link never depends on a product confirmation or graph edge. */
export async function withProductIdentityRead<T>(actor: BuildAdmin, read: (
  tx: Prisma.TransactionClient, projectId: string,
  resolve: (input: z.input<typeof lookup>) => Promise<ReturnType<typeof resolveProductIdentity>>,
) => Promise<T>) {
  const projectId = projectIdOf(adminProject(actor, "read"));
  return db.$transaction(async tx => {
    await checkOperator(tx, actor, "lock");
    return read(tx, projectId, async input => {
      const { app, ...query } = lookup.parse(input);
      const subjects = await productSubjects(tx, actor.project, app);
      return resolveProductIdentity({ projectId, app }, subjects, query);
    });
  }, { isolationLevel: "RepeatableRead" }).catch(async error => {
    // A concurrent account update can abort FOR SHARE before it returns rows.
    // Recheck the original binding on a fresh snapshot. Never retry the lookup.
    if (error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === "P2034" || error.meta?.code === "40001")) {
      await db.$transaction(tx => checkOperator(tx, actor, "lock"));
    }
    throw error;
  });
}

export async function lookupProductIdentity(input: z.input<typeof lookup>) {
  const actor = await getAdminProject();
  if (!actor) throw new BuildForbidden();
  return withProductIdentityRead(actor, (_tx, _projectId, resolve) => resolve(input));
}

export async function confirmProductIdentity(request: Request, input: z.input<typeof confirmation>) {
  requireCondition(request?.method === "POST", "Operator request required");
  const actor = await getAdminProject(request);
  requireCondition(actor, "Operator required");
  requestParams(request);
  const projectId = projectIdOf(actor.project);
  const command = confirmation.parse(input);
  const { id, revision, name, app, primaryArea, aliases, priorKeys } = command;
  return mutateAsOperator(actor, async tx => {
    const where = { projectId_id: { projectId, id } };
    const row = await tx.buildNode.findUnique({ where });
    requireCondition((row?.revision ?? 0) === revision, "Product changed or unavailable");
    const previous = row && nodeSpec.parse(row.spec);
    const history = previous?.productIdentity;
    if (previous) {
      requireCondition(previous.kind === (command.action === "confirm-feature" ? "feature" : "process") &&
        (previous.app === app || (!history && previous.app === "both")) &&
        (!history || history.primaryArea === primaryArea), "Product ownership conflict");
    }

    // A prior fragment can have only one confirmed owner in overlapping editions.
    // Names can be shared. The resolver returns ambiguous candidates for those.
    if (priorKeys.length) {
      const conflicts = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM "BuildNode" n
        WHERE n."projectId" = ${projectId} AND n.id <> ${id}
          AND (${app} = 'both' OR n.spec->>'app' IN (${app}, 'both'))
          AND EXISTS (SELECT FROM jsonb_array_elements(n.spec #> '{productIdentity,confirmations}') c
                      WHERE c->'priorKeys' ?| ${priorKeys}::text[]) LIMIT 1`;
      requireCondition(!conflicts.length, "Product key already confirmed");
    }
    const base = command.action === "assign-process" ? {
      kind: "process", purpose: command.purpose, intent: command.purpose,
      product: primaryArea === "Studio" ? "studio" : primaryArea === "CRM" ? "crm" : "shared",
      journey: "Not described", observed: "No implementation evidence", freshness: "unknown",
      sourceRevision: "unobserved", sourceRefs: [], checks: [],
    } : row?.spec as Prisma.JsonObject;
    const entry = {
      actorId: actor.internalUserId, at: new Date().toISOString(), revision: revision + 1,
      ...(previous && previous.name !== name ? { previousName: previous.name } : {}),
      aliases, priorKeys,
    };
    const spec = { ...base, name, app, naming: "owner", coverage: "confirmed",
      productIdentity: { version: 1, primaryArea, confirmations: [...(history?.confirmations ?? []), entry] } };
    // Validate without rewriting unrelated source evidence through Zod's string trims.
    nodeSpec.parse(spec);
    const select = { id: true, revision: true };
    if (!row) return tx.buildNode.create({ data: { projectId, id, spec: json(spec) }, select });
    return tx.buildNode.update({ where: { ...where, revision }, data: { spec: json(spec), revision: { increment: 1 } }, select });
  });
}
