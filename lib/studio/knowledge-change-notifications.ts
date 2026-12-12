import "server-only";
import { Prisma } from "@prisma/client";
import db from "@/lib/db";
import { getNotificationFeatureFlags } from "@/lib/notifications/feature-flags";
import { publishNotificationRealtimeEvent } from "@/lib/realtime/notification-events";
import { deferReminderFromQuietHours } from "@/lib/tasks/reminder-schedule";
import { subjectChangeHref } from "./knowledge-v2-review-policy";

type Notice = {
  location_id: string;
  job_id: string;
  subject_id: string;
  receipt_id: string;
  app: "estio" | "substo";
  actor: string;
  added: number;
  updated: number;
  linked: number;
  pending: number;
};

/** Deliver as the account that saved the paste, using its current Location access and notification preferences. */
export async function deliverKnowledgeChangeNotifications(jobId?: string) {
  const notifications = await db.$transaction(async tx => {
    const notices = await tx.$queryRaw<Notice[]>`
      SELECT location_id,job_id,subject_id,receipt_id,app,actor,added,updated,linked,pending
      FROM studio.studio_knowledge_change_notices
      WHERE delivered_at IS NULL AND deliver_after<=clock_timestamp()
      ${jobId ? Prisma.sql`AND job_id=${jobId}::uuid` : Prisma.empty}
      ORDER BY deliver_after,location_id,job_id LIMIT 25 FOR UPDATE SKIP LOCKED`;
    const created = [];
    for (const notice of notices) {
      const now = new Date();
      const { location_id: locationId, subject_id: subjectId, receipt_id: changeId, job_id: runId } = notice;
      const user = await tx.user.findFirst({
        where: { clerkId: notice.actor, authRealm: notice.app, locationRoles: { some: { locationId } } },
        select: { id: true, timeZone: true, taskReminderPreference: true,
          locationRoles: { where: { locationId }, select: { location: { select: { timeZone: true } } } } },
      });
      const preferences = user?.taskReminderPreference;
      let outcome = user ? "disabled" : "no_access";
      let deliveryAt = now;
      if (user && preferences?.enabled !== false && preferences?.inAppEnabled !== false) {
        deliveryAt = deferReminderFromQuietHours(now, user.timeZone ?? user.locationRoles[0]?.location.timeZone ?? "UTC", {
          enabled: preferences?.quietHoursEnabled ?? true,
          startHour: preferences?.quietHoursStartHour,
          endHour: preferences?.quietHoursEndHour,
        });
        if (deliveryAt <= now) {
          const { added, updated, linked, pending } = notice;
          const body = [
            added ? `Added ${added}` : "",
            updated ? `Updated ${updated}` : "",
            linked ? `Linked ${linked}` : "",
            pending ? `${pending} ${pending === 1 ? "waits" : "wait"} for you` : "",
          ].filter(Boolean).join(" · ");
          created.push(await tx.userNotification.create({ data: {
            userId: user.id, locationId, type: "studio_knowledge_change", title: "Knowledge updated", body,
            deepLinkUrl: subjectChangeHref(subjectId, changeId), payload: { subjectId, changeId, runId },
            deliveries: { create: { channel: "in_app", status: "delivered", attemptCount: 1, deliveredAt: now, lastAttemptAt: now } },
          } }));
          outcome = "delivered";
        }
      }
      const deferred = deliveryAt > now;
      await tx.$executeRaw`
        UPDATE studio.studio_knowledge_change_notices SET delivered_at=${deferred ? null : now},
          deliver_after=${deliveryAt},outcome=${deferred ? null : outcome}
        WHERE location_id=${locationId} AND job_id=${runId}::uuid`;
    }
    return created;
  });
  if (getNotificationFeatureFlags().notificationSse) {
    await Promise.all(notifications.map(notification => publishNotificationRealtimeEvent({
      userId: notification.userId,
      locationId: notification.locationId,
      type: "notification.created",
      payload: {
        notificationId: notification.id, title: notification.title, body: notification.body, deepLinkUrl: notification.deepLinkUrl,
        type: notification.type, locationId: notification.locationId, createdAt: notification.createdAt.toISOString(),
      },
    })));
  }
}
