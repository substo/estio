import db from "@/lib/db";
import { Prisma } from "@prisma/client";
import { createStudioDb } from "@/lib/studio/db";
import { safeDeviceCapabilities } from "@/lib/studio/devices-policy";
import type { AiRoutedOperation } from "./workflow-capabilities";
import type { AiConnections } from "./connections-model";
import { loadAiConnections, type AiDeviceRow } from "./connections-store";

/**
 * The one answer to "which AI can this Location use?". Callers pass a Location they have already authorised; no secret
 * value is read or returned, only whether each connection exists, its status and its models. Every Mac in the Location is
 * listed with its owner so routing can pick only the requester's own (see lib/ai/routing.ts); strip owners before display.
 */
const studioDb = createStudioDb(db);

export async function getAiConnections(locationId: string, operation?: AiRoutedOperation): Promise<AiConnections> {
  const requiredCapability = operation === "knowledge_code" ? "knowledgeCodeVersion"
    : operation === "knowledge_learn_project" ? "knowledgeLearnProjectVersion"
    : operation === "knowledge_local_project" ? "knowledgeUpdatePrecisionVersion"
    : operation === "knowledge_curate" ? "knowledgeCuratorVersion"
    : operation === "knowledge_synthesis" ? "knowledgeSynthesisVersion"
    : operation === "knowledge_web_research" ? "knowledgeWebResearchVersion"
    : operation === "knowledge_triage" ? "knowledgeTriageVersion" : null;
  return loadAiConnections(locationId, {
    listDevices: () => studioDb.rows<AiDeviceRow>(Prisma.sql`
      select id, name, created_by, revoked_at, paused, processing_enabled, seen_at, report from studio.studio_devices t
      where location_id = ${locationId} and revoked_at is null
      ${requiredCapability ? Prisma.sql`and report->>${requiredCapability}='1'` : Prisma.empty} order by seen_at desc nulls last limit 20`),
    safeCapabilities: safeDeviceCapabilities,
  });
}
