import "server-only";
import { Prisma } from "@prisma/client";
import { getStudioAccess } from "./access";
import { StudioCommandError } from "./command-error";
import { StudioDbError } from "./db";
import type { KnowledgeWatch } from "./knowledge-base";
import { isKnowledgeId } from "./knowledge-policy";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { studioDb } from "./studio-db";
import { readWatchConfiguration, type WatchConfiguration } from "./knowledge-watches-policy";

interface WatchRequest { subjectId: string; requestId: string }
interface ExistingWatchRequest extends WatchRequest { watchId: string }

async function watchCommand(locationId: string, request: WatchRequest & { watchId?: string }, action: string, values = {}) {
  if (!isKnowledgeId(request.subjectId) || !isKnowledgeId(request.requestId) ||
      (request.watchId !== undefined && !isKnowledgeId(request.watchId))) {
    throw new StudioCommandError("Invalid source request.");
  }
  const access = await requireOwnStudioCommandLocation(locationId);
  try {
    return await studioDb.call<{ id: string }>("studio_knowledge_watch_command", {
      p_location: access.locationId, p_app: access.app, p_user: access.userId,
      p_request: request.requestId, p_action: action,
      p_input: { subjectId: request.subjectId, id: request.watchId, ...values },
    });
  } catch (error) {
    const code = error instanceof StudioDbError ? error.code : "";
    if (code === "42501") throw new StudioCommandError("A Location owner or admin is required.", 403);
    if (code === "P0002") throw new StudioCommandError("This source or subject is unavailable.", 404);
    if (code === "KW001") throw new StudioCommandError("Approve this channel in the current Location before adding it.", 400);
    if (code === "KW006") throw new StudioCommandError("Choose a checkout allowlisted on your paired Mac.");
    if (code === "KW002") throw new StudioCommandError("Enable this source before checking it.", 409);
    if (code === "23505") throw new StudioCommandError("This request was already used. Reload Sources and try again.", 409);
    if (code === "22023") throw new StudioCommandError("This source configuration is invalid or the Location has reached its source limit.");
    throw error;
  }
}

function validated(input: WatchConfiguration) {
  try { return readWatchConfiguration(input); }
  catch (error) { throw new StudioCommandError(error instanceof Error ? error.message : "Check the source fields."); }
}

export function createKnowledgeWatch(locationId: string, input: WatchRequest & WatchConfiguration) {
  return watchCommand(locationId, input, "create", validated(input));
}

export function updateKnowledgeWatch(locationId: string, input: ExistingWatchRequest & (WatchConfiguration | { trustAutoApply: boolean })) {
  if ("sourceType" in input) return watchCommand(locationId, input, "update", validated(input));
  return watchCommand(locationId, input, "approval", { trustAutoApply: input.trustAutoApply });
}

export function setKnowledgeWatchEnabled(locationId: string, input: ExistingWatchRequest & { enabled: boolean }) {
  return watchCommand(locationId, input, "enable", { enabled: input.enabled });
}

export function deleteKnowledgeWatch(locationId: string, input: ExistingWatchRequest) {
  return watchCommand(locationId, input, "delete");
}

export function runKnowledgeWatchNow(locationId: string, input: ExistingWatchRequest) {
  return watchCommand(locationId, input, "run");
}

export async function listKnowledgeWatches(locationId: string, subjectId: string): Promise<KnowledgeWatch[] | null> {
  const access = await getStudioAccess(locationId);
  if (!access || !isKnowledgeId(subjectId)) return null;
  return studioDb.rows(Prisma.sql`SELECT id,subject_id,source_type,target-'_watch' AS target,authority,cadence_hours,
      trust_auto_apply,enabled,last_checked_at,last_fingerprint,next_run_at,last_error
    FROM studio.studio_knowledge_watches
    WHERE location_id=${access.locationId} AND subject_id=${subjectId}::uuid ORDER BY enabled DESC,source_type,id`);
}

export async function listConversationCheckouts(locationId: string): Promise<Array<{ path: string; t3: boolean }>> {
  const access = await getStudioAccess(locationId);
  if (!access) return [];
  return studioDb.rows(Prisma.sql`
    SELECT checkout.path, bool_or(coalesce(d.report->>'knowledgeT3Conversations'='immutable_snapshot',false)) AS t3
    FROM studio.studio_devices d CROSS JOIN LATERAL
      jsonb_array_elements_text(coalesce(d.report->'knowledgeConversationCheckouts','[]'::jsonb)) checkout(path)
    WHERE d.location_id=${access.locationId} AND d.app=${access.app} AND d.created_by=${access.userId}
      AND d.revoked_at IS NULL AND d.report->>'knowledgeConversationsVersion'='1'
    GROUP BY checkout.path ORDER BY checkout.path LIMIT 40`);
}
