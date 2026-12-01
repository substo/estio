import "server-only";
import { Prisma } from "@prisma/client";
import { getStudioAccess } from "./access";
import { resolveStudioTextCommand } from "./text-route";
import { studioDb } from "./studio-db";

export async function videoWebResearchAvailable(access: NonNullable<Awaited<ReturnType<typeof getStudioAccess>>>) {
  const d = await studioDb.one<{ ready: boolean }>(Prisma.sql`
    SELECT EXISTS (SELECT 1 FROM studio.studio_devices d
    WHERE d.location_id=${access.locationId} AND d.app=${access.app} AND d.created_by=${access.userId}
      AND d.revoked_at IS NULL AND NOT d.paused AND d.processing_enabled
      AND d.seen_at BETWEEN clock_timestamp()-interval '90 seconds' AND clock_timestamp()
      AND COALESCE(d.report->>'draining','false')='false'
      AND 'studio.video_assemble'=ANY(d.allowed_kinds) AND d.report->'handlers' ? 'studio.video_assemble'
      AND d.report->>'knowledgeWebResearchVersion'='1' AND d.report#>>'{videoAssembly,ready}'='true'
      AND d.report#>>'{claude,ready}'='true' AND d.report#>>'{claude,loginMethod}'='claudeai') AS ready`);
  return d?.ready === true;
}

export async function knowledgeWebResearchAvailable(locationId: string, workflow: "video" | "text"): Promise<boolean> {
  const access = await getStudioAccess(locationId);
  if (!access) return false;
  if (workflow === "video") return videoWebResearchAvailable(access);
  return resolveStudioTextCommand(access, "script_brief", { provider: "subscription", researchScope: "internal_and_web" }).then(() => true, () => false);
}
