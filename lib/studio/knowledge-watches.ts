import "server-only";
import { Prisma } from "@prisma/client";
import { getStudioAccess } from "./access";
import { StudioCommandError } from "./command-error";
import { StudioDbError } from "./db";
import type { KnowledgeWatch } from "./knowledge-base";
import { isKnowledgeId } from "./knowledge-policy";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { studioDb } from "./studio-db";
import { auth } from "@clerk/nextjs/server";
import { canManageStudioAi } from "./ai-settings-policy";
import { deviceOnline, readDeviceConfig, safeDeviceCapabilities, defaultDeviceConfig, type StudioDeviceConfig } from "./devices-policy";
import { executeStudioDeviceManagement } from "./devices";
import { checkoutAvailability, nextCheckoutAllowlist, withCheckoutAllowlist, type CheckoutAvailability, type ProjectCandidateView } from "./knowledge-checkouts-policy";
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
    if (code === "KW007") throw new StudioCommandError("A check is already running. Try again in a minute.", 409);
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

/** Process one small batch (the newest conversation, about 20 turns). The backfill cursor and schedule are untouched. */
export function quickTestKnowledgeWatch(locationId: string, input: ExistingWatchRequest) {
  return watchCommand(locationId, input, "quick_test");
}

export function runKnowledgeWatchNow(locationId: string, input: ExistingWatchRequest) {
  return watchCommand(locationId, input, "run");
}

export async function listKnowledgeWatches(locationId: string, subjectId: string): Promise<KnowledgeWatch[] | null> {
  const access = await getStudioAccess(locationId);
  if (!access || !isKnowledgeId(subjectId)) return null;
  return studioDb.rows(Prisma.sql`SELECT id,subject_id,source_type,target-'_watch' AS target,authority,cadence_hours,
      trust_auto_apply,enabled,last_checked_at,last_fingerprint,next_run_at,last_error,
      CASE WHEN source_type='agent_conversations' THEN target#>'{_watch,frontier,1}' END AS progress,
      coalesce(target#>>'{_watch,quickTest}'='true',false) AS quick_test_pending
    FROM studio.studio_knowledge_watches
    WHERE location_id=${access.locationId} AND subject_id=${subjectId}::uuid ORDER BY enabled DESC,source_type,id`);
}

export async function listConversationCheckouts(locationId: string): Promise<Array<{ path: string; t3: boolean }>> {
  const access = await getStudioAccess(locationId);
  if (!access) return [];
  return studioDb.rows(Prisma.sql`
    SELECT checkout.path, bool_or(coalesce(d.report->>'knowledgeT3Conversations' IN ('readable','immutable_snapshot'),false)) AS t3
    FROM studio.studio_devices d CROSS JOIN LATERAL
      jsonb_array_elements_text(coalesce(d.report->'knowledgeConversationCheckouts','[]'::jsonb)) checkout(path)
    WHERE d.location_id=${access.locationId} AND d.app=${access.app} AND d.created_by=${access.userId}
      AND d.revoked_at IS NULL AND d.report->>'knowledgeConversationsVersion'='1'
    GROUP BY checkout.path ORDER BY checkout.path LIMIT 40`);
}

export interface KnowledgeCheckoutState {
  availability: CheckoutAvailability;
  mac: { id: string; name: string } | null;
  checkouts: Array<{ path: string; t3: boolean }>;
  candidates: ProjectCandidateView[];
  canManage: boolean;
}
interface OwnDevice { id: string; name: string; seen_at: string | null; report: Record<string, unknown>; desired_config: unknown; config_version: number }

async function ownDevice(locationId: string, access: { app: string; userId: string }): Promise<OwnDevice | null> {
  return studioDb.one<OwnDevice>(Prisma.sql`
    SELECT id,name,seen_at,report,desired_config,config_version FROM studio.studio_devices
    WHERE location_id=${locationId} AND app=${access.app} AND created_by=${access.userId} AND revoked_at IS NULL
    ORDER BY seen_at DESC NULLS LAST LIMIT 1`);
}

/** The signed-in Account's own paired Mac: allowed checkouts, discovered candidates and why changing them may be unavailable. */
export async function getKnowledgeCheckoutState(locationId: string): Promise<KnowledgeCheckoutState> {
  const access = await getStudioAccess(locationId);
  const empty = { mac: null, checkouts: [], candidates: [], canManage: false };
  if (!access) return { availability: "no_mac", ...empty };
  const device = await ownDevice(access.locationId, access);
  if (!device) return { availability: "no_mac", ...empty };
  const caps = safeDeviceCapabilities(device.report);
  const online = deviceOnline(device.seen_at, device.report);
  const reported = Array.isArray(caps.knowledgeConversationCheckouts) ? caps.knowledgeConversationCheckouts as string[] : [];
  const allowed = new Set(reported);
  const t3 = caps.knowledgeT3Conversations === "readable" || caps.knowledgeT3Conversations === "immutable_snapshot";
  const candidates = (Array.isArray(caps.knowledgeProjectCandidates) ? caps.knowledgeProjectCandidates as ProjectCandidateView[] : []).filter(item => !allowed.has(item.path));
  return {
    availability: checkoutAvailability({ online, manageVersion: caps.knowledgeRepositoryManageVersion === 1 }),
    mac: { id: device.id, name: device.name }, checkouts: reported.map(path => ({ path, t3 })), candidates,
    canManage: canManageStudioAi(access) && !(await auth()).actor,
  };
}

/** Allow or remove one checkout on the signed-in Account's own paired Mac through its saved setup. The Mac writes repositories.json. */
export async function changeKnowledgeCheckout(locationId: string, change: { allow: string } | { remove: string }) {
  const access = await requireOwnStudioCommandLocation(locationId);
  if (!canManageStudioAi(access) || (await auth()).actor) throw new StudioCommandError("A Location owner or admin is required.", 403);
  const device = await ownDevice(access.locationId, access);
  if (!device) throw new StudioCommandError("Pair your Mac first in Settings → Computer.", 409);
  const caps = safeDeviceCapabilities(device.report);
  if (!deviceOnline(device.seen_at, device.report)) throw new StudioCommandError("Your Mac is offline. Open the Studio companion on it, then try again.", 409);
  if (caps.knowledgeRepositoryManageVersion !== 1) throw new StudioCommandError("Update the Studio companion on your Mac to choose projects here.", 409);
  const stored = device.config_version > 0 ? readDeviceConfig(device.desired_config) : defaultDeviceConfig;
  const next = nextCheckoutAllowlist({
    config: stored.knowledgeRepositories,
    reported: Array.isArray(caps.knowledgeConversationCheckouts) ? caps.knowledgeConversationCheckouts as string[] : [],
    candidates: Array.isArray(caps.knowledgeProjectCandidates) ? (caps.knowledgeProjectCandidates as ProjectCandidateView[]).map(item => item.path) : [],
    change,
  });
  if (!next.ok) throw new StudioCommandError(next.error);
  const config: StudioDeviceConfig = withCheckoutAllowlist(stored, next.paths);
  if (new TextEncoder().encode(JSON.stringify(config)).length > 4000) throw new StudioCommandError("The allowed project list is too long. Remove one first.");
  try {
    await executeStudioDeviceManagement(access.locationId, { action: "save_config", deviceId: device.id, expectedVersion: device.config_version, config });
  } catch (error) {
    if (error instanceof StudioDbError && error.code === "40001") throw new StudioCommandError("Your Mac setup changed. Reload and try again.", 409);
    throw error;
  }
  return { paths: next.paths };
}
