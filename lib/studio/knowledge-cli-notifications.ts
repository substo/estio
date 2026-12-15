import "server-only";
import { Prisma } from "@prisma/client";
import db from "@/lib/db";
import { getNotificationFeatureFlags } from "@/lib/notifications/feature-flags";
import { publishNotificationRealtimeEvent } from "@/lib/realtime/notification-events";
import { DEVICE_ONLINE_SECONDS } from "./devices-policy";
import { ANALYSIS_SETTINGS_HREF } from "./knowledge-analysis-route-policy";

const type = "studio_knowledge_cli";
const batchSize = 50;
type CliCheck = {
  id: string;
  locationId: string;
  actor: string;
  app: "estio" | "substo";
  userId: string;
  key: string;
  provider: "codex" | "claude";
  version: string;
  model: string | null;
  result: "admitted" | "failed";
  createdAt: Date;
};

function eligibleChecks(check?: CliCheck) {
  // Mirror the inclusive-start, exclusive-end reminder window before applying the batch limit.
  // Order each notice after its predecessor at the column's millisecond precision.
  return Prisma.sql`
    SELECT d.id::text, d.location_id AS "locationId", d.created_by AS actor, d.app, u.id AS "userId",
      c.provider, c.version, c.model, c.result, notice.key,
      greatest(statement_timestamp() AT TIME ZONE 'UTC',
        previous."createdAt" + interval '1 millisecond')::timestamp(3) AS "createdAt"
    FROM studio.studio_devices d
    JOIN public."User" u ON u."clerkId" = d.created_by AND u."authRealm" = d.app::public."AuthRealm"
    JOIN public."UserLocationRole" m ON m."userId" = u.id AND m."locationId" = d.location_id
    JOIN public."Location" l ON l.id = m."locationId" AND l."authRealm" = u."authRealm"
    LEFT JOIN public."UserTaskReminderPreference" p ON p."userId" = u.id
    CROSS JOIN LATERAL (
      SELECT DISTINCT ON (provider, version, model) row->>'provider' AS provider, row->>'version' AS version,
        row->>'result' AS result, row->>'model' AS model
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d.report->'knowledgeCliChecks') = 'array'
        THEN d.report->'knowledgeCliChecks' ELSE '[]' END) WITH ORDINALITY AS checks(row, position)
      WHERE position <= 4
        AND row->>'provider' IN ('codex', 'claude') AND row->>'result' IN ('admitted', 'failed', 'checking')
        AND row->>'version' ~ '^[0-9]{1,5}[.][0-9]{1,5}[.][0-9]{1,5}([-+][A-Za-z0-9_.-]{1,30})?$'
        AND (NOT row ? 'model' OR (jsonb_typeof(row->'model') = 'string'
          AND row->>'model' ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$'))
      ORDER BY provider, version, model, position
    ) c
    CROSS JOIN LATERAL (
      SELECT concat_ws(':', d.id, c.provider, c.version, c.result, c.model) AS key,
        concat_ws(':', d.id, c.provider, c.version,
          CASE WHEN c.result = 'admitted' THEN 'failed' ELSE 'admitted' END, c.model) AS opposite_key
    ) notice
    LEFT JOIN LATERAL (
      SELECT n.payload->>'key' AS key, n."createdAt"
      FROM public."UserNotification" n
      WHERE n."userId" = u.id AND n."locationId" = d.location_id AND n.type = ${type}
        AND n.payload->>'key' IN (notice.key, notice.opposite_key)
      ORDER BY n."createdAt" DESC, n.id DESC
      LIMIT 1
    ) previous ON true
    CROSS JOIN LATERAL (
      SELECT coalesce(u."timeZone", l."timeZone", 'UTC') AS zone,
        greatest(0, least(23, coalesce(p."quietHoursStartHour", 21))) AS start_hour,
        greatest(0, least(23, coalesce(p."quietHoursEndHour", 8))) AS end_hour
    ) quiet
    CROSS JOIN LATERAL (
      SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_timezone_names z WHERE lower(z.name) = lower(quiet.zone))
        THEN extract(hour FROM statement_timestamp() AT TIME ZONE quiet.zone)
      END AS local_hour
    ) clock
    WHERE d.revoked_at IS NULL
      AND c.result IN ('admitted', 'failed')
      AND d.seen_at BETWEEN statement_timestamp() - interval '1 day' AND statement_timestamp()
      AND p.enabled IS DISTINCT FROM false AND p."inAppEnabled" IS DISTINCT FROM false
      AND (p."quietHoursEnabled" = false OR CASE
        WHEN quiet.start_hour < quiet.end_hour THEN clock.local_hour NOT BETWEEN quiet.start_hour AND quiet.end_hour - 1
        WHEN quiet.start_hour > quiet.end_hour THEN clock.local_hour BETWEEN quiet.end_hour AND quiet.start_hour - 1
        ELSE false
      END)
      AND CASE WHEN c.result = 'failed' AND c.model IS NOT NULL THEN
        d.processing_enabled AND NOT d.paused AND d.report->>'draining' IS DISTINCT FROM 'true'
        AND d.seen_at > statement_timestamp() - make_interval(secs => ${DEVICE_ONLINE_SECONDS}::int)
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(studio.studio_device_local_ai_route(d, 'research')->'candidates') AS step
          WHERE step->>'kind' = 'device_' || c.provider AND step->>'model' = c.model
        )
      ELSE true END
      AND previous.key IS DISTINCT FROM notice.key
      ${check ? Prisma.sql`
        AND d.id = ${check.id}::uuid AND d.location_id = ${check.locationId}
        AND d.app = ${check.app} AND d.created_by = ${check.actor}
        AND u.id = ${check.userId} AND notice.key = ${check.key}
        FOR SHARE OF d, u, m, l NOWAIT
      ` : Prisma.empty}`;
}

async function deliverCheck(check: CliCheck) {
  // Both results share the same lock so each transaction sees the previous committed notice.
  const stream = JSON.stringify([type, check.app, check.userId, check.locationId, check.id, check.provider, check.version, check.model]);
  return db.$transaction(async tx => {
    const [lock] = await tx.$queryRaw<{ acquired: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(hashtextextended(${stream}, 0)) AS acquired`;
    if (!lock?.acquired) return;
    // Re-read the scoped observation and delivery state after acquiring the deduplication lock.
    const [current] = await tx.$queryRaw<CliCheck[]>(eligibleChecks(check));
    if (!current) return;

    const { id, userId, locationId, provider, version, result, model, key } = current;
    const label = provider === "codex" ? "Codex" : "Claude";
    const failed = result === "failed";
    const modelFailed = failed && model !== null;
    const now = new Date();
    return tx.userNotification.create({ data: {
      userId, locationId, type, createdAt: current.createdAt,
      title: failed ? `${label} update needs a Knowledge check` : `${label} update is ready for Knowledge`,
      body: modelFailed
        ? `${label} ${version} did not pass the Knowledge check with ${model}. Choose another subscription model or Research connection in AI settings.`
        : failed
          ? `${label} ${version} did not pass the restricted Knowledge check. Open Computer settings to check the connection. Knowledge uses the next eligible Research connection or waits.`
          : `${label} ${version}${model ? ` with ${model}` : ""} passed the restricted tool check and can run Knowledge jobs when selected in AI settings.`,
      deepLinkUrl: modelFailed ? ANALYSIS_SETTINGS_HREF : `/settings/computer?from=studio#knowledge-cli-${id}`,
      payload: { key, provider, version, result },
      deliveries: { create: { channel: "in_app", status: "delivered", attemptCount: 1, deliveredAt: now, lastAttemptAt: now } },
    } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

export async function deliverKnowledgeCliNotifications() {
  // Give each owner one attempt before spending the next slot on the same owner.
  // Vary the order among owners with the same position when the backlog exceeds the batch.
  const checks = await db.$queryRaw<CliCheck[]>`
    SELECT * FROM (
      SELECT eligible.*, row_number() OVER (PARTITION BY "userId" ORDER BY id, key) AS owner_position
      FROM (${eligibleChecks()}) eligible
    ) ranked
    ORDER BY owner_position, random()
    LIMIT ${batchSize}`;

  const notifications = [];
  let failed = false;
  for (const check of checks) {
    try {
      const notification = await deliverCheck(check);
      if (notification) notifications.push(notification);
    } catch {
      failed = true;
    }
  }
  if (failed) console.warn("Some Knowledge CLI notices could not be saved.");
  if (!getNotificationFeatureFlags().notificationSse) return;
  await Promise.allSettled(notifications.map(notification => publishNotificationRealtimeEvent({
    userId: notification.userId, locationId: notification.locationId, type: "notification.created",
    payload: { notificationId: notification.id, title: notification.title, body: notification.body,
      deepLinkUrl: notification.deepLinkUrl, type: notification.type, locationId: notification.locationId,
      createdAt: notification.createdAt.toISOString() },
  })));
}
