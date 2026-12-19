import "server-only";
import { auth } from "@clerk/nextjs/server";
import { Prisma } from "@prisma/client";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { getStudioAccess } from "@/lib/studio/access";
import { deviceOnline } from "@/lib/studio/devices-policy";
import { studioDb } from "@/lib/studio/studio-db";
import { loadLocationChatGptConnection, loadPersonalChatGptConnection } from "./connections-store";
import { locationChatGptUsage, pairedSubscriptionUsage } from "./subscription-usage";

type DeviceUsageRow = { name: string; seen_at: string | null; report: Record<string, unknown> };

/** Read heartbeat snapshots for the signed-in member's own Macs. */
export async function loadSubscriptionUsage(locationId: string) {
  const { userId, actor } = await auth();
  if (!userId || actor) return [];
  const [access, active] = await Promise.all([getStudioAccess(locationId), resolveActiveLocation()]);
  if (!access || access.userId !== userId || active.status !== "authorized" ||
      active.user?.clerkId !== userId || active.location?.id !== locationId || active.location.authRealm !== access.app) return [];
  const [devices, chatGpt, personal] = await Promise.all([
    studioDb.rows<DeviceUsageRow>(Prisma.sql`
      select t.name, t.seen_at, jsonb_build_object(
        'codex', t.report->'codex', 'claude', t.report->'claude', 'draining', t.report->'draining',
        'usage', t.report->'usage', 'claudeUsage', t.report->'claudeUsage'
      ) as report
      from studio.studio_devices t
      where t.location_id = ${access.locationId} and t.app = ${access.app}
        and t.created_by = ${access.userId} and t.revoked_at is null
        and exists (select from studio.studio_location_members m
          where (m.location_id, m.location_app, m.clerk_user_id) = (t.location_id, t.app, t.created_by))
      order by t.seen_at desc nulls last, t.id limit 100`),
    access.role === "ADMIN" ? loadLocationChatGptConnection(access.locationId) : null,
    loadPersonalChatGptConnection(active.user.id).catch(() => null),
  ]);

  const now = Date.now();
  const usage = devices.flatMap(device =>
    pairedSubscriptionUsage(device.name, device.report, deviceOnline(device.seen_at, device.report, now), now));
  if (personal) {
    usage.push({ ...locationChatGptUsage(personal.usageLimits, personal.verifiedAt, now), provider: "personal" });
  }
  if (chatGpt?.enabled && chatGpt.health === "connected" && chatGpt.hasCredential) {
    usage.push(locationChatGptUsage(chatGpt.usageLimits, chatGpt.verifiedAt, now));
  }
  return usage;
}
