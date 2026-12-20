import "server-only";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import db from "../db";
import { requestParams } from "./http";
import { checkOperator, json, mutateAsOperator, requireCondition } from "./store";
import { Prisma } from "@prisma/client";
import { edgeSpec, featureId, id, nodeSpec, primaryArea, processId, productName } from "./contract";
import { ownerRequestActor } from "./owner-request";
import { ownerIdentityRequest, type OwnerIdentityRequest, type PageFeatureReviewRequest } from "./product-identity-api";
import { reviewFeaturePage, scannedPageApp } from "./product-identity-page";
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
  return scannedPageApp(spec);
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

export async function readPageFeatures(request: Request, input: PageFeatureReviewRequest, issued: BuildAdmin) {
  const actor = await ownerRequestActor(request, issued);
  if (process.env.DEARBUILD_OWNER_IDENTITY_ENABLED !== "1") throw new BuildForbidden();
  return withProductIdentityRead(actor, async tx => {
    const { review } = await reviewFeaturePage(tx, actor, input, false);
    requireCondition(review, "Review unavailable");
    return review;
  });
}

function unobservedSubject(command: Extract<OwnerIdentityRequest, { purpose: string }>) {
  const { primaryArea, purpose } = command;
  return {
    kind: command.action === "assign-process" ? "process" : "feature", purpose, intent: purpose,
    product: primaryArea === "Studio" ? "studio" : primaryArea === "CRM" ? "crm" : "shared",
    journey: "Not described", observed: "No implementation evidence", freshness: "unknown",
    sourceRevision: "unobserved", sourceRefs: [], checks: [],
  };
}

export async function confirmProductIdentity(request: Request, input: OwnerIdentityRequest, issued?: BuildAdmin) {
  requireCondition(request?.method === "POST", "Operator request required");
  const actor = issued ? await ownerRequestActor(request, issued) : await getAdminProject(request);
  requireCondition(actor, "Operator required");
  requestParams(request);
  const projectId = projectIdOf(actor.project);
  const command = ownerIdentityRequest.parse(input);
  const { id, name, app, primaryArea } = command;
  if (command.action === "create-feature-from-page" && (!issued || process.env.DEARBUILD_OWNER_IDENTITY_ENABLED !== "1"))
    throw new BuildForbidden();
  const select = { id: true, revision: true };
  const run = (receiptOnly: boolean) => mutateAsOperator(actor, async tx => {
    const where = { projectId_id: { projectId, id } };
    const [row] = await tx.$queryRaw<{ revision: number; spec: unknown }[]>`
      SELECT revision, spec FROM "BuildNode" WHERE "projectId" = ${projectId} AND id = ${id} FOR UPDATE`;
    const previous = row && nodeSpec.parse(row.spec);
    // Validate first, then append to the original JSON. Parsing trims strings,
    // including earlier confirmations and source evidence.
    const stored = row?.spec as Node | undefined;
    const history = stored?.productIdentity;
    if (command.action === "create-feature-from-page") {
      requireCondition(row || !receiptOnly, "Feature assignment unavailable");
      const { link } = await reviewFeaturePage(tx, actor, command, !!row);
      // Reconstruct the entire first assignment. Only its server time comes
      // from the existing record. A changed node or edge needs a new review.
      const entry = { actorId: actor.internalUserId, at: history?.confirmations[0].at ?? new Date().toISOString(),
        revision: 1, aliases: [], priorKeys: [] };
      const spec = nodeSpec.parse({ ...unobservedSubject(command), name, app, naming: "owner", coverage: "confirmed",
        productIdentity: { version: 1, primaryArea, confirmations: [entry] } });
      if (row) {
        requireCondition(row.revision === 1 && isDeepStrictEqual(row.spec, spec), "Feature assignment conflict");
        return { id, revision: 1 };
      }
      const receipt = await tx.buildNode.create({ data: { projectId, id, spec: json(spec) }, select });
      await tx.buildEdge.create({ data: { projectId, ...link }, select: { id: true } });
      return receipt;
    }
    const { revision, aliases, priorKeys } = command;
    if (command.action === "assign-process" && row) {
      // Only an HTTP submission can recover an unchanged first assignment.
      // Keep direct internal creation create-only. Never replay a later edit.
      const first = history?.confirmations[0];
      requireCondition(issued && row.revision === 1 && previous.kind === "process" &&
        previous.app === app && previous.name === name && previous.purpose === command.purpose &&
        history?.primaryArea === primaryArea && history.confirmations.length === 1 &&
        first?.revision === 1 && !first.previousName && first.actorId === actor.internalUserId &&
        isDeepStrictEqual(first.aliases, aliases) && isDeepStrictEqual(first.priorKeys, priorKeys),
        "Product assignment conflict");
      return { id, revision: 1 };
    }
    requireCondition(!receiptOnly && (row?.revision ?? 0) === revision, "Product changed or unavailable");
    if (previous) {
      requireCondition(previous.kind === (command.action === "confirm-feature" ? "feature" : "process") &&
        (previous.app === app || (!history && previous.app === "both")) &&
        (!history || history.primaryArea === primaryArea), "Product ownership conflict");
      requireCondition(!history || previous.name !== name || aliases.length || priorKeys.length, "No identity change");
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
    const base = command.action === "assign-process" ? unobservedSubject(command) : stored;
    const entry = {
      actorId: actor.internalUserId, at: new Date().toISOString(), revision: revision + 1,
      ...(previous && previous.name !== name ? { previousName: previous.name } : {}),
      aliases, priorKeys,
    };
    const spec = { ...base, name, app, naming: "owner", coverage: "confirmed",
      productIdentity: { version: 1, primaryArea, confirmations: [...(history?.confirmations ?? []), entry] } };
    requireCondition(nodeSpec.safeParse(spec).success, "Product confirmation conflict");
    if (!row) return tx.buildNode.create({ data: { projectId, id, spec: json(spec) }, select });
    return tx.buildNode.update({ where: { ...where, revision }, data: { spec: json(spec), revision: { increment: 1 } }, select });
  });
  try {
    return await run(false);
  } catch (error) {
    // An insert outside the ledger lock can win the index. Reauthorize after
    // rollback and only recover the same scoped assignment. Never rerun creation.
    if (!issued || (command.action !== "create-feature-from-page" && command.action !== "assign-process") ||
        !(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
    await ownerRequestActor(request, actor);
    return run(true);
  }
}
