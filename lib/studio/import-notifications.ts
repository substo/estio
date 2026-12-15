import "server-only";
import { Prisma } from "@prisma/client";
import db from "@/lib/db";
import { getNotificationFeatureFlags } from "@/lib/notifications/feature-flags";
import { publishNotificationRealtimeEvent } from "@/lib/realtime/notification-events";
import { deferReminderFromQuietHours } from "@/lib/tasks/reminder-schedule";
import { BLOCKED_TEXT, formatImportTaught, type ImportResult } from "./import-knowledge-policy";
import { importNotificationTarget, importResultTarget } from "@/lib/notifications/targets";
import { importReviewJobIds } from "./knowledge-update-review-policy";
import { isKnowledgeId } from "./knowledge-policy";
import { importResultsQuery, importRecordVisible } from "./import-results";

type Notice = {
  location_id: string;
  record_id: string;
  kind: "done" | "review" | "failed" | "blocked";
  ref: string;
  app: "estio" | "substo";
  actor: string;
  payload: { subjectId?: string; bindingId?: string; reason?: string; message?: string };
};

async function readNoticeResult(tx: Prisma.TransactionClient, notice: Notice) {
  const { subjectId, bindingId } = notice.payload;
  const reader = { locationId: notice.location_id, app: notice.app, userId: notice.actor };
  const recordId = notice.record_id;
  if (!subjectId || !isKnowledgeId(subjectId)) return null;
  const scope = { subjectId, actor: notice.actor, bindingId: bindingId && isKnowledgeId(bindingId) ? bindingId : undefined };
  if (notice.ref.startsWith("scheduled:")) {
    const jobIds = importReviewJobIds(notice.ref.slice("scheduled:".length));
    if (!bindingId || !isKnowledgeId(bindingId) || jobIds?.length !== 1) return null;
    const [result] = await tx.$queryRaw<ImportResult[]>(importResultsQuery(reader, recordId, { ...scope, bindingId, jobIds }));
    return result?.completed ? result : null;
  }

  const [current] = await tx.$queryRaw<ImportResult[]>(importResultsQuery(reader, recordId, scope));
  // The direct notice names both part pointers at completion.
  const expected = notice.ref.split(":").filter(Boolean);
  if (!current?.completed || expected.length !== current.jobIds.length
    || expected.some(id => !current.jobIds.includes(id))) return null;

  // A later OCR pass or replacement can reuse a previously reported part.
  const prior = await tx.$queryRaw<{ ref: string; runs: string | null }[]>`
    SELECT ref,payload->>'deliveredRuns' AS runs FROM studio.studio_knowledge_import_notices
    WHERE (location_id,record_id,app,actor)=(${reader.locationId},${recordId}::uuid,${reader.app},${reader.userId})
      AND kind IN ('done','review') AND outcome='delivered' AND ref NOT LIKE 'scheduled:%'
      AND payload->>'subjectId'=${subjectId}`;
  const reported = new Set(prior.flatMap(row => (row.runs ?? row.ref).split(":").filter(Boolean)));
  const jobIds = current.jobIds.filter(id => !reported.has(id));
  if (!jobIds.length) return null;
  if (jobIds.length === current.jobIds.length) return current;
  const [result] = await tx.$queryRaw<ImportResult[]>(importResultsQuery(reader, recordId, { ...scope, jobIds }));
  return result ?? null;
}

export async function deliverImportNotifications(scope?: { recordId?: string; locationId: string } | { jobId: string }) {
  const filter = scope && ("jobId" in scope
    ? Prisma.sql`AND EXISTS (
      SELECT 1 FROM studio.studio_jobs j WHERE j.id=${scope.jobId}::uuid AND j.location_id=n.location_id
      AND (n.ref='scheduled:'||j.id::text OR j.payload->>'recordId'=n.record_id::text OR EXISTS (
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
        where: { clerkId: notice.actor, authRealm: notice.app, locationRoles: { some: { locationId: notice.location_id, location: { authRealm: notice.app } } } },
        select: { id: true, timeZone: true, taskReminderPreference: true,
          locationRoles: { where: { locationId: notice.location_id }, select: { location: { select: { timeZone: true } } } } },
      });
      const visible = user && (await tx.$queryRaw<{ visible: boolean }[]>(importRecordVisible({
        locationId: notice.location_id, app: notice.app, userId: notice.actor,
      }, notice.record_id)))[0]?.visible;
      const preference = user?.taskReminderPreference;
      let outcome = visible ? "disabled" : "no_access";
      let deliveryAt = now;
      let deliveredRuns: string | null = null;
      if (user && visible && (preference?.enabled ?? true) && (preference?.inAppEnabled ?? true)) {
        deliveryAt = deferReminderFromQuietHours(now, user.timeZone ?? user.locationRoles[0]?.location.timeZone ?? "UTC", {
          enabled: preference?.quietHoursEnabled ?? true,
          startHour: preference?.quietHoursStartHour,
          endHour: preference?.quietHoursEndHour,
        });
        if (deliveryAt <= now) {
          const { subjectId, reason, message } = notice.payload;
          const ready = notice.kind === "done" || notice.kind === "review";
          const result = ready ? await readNoticeResult(tx, notice) : null;
          if (ready && !result) {
            outcome = "resolved";
          } else {
            const kind = result ? result.taught.review ? "review" : "done" : notice.kind;
            const title = kind === "review" ? "Library import ready to review" : ready ? "Library import complete" : "Library import needs attention";
            const body = result ? formatImportTaught(result.taught, result.subject ?? undefined)
              : message ?? BLOCKED_TEXT[reason ?? ""] ?? "Open the Library item to see what the import needs.";
            const deepLinkUrl = result ? importResultTarget(notice.record_id, result) : importNotificationTarget(notice.record_id, kind, subjectId, reason);
            deliveredRuns = result?.jobIds.join(":") ?? null;
            created.push(await tx.userNotification.create({ data: {
              userId: user.id, locationId: notice.location_id, type: "studio_library_import", title, body, deepLinkUrl,
              payload: { recordId: notice.record_id, kind, ...(subjectId ? { subjectId } : {}), ...(reason ? { reason } : {}),
                ...(deliveredRuns ? { runs: deliveredRuns } : {}), ...(result?.bindingId ? { bindingId: result.bindingId } : {}) },
              deliveries: { create: { channel: "in_app", status: "delivered", attemptCount: 1, deliveredAt: now, lastAttemptAt: now } },
            } }));
            outcome = "delivered";
          }
        }
      }
      const deferred = deliveryAt > now;
      await tx.$executeRaw`
        UPDATE studio.studio_knowledge_import_notices SET delivered_at=${deferred ? null : now},
          deliver_after=${deliveryAt},outcome=${deferred ? null : outcome},
          payload=payload||jsonb_strip_nulls(jsonb_build_object('deliveredRuns',${deliveredRuns}::text))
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
