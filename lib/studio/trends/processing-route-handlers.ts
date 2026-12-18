import { z } from "zod";
import type { StudioDb } from "../db";
import { mapTrendsStoreError, isUuid } from "./inbox-policy";
import type { TrendsInboxAccess } from "./inbox-service";
import { describeProcessingPlan, TREND_TRANSCRIPT_PASTE_LIMIT, type ProcessingConfirmation, type ProcessingPlanInput } from "./processing-policy";
import { guardMutation, readBoundedJson, respond, respondFailure, unavailable } from "./route-guard";

const uuid = z.string().uuid().transform(id => id.toLowerCase());
const version = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const evidence = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("saved_transcript"), recordId: uuid, recordVersion: version,
    evidenceVersion: z.string().regex(/^[0-9a-f]{64}$/),
  }).strict(),
  z.object({
    type: z.literal("paste_transcript"), recordId: uuid.nullable(), recordVersion: version.nullable(),
    transcript: z.string().trim().min(1).max(TREND_TRANSCRIPT_PASTE_LIMIT).refine(text => !text.includes("\0")),
  }).strict(),
]);
const confirmation = z.object({
  expectedVersion: version, requestId: uuid, evidence, confirmRights: z.literal(true),
  route: z.object({ deviceId: uuid, kind: z.enum(["device_codex", "device_claude"]),
    model: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/).nullable() }).strict(),
}).strict().refine(command => (command.evidence.recordId === null) === (command.evidence.recordVersion === null));

const processingErrors: Record<string, [string, string]> = {
  TP001: ["post_required", "Choose a post to summarize a transcript."],
  TP002: ["source_changed", "The Library source or transcript changed. Review the current source and try again."],
  TP003: ["route_changed", "The selected Mac subscription changed. Review the available routes and try again."],
  TP004: ["evidence_pending", "There is work in progress on this source. Wait for it to finish and try again."],
  TP005: ["already_requested", "This evidence version already has a Trends summary request."],
  "23505": ["request_key_reused", "This confirmation was already used. Reload and review the current request."],
};

export function createTrendsProcessingHandlers(deps: {
  db: Pick<StudioDb, "call">;
  getAccess(locationId: string): Promise<TrendsInboxAccess | null>;
  isImpersonating(): Promise<boolean>;
  enabled(locationId: string): boolean;
}) {
  type Params = { p_location_id: string; p_app: string; p_user: string; p_contender_id: string };
  const error = (reason: string, message: string, status = 403) => respond({ reason, error: message }, status);
  const run = async (locationId: string, contenderId: string, work: (params: Params) => Promise<Response>) => {
    try {
      if (!isUuid(contenderId)) return error("not_found", "This link is not in the Trends inbox.", 404);
      const ctx = await deps.getAccess(locationId);
      if (!ctx || await deps.isImpersonating()) return error("forbidden", "Use your own Studio account.");
      if (!ctx.member) return error("not_member", "You are not a member of this Location.");
      if (!ctx.available) return error("trends_unavailable", "Trends is not available for this Location.");
      if (!ctx.enabled) return error("trends_disabled", "Trends is turned off for this Location.");
      return await work({ p_location_id: ctx.access.locationId, p_app: ctx.access.app, p_user: ctx.access.userId, p_contender_id: contenderId });
    } catch (caught) {
      const code = (caught as { code?: string } | null)?.code;
      if (code && Object.hasOwn(processingErrors, code)) return error(...processingErrors[code], 409);
      const failure = mapTrendsStoreError(caught, "import");
      return failure.status === 503 ? unavailable() : respondFailure(failure);
    }
  };

  return {
    get: (locationId: string, contenderId: string) => run(locationId, contenderId, async params => {
      if (!deps.enabled(params.p_location_id)) return respond({ enabled: false });
      const result = await deps.db.call<ProcessingPlanInput>("studio_trends_processing_plan", params);
      return respond(describeProcessingPlan(result));
    }),
    post: async (request: Request, locationId: string, contenderId: string) => {
      const blocked = guardMutation(request);
      if (blocked) return blocked;
      return run(locationId, contenderId, async params => {
        if (!deps.enabled(params.p_location_id)) return error("processing_disabled", "Trends processing is turned off for this Location.");
        const body = await readBoundedJson(request, 100_000);
        if (!body.ok) return body.response;
        const parsed = confirmation.safeParse(body.value);
        if (!parsed.success) return error("invalid_request", "Select the transcript and Mac subscription. Confirm you have the right to use the transcript.", 400);
        const { expectedVersion, requestId, route, evidence } = parsed.data;
        const result = await deps.db.call<ProcessingConfirmation>("studio_trends_confirm_processing", {
          ...params, p_expected_version: expectedVersion, p_request_id: requestId,
          p_record_id: evidence.recordId, p_record_version: evidence.recordVersion,
          p_evidence_version: evidence.type === "saved_transcript" ? evidence.evidenceVersion : null,
          p_transcript: evidence.type === "paste_transcript" ? evidence.transcript : null,
          p_device_id: route.deviceId, p_route_kind: route.kind, p_model: route.model, p_confirm_rights: true,
        });
        return respond(result);
      });
    },
  };
}
