import "server-only";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import db from "@/lib/db";
import { resolveLocationAiRoute } from "@/lib/ai/location-ai-route";
import { readLocationAiRouting } from "@/lib/ai/routing-store";
import { SETTINGS_DOMAINS } from "@/lib/settings/constants";
import { settingsService } from "@/lib/settings/service";
import { draftMessageWhere, buildVisibleMessageSourceWhere } from "@/lib/conversations/internal-message-visibility";
import { readReplyRules } from "@/lib/conversations/reply-guidance";
import { chooseReplySkill, changesBooking, type ReplyRealm } from "@/lib/conversations/reply-rules";
import { outreachHoldReason } from "@/lib/conversations/outreach-guard";
import { outreachDecision } from "@/lib/conversations/outreach";
import { studioDb } from "./studio-db";
import { macPermission, macPrompt, type MacTarget } from "./mac-reply-policy";
import { isPlatformProfileDeleted } from "../platform/profile-lifecycle";

export const macDocument = (locationId: string) => ({
  scopeType: "LOCATION" as const,
  scopeId: locationId,
  domain: SETTINGS_DOMAINS.LOCATION_MAC_REPLIES,
});
export const macRollout = (app: ReplyRealm, provider: string) =>
  (process.env.STUDIO_REPLY_DRAFT_ADAPTERS ?? "").split(",").includes(app + "/" + provider);
export const macEnabled = (app: ReplyRealm) => macRollout(app, "codex") || macRollout(app, "claude");
const fingerprint = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");

// Pairing authority stays with Studio. No delegated devices or hosted fallbacks.
export async function macRoute(app: ReplyRealm, locationId: string, accountId: string) {
  if (!macEnabled(app)) return null;
  const [route, routing] = await Promise.all([
    resolveLocationAiRoute(locationId, "reply_device_draft", { actorId: accountId }),
    readLocationAiRouting(locationId),
  ]);
  const step = route.candidates[0];
  if (!step?.deviceId || step.delegated || step.paid || !["device_claude", "device_codex"].includes(step.kind))
    return null;
  const provider = step.kind === "device_codex" ? ("codex" as const) : ("claude" as const);
  if (!macRollout(app, provider)) return null;
  const device = await studioDb.one<{ name: string; version: number; membership: string }>(Prisma.sql`
    select d.name, d.config_version as version, m.id::text || ':' || m.updated_at::text as membership
    from studio.studio_devices d join studio.studio_location_members m
      on (m.location_id,m.location_app,m.clerk_user_id)=(d.location_id,d.app,d.created_by)
    where d.id=${step.deviceId}::uuid and d.app=${app} and d.location_id=${locationId} and d.created_by=${accountId}
      and m.role in ('owner','admin') and d.revoked_at is null and d.processing_enabled and not d.paused
      and d.config_version=d.applied_config_version and d.config_status='applied' and d.config_version>0
      and d.seen_at>now()-interval '2 minutes' and 'studio.text_run'=any(d.allowed_kinds)
      and d.desired_config#>>'{features,text}'='true'
      and d.report @> '{"replyDraftVersion":1,"nativeSubscriptionVersion":1,"textRouteVersion":1,"handlers":["studio.reply_draft"]}'`);
  if (!device) return null;
  return {
    deviceId: step.deviceId,
    provider,
    model: step.model ?? null,
    configVersion: device.version,
    name: device.name,
    membership: device.membership,
    routingVersion: routing.version,
  };
}

export async function macOffer(app: ReplyRealm, target: MacTarget, requestId: string) {
  const { locationId, accountId, contactId, conversationId, latestMessageId } = target;
  if (!macEnabled(app)) return null;
  const document = await settingsService.getDocument(macDocument(locationId));
  const parsed = macPermission.safeParse(document?.payload);
  if (
    !document ||
    document.schemaVersion !== 1 ||
    !parsed.success ||
    parsed.data.status !== "approved" ||
    parsed.data.app !== app ||
    parsed.data.locationId !== locationId ||
    parsed.data.owner !== accountId ||
    !macRollout(app, parsed.data.provider)
  )
    return null;
  const [actor, device, rules, access] = await Promise.all([
    db.userLocationRole.findFirst({
      where: {
        locationId,
        user: { clerkId: accountId, authRealm: app, locations: { some: { id: locationId, authRealm: app } } },
      },
      select: { id: true, userId: true, role: true, updatedAt: true },
    }),
    macRoute(app, locationId, accountId),
    readReplyRules(locationId),
    studioDb.one<{ id: string; version: number }>(Prisma.sql`SELECT id,version FROM public.access_request
      WHERE realm=${app} AND subject=${accountId} AND state='active'`),
  ]);
  if (
    !access ||
    !actor ||
    !device ||
    device.deviceId !== parsed.data.deviceId ||
    device.provider !== parsed.data.provider ||
    !rules.payload.enabled ||
    (await isPlatformProfileDeleted(studioDb, app, accountId))
  )
    return null;

  // One existing, inbound, single-person chat only. No pasted text, deals, notes or translation history.
  const thread = await db.conversation.findFirst({
    where: {
      id: conversationId,
      locationId,
      contactId,
      archivedAt: null,
      deletedAt: null,
      status: { not: "closed" },
      dealLinks: { none: {} },
      participants: { none: {} },
      contact: { is: { locationId, ...(actor.role === "ADMIN" ? {} : { assignedUserId: actor.userId }) } },
    },
    select: {
      updatedAt: true,
      contact: { select: { assignedUserId: true } },
      messages: {
        where: buildVisibleMessageSourceWhere(),
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 2,
        select: { id: true, createdAt: true },
      },
    },
  });
  const latest = thread?.messages[0];
  if (
    !thread ||
    !latest ||
    latest.id !== latestMessageId ||
    latest.createdAt.getTime() === thread.messages[1]?.createdAt.getTime()
  )
    return null;
  const source = await db.message.findFirst({
    where: { ...draftMessageWhere(), id: latestMessageId, conversationId, direction: "inbound" },
    select: { body: true, type: true, updatedAt: true },
  });
  const message = source?.body?.trim();
  if (
    !source ||
    !message ||
    message.length > 1500 ||
    !/^(TYPE_)?(SMS(_RELAY)?|WHATSAPP|EMAIL|WEBCHAT|LIVE_CHAT)$/i.test(source.type) ||
    changesBooking(message) ||
    outreachDecision(message).quoteDeclined
  )
    return null;
  const skill = chooseReplySkill(app, rules.payload, message);
  if (!skill || ["viewing_management", "appointment", "lead_intake_booking"].includes(skill.id)) return null;
  if (
    app === "estio" &&
    (await db.aiSkillPolicy.findFirst({
      where: { locationId, skillId: skill.id, enabled: false },
      select: { id: true },
    }))
  )
    return null;
  if (
    await outreachHoldReason({
      locationId,
      contactId,
      conversationId,
      actorUserId: actor.userId,
      channel: null,
      automated: true,
    })
  )
    return null;
  const style = rules.payload.style;
  const procedure = [
    rules.payload.setup?.role && "Business role: " + rules.payload.setup.role,
    skill.procedure,
    rules.payload.instructions[skill.id],
  ]
    .filter(Boolean)
    .join("\n");
  if (style.length > 800 || procedure.length > 1800) return null;
  const token = fingerprint([
    macPrompt,
    requestId,
    app,
    target,
    access,
    document.version,
    actor,
    device,
    rules.version,
    thread,
    source,
    skill.id,
    procedure,
    style,
  ]);
  return { token, device, fields: { message, style, procedure } };
}
