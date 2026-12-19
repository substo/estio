import { auth } from "@clerk/nextjs/server";
import { notFound } from "next/navigation";
import { crmVocabulary } from "@/lib/branding/crm-vocabulary";
import { getPlatformProfile } from "@/lib/platform/profile";
import { automationReportSchema, canEditAutomation } from "@/lib/studio/automation-policy";
import { readAutomationConfig } from "@/lib/studio/automation-settings";
import { DEVICE_ONLINE_SECONDS, deviceProcessingBlock } from "@/lib/studio/devices-policy";
import { getStudioDevices } from "@/lib/studio/devices";
import { hasStudioSecretsKey } from "@/lib/studio/secrets";
import { providerAppSummary } from "@/lib/studio/trends/connections/config";
import { getTrendsInboxAccess } from "@/lib/studio/trends/inbox";
import { sameYoutubePrincipal } from "@/lib/studio/youtube-consumer-policy";
import { requireSettingsContext } from "../_components/context";
import { AutomationSettingsView } from "./view";

export const metadata = { title: "Automation" };

export default async function AutomationPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const { access, tenantHost } = await requireSettingsContext();
  if (tenantHost) notFound();
  if (!access) return null;
  const [identity, config, devices, params, profile, trendsAccess] = await Promise.all([
    auth(), readAutomationConfig(access.locationId), getStudioDevices(access.locationId), searchParams, getPlatformProfile(),
    getTrendsInboxAccess(access.locationId).catch(() => null),
  ]);
  const from = params.from === "studio" || params.from === "crm" ? params.from : null;
  const macs = devices?.devices.filter(device => !device.revoked_at && /^(?:darwin|macos|mac)$/i.test(device.platform ?? "")).map(({ id, name, online, last_seen_at, paused, processingEnabled, capabilities, config }) => ({
    id, name, online, paused, processingEnabled,
    onlineUntil: online && last_seen_at ? Date.parse(last_seen_at) + DEVICE_ONLINE_SECONDS * 1000 : null,
    workingHours: config.value.resources?.workingHours ?? null,
    processingBlock: deviceProcessingBlock(capabilities),
    report: automationReportSchema.safeParse(capabilities.automation).data ?? null,
  })) ?? [];
  const discovery = sameYoutubePrincipal(profile, { brand: access.app, userId: access.userId });
  const trends = trendsAccess?.member === true && trendsAccess.available;
  const connections = discovery && trends && hasStudioSecretsKey()
    ? (["meta", "tiktok"] as const).filter(provider => providerAppSummary(access.app, provider).configured)
    : [];

  return <AutomationSettingsView locationId={access.locationId} locationName={access.locationName}
    tenantTitle={crmVocabulary(access.app).tenantTitle} config={config} macs={macs} from={from}
    links={{ discovery, trends, connections }} timeZone={access.timeZone ?? null} now={Date.now()}
    canEdit={canEditAutomation(access.role, tenantHost, Boolean(identity.actor))} />;
}
