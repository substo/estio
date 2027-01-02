import { DEVICE_ROUTES } from "@/lib/settings/device-routes";
import { macEnabled } from "./mac-reply-access";
import { claimMacReply, finishMacReply } from "./mac-reply-queue";
import { replySetupRollout } from "./reply-device";
import { readAutomationConfig } from "./automation-settings";
import { automationReportSchema, legacyAutomationConfig } from "./automation-policy";
import { executeTranscriptCorrection } from "./transcript-correction-device";
import { executeKnowledgeAgentTool, hasKnowledgeSecret } from "./knowledge-agent/device";
import { readDiscoveryResult } from "./knowledge-discovery-policy";
import { withCharacterSheetFiles, withCharacterSheetReferences } from "./character-sheets";
import { withStoryboardPreviews } from "./storyboard";
import { auth } from "@clerk/nextjs/server";
import { Prisma } from "@prisma/client";
import { studioDb } from "@/lib/studio/studio-db";
import "server-only";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { canManageStudioAi } from "./ai-settings-policy";
import { getStudioAccess } from "./access";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { StudioCommandError } from "./command-error";
import { StudioDbError } from "./db";
import { executeVideoFrameOperation } from "./video-transcription";
import { executeExportOperation, withAssemblyDownloads } from "./video-assembly-device";
import { withTakeFiles, withVoiceReferences } from "./voices/device";
import { withStoryboardAvatar } from "./avatar";
import { authorizeEstioSchedule, currentEstioScheduleAuthority } from "./schedule-authority";
import { trendsProcessingLocations } from "./trends/processing-policy";
import {
  defaultDeviceConfig, reportedSubscriptionModels, deviceOnline, deviceResearchReadiness, type DeviceResearchReadiness, formatPairingCode, isAllowedProviderLoginUrl, PAIRING_CODE_ALPHABET, safeDeviceCapabilities,
  type DeviceManagementCommand, type DeviceOperation, type DeviceProvider, type StudioDeviceConfig,
} from "./devices-policy";

export type StudioDeviceStatus = "online" | "busy" | "paused" | "offline" | "revoked";
export interface StudioDeviceCommandSummary {
  id: string; kind: "provider_login" | "provider_logout"; provider: DeviceProvider;
  status: "pending" | "running" | "waiting_for_user" | "succeeded" | "failed" | "cancelled";
  display: { verificationUrl?: string; userCode?: string }; error: string | null;
  created_at: string; updated_at: string; finished_at: string | null;
}
export interface StudioDeviceSummary {
  id: string; name: string; platform: string | null; created_at: string; revoked_at: string | null; last_seen_at: string | null;
  release: string | null; started_at: string | null; allowed_kinds: string[]; capabilities: Record<string, unknown>;
  online: boolean; busy: boolean; status: StudioDeviceStatus; processingEnabled: boolean; paused: boolean;
  /** `value` is the saved setup, or the defaults when nothing was saved yet (version 0). */
  config: { version: number; value: StudioDeviceConfig; appliedVersion: number; status: "none" | "pending" | "applied" | "error";
    report: { unsupported?: Record<string, string>; error?: string } };
  /** Latest command per provider (at most one each). */
  commands: StudioDeviceCommandSummary[];
  /** Whether onboarding research can run on this Mac now, and if not, why. */
  research: DeviceResearchReadiness;
}
type DeviceRow = Omit<StudioDeviceSummary, "last_seen_at" | "capabilities" | "online" | "busy" | "status" | "processingEnabled" | "paused" | "config" | "commands" | "research"> & {
  seen_at: string | null; report: Record<string, unknown>; processing_enabled: boolean; paused: boolean; desired_config: Record<string, unknown>;
  config_version: number; applied_config_version: number; config_status: StudioDeviceSummary["config"]["status"]; config_report: Record<string, unknown>;
  paired_by_viewer: boolean;
};
export const hashStudioDeviceToken = (token: string) => createHash("sha256").update(token).digest("hex");

function safeDisplay(value: unknown): StudioDeviceCommandSummary["display"] {
  const d = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    ...(isAllowedProviderLoginUrl(d.verificationUrl) ? { verificationUrl: d.verificationUrl } : {}),
    ...(typeof d.userCode === "string" && /^[A-Z0-9-]{4,16}$/.test(d.userCode) ? { userCode: d.userCode } : {}),
  };
}
function safeConfigReport(value: Record<string, unknown>): StudioDeviceSummary["config"]["report"] {
  const out: StudioDeviceSummary["config"]["report"] = {};
  if (value.unsupported && typeof value.unsupported === "object" && !Array.isArray(value.unsupported))
    out.unsupported = Object.fromEntries(Object.entries(value.unsupported).filter(([, reason]) => typeof reason === "string").slice(0, 50)) as Record<string, string>;
  if (typeof value.error === "string") out.error = value.error.slice(0, 300);
  return out;
}

export async function getStudioDevices(locationId: string) {
  const access = await getStudioAccess(locationId); if (!access) return null;
  const rows = await studioDb.rows<DeviceRow>(Prisma.sql`select id,name,platform,created_at,revoked_at,seen_at,release,started_at,allowed_kinds,report,processing_enabled,paused,desired_config,config_version,applied_config_version,config_status,config_report,
    created_by = ${access.userId} as paired_by_viewer from studio.studio_devices t where location_id = ${access.locationId} and app = ${access.app} and revoked_at is null order by seen_at desc nulls last, created_at desc, id limit 100`);
  const active = rows.map(row => row.id);
  const [running, commands] = active.length ? await Promise.all([
    studioDb.rows<{ device_id: string }>(Prisma.sql`select device_id from studio.studio_jobs t where location_id = ${access.locationId} and device_id = any(string_to_array(${active.join(",")}, ',')::uuid[]) and status = ${'running'} limit 100`),
    studioDb.rows<StudioDeviceCommandSummary & { device_id: string }>(Prisma.sql`select id,device_id,kind,provider,status,display,error,created_at,updated_at,finished_at from studio.studio_device_commands t where location_id = ${access.locationId} and device_id = any(string_to_array(${active.join(",")}, ',')::uuid[]) order by created_at desc limit 200`),
  ]) : [[], []];
  const busy = new Set(running.map(job => job.device_id));
  const now = Date.now();
  return { canManage: canManageStudioAi(access) && !(await auth()).actor, ownedDeviceIds: rows.filter(row => row.paired_by_viewer).map(row => row.id), devices: rows.map((row): StudioDeviceSummary => {
    const online = !row.revoked_at && deviceOnline(row.seen_at, row.report, now);
    const status: StudioDeviceStatus = row.revoked_at ? "revoked" : row.paused ? "paused" : !online ? "offline" : busy.has(row.id) ? "busy" : "online";
    const latest: StudioDeviceCommandSummary[] = [];
    for (const { device_id, ...command } of commands) if (device_id === row.id && !latest.some(c => c.provider === command.provider))
      latest.push({ ...command, display: safeDisplay(command.display) });
    const capabilities = safeDeviceCapabilities(row.report);
    const research = deviceResearchReadiness({ revoked: Boolean(row.revoked_at), paused: row.paused, processingEnabled: row.processing_enabled,
      allowedKinds: row.allowed_kinds, seenAt: row.seen_at, capabilities }, now);
    delete capabilities.knowledgeConversationCheckouts;
    delete capabilities.knowledgeProjectCandidates;
    delete capabilities.capacity;
    delete capabilities.usage;
    delete capabilities.claudeUsage;
    delete capabilities.nativeRetryAt;
    return {
      id: row.id, name: row.name, platform: row.platform ?? (typeof capabilities.platform === "string" ? capabilities.platform : null),
      created_at: row.created_at, revoked_at: row.revoked_at, last_seen_at: row.seen_at, release: row.release, started_at: row.started_at,
      allowed_kinds: row.allowed_kinds, capabilities, online, busy: busy.has(row.id), status, processingEnabled: row.processing_enabled, paused: row.paused,
      config: { version: row.config_version, value: row.config_version > 0 ? row.desired_config as unknown as StudioDeviceConfig : defaultDeviceConfig,
        appliedVersion: row.applied_config_version, status: row.config_status, report: safeConfigReport(row.config_report) },
      commands: latest,
      research,
    };
  }) };
}

const PAIRING_ACTIONS = { approve_pairing: "approve", deny_pairing: "deny", lookup_pairing: "lookup" } as const;
/** Manager of the active Business (Substo owner/admin or Estio location ADMIN), acting as themselves. */
export async function executeStudioDeviceManagement(locationId: string, command: DeviceManagementCommand) {
  const access = await requireOwnStudioCommandLocation(locationId);
  if (!canManageStudioAi(access)) throw new StudioCommandError("A Business admin is required.", 403);
  const actor = { p_location_id: access.locationId, p_actor_app: access.app, p_clerk_user_id: access.userId };
  if (command.action === "approve_pairing" || command.action === "deny_pairing" || command.action === "lookup_pairing") {
    const result = await studioDb.call<Record<string, unknown>>("studio_device_pairing_action", {
      ...actor, p_action: PAIRING_ACTIONS[command.action], p_user_code: command.userCode, p_request_id: "requestId" in command ? command.requestId : null });
    return command.action === "deny_pairing" ? { status: "denied" } : result;
  }
  if (command.action === "save_config" && command.config.textModel) {
    const { textProvider, textModel } = command.config;
    const device = await studioDb.one<{ saved_provider: string | null; saved_model: string | null; provider_report: unknown }>(Prisma.sql`
      select desired_config->>'textProvider' as saved_provider, desired_config->>'textModel' as saved_model,
        report->${textProvider}::text as provider_report
      from studio.studio_devices
      where id=${command.deviceId}::uuid and location_id=${access.locationId} and app=${access.app} and revoked_at is null`);
    // Preserve an existing preference during unrelated edits. Dispatch still checks the current report.
    const unchanged = device && device.saved_provider === textProvider && device.saved_model === textModel;
    if (!unchanged && (!device || !textProvider || !reportedSubscriptionModels(textProvider, device.provider_report).includes(textModel))) {
      throw new StudioCommandError("This Mac no longer reports that model. Choose Provider default or another available model.", 409);
    }
  }
  const c = command as Partial<Record<string, unknown>> & DeviceManagementCommand;
  const value = command.action === "set_processing" ? command.enabled : command.action === "set_paused" ? command.paused
    : command.action === "save_config" ? command.config : null;
  return studioDb.call<Record<string, unknown>>("studio_manage_device", {
    ...actor, p_action: command.action, p_request_id: c.requestId ?? null, p_device_id: c.deviceId ?? null,
    p_provider: c.provider ?? null, p_model: c.model ?? null, p_value: value,
    p_expected_version: command.action === "save_config" ? command.expectedVersion : null, p_command_id: c.commandId ?? null });
}

/** Estio Business ADMIN lives in Estio's database, so it is re-checked here on every device request. */
const currentEstioAdmin = (userId: string, locationId: string) => currentEstioScheduleAuthority(userId, locationId, "ADMIN");
export async function executeStudioDeviceCommand(token: string, brand: "estio" | "substo", operation: DeviceOperation, body: Record<string, unknown>,
  authorizeEstio = (locationId: string, userId: string) => authorizeEstioSchedule(studioDb, locationId, userId, currentEstioAdmin)) {
  const tokenHash = hashStudioDeviceToken(token);
  const processingOperation = ["claim", "claim_scheduled", "extend", "complete", "fail"].includes(operation);
  const processingLocations = processingOperation ? trendsProcessingLocations() : null;
  const identity = brand === "estio" || processingLocations?.size
    ? await studioDb.call<{ locationId: string; approvedBy: string } | null>("studio_device_identity", { p_token_hash: tokenHash, p_app: brand })
    : null;
  let estioAuthorizedBy: string | null = null;
  if (brand === "estio") {
    if (!identity || !await authorizeEstio(identity.locationId, identity.approvedBy)) throw new StudioCommandError("Access denied.", 403);
    estioAuthorizedBy = identity.approvedBy;
  }
  if (identity && processingLocations?.has(identity.locationId)) {
    body = { ...body, trendsProcessingAllowed: true };
  }
  if (operation === "complete" && body.result && typeof body.result === "object" && "discoverySources" in body.result) {
    const { discoverySources, ...attribution } = body.result;
    try { body = { ...body, result: { ...readDiscoveryResult({ sources: discoverySources }), ...attribution } }; }
    catch { throw new StudioCommandError("Invalid Knowledge Discovery result."); }
  }
  if (operation === "knowledge_embedding_claim") return studioDb.call<unknown>("studio_poll_knowledge_embeddings", {
    p_token_hash: tokenHash, p_app: brand, p_estio_authorized_by: estioAuthorizedBy,
  });
  if (operation === "knowledge_embedding_return") return studioDb.call<boolean>("studio_return_knowledge_embeddings", {
    p_token_hash: tokenHash, p_app: brand, p_estio_authorized_by: estioAuthorizedBy, p_body: body,
  });
  if (operation === "complete" && body.result && typeof body.result === "object" && "pasteCheckpoint" in body.result) {
    const { pasteCheckpoint, ...result } = body.result;
    if (hasKnowledgeSecret(pasteCheckpoint)) throw new StudioCommandError("Remove credentials and personal contact details.");
    if (pasteCheckpoint && typeof pasteCheckpoint === "object" && "supersededProposalIds" in pasteCheckpoint
      && Array.isArray(pasteCheckpoint.supersededProposalIds) && !pasteCheckpoint.supersededProposalIds.length) {
      const { supersededProposalIds: _empty, ...checkpoint } = pasteCheckpoint;
      body = { ...body, result: { ...result, pasteCheckpoint: checkpoint } };
    }
  }
  if (operation === "complete" && body.result && typeof body.result === "object"
    && "maintenance" in body.result && hasKnowledgeSecret(body.result.maintenance)) {
    throw new StudioCommandError("Remove credentials and personal contact details.");
  }
  if (operation === "knowledge_agent_tool") return executeKnowledgeAgentTool(studioDb, tokenHash, brand, estioAuthorizedBy, body);
  if (body.replyDraftVersion === 1 && operation !== "claim_scheduled") {
    return finishMacReply(tokenHash,brand,operation,body);
  }
  async function withDraft(scheduled: { jobs:unknown; maintenanceAllowed:boolean }) {
    if (body.replyDraftVersion === 1 && macEnabled(brand) && body.resourceMode === "normal" &&
        body.textReady === true && scheduled.maintenanceAllowed && Array.isArray(scheduled.jobs) && !scheduled.jobs.length) {
      const job = await claimMacReply(tokenHash,brand,String(body.workerId),Number(body.leaseSeconds));
      if (job) return { jobs:[job], maintenanceAllowed:false };
    }
    return { ...scheduled, jobs:await prepareDeviceJobs(scheduled.jobs) };
  }
  if (body.replySetupVersion === 1) {
    const enabled = replySetupRollout(brand);
    if (operation !== "claim_scheduled" || (enabled.operations.length && enabled.adapters.length)) {
      const result = await studioDb.call<unknown>("studio_reply_device_command", {
        p_token_hash: tokenHash, p_app: brand, p_operation: operation, p_body: body,
        p_estio_authorized_by: estioAuthorizedBy, p_enabled: enabled,
      });
      if (operation !== "claim_scheduled") return result;
      const scheduled = result as { jobs: unknown; maintenanceAllowed: boolean };
      return withDraft(scheduled);
    }
  }
  // The Knowledge agent fences its own run and delegates other operations to the existing device chain.
  if (operation === "claim_scheduled") {
    const result = await studioDb.call<{ jobs: unknown; maintenanceAllowed: boolean }>("studio_claim_scheduled_device", {
      p_token_hash: tokenHash, p_app: brand, p_body: body, p_estio_authorized_by: estioAuthorizedBy, p_observed: null,
    });
    return withDraft(result);
  }
  const call = (observed?: unknown) => studioDb.call<unknown>("studio_priority_device_command", { p_token_hash: tokenHash, p_app: brand, p_operation: operation, p_body: body, p_estio_authorized_by: estioAuthorizedBy, p_observed: observed });
  if (operation === "video_correction_plan" || operation === "video_correction_check") {
    return executeTranscriptCorrection(studioDb, tokenHash, brand, estioAuthorizedBy, operation, body);
  }
  if (operation === "video_meta") return studioDb.call<unknown>("studio_video_save_meta", { p_token_hash: tokenHash, p_app: brand, p_body: body, p_estio_authorized_by: estioAuthorizedBy });
  if (operation === "storyboard_progress") return studioDb.call<unknown>("studio_report_storyboard_progress", { p_token_hash: tokenHash, p_app: brand, p_body: body, p_estio_authorized_by: estioAuthorizedBy });
  if (operation === "video_progress") return studioDb.call<unknown>("studio_video_report_progress", { p_token_hash: tokenHash, p_app: brand, p_body: body, p_estio_authorized_by: estioAuthorizedBy });
  if (operation === "heartbeat") {
    const { erasureCache, ...report } = body;
    body = report;
    const state = await call();
    if (!state || typeof state !== "object") return state;
    const automation = automationReportSchema.safeParse((body.report as Record<string, unknown> | undefined)?.automation);
    const device = automation.success
      ? identity ?? await studioDb.call<{ locationId: string } | null>("studio_device_identity", { p_token_hash: tokenHash, p_app: brand })
      : null;
    const [erasure, policy] = await Promise.all([
      Array.isArray(erasureCache) ? studioDb.call<unknown>("studio_knowledge_erasure_cache_heartbeat", {
        p_token_hash: tokenHash, p_app: brand, p_estio_authorized_by: estioAuthorizedBy, p_ack: erasureCache,
      }) : undefined,
      device ? readAutomationConfig(device.locationId) : undefined,
    ]);
    const sto = (body.report as { stoRelay?: number })?.stoRelay === 1
      ? await Promise.all([import("../device-tunnel/sto-policy"), import("../db")])
          .then(([{ computerHeartbeat }, { default: db }]) => computerHeartbeat(db, tokenHash, brand))
          .catch(() => undefined)
      : undefined;
    return { ...state, ...(sto && { sto }), ...(erasure !== undefined && { erasureCache: erasure }), ...(policy && { automation: automation.data?.protocol === 1 ? legacyAutomationConfig(policy) : policy }) };
  }
  if (operation === "video_frames_reserve" || operation === "video_frames_verify") return executeVideoFrameOperation(operation, call);
  if (operation === "video_export_reserve" || operation === "video_export_verify") return executeExportOperation(operation, call);
  return operation === "claim" ? prepareDeviceJobs(await call()) : call();
}

const prepareDeviceJobs = async (jobs: unknown) => withCharacterSheetFiles(await withCharacterSheetReferences(await withStoryboardAvatar(await withStoryboardPreviews(await withVoiceReferences(await withTakeFiles(await withAssemblyDownloads(jobs)))))));

export const PAIRING_POLL_SECONDS = 5;
export function generatePairingCode() { return Array.from({ length: 8 }, () => PAIRING_CODE_ALPHABET[randomInt(PAIRING_CODE_ALPHABET.length)]).join(""); }
/** Unauthenticated device request. Only hashes of the device code are stored. */
export async function startStudioDevicePairing(brand: "estio" | "substo", origin: string, input: { name: string; platform: string }) {
  const deviceCode = randomBytes(32).toString("base64url");
  for (let attempt = 0; ; attempt++) {
    const userCode = generatePairingCode();
    try {
      const result = await studioDb.call<{ pairingId: string; userCode: string; expiresAt: string }>("studio_device_pair_start", {
        p_app: brand, p_name: input.name, p_platform: input.platform, p_device_code_hash: hashStudioDeviceToken(deviceCode), p_user_code: userCode });
      const display = formatPairingCode(result.userCode);
      return { pairingId: result.pairingId, deviceCode, userCode: display, verificationUrl: `${origin}${DEVICE_ROUTES.computer}?code=${display}`,
        expiresAt: result.expiresAt, intervalSeconds: PAIRING_POLL_SECONDS };
    } catch (error) {
      // A user-code collision with another open pairing: draw again.
      if (!(error instanceof StudioDbError && error.code === "23505") || attempt >= 4) throw error;
    }
  }
}
/**
 * The device token is generated per poll but only stored (as a hash) by the first poll after approval,
 * in one transaction. If that response is lost the token is unrecoverable: pair again (the stale device can be revoked).
 */
export async function pollStudioDevicePairing(brand: "estio" | "substo", input: { pairingId: string; deviceCode: string }) {
  const token = `studio_device_${randomBytes(32).toString("base64url")}`;
  const result = await studioDb.call<{ status: "pending" | "approved" | "denied" | "expired" | "consumed"; deviceId?: string; businessName?: string }>("studio_device_pair_poll", { p_app: brand, p_pairing_id: input.pairingId, p_device_code_hash: hashStudioDeviceToken(input.deviceCode), p_token_hash: hashStudioDeviceToken(token) });
  return result.status === "approved" ? { status: "approved" as const, token, deviceId: result.deviceId, businessName: result.businessName } : { status: result.status };
}
