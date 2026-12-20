import "server-only";
import { ZodError } from "zod";
import type { Prisma } from "@prisma/client";
import { id, jobSpec } from "./contract";
import { productMap } from "./features";
import { withProductIdentityRead } from "./product-identity-store";
import type { ProductResolution } from "./product-identity";
import { BuildForbidden, getAdminProject, ownerMode, type BuildAdmin } from "./project-access";
import { linkedJobSummary } from "./store";
import { displayKey, productDisplayKey, productLinkQuery, productLinkResult, type ProductLinkQuery, type ProductLinkResult } from "./product-links";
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

type Destination = Exclude<ProductLinkResult, { kind: "job" | "choose-app" }>;
type Edition = NonNullable<ProductLinkQuery["app"]>;

function subject(match: ProductResolution): Destination {
  return match.status === "matched"
    ? { kind: "subject", id: match.id, primaryArea: match.primaryArea }
    : { kind: match.status };
}

// A single eligible destination needs no default filter. A review in either
// edition must never be treated as absence in order to select the other.
function unfiltered(a: Destination, b: Destination): ProductLinkResult {
  if (a.kind === "unknown") return b;
  if (b.kind === "unknown") return a;
  if (a.kind === "review" && b.kind === "review") return a;
  if (a.kind === "display" && b.kind === "display" && a.id === b.id) return a;
  if (a.kind === "subject" && b.kind === "subject" && a.id === b.id && a.primaryArea === b.primaryArea) return a;
  return { kind: "choose-app" };
}

export class InvalidProductLink extends Error {
  constructor() { super("Invalid product link"); }
}

export async function resolveProductLink(input: ProductLinkQuery) {
  const actor = await getAdminProject();
  if (!actor) throw new BuildForbidden();
  return readProductLink(actor, input);
}

/** The HTTP caller supplies the actor issued before reading the body. Never
 * acquire a replacement actor, even if the Clerk ID now belongs to another user. */
export async function readProductLink(actor: BuildAdmin, input: unknown): Promise<ProductLinkResult> {
  return withProductIdentityRead<ProductLinkResult>(actor, async (tx, projectId, resolve) => {
    const parsed = productLinkQuery.safeParse(input);
    if (!parsed.success) throw new InvalidProductLink();
    const query = parsed.data;

    // Trial links never inspect the job ledger or generated display keys.
    if (ownerMode() !== "normal" && "hash" in query && query.hash.kind !== "subject")
      throw new InvalidProductLink();

    // Check the whole ledger once, before interpreting ANY raw prefix. Job keys
    // and job IDs are different. An invalid job must not fall through to Product.
    if ("hash" in query && query.hash.kind !== "subject") {
      const job = await linkedJobSummary(tx, actor.project, query.hash.id);
      if (job) return productLinkResult.parse({ kind: "job", ...job });
      if (query.hash.kind === "job") return { kind: "unknown" };
    }

    let map: Awaited<ReturnType<typeof currentMap>> | undefined;
    async function destination(app: Edition): Promise<Destination> {
      if ("alias" in query) return subject(await resolve({ app, name: query.alias }));
      const { kind, id: key } = query.hash;
      if (kind === "subject") return subject(await resolve({ app, id: key }));

      const match = id.safeParse(key).success ? await resolve({ app, key }) : undefined;
      if (match?.status === "review") return { kind: "review" };
      if (displayKey.safeParse(key).success) {
        map ??= await currentMap(tx, projectId);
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

      // Ordinary features remain addressable. Never use an out-of-edition
      // managed subject as an ordinary display entry.
      const node = await tx.buildNode.findUnique({ where: { projectId_id: { projectId, id: key } },
        select: { id: true, revision: true, spec: true } });
      if (node) {
        const { spec } = workspaceNode(node);
        if (spec.kind === "feature" && !spec.primaryArea && (spec.app === app || spec.app === "both"))
          return { kind: "display", id: node.id };
      }
      return { kind: "unknown" };
    }

    return query.app ? destination(query.app) : unfiltered(await destination("estio"), await destination("substo"));
  }).catch(error => {
    if (error instanceof ZodError) throw new Error("Invalid stored product evidence");
    throw error;
  });
}
