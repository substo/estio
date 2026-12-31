import { STUDIO_STRUCTURED } from "../../ai/model-policy";
import { Prisma } from "@prisma/client";
import type { StudioDb } from "../db";
import { authorizeScheduledTextJob } from "../schedule-authority";
import type { IdeaSnapshot } from "../idea-review-policy";
import { StudioJobError, StudioProviderRejectedError, type StudioJobHandler } from "./handlers";
import type { TextProviderResult, TextRunSpec } from "./openai-text";
type TextLease = { p_location_id: string; p_review_id: string; p_job_id: string; p_worker_id: string; p_lease_token: string };

export interface TextRunDeps<T, S = IdeaSnapshot> {
  db: StudioDb;
  authorizeScheduledJob?(locationId: string, jobId: string): Promise<boolean>;
  /** The Location's OpenAI key from encrypted settings (shared with the CRM); null when none is saved. */
  loadKey(locationId: string): Promise<string | null>;
  prepareSnapshot?(snapshot: S, lease: TextLease): Promise<S>;
  generate(snapshot: S, key: string, signal: AbortSignal): Promise<TextProviderResult<T>>;
}
export function createTextRunHandler<T, S = IdeaSnapshot>(spec: TextRunSpec<T, S>, deps: TextRunDeps<T, S>, selectSpec?: (snapshot: S, promptVersion?: string) => TextRunSpec<T, S>): StudioJobHandler {
  return async (job, context) => {
    const reviewId = String(job.payload.reviewId ?? "");
    if (!/^[0-9a-f-]{36}$/.test(reviewId)) throw new StudioJobError("invalid_job_payload", "This job is missing its text workflow.", false);
    const [review] = await deps.db.rows<{ snapshot: S; result: unknown; model: string; prompt_version: string; workflow: string; execution_provider?: string }>(Prisma.sql`select snapshot,result,model,prompt_version,workflow,execution_provider from studio.studio_idea_reviews t where workflow = ${spec.workflow} and location_id = ${job.location_id} and id = ${reviewId}::uuid and job_id = ${job.id}::uuid limit 1`);
    if (!review) throw new StudioJobError("text_run_missing", "The text workflow is no longer available.", false);
    const expectedSpec = selectSpec?.(review.snapshot, review.prompt_version) ?? spec;
    if (review.model !== expectedSpec.model || review.prompt_version !== expectedSpec.promptVersion || review.workflow !== expectedSpec.workflow) throw new StudioJobError("text_run_version_unsupported", "This review requires a matching worker version before processing.", false);
    if (review.execution_provider === "subscription") throw new StudioJobError("provider_route_mismatch", "Subscription work must run on its paired Mac.", false);
    if (review.result) return { reviewId, alreadyReviewed: true };
    if (deps.authorizeScheduledJob && !await deps.authorizeScheduledJob(job.location_id, job.id)) throw new StudioJobError("schedule_authority_revoked", "The recurring schedule author no longer has workspace access. Reauthorize the schedule before retrying.", false);
    let key: string | null;
    try { key = await deps.loadKey(job.location_id); }
    catch (error) { if (error instanceof StudioJobError) throw error; throw new StudioJobError("openai_key_unreadable", "Save the workspace OpenAI key again before retrying.", false); }
    if (!key) throw new StudioJobError("openai_key_missing", "Add an OpenAI key in Settings → Connections → OpenAI API before retrying.", false);
    const fence = { p_location_id: job.location_id, p_review_id: reviewId, p_job_id: job.id, p_worker_id: context.workerId, p_lease_token: job.lease_token };
    const rpc = <T>(name: string, body: Record<string, unknown>) => deps.db.call<T>(name, body);
    const active = () => { if (context.signal.aborted) throw new StudioJobError("worker_lease_lost", "The worker lost its lease.", true); };
    active();
    const attempt = await rpc<{ outcome: string; attempt_id?: string; reason?: string }>("studio_begin_text_run_attempt", fence);
    if (attempt.outcome === "schedule_inactive") throw new StudioJobError("schedule_inactive", "Recurring consent, inputs or membership changed. Review and reauthorize the schedule before generating again.", false);
    if (attempt.outcome === "saved") return { reviewId, alreadyReviewed: true };
    if (attempt.outcome === "route_unavailable") throw new StudioJobError("ai_route_unavailable", attempt.reason ?? "Check the Location AI order and paid fallback permission.", false);
    if (attempt.outcome === "budget_exhausted") throw new StudioJobError("ai_budget_exhausted", "The workspace needs at least a $0.01 available budget hold for this review. Check AI settings before retrying.", false);
    if (attempt.outcome === "reconciled") throw new StudioJobError("ai_replacement_required", "Billing was reviewed. An AI manager must separately authorize replacement work from Jobs.", false);
    if (attempt.outcome === "uncertain") throw uncertain();
    if (attempt.outcome !== "started" || !attempt.attempt_id) throw new Error("Invalid attempt response");
    const closeAttempt = (rejected: boolean) => {
      const { p_review_id: _review, ...jobFence } = fence;
      return rpc("studio_close_ai_attempt", { ...jobFence, p_attempt_id: attempt.attempt_id, p_rejected: rejected }).catch(() => {});
    };
    const snapshot = deps.prepareSnapshot ? await deps.prepareSnapshot(review.snapshot, fence).catch(async error => {
      await closeAttempt(true);
      throw error;
    }) : review.snapshot;
    try {
      active();
      const output = await deps.generate(snapshot, key, context.signal);
      active();
      await rpc("studio_finish_text_run_attempt", { ...fence, p_attempt_id: attempt.attempt_id, p_result: output.result,
        p_input_tokens: output.inputTokens, p_output_tokens: output.outputTokens, p_response_id: output.providerResponseId, p_rate_version: output.rateVersion });
    } catch (error) {
      const rejected = error instanceof StudioProviderRejectedError;
      await closeAttempt(rejected);
      if (rejected) throw error;
      throw uncertain();
    }
    return { reviewId };
  };
}
const uncertain = () => new StudioJobError("ai_outcome_uncertain", "An AI call may have been billed without a usable saved result. The budget hold is retained; an AI manager can review this from Jobs. Automatic resend is blocked.", false);
export function productionTextRunDeps<T, S = IdeaSnapshot>(db: TextRunDeps<T, S>["db"], generate: TextRunDeps<T, S>["generate"]): TextRunDeps<T, S> {
  return { db, generate, authorizeScheduledJob: (locationId, jobId) => authorizeScheduledTextJob(db, locationId, jobId), loadKey: loadLocationOpenAiKey };
}
/** Production key loading, imported lazily so worker unit tests never load the settings service. */
export async function loadLocationOpenAiKey(locationId: string, model: string = STUDIO_STRUCTURED.model) {
  const { resolveLocationOpenAiApiKey } = await import("../../ai/location-openai-key");
  const key = await resolveLocationOpenAiApiKey(locationId);
  if (!key) return null;
  const { resolveProviderModelForTask } = await import("../../ai/provider-model-catalog");
  const match = await resolveProviderModelForTask({ provider: "openai_api", scopeType: "LOCATION", scopeId: locationId,
    requestedModel: "openai:" + model, taskId: model === STUDIO_STRUCTURED.model ? "general.text" : "audio.transcription" });
  if (!match) throw new StudioJobError("model_unavailable", "Refresh the OpenAI catalog and check access to " + model + " before retrying.", false);
  return key;
}
