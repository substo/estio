import "server-only";
import { Prisma } from "@prisma/client";
import { getStudioAccess } from "./access";
import { StudioCommandError } from "./command-error";
import { StudioDbError, type StudioDb } from "./db";
import { type SourceSuggestion, pastedDiscoverySources } from "./knowledge-discovery-policy";
import { isKnowledgeId } from "./knowledge-policy";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { authorizeEstioSchedule, currentEstioScheduleAuthority } from "./schedule-authority";
import { studioDb } from "./studio-db";

type DiscoveryOutcome = { outcome: "queued" | "already_queued"; jobId: string } | { outcome: "route_unavailable" | "not_due" };
export type DiscoveryAction = "auto" | "ask" | "dismiss" | "reference";

export async function getKnowledgeDiscovery(locationId: string, subjectId: string) {
  const access = await getStudioAccess(locationId);
  if (!access || !isKnowledgeId(subjectId)) return null;
  const [suggestions, job, lastRun] = await Promise.all([
    studioDb.rows<SourceSuggestion & { status: "new" | "saved_reference" }>(Prisma.sql`
      SELECT id,platform,url,handle,title,why_relevant,sample_evidence,activity_hint,authority,watchable,status
      FROM studio.studio_knowledge_source_suggestions WHERE location_id=${access.locationId} AND subject_id=${subjectId}::uuid
      AND status IN ('new','saved_reference') ORDER BY created_at DESC,id LIMIT 200`),
    studioDb.one<{ id: string; status: string }>(Prisma.sql`
      SELECT id,CASE WHEN status='queued' AND created_at<clock_timestamp()-interval '1 day' THEN 'cancelled' ELSE status END AS status
      FROM studio.studio_jobs WHERE location_id=${access.locationId} AND kind='studio.knowledge_discover'
      AND payload->>'subjectId'=${subjectId} ORDER BY created_at DESC LIMIT 1`),
    studioDb.one<{ finishedAt: string; status: "succeeded" | "failed" }>(Prisma.sql`
      SELECT finished_at AS "finishedAt",status FROM studio.studio_jobs WHERE location_id=${access.locationId}
      AND kind='studio.knowledge_discover' AND payload->>'subjectId'=${subjectId}
      AND status IN ('succeeded','failed') AND finished_at IS NOT NULL AND attempts>0
      ORDER BY finished_at DESC LIMIT 1`),
  ]);
  return { suggestions: suggestions.filter(s => s.status === "new"), references: suggestions.filter(s => s.status === "saved_reference"), job, lastRun };
}

async function discoveryCommand<T>(fn: string, locationId: string, subjectId: string, requestId: string, args = {}) {
  if (!isKnowledgeId(subjectId) || !isKnowledgeId(requestId)) throw new StudioCommandError("Invalid Discovery request.");
  const access = await requireOwnStudioCommandLocation(locationId);
  try {
    return await studioDb.call<T>(fn, { p_location: access.locationId, p_app: access.app, p_user: access.userId,
      p_subject: subjectId, p_request: requestId, ...args });
  } catch (error) {
    if (!(error instanceof StudioDbError)) throw error;
    if (error.code === "42501") throw new StudioCommandError("A Location owner or admin is required.", 403);
    if (error.code === "P0002") throw new StudioCommandError("This subject or source is unavailable.", 404);
    if (error.code === "40001" || error.code === "23505") throw new StudioCommandError("This source changed. Reload before trying again.", 409);
    if (error.code === "22023") throw new StudioCommandError("Check the source details and the Location’s watch limit.");
    throw error;
  }
}

export function requestKnowledgeDiscovery(locationId: string, subjectId: string, requestId: string) {
  return discoveryCommand<DiscoveryOutcome>("studio_request_knowledge_discovery", locationId, subjectId, requestId);
}

export function decideKnowledgeSuggestion(locationId: string, subjectId: string, requestId: string, suggestionId: string, action: DiscoveryAction) {
  if (!isKnowledgeId(suggestionId) || !["auto", "ask", "dismiss", "reference"].includes(action)) throw new StudioCommandError("Invalid source decision.");
  return discoveryCommand("studio_knowledge_suggestion_command", locationId, subjectId, requestId, { p_action: action, p_input: { id: suggestionId } });
}

export function setWeeklyKnowledgeDiscovery(locationId: string, subjectId: string, requestId: string, enabled: boolean) {
  if (typeof enabled !== "boolean") throw new StudioCommandError("Choose whether to run weekly Discovery.");
  return discoveryCommand("studio_knowledge_suggestion_command", locationId, subjectId, requestId, { p_action: "weekly", p_input: { enabled } });
}

export async function recordPastedKnowledgeSources(locationId: string, subjectId: string, requestId: string, message: string) {
  const sources = pastedDiscoverySources(message);
  if (!sources.length) return;
  await discoveryCommand("studio_knowledge_suggestion_command", locationId, subjectId, requestId, { p_action: "paste", p_input: { sources } });
}

export async function dispatchKnowledgeDiscovery(db: StudioDb) {
  const due = await db.call<Array<{ location_id: string; subject_id: string; app: "estio" | "substo"; actor: string }>>("studio_due_knowledge_discovery", { p_limit: 25 });
  const result = { queued: 0, unconfirmed: 0 };
  const deadline = Date.now() + 25_000;
  const authority = new Map<string, Promise<boolean>>();
  for (const { location_id, subject_id, app, actor } of due) {
    if (Date.now() >= deadline) break;
    try {
      if (app === "estio") {
        const key = JSON.stringify([location_id, actor]);
        if (!authority.has(key)) authority.set(key, authorizeEstioSchedule(db, location_id, actor,
          (user, location) => currentEstioScheduleAuthority(user, location, "ADMIN")));
        if (!await authority.get(key)) continue;
      }
      const outcome = await db.call<DiscoveryOutcome>("studio_request_knowledge_discovery", {
        p_location: location_id, p_subject: subject_id, p_app: app, p_user: actor, p_request: null,
      });
      if (outcome.outcome === "queued") result.queued++;
    } catch { result.unconfirmed++; }
  }
  return result;
}

export function applyKnowledgeSetup(locationId: string, subjectId: string, requestId: string, turnId: string, undo: boolean) {
  if (!isKnowledgeId(turnId) || typeof undo !== "boolean") throw new StudioCommandError("Invalid setup proposal.");
  return discoveryCommand<{ turnId: string | null }>("studio_apply_knowledge_setup", locationId, subjectId, requestId,
    { p_turn: turnId, p_index: 0, p_undo: undo });
}
