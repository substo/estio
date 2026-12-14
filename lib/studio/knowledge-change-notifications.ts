import "server-only";
import { Prisma } from "@prisma/client";
import db from "@/lib/db";
import { getNotificationFeatureFlags } from "@/lib/notifications/feature-flags";
import { publishNotificationRealtimeEvent } from "@/lib/realtime/notification-events";
import { deferReminderFromQuietHours } from "@/lib/tasks/reminder-schedule";
import { knowledgeStopNotice, studioJobHref } from "./knowledge-job-status";
import { subjectChangeHref } from "./knowledge-v2-review-policy";

type ChangeNotice = {
  kind: "change";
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

type StopNotice = Pick<ChangeNotice, "location_id" | "job_id" | "app" | "actor"> & {
  kind: "stop"; reason: string;
};

/** Deliver as the account that saved the paste, using its current Location access and notification preferences. */
export async function deliverKnowledgeChangeNotifications(jobId?: string) {
  const notifications = await db.$transaction(async tx => {
    const changes = await tx.$queryRaw<ChangeNotice[]>`
      SELECT 'change' AS kind,location_id,job_id,subject_id,receipt_id,app,actor,added,updated,linked,pending
      FROM studio.studio_knowledge_change_notices
      WHERE delivered_at IS NULL AND deliver_after<=clock_timestamp()
      ${jobId ? Prisma.sql`AND job_id=${jobId}::uuid` : Prisma.empty}
      ORDER BY deliver_after,location_id,job_id LIMIT 25 FOR UPDATE SKIP LOCKED`;
    const stops = await tx.$queryRaw<StopNotice[]>`
      SELECT 'stop' AS kind,n.location_id,n.job_id,n.reason,l.app,j.created_by_clerk_user_id AS actor
      FROM studio.studio_knowledge_stop_notices n
      JOIN studio.studio_jobs j ON (j.location_id,j.id)=(n.location_id,n.job_id) AND j.status='failed'
      JOIN studio.studio_locations l ON l.location_id=n.location_id
      WHERE n.delivered_at IS NULL AND n.deliver_after<=clock_timestamp()
      ${jobId ? Prisma.sql`AND n.job_id=${jobId}::uuid` : Prisma.empty}
      ORDER BY n.deliver_after,n.location_id,n.job_id LIMIT 25 FOR UPDATE OF n SKIP LOCKED`;
    const created = [];
    for (const notice of [...changes, ...stops]) {
      const now = new Date();
      const { location_id: locationId, job_id: runId } = notice;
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
          const content = notice.kind === "stop" ? {
            type: "studio_knowledge_stopped", title: "Knowledge learning stopped",
            body: knowledgeStopNotice(notice.reason), deepLinkUrl: studioJobHref(runId), payload: { jobId: runId },
          } : {
            type: "studio_knowledge_change", title: "Knowledge updated",
            body: [
              notice.added ? `Added ${notice.added}` : "",
              notice.updated ? `Updated ${notice.updated}` : "",
              notice.linked ? `Linked ${notice.linked}` : "",
              notice.pending ? `${notice.pending} ${notice.pending === 1 ? "waits" : "wait"} for you` : "",
            ].filter(Boolean).join(" · "),
            deepLinkUrl: subjectChangeHref(notice.subject_id, notice.receipt_id),
            payload: { subjectId: notice.subject_id, changeId: notice.receipt_id, runId },
          };
          created.push(await tx.userNotification.create({ data: {
            ...content, userId: user.id, locationId,
            deliveries: { create: { channel: "in_app", status: "delivered", attemptCount: 1, deliveredAt: now, lastAttemptAt: now } },
          } }));
          outcome = "delivered";
        }
      }
      const deferred = deliveryAt > now;
      if (notice.kind === "stop") await tx.$executeRaw`
        UPDATE studio.studio_knowledge_stop_notices SET delivered_at=${deferred ? null : now},deliver_after=${deliveryAt}
        WHERE location_id=${locationId} AND job_id=${runId}::uuid`;
      else await tx.$executeRaw`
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
