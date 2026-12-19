import { auth } from "@clerk/nextjs/server";
import { notFound } from "next/navigation";
import { crmVocabulary } from "@/lib/branding/crm-vocabulary";
import { automationReportSchema, canEditAutomation } from "@/lib/studio/automation-policy";
import { readAutomationConfig } from "@/lib/studio/automation-settings";
import { deviceProcessingBlock } from "@/lib/studio/devices-policy";
import { getStudioDevices } from "@/lib/studio/devices";
import { requireSettingsContext } from "../_components/context";
import { AutomationSettingsView } from "./view";

export const metadata = { title: "Automation" };

export default async function AutomationPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const { access, tenantHost } = await requireSettingsContext();
  if (tenantHost) notFound();
  if (!access) return null;
  const [identity, config, devices, params] = await Promise.all([
    auth(), readAutomationConfig(access.locationId), getStudioDevices(access.locationId), searchParams,
  ]);
  const from = params.from === "studio" || params.from === "crm" ? params.from : null;
  const macs = devices?.devices.filter(device => !device.revoked_at && /^(?:darwin|macos|mac)$/i.test(device.platform ?? "")).map(({ id, name, online, paused, processingEnabled, capabilities, config }) => ({
    id, name, online, paused, processingEnabled, workingHours: config.value.resources?.workingHours ?? null, processingBlock: deviceProcessingBlock(capabilities), report: automationReportSchema.safeParse(capabilities.automation).data ?? null,
  })) ?? [];

  return <AutomationSettingsView locationId={access.locationId} locationName={access.locationName}
    tenantTitle={crmVocabulary(access.app).tenantTitle} config={config} macs={macs} from={from}
    canEdit={canEditAutomation(access.role, tenantHost, Boolean(identity.actor))} />;
}
