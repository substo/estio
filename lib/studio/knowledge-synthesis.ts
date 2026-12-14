import "server-only";
import { Prisma } from "@prisma/client";
import { resolveLocationAiRoute } from "../ai/location-ai-route";
import type { AiRouteDecision } from "../ai/routing";
import { getStudioAccess } from "./access";
import { StudioCommandError } from "./command-error";
import type { StudioDb } from "./db";
import { isKnowledgeId } from "./knowledge-policy";
import type { SynthesisSnapshot } from "./knowledge-synthesis-policy";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { authorizeEstioSchedule } from "./schedule-authority";
import { readingLevelReviewSql } from "./knowledge-reading-levels";
import { cleanReadingLevelReview, cleanReadingLevels, stripCitationTokens, type ReadingLevels, type ReadingLevelReview } from "./knowledge-reading-levels-policy";
import { studioDb } from "./studio-db";

export interface TopicLayers {
  headline: string;
  outline?: ReadingLevels | null;
  levelReview?: ReadingLevelReview | null;
  version?: string;
  summary: string;
  brief: string;
  citedInsights: string[];
  stale: boolean;
  generatedAt: string | null;
  model: string | null;
  pinned: boolean;
  coverage: SynthesisSnapshot["coverage"] | null;
}

export type SynthesisRequestResult =
  | { outcome: "queued" | "already_queued"; jobId: string }
  | { outcome: "pinned" | "empty" | "waiting_for_children" | "route_unavailable" | "paid_outcome_review" };

function routeForSynthesis(decision: AiRouteDecision) {
  return {
    requested: decision.requested,
    candidates: decision.candidates.map(({ kind, model, deviceId }) => ({ kind, model, ...(deviceId ? { deviceId } : {}) })),
    skipped: decision.skipped,
  };
}

function requireKnowledgeIds(...ids: string[]) {
  if (!ids.every(isKnowledgeId)) throw new StudioCommandError("Invalid Knowledge ID.");
}

export async function getTopicLayers(locationId: string, topicId: string): Promise<TopicLayers | null> {
  const access = await getStudioAccess(locationId);
  if (!access || !isKnowledgeId(topicId)) return null;
  const layers = await studioDb.one<TopicLayers>(Prisma.sql`
    SELECT coalesce(b.headline,'') AS headline,coalesce(b.summary,'') AS summary,coalesce(b.brief,'') AS brief,
      coalesce(b.cited_insight_ids,'{}') AS "citedInsights",coalesce(b.stale,false) AS stale,
      b.version::text,l.levels AS outline,${readingLevelReviewSql} AS "levelReview",
      j.finished_at AS "generatedAt",nullif(b.model,':owner-pinned') AS model,
      coalesce(b.model=':owner-pinned',false) AS pinned,j.result->'coverage' AS coverage
    FROM studio.studio_knowledge_topics t
    LEFT JOIN studio.studio_knowledge_briefs b ON b.location_id=t.location_id AND b.topic_id=t.id
    LEFT JOIN studio.studio_knowledge_reading_levels l ON l.location_id=t.location_id AND l.target_kind='topic' AND l.target_id=t.id
    LEFT JOIN studio.studio_jobs level_job ON level_job.location_id=l.location_id AND level_job.id=l.job_id
    LEFT JOIN studio.studio_jobs j ON j.location_id=b.location_id AND j.id=b.generated_by_job_id
    WHERE t.location_id=${access.locationId} AND t.id=${topicId}::uuid AND (b.topic_id IS NOT NULL OR l.target_id IS NOT NULL)`);
  return layers && { ...layers, headline: stripCitationTokens(layers.headline), summary: stripCitationTokens(layers.summary),
    outline: cleanReadingLevels(layers.outline), levelReview: cleanReadingLevelReview(layers.levelReview) };
}

export async function requestSynthesis(locationId: string, requestId: string, topicId: string): Promise<SynthesisRequestResult> {
  requireKnowledgeIds(requestId, topicId);
  const access = await requireOwnStudioCommandLocation(locationId);
  const decision = await resolveLocationAiRoute(locationId, "knowledge_synthesis", { actorId: access.userId });
  return studioDb.call("studio_enqueue_routed_text_run", {
    p_location_id: access.locationId, p_actor_app: access.app, p_clerk_user_id: access.userId,
    p_workflow: "knowledge_synthesis", p_command: { requestId, topicId, route: routeForSynthesis(decision) },
  });
}

/** Editing pins all three layers. Null releases the pin and queues no generation itself. */
export async function editTopicBrief(locationId: string, requestId: string, topicId: string,
  layers: Pick<TopicLayers, "headline" | "summary" | "brief"> | null): Promise<{ topicId: string; pinned: boolean }> {
  requireKnowledgeIds(requestId, topicId);
  const access = await requireOwnStudioCommandLocation(locationId);
  return studioDb.call("studio_edit_knowledge_brief", {
    p_location: access.locationId, p_app: access.app, p_user: access.userId,
    p_request: requestId, p_topic: topicId, p_layers: layers,
  });
}

/** Called only by the authenticated schedule cron. SQL claims each Location's eligible leaves atomically. */
export async function dispatchKnowledgeSynthesis(db: StudioDb) {
  // PostgreSQL exposes the single-column set as scalars through StudioDb.call.
  const locations = await db.rows<{ location_id: string }>(Prisma.sql`
    SELECT location_id FROM studio.studio_knowledge_synthesis_locations(25)`);
  const result = { queued: 0, unconfirmed: 0 };
  const deadline = Date.now() + 35_000;
  for (const { location_id } of locations) {
    if (Date.now() >= deadline) break;
    try {
      const topics = await db.call<{ topic_id: string; app: "estio" | "substo" | null; actor: string | null }[]>(
        "studio_offer_due_knowledge_synthesis", { p_location: location_id });
      const routes = new Map<string | null, Promise<AiRouteDecision>>();
      const authority = new Map<string, Promise<boolean>>();
      for (const topic of topics) {
        if (Date.now() >= deadline) break;
        try {
          let actorId = topic.actor;
          if (actorId && topic.app === "estio") {
            if (!authority.has(actorId)) authority.set(actorId, authorizeEstioSchedule(db, location_id, actorId));
            if (!await authority.get(actorId)) actorId = null;
          }
          if (!routes.has(actorId)) routes.set(actorId, resolveLocationAiRoute(location_id, "knowledge_synthesis",
            actorId ? { background: true, actorId, authorizedBackgroundMac: true } : { background: true }));
          const decision = await routes.get(actorId)!;
          const outcome = await db.call<SynthesisRequestResult | null>("studio_claim_topic_knowledge_synthesis", {
            p_location: location_id, p_topic: topic.topic_id, p_app: actorId ? topic.app : null,
            p_actor: actorId, p_route: routeForSynthesis(decision),
          });
          if (outcome?.outcome === "queued") result.queued++;
        } catch {
          result.unconfirmed++;
        }
      }
    } catch {
      result.unconfirmed++;
    }
  }
  return result;
}
