import "server-only";
import { Prisma } from "@prisma/client";
import db from "@/lib/db";
import { getNotificationFeatureFlags } from "@/lib/notifications/feature-flags";
import { publishNotificationRealtimeEvent } from "@/lib/realtime/notification-events";
import { deferReminderFromQuietHours } from "@/lib/tasks/reminder-schedule";
import { BLOCKED_TEXT, formatImportTaught, type ImportTaught } from "./import-knowledge-policy";
import { importNotificationTarget } from "@/lib/notifications/targets";

type Notice = {
  location_id: string;
  record_id: string;
  kind: "done" | "review" | "failed" | "blocked";
  ref: string;
  app: "estio" | "substo";
  actor: string;
  payload: Partial<ImportTaught> & { subject?: string; subjectId?: string; reason?: string; message?: string };
};

export async function deliverImportNotifications(scope?: { recordId?: string; locationId: string } | { jobId: string }) {
  const filter = scope && ("jobId" in scope
    ? Prisma.sql`AND EXISTS (
      SELECT 1 FROM studio.studio_jobs j WHERE j.id=${scope.jobId}::uuid AND j.location_id=n.location_id
      AND (j.payload->>'recordId'=n.record_id::text OR EXISTS (
        SELECT 1 FROM studio.studio_knowledge_imports i WHERE i.location_id=n.location_id AND i.record_id=n.record_id
        AND j.id IN (i.body_job_id,i.slides_job_id)
      ))
    )`
    : Prisma.sql`AND n.location_id=${scope.locationId}
      ${scope.recordId ? Prisma.sql`AND n.record_id=${scope.recordId}::uuid` : Prisma.empty}`);

  const notifications = await db.$transaction(async tx => {
    const notices = await tx.$queryRaw<Notice[]>`
      SELECT n.location_id,n.record_id,n.kind,n.ref,n.app,n.actor,n.payload
      FROM studio.studio_knowledge_import_notices n
      WHERE n.delivered_at IS NULL AND n.deliver_after <= clock_timestamp()
      ${filter ?? Prisma.empty}
      ORDER BY n.deliver_after,n.created_at LIMIT 25 FOR UPDATE SKIP LOCKED`;
    const created = [];
    for (const notice of notices) {
      const now = new Date();
      const user = await tx.user.findFirst({
        where: { clerkId: notice.actor, authRealm: notice.app, locationRoles: { some: { locationId: notice.location_id } } },
        select: { id: true, timeZone: true, taskReminderPreference: true,
          locationRoles: { where: { locationId: notice.location_id }, select: { location: { select: { timeZone: true } } } } },
      });
      const preference = user?.taskReminderPreference;
      let outcome = user ? "disabled" : "no_access";
      let deliveryAt = now;
      if (user && (preference?.enabled ?? true) && (preference?.inAppEnabled ?? true)) {
        deliveryAt = deferReminderFromQuietHours(now, user.timeZone ?? user.locationRoles[0]?.location.timeZone ?? "UTC", {
          enabled: preference?.quietHoursEnabled ?? true,
          startHour: preference?.quietHoursStartHour,
          endHour: preference?.quietHoursEndHour,
        });
        if (deliveryAt <= now) {
          const { subject, subjectId, reason, message } = notice.payload;
          const ready = notice.kind === "done" || notice.kind === "review";
          const title = notice.kind === "review" ? "Library import ready to review" : ready ? "Library import complete" : "Library import needs attention";
          const body = ready ? formatImportTaught(notice.payload, subject)
            : message ?? BLOCKED_TEXT[reason ?? ""] ?? "Open the Library item to see what the import needs.";
          const deepLinkUrl = importNotificationTarget(notice.record_id, notice.kind, subjectId, reason);
          created.push(await tx.userNotification.create({ data: {
            userId: user.id, locationId: notice.location_id, type: "studio_library_import", title, body, deepLinkUrl,
            payload: { recordId: notice.record_id, kind: notice.kind, ...(subjectId ? { subjectId } : {}), ...(reason ? { reason } : {}) },
            deliveries: { create: { channel: "in_app", status: "delivered", attemptCount: 1, deliveredAt: now, lastAttemptAt: now } },
          } }));
          outcome = "delivered";
        }
      }
      const deferred = deliveryAt > now;
      await tx.$executeRaw`
        UPDATE studio.studio_knowledge_import_notices SET delivered_at=${deferred ? null : now},
          deliver_after=${deliveryAt},outcome=${deferred ? null : outcome}
        WHERE location_id=${notice.location_id} AND record_id=${notice.record_id}::uuid AND kind=${notice.kind} AND ref=${notice.ref}`;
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
