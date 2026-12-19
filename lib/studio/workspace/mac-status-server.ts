import "server-only";
import { auth } from "@clerk/nextjs/server";
import { Prisma } from "@prisma/client";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { getStudioAccess } from "../access";
import { canManageStudioAi } from "../ai-settings-policy";
import { studioDb } from "../studio-db";
import { describeMac } from "./mac-status";

/** Snapshot of the viewer's own companion connections in the active Location. */
export async function getMacConnectionStatus(locationId: string, expectedSessionId: string) {
  const { userId, sessionId, actor } = await auth();
  if (!userId || !sessionId || sessionId !== expectedSessionId || actor) return null;
  const access = await getStudioAccess(locationId);
  if (!access || access.userId !== userId || access.locationId !== locationId || !canManageStudioAi(access)) return null;
  const { location } = await resolveActiveLocation();
  if (location?.access !== "member" || location.id !== locationId || location.authRealm !== access.app) return null;

  // A stale or draining Mac cannot hide another connected Mac. Keep paired Macs with
  // no current heartbeat in the count so they report offline, rather than unpaired.
  const snapshot = await studioDb.one<{ paired: boolean; seen_at: string | null }>(Prisma.sql`
    select count(*) > 0 as paired,
      max(seen_at) filter (where seen_at <= statement_timestamp()
        and (report->'draining') is distinct from 'true'::jsonb) as seen_at
    from studio.studio_devices
    where location_id = ${access.locationId} and app = ${access.app}
      and created_by = ${access.userId} and revoked_at is null`);
  if (!snapshot) throw new Error("Missing Mac connection snapshot");
  return describeMac(snapshot.paired, snapshot.seen_at);
}
