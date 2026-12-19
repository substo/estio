import { randomUUID } from "node:crypto";
import { z } from "zod";
import db from "../db";
import { requestParams } from "./http";
import { json, mutate, requireCondition } from "./store";
import type { Prisma } from "@prisma/client";
import { isEstioAppPath, isEstioWebsiteSessionPath } from "../auth/estio-public-site-policy";
import { classifySubstoRoute, isLegacyWebsitePath } from "../auth/host-routing-policy";
import { edgeSpec, id, identityAdditions, nodeSpec, primaryArea, productName } from "./contract";
import { pageRoute } from "./experience";
import { resolveProductIdentity, type ProductSubject } from "./product-identity";
import { getAdminProject, projectIdOf, type BuildProjectContext } from "./project-access";

type Node = ReturnType<typeof nodeSpec.parse>;
type Link = NonNullable<ProductSubject["links"]>[number];
type Edition = "estio" | "substo";

const processId = id.regex(/^op-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const featureId = id.refine(value => !/^(file-|op-|(?:process|area|job|page|tech):)/.test(value));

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

/** Internal projection. Call only inside the authorized reader's snapshot. */
async function productSubjects(tx: Prisma.TransactionClient, project: BuildProjectContext, app: Edition) {
  const projectId = projectIdOf(project);
  const rows = await tx.$queryRaw<{ id: string; spec: unknown; revision: number }[]>`
    SELECT id, spec, revision FROM "BuildNode"
    WHERE "projectId" = ${projectId} AND spec->>'app' IN (${app}, 'both') AND spec ? 'productIdentity'`;
  const links = new Map<string, Link[]>();
  const subjects: ProductSubject[] = rows.map(row => {
    const { kind, name, app, coverage, productIdentity } = nodeSpec.parse(row.spec);
    if (!productIdentity || productIdentity.confirmations.at(-1)!.revision > row.revision)
      throw new Error("Invalid product confirmation");
    const related: Link[] = [];
    links.set(row.id, related);
    const common = {
      projectId, app, name, primaryArea: productIdentity.primaryArea, links: related,
      confirmedAliases: productIdentity.confirmations.flatMap(c => c.aliases),
      confirmedKeys: productIdentity.confirmations.flatMap(c => c.priorKeys),
    };
    return kind === "process"
      ? { ...common, kind, assignedId: processId.parse(row.id), displayKey: displayKey(name) }
      : { ...common, kind: "feature", nodeId: featureId.parse(row.id), coverage };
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

// The pilot context alone is also available to workers. Bind every call to the
// admin session and recheck the account after waiting for the Build lock.
async function lockOperator(tx: Prisma.TransactionClient, actor: NonNullable<Awaited<ReturnType<typeof getAdminProject>>>) {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM "User" WHERE id = ${actor.internalUserId} AND "clerkId" = ${actor.clerkUserId}
      AND "authRealm" = 'estio' AND "platformRole" = 'PLATFORM_ADMIN' FOR SHARE`;
  requireCondition(rows.length === 1, "Operator required");
}

export async function lookupProductIdentity(input: z.input<typeof lookup>) {
  const actor = await getAdminProject();
  requireCondition(actor, "Operator required");
  const projectId = projectIdOf(actor.project);
  const { app, ...query } = lookup.parse(input);
  return db.$transaction(async tx => {
    await lockOperator(tx, actor);
    const subjects = await productSubjects(tx, actor.project, app);
    return resolveProductIdentity({ projectId, app }, subjects, query);
  }, { isolationLevel: "RepeatableRead" });
}

export async function confirmProductIdentity(request: Request, input: z.input<typeof confirmation>) {
  requireCondition(request?.method === "POST", "Operator request required");
  const actor = await getAdminProject(request);
  requireCondition(actor, "Operator required");
  requestParams(request);
  const projectId = projectIdOf(actor.project);
  const command = confirmation.parse(input);
  const { id, revision, name, app, primaryArea, aliases, priorKeys } = command;
  return mutate(actor.project, async tx => {
    await lockOperator(tx, actor);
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
