import "server-only";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { StudioCommandError } from "./command-error";
import { type StudioDb } from "./db";
import { requestKnowledgeFeatureCardForActor } from "./knowledge-feature-card-queue";
import { featureCard, featureCardMarkdown, type KnowledgeFeatureCard } from "./knowledge-feature-card-policy";
import { isKnowledgeId } from "./knowledge-policy";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { studioDb } from "./studio-db";

export type FeatureCardStatus = "not_built" | "building" | "ready_for_review" | "verified" | "stale";
export interface KnowledgeFeatureArea {
  id: string; key: string; name: string; watchId: string; repoPath: string; routes: Array<{ key: string; route: string; title: string; kind: "page" | "api" }>;
  featureCount: number; commit: string; committedAt: string; status: FeatureCardStatus; card: KnowledgeFeatureCard | null; proposal: KnowledgeFeatureCard | null;
  model: string | null; anchors: Array<{ path: string; blob: string }>;
}

export async function hasKnowledgeCodeSource(db: StudioDb, locationId: string, subjectId: string) {
  if (!isKnowledgeId(subjectId)) return false;
  return Boolean(await db.one<{ present: boolean }>(Prisma.sql`
    SELECT true AS present FROM studio.studio_knowledge_watches
    WHERE location_id=${locationId} AND subject_id=${subjectId}::uuid AND source_type='code_changes' LIMIT 1`));
}

type AreaRow = Omit<KnowledgeFeatureArea, "routes" | "card" | "proposal" | "anchors" | "status"> & {
  routes: unknown; card: unknown; proposal: unknown; anchors: unknown; feature_status: string | null;
};

export async function listKnowledgeFeatureAreas(db: StudioDb, locationId: string, subjectId: string): Promise<KnowledgeFeatureArea[]> {
  if (!isKnowledgeId(subjectId)) return [];
  const rows = await db.rows<AreaRow>(Prisma.sql`
    SELECT t.id::text,t.payload#>>'{featureArea,key}' AS key,t.payload->>'name' AS name,w.id::text AS "watchId",w.target->>'repoPath' AS "repoPath",
      count(f.feature_key)::integer AS "featureCount",max(f.commit_sha) AS commit,max(f.committed_at)::text AS "committedAt",
      coalesce(jsonb_agg(jsonb_build_object('key',f.feature_key,'route',f.feature->>'route','title',f.feature->>'title','kind',f.feature->>'kind') ORDER BY f.feature->>'route') FILTER(WHERE f.feature_key IS NOT NULL),'[]') AS routes,
      b.feature_card AS card,b.feature_card_proposal AS proposal,b.feature_card_status AS feature_status,b.feature_card_model AS model,b.feature_card_anchors AS anchors
    FROM studio.studio_knowledge_topics t
    JOIN studio.studio_knowledge_watches w ON w.location_id=t.location_id AND w.subject_id=t.subject_id AND w.source_type='code_changes'
      AND w.id::text=t.payload#>>'{featureArea,watchId}'
    JOIN studio.studio_knowledge_code_features f ON f.location_id=t.location_id AND f.watch_id=w.id AND NOT f.removed
      AND f.feature#>>'{area,key}'=t.payload#>>'{featureArea,key}'
    LEFT JOIN studio.studio_knowledge_briefs b ON b.location_id=t.location_id AND b.topic_id=t.id
    WHERE t.location_id=${locationId} AND t.subject_id=${subjectId}::uuid AND t.payload ? 'featureArea'
    GROUP BY t.id,t.payload,w.id,w.target,b.feature_card,b.feature_card_proposal,b.feature_card_status,b.feature_card_model,b.feature_card_anchors
    ORDER BY t.payload->>'name',t.id`);
  return rows.map(row => ({ ...row,
    routes: Array.isArray(row.routes) ? row.routes as KnowledgeFeatureArea["routes"] : [],
    card: featureCard.safeParse(row.card).data ?? null, proposal: featureCard.safeParse(row.proposal).data ?? null,
    anchors: Array.isArray(row.anchors) ? row.anchors as KnowledgeFeatureArea["anchors"] : [],
    status: row.feature_status === "building" || row.feature_status === "ready_for_review" || row.feature_status === "verified" || row.feature_status === "stale" ? row.feature_status : "not_built",
  }));
}

export { queueStaleAutomaticFeatureCards } from "./knowledge-feature-card-queue";
export async function requestKnowledgeFeatureCard(locationId: string, areaId: string, requestId: string = randomUUID()) {
  if (!isKnowledgeId(areaId) || !isKnowledgeId(requestId)) throw new StudioCommandError("Reload before building this card.");
  const access = await requireOwnStudioCommandLocation(locationId);
  return requestKnowledgeFeatureCardForActor(studioDb, access, areaId, requestId);
}

export async function decideKnowledgeFeatureCard(locationId: string, input: { requestId: string; areaId: string; action: "keep" | "skip"; card?: unknown }) {
  if (!isKnowledgeId(input.requestId) || !isKnowledgeId(input.areaId)) throw new StudioCommandError("Reload before reviewing this card.");
  const access = await requireOwnStudioCommandLocation(locationId);
  const card = input.card === undefined ? null : featureCard.parse(input.card);
  return studioDb.call<{ areaId: string; status: string }>("studio_knowledge_feature_card_command", {
    p_location: access.locationId,p_app: access.app,p_user: access.userId,p_request: input.requestId,p_area: input.areaId,p_action: input.action,
    p_card: card,p_brief: card ? featureCardMarkdown(card) : null,
  });
}

export async function cancelKnowledgeFeatureCards(locationId: string, subjectId: string) {
  if (!isKnowledgeId(subjectId)) throw new StudioCommandError("Reload before cancelling.");
  const access = await requireOwnStudioCommandLocation(locationId);
  return studioDb.call<number>("studio_cancel_knowledge_feature_cards", { p_location: access.locationId,p_app: access.app,p_user: access.userId,p_subject: subjectId });
}

/** Quick test now builds the area most touched by recent collected commits. */
export async function quickTestKnowledgeFeatureCard(locationId: string, subjectId: string, watchId: string, requestId: string = randomUUID()) {
  const area = await studioDb.one<{ id: string }>(Prisma.sql`
    WITH selected AS (SELECT target->>'repoPath' AS path FROM studio.studio_knowledge_watches WHERE location_id=${locationId} AND id=${watchId}::uuid AND subject_id=${subjectId}::uuid),
    code_watch AS (SELECT w.id FROM studio.studio_knowledge_watches w,selected s WHERE w.location_id=${locationId} AND w.subject_id=${subjectId}::uuid
      AND w.source_type='code_changes' AND w.target->>'repoPath'=s.path ORDER BY w.id LIMIT 1)
    SELECT t.id::text FROM studio.studio_knowledge_topics t
    JOIN studio.studio_knowledge_code_features f ON f.location_id=t.location_id AND f.watch_id=(SELECT id FROM code_watch) AND NOT f.removed
      AND f.feature#>>'{area,key}'=t.payload#>>'{featureArea,key}'
    LEFT JOIN studio.studio_knowledge_code_commits c ON c.location_id=f.location_id AND c.watch_id=f.watch_id
      AND c.change->'affected' ? f.feature_key
    WHERE t.location_id=${locationId} AND t.subject_id=${subjectId}::uuid AND t.payload ? 'featureArea'
    GROUP BY t.id ORDER BY count(c.commit_sha) DESC,max(c.committed_at) DESC NULLS LAST,t.id LIMIT 1`);
  if (!area) throw new StudioCommandError("Run Code and commits once to build the Knowledge map first.", 409);
  return requestKnowledgeFeatureCard(locationId, area.id, requestId);
}
