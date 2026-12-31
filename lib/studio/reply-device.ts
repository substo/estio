import "server-only";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { resolveLocationAiRoute } from "../ai/location-ai-route";
import { readLocationAiRouting } from "../ai/routing-store";
import { getBusinessProfile } from "../business-profile/service";
import { replyTones } from "../conversations/reply-rules";
import { readReplyRules } from "../conversations/reply-guidance";
import type { StudioAccess } from "./access";
import { studioDb } from "./studio-db";
import { replyCompletion, replyOperation, replyPrompt, reviewedReplyProfile, stockReplyCase, type ReplyOperation } from "./reply-device-policy";

export function replySetupRollout(app: StudioAccess["app"]) {
  const configured = process.env.STUDIO_REPLY_DEVICE_OPERATIONS?.split(",") ?? [];
  const allowed = process.env.STUDIO_REPLY_SETUP_ADAPTERS?.split(",") ?? [];
  const adapters = [app + "/codex", app + "/claude"].filter(pair => allowed.includes(pair));
  const operations = replyOperation.options.filter(operation => configured.includes(operation));
  return { operations, adapters };
}

export type ReplyDeviceActor = StudioAccess & { localUserId: string };
export type ReplyDeviceStatus = {
  status: "queued" | "running" | "completed" | "failed" | "cancelled" | "unknown";
  error?: string; style?: string; example?: string; model?: string;
};
export const uncertain: ReplyDeviceStatus = { status: "unknown", error: "Could not confirm the result. Check this request again before starting another." };

export async function prepareReplyOffer(actor: ReplyDeviceActor, operation?: ReplyOperation) {
  const { locationId, app, userId, localUserId } = actor;
  const { operations, adapters } = replySetupRollout(app);
  if (!operations.length || !adapters.length || (operation && !operations.includes(operation))) return null;
  const selected = operation ?? operations[0];
  const [route, business, rules, routing] = await Promise.all([
    resolveLocationAiRoute(locationId, selected === "style" ? "reply_device_style" : "reply_device_rehearsal", { actorId: userId }),
    getBusinessProfile(locationId), readReplyRules(locationId), readLocationAiRouting(locationId),
  ]);
  const step = route.candidates[0];
  if (!step?.deviceId || step.paid || step.delegated || (step.kind !== "device_codex" && step.kind !== "device_claude")) return null;
  const provider = step.kind === "device_codex" ? "codex" : "claude";
  if (!adapters.includes(app + "/" + provider)) return null;
  const device = await studioDb.one<{ config_version: number; access: [string, number]; approved: boolean }>(Prisma.sql`
    select d.config_version, jsonb_build_array(a.id,a.version) as access,
      exists(select from studio.studio_jobs j where j.location_id=d.location_id
      and j.kind='studio.reply_setup' and j.status='succeeded' and j.created_by_clerk_user_id=d.created_by
      and j.payload->'access'=jsonb_build_array(a.id,a.version)
      and j.payload->>'app'=d.app and j.payload->>'operation'='style' and j.result#>>'{output,style}'=${rules.payload.style}
      and j.payload->>'localUserId'=${localUserId}) as approved
    from studio.studio_devices d join public.access_request a on a.realm=d.app and a.subject=d.created_by and a.state='active'
    where d.id=${step.deviceId}::uuid and d.location_id=${locationId} and d.app=${app}
      and d.created_by=${userId} and d.report->'handlers' ? 'studio.reply_setup'
      and d.report @> '{"replySetupVersion":1,"textRouteVersion":1,"nativeSubscriptionVersion":1}'
      and d.desired_config->>'textProvider' in ('codex','claude') and d.config_version>0
      and not exists(select from studio.studio_jobs j where j.device_id=d.id and j.status='running' and j.lease_expires_at>now())`);
  if (!device) return null;
  const skill = stockReplyCase(app, rules.payload.setup?.role);
  if (!rules.payload.enabled || rules.payload.setup?.role === "other" || rules.payload.disabledSkills.includes(skill.id)) return null;
  if (app === "estio" && skill.id !== "product_help") {
    const policy = await studioDb.one<{ enabled: boolean }>(Prisma.sql`SELECT enabled FROM "AiSkillPolicy"
      WHERE "locationId"=${locationId} AND "skillId"=${skill.id}`);
    if (policy?.enabled === false) return null;
  }
  // Only release the exact built-in text or a result from this account's approved generation.
  const preset = replyTones.find(tone => tone.style === rules.payload.style);
  const profile = reviewedReplyProfile(business.profile, preset?.style ?? (device.approved ? rules.payload.style : undefined));
  const binding = { app, access: device.access, deviceId: step.deviceId, provider, model: step.model, configVersion: device.config_version,
    sampleId: skill.id, profile, promptVersion: replyPrompt, rulesVersion: rules.version, profileVersion: business.version,
    routingVersion: routing.version };
  // Recompute from current server data on Start. The browser cannot supply profile fields, examples or routing.
  const token = createHash("sha256").update(JSON.stringify([locationId, userId, localUserId, binding, skill.sample, operations])).digest("hex");
  return { binding, offer: { token, profile, operations, sample: skill.sample, rulesVersion: rules.version,
    provider: step.label + (step.model ? " · " + step.model : "") } };
}

export async function replyRequest(actor: ReplyDeviceActor, requestId: string, action: "enqueue" | "read" | "cancel",
  payload?: Record<string, unknown>): Promise<ReplyDeviceStatus> {
  const reply = await studioDb.call<{ status: string; result?: unknown; reason?: string }>("studio_reply_request", {
    p_location: actor.locationId, p_app: actor.app, p_user: actor.userId, p_local_user: actor.localUserId,
    p_request: requestId, p_action: action, p_payload: payload ?? null, p_enabled: replySetupRollout(actor.app),
  });
  if (reply.status === "succeeded") {
    const result = replyCompletion.parse(reply.result);
    if (result.requestId !== requestId) return uncertain;
    const { provider, model } = result.executionUsage;
    return { status: "completed", ...result.output, model: (provider === "codex" ? "Codex" : "Claude") + " · " + model };
  }
  if (reply.status === "failed") return { status: "failed", error: reply.reason === "reply_unavailable"
    ? "Your Mac could not start this request. Check the selected model in AI settings, then check sign-in and subscription limits." : "This request is no longer valid. Review the current settings." };
  if (reply.status === "queued" || reply.status === "running" || reply.status === "cancelled") return { status: reply.status };
  return uncertain;
}
