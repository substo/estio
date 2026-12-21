import "server-only";
import { createHmac } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Prisma } from "@prisma/client";
import db from "../db";
import { pageRoute } from "./experience";
import { inventoryRepository } from "./inventory-evidence";
import { removedObservation } from "./pages";
import { adminProject, getAdminProject, refreshReadAdmin, projectIdOf, type BuildAdmin } from "./project-access";
import { observationId, validatePublicationRecord, type PublicationRecord } from "./publication-map-evidence";
import { publicationEdition, publicationName, publicationSummaryFor, type ObservedFeature,
  type PublicationEdition, type PublicationGap, type PublicationSummary } from "./publication-summary-api";
import { matches, verificationKey, type EvidenceKeys } from "./review-guidance-evidence";
import { readLocalReleaseEvidence } from "./release-evidence";
import { freezeImpactEvidence, instant, inspectImpactRow, projectImpactRow, type ImpactAssociations } from "./release-impact-associations";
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
  names: ReadonlyMap<string, Pick<ObservedFeature, "name" | "revision">>;
  snapshot: ReleaseImpactInput["current"];
};

// Only this module can issue a handle. Never persist one or accept a caller-supplied map.
const captures = new WeakMap<Observation, Capture>();

async function authorize(actor: BuildAdmin, historical = false) {
  const projectId = projectIdOf(adminProject(actor, "read"));
  const fresh = historical ? await refreshReadAdmin(actor) : await getAdminProject();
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

type MapRead = Pick<ImpactAssociations, "nodes" | "edges"> & Pick<PublicationRecord, "observedAt" | "scannedAt" | "complete">;

// Admission requires READ COMMITTED. Take the entire map and its observation
// time in ONE statement. Include even reversed and unconfirmed siblings.
// An overflow must never turn a partial selection into a unique association.
async function readMap(tx: Tx, projectId: string, scan: Scan) {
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
      jsonb_build_object('pages', cardinality(${pageIds}::text[]),
        'nodes', (SELECT count(*) FROM subjects), 'edges', (SELECT count(*) FROM links)) AS complete,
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
  if (!row || row.nodes.length > 5000 || row.edges.length > 5000) throw new Error();
  return { ...row, nodes: row.nodes.map(inspectImpactRow) };
}

function issue(data: PublicationRecord): Observation {
  const { projectId, generation, previous, current, observedAt, scan, evidence, nodes, edges } = data;
  const product = { publication: current, nodes: nodes.map(projectImpactRow), edges };
  const handle = freezeImpactEvidence({ observedAt, publication: current });
  const names = new Map<string, Pick<ObservedFeature, "name" | "revision">>();
  for (const { id, revision, spec } of nodes) {
    if (spec.productIdentity) names.set(id, { revision, name: spec.productIdentity.name });
  }
  captures.set(handle, freezeImpactEvidence({ projectId, generation, previous, names,
    snapshot: { publication: current, scan, evidence, product } }));
  return handle;
}

type Retention = { id: string; keys: EvidenceKeys };
type Stored = { key_id: string; body: string; seal: string };

function signature(key: EvidenceKeys["active"], projectId: string, id: string, body: string) {
  return createHmac("sha256", key.key)
    .update(JSON.stringify(["publication-map-v1", key.id, projectId, id])).update(body).digest("hex");
}

async function storageAccess(tx: Tx) {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM pg_catalog.pg_roles r, pg_catalog.pg_class t
    WHERE session_user = 'estio_review_app' AND current_user = session_user AND r.rolname = session_user
      AND r.rolcanlogin AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolinherit OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
      AND NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members m WHERE r.oid IN (m.roleid, m.member))
      AND NOT has_schema_privilege(r.oid, 'publication_history', 'CREATE')
      AND t.oid = 'publication_history.observation'::regclass AND t.relowner <> r.oid AND t.relrowsecurity
      AND EXISTS (SELECT FROM pg_catalog.pg_trigger g WHERE g.tgrelid = t.oid AND g.tgenabled IN ('O','A')
        AND g.tgname = 'immutable' AND g.tgfoid = 'public.build_reject_review_note_mutation()'::regprocedure)
      AND NOT EXISTS (SELECT FROM aclexplode(t.relacl) a WHERE a.grantee <> t.relowner
        AND (a.grantee <> r.oid OR a.is_grantable OR a.privilege_type NOT IN ('SELECT','INSERT')))
      AND NOT EXISTS (SELECT FROM pg_catalog.pg_attribute c WHERE c.attrelid = t.oid AND c.attacl IS NOT NULL)`;
  if (rows.length !== 1) throw new Error();
}

async function stored(tx: Tx, projectId: string, { id, keys }: Retention) {
  const rows = await tx.$queryRaw<Stored[]>`
    SELECT key_id, body, seal FROM publication_history.observation
    WHERE project = ${projectId} AND observation_id = ${id}::uuid`;
  if (!rows.length) return null;
  const [{ key_id, body, seal }] = rows;
  const key = verificationKey(keys, key_id);
  if (rows.length !== 1 || !key || Buffer.byteLength(body) > 16 * 1024 * 1024 ||
      !matches(signature(key, projectId, id, body), seal)) throw new Error();
  return validatePublicationRecord(projectId, JSON.parse(body));
}

async function append(tx: Tx, retention: Retention, data: PublicationRecord) {
  const { id, keys } = retention;
  const { projectId } = data;
  const key = keys.active;
  verificationKey(keys, key.id);
  const body = JSON.stringify(data);
  if (Buffer.byteLength(body) > 16 * 1024 * 1024) throw new Error();
  const seal = signature(key, projectId, id, body);
  const inserted = await tx.$executeRaw`
    INSERT INTO publication_history.observation (project, observation_id, key_id, body, seal)
    VALUES (${projectId}, ${id}::uuid, ${key.id}, ${body}, ${seal})
    ON CONFLICT (project, observation_id) DO NOTHING`;
  // A concurrent winner may only become visible in the next statement.
  const winner = await stored(tx, projectId, retention);
  if (!winner || (inserted && !isDeepStrictEqual(winner, data))) throw new Error();
  return winner;
}

async function capture(actor: BuildAdmin, expected: Publication, input: Scan, retention?: Retention): Promise<Observation | null> {
  try {
    const projectId = projectIdOf(adminProject(actor, retention ? "write" : "read"));
    if (retention) observationId.parse(retention.id);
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
    const data = await db.$transaction(async tx => {
      await checkOperator(tx, actor, "before");
      await registration(tx, projectId);
      await recheck(tx);
      if (retention) await storageAccess(tx);
      let map = retention && await stored(tx, projectId, retention);
      if (!map) {
        map = validatePublicationRecord(projectId, {
          version: 1, scanner: "dearbuild-v1", validation: 1, environment: "production",
          projectId, repository: inventoryRepository, ...start, current: identity, scan, evidence,
          ...await readMap(tx, projectId, scan),
        });
        if (retention) map = await append(tx, retention, map);
      }
      if (map.generation !== start.generation || !isDeepStrictEqual(map.previous, start.previous) ||
          !isDeepStrictEqual(map.current, identity) || !isDeepStrictEqual(map.scan, scan) ||
          map.evidence !== evidence) throw new Error();
      if (retention) {
        await storageAccess(tx);
        await authorize(actor);
        adminProject(actor, "write");
      }
      await checkOperator(tx, actor, "lock");
      await recheck(tx);
      return map;
    }, { isolationLevel: "ReadCommitted" });
    await recheck();
    await authorize(actor);
    return issue(data);
  } catch {
    return null;
  }
}

/** Disconnected reader. Only the currently admitted publication can be observed. */
export function observePublicationMap(actor: BuildAdmin, expected: Publication, input: Scan) {
  return capture(actor, expected, input);
}

/** Supply a new server UUID per intended observation. Reuse it only for an exact retry. */
export function retainPublicationMap(actor: BuildAdmin, keys: EvidenceKeys, id: string, expected: Publication, input: Scan) {
  return capture(actor, expected, input, { id, keys });
}

/** Read history by ID, even after a switch. Never consult today's Product, pin or gate. */
export async function loadPublicationMap(actor: BuildAdmin, keys: EvidenceKeys, id: string): Promise<Observation | null> {
  try {
    const projectId = await authorize(actor,true);
    observationId.parse(id);
    const data = await db.$transaction(async tx => {
      await checkOperator(tx, actor, "before");
      await registration(tx, projectId);
      await storageAccess(tx);
      const record = await stored(tx, projectId, { id, keys });
      await checkOperator(tx, actor, "lock");
      await storageAccess(tx);
      return record;
    }, { isolationLevel: "ReadCommitted" });
    await authorize(actor,true);
    return data && issue(data);
  } catch {
    return null;
  }
}

/** Historical comparison only. Reauthorize the read, never reload either map. */
export async function previewPublicationMaps(actor: BuildAdmin, previous: Observation | null, current: Observation | null) {
  const unknown = { status: "unknown" } as const;
  try {
    const projectId = await authorize(actor,true);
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
    await authorize(actor,true);
    if (result.status !== "source-comparison") return unknown;
    return { ...result, linksAtPublication: "unknown",
      previous: { ...result.previous, observedAt: previous.observedAt },
      current: { ...result.current, observedAt: current.observedAt } } as const;
  } catch {
    return unknown;
  }
}

type Comparison = Extract<Awaited<ReturnType<typeof previewPublicationMaps>>, { status: "source-comparison" }>;

function observedFeatures(edition: PublicationEdition, side: Comparison["previous"], capture: Capture) {
  const features = new Map<string, ObservedFeature>();
  const gaps = new Set<PublicationGap>();
  // The preview aggregates link gaps across editions. Rebuild those solely
  // from this edition's findings. Source traversal limits apply to both.
  for (const gap of side.gaps) {
    switch (gap) {
      case "ambiguous": case "association-limit": case "association-unknown": break;
      case "change-limit": case "import-limit": case "path-limit": case "depth-limit": case "work-limit":
        gaps.add("trace-limit"); break;
      default: gaps.add(gap);
    }
  }
  for (const { app, pageId, state, subjects } of side.findings) {
    if (app !== edition) continue;
    if (state !== "linked") {
      gaps.add(state === "limit" ? "link-limit" : state === "ambiguous" ? "ambiguous" : "link-unknown");
      continue;
    }
    const [subject] = subjects;
    const label = subjects.length === 1 && capture.names.get(subject.id);
    if (!label || label.revision !== subject.revision || !publicationName.safeParse(label.name).success) {
      gaps.add("link-unknown");
      continue;
    }
    const feature: ObservedFeature = features.get(subject.id) ?? { name: label.name, revision: label.revision, evidence: [] };
    for (const path of side.pagePaths) {
      if (path.at(-1) !== pageId) continue;
      const source = path.length === 1 ? "page" : "dependency";
      const link = subject.basis;
      if (!feature.evidence.some(item => item.source === source && item.link === link))
        feature.evidence.push({ source, link });
    }
    if (feature.evidence.length) features.set(subject.id, feature);
    else gaps.add("no-page-path");
  }
  return { features, observedAt: side.observedAt, gaps: [...gaps] };
}

/** Read-only historical projection. Never send the handles or the private preview to a browser. */
export async function summarizePublicationMaps(actor: BuildAdmin, previous: Observation | null, current: Observation | null,
  edition: PublicationEdition): Promise<PublicationSummary | null> {
  if (!publicationEdition.safeParse(edition).success) return null;
  const scope = { edition, deployment: "unknown", behavior: "unknown", linksAtPublication: "unknown",
    ownerIntent: "unassessed" } as const;
  const comparison = await previewPublicationMaps(actor, previous, current);
  if (comparison.status === "unknown" || !previous || !current) return { ...scope, status: "missing-comparison" };

  const before = observedFeatures(edition, comparison.previous, captures.get(previous)!);
  const after = observedFeatures(edition, comparison.current, captures.get(current)!);
  const ids = new Set([...before.features.keys(), ...after.features.keys()]);
  const features = [...ids].map(id => ({
    earlier: before.features.get(id) ?? null, later: after.features.get(id) ?? null,
  }));
  if (comparison.total && !features.length && !before.gaps.length && !after.gaps.length) {
    before.gaps.push("no-edition-link");
    after.gaps.push("no-edition-link");
  }
  const status = !comparison.total ? "no-source-change"
    : before.gaps.length || after.gaps.length ? "incomplete" : "possible-impact";
  return publicationSummaryFor(edition).parse({ ...scope, status, features,
    earlier: { observedAt: before.observedAt, gaps: before.gaps },
    later: { observedAt: after.observedAt, gaps: after.gaps } });
}
