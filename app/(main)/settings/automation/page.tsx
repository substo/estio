import { auth } from "@clerk/nextjs/server";
import { notFound } from "next/navigation";
import { crmVocabulary } from "@/lib/branding/crm-vocabulary";
import { getPlatformProfile } from "@/lib/platform/profile";
import { canEditAutomation } from "@/lib/studio/automation-policy";
import { readAutomationDashboard } from "@/lib/studio/automation-dashboard-read";
import { hasStudioSecretsKey } from "@/lib/studio/secrets";
import { providerAppSummary } from "@/lib/studio/trends/connections/config";
import { getTrendsInboxAccess } from "@/lib/studio/trends/inbox";
import { sameYoutubePrincipal } from "@/lib/studio/youtube-consumer-policy";
import { requireSettingsContext } from "../_components/context";
import { AutomationSettingsView } from "./view";

export const metadata = { title: "Automation" };

export default async function AutomationPage() {
  const { access, tenantHost } = await requireSettingsContext();
  if (tenantHost) notFound();
  if (!access) return null;
  const [identity, initial, profile, trendsAccess] = await Promise.all([
    auth(), readAutomationDashboard(access.locationId), getPlatformProfile(),
    getTrendsInboxAccess(access.locationId).catch(() => null),
  ]);
  if (!initial) notFound();
  const discovery = sameYoutubePrincipal(profile, { brand: access.app, userId: access.userId });
  const trends = trendsAccess?.member === true && trendsAccess.available;
  const connections = discovery && trends && hasStudioSecretsKey()
    ? (["meta", "tiktok"] as const).filter(provider => providerAppSummary(access.app, provider).configured)
    : [];

  return <AutomationSettingsView key={access.locationId} locationId={access.locationId} locationName={access.locationName}
    tenantTitle={crmVocabulary(access.app).tenantTitle} initial={initial}
    links={{ discovery, trends, connections }}
    canEdit={canEditAutomation(access.role, tenantHost, Boolean(identity.actor))} />;
}
