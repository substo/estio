import "server-only";
import { auth } from "@clerk/nextjs/server";
import { Prisma } from "@prisma/client";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { getStudioAccess } from "../access";
import { canManageStudioAi } from "../ai-settings-policy";
import { studioDb } from "../studio-db";
import { describeMac, type MacStatusInput } from "./mac-status";

/** Read the requester's last report only. Prefer the Mac that basic video assembly would select. */
export async function getMacVideoStatus(locationId: string) {
  const { userId, actor } = await auth();
  if (!userId || actor) return null;
  const access = await getStudioAccess(locationId);
  if (!access || access.userId !== userId || access.locationId !== locationId || !canManageStudioAi(access)) return null;
  const { location } = await resolveActiveLocation();
  if (location?.access !== "member" || location.id !== locationId || location.authRealm !== access.app) return null;
  const device = await studioDb.one<MacStatusInput>(Prisma.sql`
    select seen_at, processing_enabled, paused, allowed_kinds,
      desired_config#>'{features,text}' as text_enabled,
      (config_version = applied_config_version and config_status = 'applied') as setup_applied,
      jsonb_build_object(
        'handlers', report->'handlers', 'videoAssembly', report->'videoAssembly',
        'draining', report->'draining', 'processingBlocked', report->'processingBlocked',
        'claude', report->'claude', 'capacity', report->'capacity',
        'nativeSubscriptionVersion', report->'nativeSubscriptionVersion',
        'nativeRetryAt', report->'nativeRetryAt', 'usage', report->'usage'
      ) as report
    from studio.studio_devices
    where location_id = ${access.locationId} and app = ${access.app}
      and created_by = ${access.userId} and revoked_at is null
    order by coalesce(processing_enabled and 'studio.video_assemble' = any(allowed_kinds)
      and report->'handlers' ? 'studio.video_assemble' and report#>>'{videoAssembly,ready}' = 'true', false) desc,
      seen_at desc nulls last, created_at desc, id limit 1`);
  return describeMac(device);
}
