import "server-only";
import db from "@/lib/db";
import { getNotificationFeatureFlags } from "@/lib/notifications/feature-flags";
import { publishNotificationRealtimeEvent } from "@/lib/realtime/notification-events";
import { deferReminderFromQuietHours } from "@/lib/tasks/reminder-schedule";

type CliCheck = { id: string; locationId: string; actor: string; app: "estio" | "substo";
  provider: "codex" | "claude"; version: string; model: string | null; result: "admitted" | "failed" };

export async function deliverKnowledgeCliNotifications() {
  const checks = await db.$queryRaw<CliCheck[]>`
    SELECT d.id::text, d.location_id AS "locationId", d.created_by AS actor, d.app,
      c->>'provider' AS provider, c->>'version' AS version, c->>'model' AS model, c->>'result' AS result
    FROM studio.studio_devices d
    CROSS JOIN LATERAL jsonb_array_elements(coalesce(d.report->'knowledgeCliChecks','[]')) c
    WHERE d.revoked_at IS NULL AND d.seen_at > statement_timestamp()-interval '1 day'
      AND c->>'provider' IN ('codex','claude') AND c->>'result' IN ('admitted','failed')
    ORDER BY d.id,c->>'provider' LIMIT 50`;
  for (const check of checks) {
    const { id, app, actor, locationId, provider, version, model, result } = check;
    const label = provider === "codex" ? "Codex" : "Claude";
    const type = "studio_knowledge_cli";
    const key = `${id}:${provider}:${version}:${result}${model ? `:${model}` : ""}`;
    const notification = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))::text`;
      const user = await tx.user.findFirst({
        where: { clerkId: actor, authRealm: app, locationRoles: { some: { locationId } } },
        select: { id: true, timeZone: true, taskReminderPreference: true,
          locationRoles: { where: { locationId }, select: { location: { select: { timeZone: true } } } } },
      });
      const preference = user?.taskReminderPreference;
      if (!user || preference?.enabled === false || preference?.inAppEnabled === false) return;
      if (await tx.userNotification.findFirst({
        where: { userId: user.id, locationId, type, payload: { path: ["key"], equals: key } }, select: { id: true },
      })) return;
      const now = new Date();
      if (deferReminderFromQuietHours(now, user.timeZone ?? user.locationRoles[0]?.location.timeZone ?? "UTC", {
        enabled: preference?.quietHoursEnabled ?? true, startHour: preference?.quietHoursStartHour,
        endHour: preference?.quietHoursEndHour,
      }) > now) return;
      const failed = result === "failed";
      return tx.userNotification.create({ data: {
        userId: user.id, locationId, type,
        title: failed ? `${label} update needs a Knowledge check` : `${label} update is ready for Knowledge`,
        body: model ? `${label} could not run the Knowledge check with ${model}. Choose another installed connection or subscription model in Research settings.`
          : failed ? `${label} ${version} did not pass the restricted Knowledge check. Open Computer settings to check the connection. Knowledge uses the next eligible Research connection or waits.`
          : `${label} ${version} passed the restricted tool check and can run Knowledge jobs when selected in AI settings.`,
        deepLinkUrl: `/settings/computer?from=studio#knowledge-cli-${id}`,
        payload: { key, provider, version, result },
        deliveries: { create: { channel: "in_app", status: "delivered", attemptCount: 1, deliveredAt: now, lastAttemptAt: now } },
      } });
    });
    if (notification && getNotificationFeatureFlags().notificationSse) await publishNotificationRealtimeEvent({
      userId: notification.userId, locationId, type: "notification.created",
      payload: { notificationId: notification.id, title: notification.title, body: notification.body,
        deepLinkUrl: notification.deepLinkUrl, type, locationId, createdAt: notification.createdAt.toISOString() },
    });
  }
}
