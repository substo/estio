import "server-only";
import { isDeepStrictEqual } from "node:util";
import type { Prisma } from "@prisma/client";
import db from "../db";
import { pageRoute } from "./experience";
import { inventoryRepository } from "./inventory-evidence";
import { removedObservation } from "./pages";
import { adminProject, getAdminProject, projectIdOf, type BuildAdmin } from "./project-access";
import { readLocalReleaseEvidence } from "./release-evidence";
import { freezeImpactEvidence, instant, projectImpactRow, type ImpactAssociations } from "./release-impact-associations";
import { previewReleaseImpact, verifyImpactInventory, type ReleaseImpactInput } from "./release-impact-preview";
import { publication, type Publication } from "./release-publication";
import { readReviewPublication } from "./review-publication-admission";
import type { Scan } from "./scanner";
import { checkOperator } from "./store";

type Tx = Prisma.TransactionClient;
type Observation = Readonly<{ observedAt: string; publication: Publication }>;
type Capture = {
  projectId: string;
  generation: string;
  previous: Publication;
  snapshot: ReleaseImpactInput["current"];
};

// No caller-supplied Product data, as-of time or deserialization path.
const captures = new WeakMap<Observation, Capture>();

async function authorize(actor: BuildAdmin) {
  const projectId = projectIdOf(adminProject(actor, "read"));
  const fresh = await getAdminProject();
  if (!fresh || fresh.project !== actor.project || fresh.internalUserId !== actor.internalUserId ||
      fresh.clerkUserId !== actor.clerkUserId) throw new Error();
  return projectId;
}

async function registration(tx: Tx, projectId: string) {
  const rows = await tx.$queryRaw<ReleaseImpactInput["repository"][]>`
    SELECT "projectId", id, identity FROM "BuildRepository"
    WHERE "projectId" = ${projectId} AND id = ${inventoryRepository.id}
      AND identity = ${inventoryRepository.identity} FOR SHARE`;
  if (rows.length !== 1) throw new Error();
  return rows[0];
}

async function opening(expected: Publication, tx?: Tx) {
  let previous: Publication | undefined;
  const gate = await readReviewPublication(async () => {
    const local = await readLocalReleaseEvidence();
    if (local.status !== "local-match" || local.environment !== "production") return null;
    previous = publication.parse(local.previous);
    return local.current;
  }, tx);
  if (!gate || !previous || !isDeepStrictEqual(gate.serving, expected) ||
      previous.slot === expected.slot || instant(previous.at) >= instant(expected.at)) throw new Error();
  return { generation: gate.generation, previous };
}

type MapRead = Pick<ImpactAssociations, "nodes" | "edges"> & { observedAt: string; scannedAt: string };

// Admission requires READ COMMITTED. Take the entire map and its observation
// time in ONE statement. Include even reversed and unconfirmed siblings.
// An overflow must never turn a partial selection into a unique association.
async function readMap(tx: Tx, projectId: string, scan: Scan, current: Publication) {
  const pageIds = scan.files.filter(file => pageRoute(file.path)).map(file => file.id);
  const [row] = await tx.$queryRaw<MapRead[]>`
    WITH expected AS (
      SELECT * FROM jsonb_to_recordset(${JSON.stringify(scan.files)}::jsonb)
        AS f(id text, path text, hash text, imports jsonb)
    ), sources AS (
      SELECT id, spec FROM "BuildNode" WHERE "projectId" = ${projectId}
        AND (id LIKE 'file-%' OR spec->>'kind' = 'page')
        AND spec->>'observed' IS DISTINCT FROM ${removedObservation}
    ), imports AS (
      SELECT id AS src, jsonb_array_elements_text(imports) AS dst FROM expected
    ), uses AS (
      SELECT "fromId" AS src, "toId" AS dst, evidence->>'source' AS basis
      FROM "BuildEdge" WHERE "projectId" = ${projectId} AND kind = 'uses'
    ), links AS (
      SELECT "projectId", id, "fromId", "toId", kind, evidence FROM "BuildEdge"
      WHERE "projectId" = ${projectId} AND kind = 'contains'
        AND ("fromId" = ANY(${pageIds}::text[]) OR "toId" = ANY(${pageIds}::text[]))
      LIMIT 5001
    ), subjects AS (
      SELECT "projectId", id, revision, spec FROM "BuildNode"
      WHERE "projectId" = ${projectId} AND (id = ANY(${pageIds}::text[])
        OR id IN (SELECT "fromId" FROM links UNION SELECT "toId" FROM links))
      LIMIT 5001
    )
    SELECT to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "observedAt",
      worker->>'scannedAt' AS "scannedAt",
      (SELECT jsonb_agg(s ORDER BY id) FROM subjects s) AS nodes,
      COALESCE((SELECT jsonb_agg(l ORDER BY id) FROM links l), '[]') AS edges
    FROM "BuildControl" WHERE "projectId" = ${projectId} AND id = 'build' AND worker->>'head' = ${scan.head}
      AND NOT EXISTS (
        SELECT FROM expected f FULL JOIN sources s USING (id)
        WHERE (s.spec->'sourceRefs' = jsonb_build_array(f.path)
          AND s.spec->>'observed' LIKE 'Tracked source; %'
          AND s.spec->>'kind' = CASE WHEN f.id = ANY(${pageIds}::text[]) THEN 'page' ELSE 'resource' END
          AND s.spec->>'sourceRevision' ~ '^[a-f0-9]{40}:[a-f0-9]{64}$'
          AND right(s.spec->>'sourceRevision', 64) = f.hash) IS NOT TRUE
      )
      AND NOT EXISTS (
        SELECT FROM imports i FULL JOIN uses u USING (src, dst)
        WHERE u.src IS NULL OR (i.src IS NULL AND u.basis = 'build-static-import')
      )`;
  if (!row || row.nodes.length > 5000 || row.edges.length > 5000 ||
      instant(row.observedAt) < instant(current.at) || instant(row.scannedAt) > instant(row.observedAt)) throw new Error();
  const ids = new Set(row.nodes.map(node => node.id));
  if (row.nodes.some(node => node.projectId !== projectId) ||
      row.edges.some(edge => edge.projectId !== projectId || !ids.has(edge.fromId) || !ids.has(edge.toId))) throw new Error();
  const product = { publication: current, nodes: row.nodes.map(projectImpactRow), edges: row.edges };
  return { observedAt: row.observedAt, product };
}

/** Disconnected reader. Only the currently admitted publication can be observed. */
export async function observePublicationMap(actor: BuildAdmin, expected: Publication, input: Scan): Promise<Observation | null> {
  try {
    const projectId = projectIdOf(adminProject(actor, "read"));
    const evidence = process.env.BUILD_INVENTORY_EVIDENCE;
    if (!evidence) return null;
    const { scan, identity } = verifyImpactInventory(projectId,
      { publication: expected, scan: input, evidence, product: null }, expected);
    await authorize(actor);
    const start = await opening(identity);
    const recheck = async (tx?: Tx) => {
      if (!isDeepStrictEqual(start, await opening(identity, tx)) ||
          process.env.BUILD_INVENTORY_EVIDENCE !== evidence) throw new Error();
    };
    const { observedAt, product } = await db.$transaction(async tx => {
      await checkOperator(tx, actor, "before");
      await registration(tx, projectId);
      await recheck(tx);
      const map = await readMap(tx, projectId, scan, identity);
      await checkOperator(tx, actor, "lock");
      await recheck(tx);
      return map;
    }, { isolationLevel: "ReadCommitted" });
    await recheck();
    await authorize(actor);
    const handle = freezeImpactEvidence({ observedAt, publication: identity });
    captures.set(handle, freezeImpactEvidence({ projectId, ...start, snapshot: { publication: identity, scan, evidence, product } }));
    return handle;
  } catch {
    return null;
  }
}

/** Historical comparison only. Reauthorize the read, never reload either map. */
export async function previewPublicationMaps(actor: BuildAdmin, previous: Observation | null, current: Observation | null) {
  const unknown = { status: "unknown" } as const;
  try {
    const projectId = await authorize(actor);
    const before = previous && captures.get(previous), after = current && captures.get(current);
    if (!before || !after || before.projectId !== projectId || after.projectId !== projectId ||
        before.generation === after.generation || !isDeepStrictEqual(previous.publication, after.previous) ||
        instant(previous.observedAt) >= instant(current.publication.at)) return unknown;
    const result = await db.$transaction(async tx => {
      const repository = await registration(tx, projectId);
      await checkOperator(tx, actor, "lock");
      return previewReleaseImpact({ project: actor.project, repository,
        release: { status: "local-match", environment: "production", previous: after.previous, current: current.publication },
        previous: before.snapshot, current: after.snapshot });
    }, { isolationLevel: "ReadCommitted" });
    await authorize(actor);
    if (result.status !== "source-comparison") return unknown;
    return { ...result, linksAtPublication: "unknown",
      previous: { ...result.previous, observedAt: previous.observedAt },
      current: { ...result.current, observedAt: current.observedAt } } as const;
  } catch {
    return unknown;
  }
}
