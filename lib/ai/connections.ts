import db from "@/lib/db";
import { Prisma } from "@prisma/client";
import { createStudioDb } from "@/lib/studio/db";
import { safeDeviceCapabilities } from "@/lib/studio/devices-policy";
import { AI_DEVICE_ADAPTERS, type AiRoutedOperation } from "./workflow-capabilities";
import type { AiConnections } from "./connections-model";
import { loadAiConnections, type AiDeviceRow } from "./connections-store";

/**
 * The one answer to "which AI can this Location use?". Callers pass a Location they have already authorised; no secret
 * value is read or returned, only whether each connection exists, its status and its models. Every Mac in the Location is
 * listed with its owner so routing can pick only the requester's own (see lib/ai/routing.ts); strip owners before display.
 */
const studioDb = createStudioDb(db);
type DeviceRouteRow = AiDeviceRow & {
  allowed_kinds: string[];
  config_status: string;
  config_version: number;
  applied_config_version: number;
  desired_config: { textProvider?: string; textModel?: string; features?: { text?: boolean } } | null;
};

export async function getAiConnections(locationId: string, operation?: AiRoutedOperation): Promise<AiConnections> {
  const adapter = operation && AI_DEVICE_ADAPTERS[operation];
  const devices = await studioDb.rows<DeviceRouteRow>(Prisma.sql`
    select t.id, t.name, t.created_by, t.revoked_at, t.paused, t.processing_enabled, t.seen_at, t.report,
      t.allowed_kinds, t.config_status, t.config_version, t.applied_config_version, t.desired_config
    from studio.studio_devices t
    where t.location_id = ${locationId} and t.revoked_at is null
      and exists (select from studio.studio_location_members m
        where (m.location_id,m.location_app,m.clerk_user_id)=(t.location_id,t.app,t.created_by))
    order by t.seen_at desc nulls last, t.id`);
  const result = await loadAiConnections(locationId, { listDevices: async () => devices, safeCapabilities: safeDeviceCapabilities });
  const byId = new Map(devices.map(device => [device.id, device]));
  return {
    ...result,
    connections: result.connections?.map(connection => {
      if (!connection.deviceId || connection.status !== "ready") return connection;
      const device = byId.get(connection.deviceId);
      const report = device?.report;
      const config = device?.desired_config;
      if (connection.kind === "device_ollama") {
        const ready = (!operation || operation === "knowledge_paste") && device?.allowed_kinds.includes("studio.text_run") &&
          device.config_status === "applied" && device.config_version === device.applied_config_version && config?.features?.text === true &&
          report?.knowledgeAgentBudgetVersion === 1 && report?.knowledgeAgentPasteVersion === 2 &&
          Array.isArray(report.handlers) && report.handlers.includes("studio.knowledge_agent");
        return ready ? connection : { ...connection, status: "unavailable", reason: "Turn on Text work and apply Setup on this Mac." };
      }
      if (!adapter) return connection;
      const provider = connection.kind === "device_codex" ? "codex" : "claude";
      const handles = Array.isArray(report?.handlers) && report.handlers.includes(adapter.handler);
      const supported = !adapter.capability || adapter.versions?.includes(String(report?.[adapter.capability]));
      const text = adapter.handler === "studio.text_run" || adapter.handler === "studio.reply_setup" || adapter.handler === "studio.reply_draft";
      const permission = text || adapter.knowledgeRuntime ? "studio.text_run" : "studio.onboarding_research";
      if (!device?.allowed_kinds.includes(permission)) {
        return { ...connection, status: "unavailable", reason: "Allow this type of work in Settings → Devices → Computer." };
      }
      if (text && (config?.features?.text !== true || device.config_status !== "applied" ||
        device.config_version !== device.applied_config_version)) {
        return { ...connection, status: "unavailable", reason: "Turn on Text work and apply Setup on this Mac." };
      }
      if (text && report?.textRouteVersion !== 1 && config?.textProvider !== provider) {
        return { ...connection, status: "unavailable", reason: "Update the Studio companion to use this subscription from the Location order." };
      }
      if (!handles || !supported || (!text && report?.deviceAiRouteVersion !== 1)) {
        return { ...connection, status: "unavailable", reason: "Update the Studio companion to run this operation." };
      }
      if (adapter.knowledgeRuntime && report?.knowledgeAgentBudgetVersion !== 1) {
        return { ...connection, status: "unavailable", reason: "Update the Studio companion to use Knowledge run limits." };
      }
      if (adapter.knowledgeRuntime && !(Array.isArray(report?.knowledgeAgentProviders) && report.knowledgeAgentProviders.includes(provider))) {
        return { ...connection, status: "unavailable", reason: "The subscription must pass the Knowledge compatibility check." };
      }
      return { ...connection, defaultModel: config?.textProvider === provider ? config.textModel ?? null : null };
    }),
  };
}
