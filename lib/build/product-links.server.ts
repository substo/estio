import "server-only";
import { ZodError } from "zod";
import type { Prisma } from "@prisma/client";
import { id, jobSpec } from "./contract";
import { productMap } from "./features";
import { withProductIdentityRead } from "./product-identity-store";
import type { ProductResolution } from "./product-identity";
import { displayKey, productDisplayKey, productLinkQuery, type ProductLinkQuery, type ProductLinkResult } from "./product-links";
import { workspaceNode } from "./workspace-view";

// Mirror the workspace window only for generated keys. Use the same grouping
// code, including split process keys. Neither the map nor its inputs go on the wire.
async function currentMap(tx: Prisma.TransactionClient, projectId: string) {
  const nodes = await tx.buildNode.findMany({ where: { projectId }, orderBy: { id: "asc" },
    select: { id: true, revision: true, spec: true } });
  const edges = await tx.buildEdge.findMany({ where: { projectId, scopedFrom: { projectId }, scopedTo: { projectId } },
    select: { fromId: true, toId: true, kind: true } });
  const jobs = await tx.$queryRaw<{ id: string; state: string; updatedAt: Date; spec: unknown; checkpoint: unknown }[]>`
    SELECT id, state, "updatedAt", spec, jsonb_build_object(
      'story', checkpoint->'story', 'workflow', jsonb_build_object('state', checkpoint#>'{workflow,state}'),
      'merge', jsonb_build_object('state', checkpoint#>'{merge,state}')) AS checkpoint
    FROM "BuildJob" WHERE "projectId" = ${projectId} ORDER BY "createdAt" DESC, id ASC LIMIT 200`;
  return productMap({ nodes: nodes.map(workspaceNode), edges, jobs: jobs.map(job => ({
    ...job, updatedAt: job.updatedAt.toISOString(), spec: jobSpec.parse(job.spec),
  })) });
}

function subject(match: ProductResolution): ProductLinkResult {
  return match.status === "matched" ? { kind: "subject", id: match.id } : { kind: match.status };
}

/** Read one destination. Access failures and unavailable evidence are errors,
 * never an invitation to fall back to a browser guess. */
export async function resolveProductLink(input: ProductLinkQuery): Promise<ProductLinkResult> {
  return withProductIdentityRead<ProductLinkResult>(async (tx, projectId, resolve) => {
    const parsed = productLinkQuery.safeParse(input);
    if (!parsed.success) throw new Error("Invalid product link");
    const query = parsed.data;
    const { app } = query;
    if ("alias" in query) return subject(await resolve({ app, name: query.alias }));
    const { kind, id: key } = query.hash;
    if (kind === "subject") return subject(await resolve({ app, id: key }));

    // Check the whole ledger before interpreting ANY raw prefix. Job keys
    // and job IDs are different. The external API writes the ID into the URL.
    const job = await tx.buildJob.findUnique({ where: { projectId, id: key }, select: { id: true } });
    if (job) return { kind: "job", id: job.id };
    if (kind === "job") return { kind: "unknown" };

    const match = id.safeParse(key).success ? await resolve({ app, key }) : undefined;
    if (match?.status === "review") return { kind: "review" };
    if (displayKey.safeParse(key).success) {
      const map = await currentMap(tx, projectId);
      const display = productDisplayKey(map, key);
      if (display === "conflict" || (display === "present" && match?.status === "matched")) return { kind: "review" };
      if (display === "present") {
        const entry = map.byId.get(key)!;
        if (entry.app !== app && entry.app !== "both" && entry.app !== "unknown") return { kind: "unknown" };
        return { kind: "display", id: key };
      }
      return match ? subject(match) : { kind: "unknown" };
    }
    if (match?.status === "matched") return subject(match);

    // Ordinary features remain addressable. This fallback excludes managed
    // subjects, including those omitted by the edition filter.
    const node = await tx.buildNode.findUnique({ where: { projectId_id: { projectId, id: key } },
      select: { id: true, revision: true, spec: true } });
    if (node) {
      const { spec } = workspaceNode(node);
      if (spec.kind === "feature" && !spec.primaryArea && (spec.app === app || spec.app === "both"))
        return { kind: "display", id: node.id };
    }
    return { kind: "unknown" };
  }).catch(error => {
    // The operator HTTP error formatter includes validation paths and values.
    if (error instanceof ZodError) throw new Error("Invalid stored product evidence");
    throw error;
  });
}
