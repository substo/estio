import { automationConfigSchema } from "../automation-policy";
import { readKnowledgeFailureUsage } from "../knowledge-failure-usage";
import { knowledgeMaintenanceVersion } from "../knowledge-maintenance-policy";
import { knowledgeLibrarySectionsVersion, knowledgeProjectAccessVersion, knowledgeProjectOverviewVersion, knowledgeProjectTopicVersion, knowledgeProjectContinuationVersion, knowledgeProjectOllamaVersion } from "../knowledge-agent/tools";
import { z } from "zod";
import { erasureCacheHeartbeat, type ErasureCacheWork } from "../knowledge-erasure-device-policy";
import { StudioJobError } from "../worker/handlers";
import { StudioCompletionPending, type StudioQueue } from "../worker/queue";
import { createKnowledgeCompletionStore, type KnowledgeCompletion } from "./knowledge-completions";
import { appOrigin, deviceTokenPattern, type DeviceCredentials } from "./config";

const job = z.object({ id: z.string().uuid(), location_id: z.string().min(1).max(255), kind: z.enum(["studio.reply_draft", "studio.reply_setup", "studio.diagnostic", "studio.library_summary", "studio.onboarding_research", "studio.text_run", "studio.video_transcribe", "studio.youtube_search", "studio.video_assemble", "studio.video_edit", "studio.open_editor", "studio.voice_preview", "studio.character_sheet", "studio.source_details", "studio.knowledge_repository", "studio.knowledge_discover", "studio.knowledge_triage", "studio.knowledge_feature_card", "studio.knowledge_agent"]),
  payload: z.record(z.unknown()), lease_token: z.string().uuid(), lease_expires_at: z.string().datetime({ offset: true }),
  idempotency_key: z.string().nullish(), device_id: z.string().uuid().nullish(), created_by_clerk_user_id: z.string().nullish(),
  attempts: z.number().int().nonnegative(), max_attempts: z.number().int().positive(),
  /** The server-supplied Location AI order (validated where it is used, lib/studio/companion/route.ts). */
  route: z.unknown().optional() });
export const providerCommand = z.object({ id: z.string().uuid(), kind: z.enum(["provider_login", "provider_logout"]), provider: z.enum(["codex", "claude"]) });
export type ProviderCommand = z.infer<typeof providerCommand>;
export const heartbeatState = z.object({
  sto: z.object({ endpoint: z.string().max(512), token: z.string().max(4096), policy: z.string().uuid() }).optional(),
  processingEnabled: z.boolean(), paused: z.boolean(),
  config: z.object({ version: z.number().int().nonnegative(), value: z.unknown() }), commands: z.array(providerCommand).max(20), erasureCache: erasureCacheHeartbeat.optional(), automation: automationConfigSchema.optional() });
export type HeartbeatState = z.infer<typeof heartbeatState>;
export interface ConfigAck { version: number; status: "applied" | "error"; unsupported?: Record<string, string>; error?: string }
export interface CommandStatus {
  commandId: string; status: "running" | "waiting_for_user" | "succeeded" | "failed";
  display?: { verificationUrl: string; userCode?: string }; error?: string;
}
export interface DeviceCallOptions { fetcher?: typeof fetch; timeoutMs?: number }

type FailureKind = "http" | "transport" | "timeout" | "invalid_response";
class DeviceCallError extends Error {
  constructor(operation: string, readonly kind: FailureKind, readonly status?: number) {
    super(`device_${operation.replaceAll("/", "_")}_failed`);
  }
}

/** A heartbeat log may contain only a bounded classification and an HTTP status. */
export function deviceFailureDetails(error: unknown): { kind: FailureKind | "unknown"; status?: number } {
  return error instanceof DeviceCallError
    ? { kind: error.kind, ...(error.status === undefined ? {} : { status: error.status }) }
    : { kind: "unknown" };
}

/** One JSON POST to /api/studio/device/<operation>. Never propagate response bodies/errors:
 * they may contain credentials or untrusted server text. */
export async function deviceCall<T>(origin: string, token: string | null, operation: string, body: unknown, schema: z.ZodType<T, z.ZodTypeDef, unknown>, options: DeviceCallOptions = {}): Promise<T> {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 15_000);
  let responseReceived = false;
  try {
    if (token !== null && !deviceTokenPattern.test(token)) throw new Error();
    const response = await (options.fetcher ?? fetch)(`${appOrigin(origin)}/api/studio/device/${operation}`, {
      method: "POST", redirect: "error",
      headers: { ...(token === null ? {} : { authorization: `Bearer ${token}` }), "content-type": "application/json" },
      body: JSON.stringify(body), signal: timeout,
    });
    responseReceived = true;
    if (!response.ok) {
      const outcome = operation === "complete" && response.status === 422 ? response.headers.get("X-Studio-Outcome") : null;
      if (outcome === "knowledge_time_limit" || outcome === "knowledge_token_limit") {
        throw new StudioJobError(outcome, outcome === "knowledge_time_limit"
          ? "The Knowledge time limit was reached before this unit was saved."
          : "The Knowledge token limit was reached before this unit was saved.", false);
      }
      throw new DeviceCallError(operation, "http", response.status);
    }
    if (!response.headers.get("content-type")?.includes("application/json")) throw new Error();
    const reader = response.body?.getReader();
    if (!reader) throw new Error();
    const chunks: Uint8Array[] = []; let bytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read(); if (done) break;
        bytes += value.byteLength;
        if (bytes > (operation === "claim" || operation === "claim_scheduled" ? 600_000 : 256 * 1024)) { await reader.cancel(); throw new Error(); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const envelope = z.object({ ok: z.literal(true), data: z.unknown() }).parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    return schema.parse(envelope.data);
  } catch (error) {
    if (error instanceof DeviceCallError || error instanceof StudioJobError) throw error;
    throw new DeviceCallError(operation, timeout.aborted ? "timeout" : responseReceived ? "invalid_response" : "transport");
  }
}

export function createDeviceStudioQueue(credentials: DeviceCredentials, options: DeviceCallOptions & {
  textReady?: () => boolean;
  summaryReady?: () => boolean;
  /** Local gate and subscription capacity allow onboarding research now. */
  researchReady?: () => boolean;
  /** Video tools are installed, Setup's Video transcription is on, and the local gate allows processing. */
  videoReady?: () => boolean;
  /** A local browser is installed and the local gate allows processing. */
  youtubeReady?: () => boolean;
  /** The editor, ffprobe and the Claude sign-in are present and the local gate allows processing. */
  assembleReady?: () => boolean;
  editorReady?: () => boolean;
  /** The on-device voice model is installed and the local gate allows processing. */
  enhanceReady?: () => boolean;
  previewReady?: () => boolean;
  /** Codex is signed in with ChatGPT on this Mac and the local gate allows processing (character sheets). */
  sheetReady?: () => boolean;
  sourceDetailsReady?: () => boolean;
  automationReady?: () => { sourceCommentsReady: boolean; sourceMetadataReady: boolean; backgroundAutomationReady: boolean; videoMediaReady: boolean };
  knowledgeAgentReady?: () => boolean;
  knowledgeCompletionDirectory?: string;
  knowledgeDiscoveryReady?: () => boolean;
  knowledgeTriageReady?: () => boolean;
  knowledgeFeatureCardReady?: () => boolean;
  knowledgeRepositoryReady?: () => boolean;
  replyDraftVersion?: 1;
  replySetupVersion?: 1;
  capabilities?: () => Record<string, unknown>;
  /** Pending config acknowledgement to piggyback on the next heartbeat. */
  configAck?: () => ConfigAck | undefined;
  erasureCacheAck?: () => ErasureCacheWork[];
  /** Called with the server's device state after each successful heartbeat (null for an older server). */
  onHeartbeat?: (state: HeartbeatState | null, sentAck: ConfigAck | undefined, sentErasure?: ErasureCacheWork[]) => void;
} = {}): StudioQueue {
  const { origin, token } = credentials;
  appOrigin(origin);
  if (!deviceTokenPattern.test(token)) throw new Error("invalid_device_token");
  const call = <T>(operation: string, body: unknown, schema: z.ZodType<T, z.ZodTypeDef, unknown>) => deviceCall(origin, token, operation, body, schema, options);
  const completions = options.knowledgeCompletionDirectory ? createKnowledgeCompletionStore(options.knowledgeCompletionDirectory) : undefined;
  // There is one heavy slot. Preserve the protocol marker for renewals and terminal failures.
  let replyLease: string | undefined;
  let draftLease: string | undefined;
  const replyMarker = (lease: string) => lease === draftLease ? { replyDraftVersion: 1 } : lease === replyLease ? { replySetupVersion: 1 } : {};
  let maintenanceAllowed = false;
  const fail: StudioQueue["fail"] = (jobId, workerId, failure, leaseToken) =>
    call("fail", { jobId, workerId, failure, leaseToken, ...replyMarker(leaseToken) }, z.enum(["retry_scheduled", "failed", "lease_lost", "deferred"]));
  const sendCompletion = async (body: KnowledgeCompletion, recovering: boolean) => {
    let recorded: boolean;
    try {
      recorded = await call("complete", body, z.boolean());
    } catch (error) {
      const { status } = deviceFailureDetails(error);
      if (status === 401 || status === 403) {
        recorded = false;
      } else {
        const rejection = error instanceof StudioJobError ? error :
          status === 400 || status === 413 || status === 415
            ? new StudioJobError("knowledge_checkpoint_invalid", "Studio could not validate the saved section. Resume the job to try that section again.", false)
            : null;
        if (!rejection) throw new StudioCompletionPending();
        if (!recovering) throw rejection;
        const knowledgeUsage = readKnowledgeFailureUsage(body.result);
        await fail(body.jobId, body.workerId, { code: rejection.code, message: rejection.message, retryable: false,
          ...(knowledgeUsage && { knowledgeUsage }) }, body.leaseToken);
        recorded = false;
      }
    }
    try { await completions!.remove(body); }
    catch { throw new StudioCompletionPending(); }
    return recorded;
  };
  return {
    claim: async (workerId, limit, leaseSeconds, mode) => {
      maintenanceAllowed = false;
      // The old worker ID is part of the receipt. Replay it before asking for a fresh lease.
      if (completions) for (const body of await completions.pending()) await sendCompletion(body, true);
      const scheduled = mode === "normal" || mode === "interactive" || mode === "light";
      const body = { workerId, limit, leaseSeconds,
        ...(scheduled ? { resourceMode: mode, ...(mode === "normal" && options.replyDraftVersion === 1 ? { replyDraftVersion: 1 } : {}), ...(mode === "normal" && options.replySetupVersion === 1 ? { replySetupVersion: 1 } : {}) } : mode === "importKnowledge" ? { importKnowledgeOnly: true } : mode ? { ownerVideoOnly: true } : {}),
        textReady: options.textReady?.() === true, summaryReady: options.summaryReady?.() === true, researchReady: options.researchReady?.() === true, videoReady: options.videoReady?.() === true, youtubeReady: options.youtubeReady?.() === true, assembleReady: options.assembleReady?.() === true, ...(options.editorReady?.() ? { editorReady: true } : {}), previewReady: options.previewReady?.() === true, ...(options.enhanceReady?.() ? { enhanceReady: true } : {}), sheetReady: options.sheetReady?.() === true, sourceDetailsReady: options.sourceDetailsReady?.() === true, ...options.automationReady?.(), ...(options.knowledgeAgentReady?.() ? { knowledgeAgentReady: true, knowledgeLibrarySectionsVersion, knowledgeProjectAccessVersion, knowledgeProjectOverviewVersion, knowledgeProjectTopicVersion, knowledgeProjectContinuationVersion, knowledgeProjectOllamaVersion, knowledgeMaintenanceVersion } : {}), ...(options.knowledgeDiscoveryReady?.() ? { knowledgeDiscoveryReady: true } : {}), ...(options.knowledgeTriageReady?.() ? { knowledgeTriageReady: true } : {}), ...(options.knowledgeFeatureCardReady?.() ? { knowledgeFeatureCardReady: true } : {}), ...(options.knowledgeRepositoryReady?.() ? { knowledgeRepositoryReady: true } : {}) };
      if (!scheduled) return call("claim", body, z.array(job).max(50));
      const reply = await call("claim_scheduled", body, z.object({ jobs: z.array(job).max(1), maintenanceAllowed: z.boolean() }));
      if (reply.jobs[0]?.kind === "studio.reply_draft") draftLease = reply.jobs[0].lease_token;
      if (reply.jobs[0]?.kind === "studio.reply_setup") replyLease = reply.jobs[0].lease_token;
      maintenanceAllowed = reply.maintenanceAllowed;
      return reply.jobs;
    },
    canRunMaintenance: () => maintenanceAllowed,
    extend: (jobId, workerId, leaseSeconds, leaseToken) => deviceCall(origin, token, "extend", { jobId, workerId, leaseSeconds, leaseToken, ...replyMarker(leaseToken) }, z.boolean(), { ...options, timeoutMs: options.timeoutMs ?? 30_000 }),
    complete: async (jobId, workerId, { routeActual, ...result }, leaseToken) => {
      const body = { jobId, workerId, result, leaseToken, ...(routeActual ? { routeActual } : {}) };
      if (completions && result.knowledgeAgent === true && (result.projectPass === true || result.pasteCheckpoint || result.sourceCheckpoint || result.maintenance || result.checkpointOnly === true)) {
        const saved = await completions.save(body);
        try { return await sendCompletion(saved, false); }
        finally { completions.release(saved); }
      }
      try { return await call("complete", body, z.boolean()); }
      catch (error) {
        const { kind } = deviceFailureDetails(error);
        if (result.knowledgeAgent !== true || !["transport", "timeout", "invalid_response"].includes(kind)) throw error;
        return call("complete", body, z.boolean());
      }
    },
    fail,
    heartbeat: async (workerId, release, startedAt, report) => {
      const configAck = options.configAck?.();
      const erasureCache = options.erasureCacheAck?.();
      const data = await call("heartbeat", { workerId, release, startedAt: startedAt.toISOString(), report: { ...options.capabilities?.(), ...report },
        ...(configAck ? { configAck } : {}), ...(erasureCache ? { erasureCache } : {}) }, z.union([z.null(), z.boolean(), heartbeatState]));
      options.onHeartbeat?.(typeof data === "object" ? data : null, configAck, erasureCache);
    },
  };
}
/** Report provider command progress. Returns false when the server says the command was cancelled/finished. */
export async function postCommandStatus(credentials: DeviceCredentials, workerId: string, status: CommandStatus, options: DeviceCallOptions = {}): Promise<boolean> {
  const data = await deviceCall(credentials.origin, credentials.token, "command", { workerId, ...status },
    z.union([z.boolean(), z.null(), z.object({ status: z.string().optional(), cancelled: z.boolean().optional() }).passthrough()]), options);
  if (data === false) return false;
  if (data && typeof data === "object") return data.cancelled !== true && data.status !== "cancelled";
  return true;
}

const pairStart = z.object({ pairingId: z.string().uuid(), deviceCode: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/),
  userCode: z.string().regex(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/), verificationUrl: z.string().url().max(500),
  expiresAt: z.string().datetime({ offset: true }), intervalSeconds: z.number().int().min(1).max(60) });
export type PairStart = z.infer<typeof pairStart>;
const pairPoll = z.discriminatedUnion("status", [
  z.object({ status: z.literal("pending") }),
  z.object({ status: z.literal("approved"), token: z.string().regex(deviceTokenPattern), deviceId: z.string().uuid(), businessName: z.string().max(200) }),
  z.object({ status: z.enum(["denied", "expired", "consumed"]) }),
]);
export type PairPoll = z.infer<typeof pairPoll>;
export const startPairing = (origin: string, body: { name: string; platform: string }, options?: DeviceCallOptions) =>
  deviceCall(origin, null, "pair/start", body, pairStart, options);
export const pollPairing = (origin: string, body: { pairingId: string; deviceCode: string }, options?: DeviceCallOptions) =>
  deviceCall(origin, null, "pair/poll", body, pairPoll, options);
