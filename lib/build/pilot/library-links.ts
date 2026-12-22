import "server-only";
import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import db from "../../db";
import { edgeSpec, nodeSpec } from "../contract";
import { pageFeatureLimit } from "../product-identity-api";
import { scannedPageApp } from "../product-identity-page";
import { adminProject, BuildForbidden, projectIdOf, type BuildAdmin } from "../project-access";
import { inspectLibraryLinks } from "../review-note-features";
import { BuildConflict, json, lockBuildLedger, requireCondition } from "../store";
import { libraryLinks, type LibraryLinkRequest } from "./library-links-api";
import { pilotCatalog, pilotNodeSpec } from "./setup-catalog";
import { libraryLinksEnabled } from "./setup-gate";
import { checkSetupOwner } from "./setup-store";

// These are possible purposes of the Library page. A catalog import alone
// cannot establish a relationship to that page or verify its behavior.
const eligible = new Set(["studio-library", "studio-source-import", "studio-source-search"].map(id => "pilot-20261220-" + id));
const catalog = pilotCatalog.features.filter(feature => eligible.has(feature.id));
const linkId = (id: string) => "library-link-" + id;
const conflict = "Review the Library inventory and feature links again";

async function review(tx: Prisma.TransactionClient, actor: BuildAdmin, projectId: string, lock: boolean) {
  const owner = await checkSetupOwner(tx, actor, projectId, lock);
  const scope = await inspectLibraryLinks(tx, projectId);
  requireCondition(!("reason" in scope), conflict);
  const { page, links } = scope;
  const spec = nodeSpec.parse(page.spec);
  requireCondition(scannedPageApp(spec) === "both" && spec.app === "both" &&
    (page.spec as {sourceRevision:string}).sourceRevision === spec.sourceRevision, conflict);
  const rows = await tx.$queryRaw<{ id: string; spec: unknown; revision: number }[]>`
    SELECT id, spec, revision FROM public."BuildNode"
    WHERE "projectId" = ${projectId} AND id = ANY(${[...eligible]}::text[])
    ORDER BY id ${lock ? Prisma.sql`FOR SHARE` : Prisma.empty}`;
  // Refresh only links issued by this workflow for an earlier revision of
  // this exact page. Unknown, malformed or reversed edges still block setup.
  const renew = new Set<string>();
  for (const link of links) {
    if (scope.candidates.some(f => f.id === link.id)) continue;
    const evidence = edgeSpec.shape.evidence.safeParse(link.evidence);
    requireCondition(link.edgeId === linkId(link.id) && eligible.has(link.id) &&
      link.fromId === page.id && link.toId === link.id && evidence.success &&
      isDeepStrictEqual(link.evidence, evidence.data) && evidence.data.coverage === "confirmed" && evidence.data.source === "Owner described feature", conflict);
    const [pageId, prior, source, digest, extra] = evidence.data.revision.split(":");
    requireCondition(pageId === page.id && /^[1-9][0-9]*$/.test(prior) && Number(prior) < page.revision &&
      /^[a-f0-9]{40}$/.test(source) && /^[a-f0-9]{64}$/.test(digest) && extra === undefined, conflict);
    renew.add(link.id);
  }
  const features = catalog.flatMap(feature => {
    const row = rows.find(row => row.id === feature.id);
    if (!row) return [];
    const parsed = nodeSpec.safeParse(row.spec);
    const first = parsed.success && parsed.data.productIdentity?.confirmations[0];
    requireCondition(first && row.revision === 1 && feature.app === "both" && feature.area === "Studio" &&
      isDeepStrictEqual(row.spec, pilotNodeSpec(feature, actor.internalUserId, first.at)), conflict);
    return [{ id: row.id, name: feature.name, purpose: feature.purpose, revision: row.revision,
      linked: scope.candidates.some(link => link.id === row.id), renew: renew.has(row.id) }];
  });
  requireCondition(features.length, conflict);
  const fingerprint = createHash("sha256").update(JSON.stringify([
    projectId, owner, pilotCatalog.digest, page, links, rows,
  ])).digest("hex");
  return { page, spec, links, total: links.length,
    view: libraryLinks.parse({ fingerprint, head: page.head, pageRevision: page.revision, features }) };
}

export async function runLibraryLinks(input: LibraryLinkRequest, actor: BuildAdmin, check: () => Promise<void>) {
  const projectId = projectIdOf(adminProject(actor, "read"));
  const writing = input.action === "confirm-library-link";
  return db.$transaction(async tx => {
    if (!libraryLinksEnabled()) throw new BuildForbidden();
    if (writing) await lockBuildLedger(tx);
    await check();
    const before = await review(tx, actor, projectId, writing);
    let response = before.view;
    if (input.action === "confirm-library-link") {
      const { page, spec, view, total } = before;
      const target = view.features.find(f => f.id === input.id && !f.linked);
      requireCondition(input.fingerprint === view.fingerprint && target && (target.renew ||
        (total < pageFeatureLimit && !view.features.some(f => f.renew))), conflict);
      const edge = edgeSpec.parse({ kind: "contains", fromId: page.id, toId: input.id,
        evidence: { coverage: "confirmed", source: "Owner described feature",
          revision: [page.id, page.revision, spec.sourceRevision].join(":") } });
      const id = linkId(input.id);
      if (target.renew) {
        const previous = before.links.find(link => link.edgeId === id);
        requireCondition(previous, conflict);
        const updated = await tx.buildEdge.updateMany({
          where: { projectId, id, fromId: page.id, toId: input.id, kind: "contains",
            evidence: { equals: json(previous.evidence) } },
          data: { evidence: json(edge.evidence) },
        });
        requireCondition(updated.count === 1, conflict);
      } else {
        await tx.buildEdge.create({ data: { id, projectId, ...edge, evidence: json(edge.evidence) } });
      }
      // Reuse the filing reader. An unusable link must roll back with this transaction.
      response = (await review(tx, actor, projectId, true)).view;
      requireCondition(response.features.some(f => f.id === input.id && f.linked), conflict);
    }
    await check();
    if (!libraryLinksEnabled()) throw new BuildForbidden();
    return response;
  }, { isolationLevel: writing ? "ReadCommitted" : "RepeatableRead", timeout: 8000 }).catch(error => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new BuildConflict(conflict);
    throw error;
  });
}
