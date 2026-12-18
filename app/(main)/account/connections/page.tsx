import { crmVocabulary } from "@/lib/branding/crm-vocabulary";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getProfileYoutubeSummary } from "@/lib/google/profile-youtube";
import { isStudioProviderUnavailable } from "@/lib/studio/rest";
import { StudioUnavailable } from "@/app/(main)/studio/_components/studio-unavailable";
import { getStudioShellData } from "@/app/(main)/studio/_components/studio-shell-data";
import { SettingsShell } from "@/app/(main)/settings/_components/settings-nav";
import { visibleSettingsSections } from "@/app/(main)/settings/_components/sections";
import { SettingsCard, SettingsPage } from "@/app/(main)/settings/_components/settings-ui";
import { FormButton } from "@/components/form";
import { getTrendsCardsData } from "@/lib/studio/trends/connections/page-data";
import { TrendsConnectionCards } from "./_components/trends-connection-cards";

export const metadata = { title: "My connections" };
export const dynamic = "force-dynamic";
export default async function ProfileConnectionsPage({ searchParams }: { searchParams: Promise<{ youtube?: string; trends?: string }> }) {
  let result: Awaited<ReturnType<typeof getProfileYoutubeSummary>>;
  // Profile connections are stored in Studio's database.
  try { result = await getProfileYoutubeSummary(); }
  catch (error) { if (isStudioProviderUnavailable(error)) return <StudioUnavailable />; throw error; }
  if (!result) notFound();
  const query = await searchParams;
  const status = query.youtube;
  let trends: Awaited<ReturnType<typeof getTrendsCardsData>>;
  try { trends = await getTrendsCardsData(result.profile); }
  catch (error) { if (isStudioProviderUnavailable(error)) return <StudioUnavailable />; throw error; }
  const shell = await getStudioShellData();
  const brand = result.profile.brand === "estio" ? "Estio" : "Substo";
  const vocabulary = crmVocabulary(result.profile.brand);
  const content = <SettingsPage
    title="My connections"
    lead={<>Accounts you authorise {brand} to use for your profile.{result.profile.brand === "estio" && shell?.activeLocationId ? <> <Link href="/settings/integrations" className="fm-link">Location integrations</Link></> : null}</>}>
    <SettingsCard title="Google · YouTube"
      help={`Use this connection to read subscriptions for personal discovery. Share it with a ${vocabulary.tenant} below to let its admins use it for approved Trends monitoring.`}>
      <div className="fm-set-row">
        <div className="fm-set-text">
          <span className={result.connectedAt ? "fm-tag fm-tag--ok" : "fm-tag"}>{result.connectedAt ? "Connected" : "Not connected"}</span>
          {result.connectedAt ? <p className="fm-meta">Connected {result.connectedAt}</p> : null}
        </div>
      </div>
      {status === "connected" || status === "removed" ? <p role="status" className="fm-set-status">{status === "connected" ? "YouTube connected to your profile." : "Saved YouTube access removed from this profile."}</p>
        : status ? <p role="alert" className="fm-set-status fm-set-status--error">Could not connect. Check server configuration and consent, then try again from your own account.</p> : null}
      {result.configured ? <form action="/account/connections/google-youtube/start" method="post" className="space-y-3">
        <label className="flex gap-2 text-sm"><input type="checkbox" name="consent" value="yes" required />I authorize this app to read my YouTube subscriptions for my personal discovery.</label>
        <FormButton type="submit" variant="primary">{result.connectedAt ? "Reconnect Google" : "Connect Google"}</FormButton>
      </form> : <p className="fm-meta">Google OAuth and encrypted profile storage must be configured before connecting.</p>}
      {result.connectedAt ? <form action="/account/connections/google-youtube/remove" method="post" className="space-y-3">
        <FormButton type="submit" variant="ghost">Remove connection</FormButton>
        <p className="fm-meta">Removal deletes the saved YouTube credential and pending consent. It also stops its team shares. Your research notes and other Google integrations stay available. To revoke the app’s Google grant, use <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer" className="fm-link">Google account permissions</a>.</p>
      </form> : null}
    </SettingsCard>
    <TrendsConnectionCards data={trends} status={query.trends} brand={brand} tenant={vocabulary.tenant} tenants={vocabulary.tenants} tenantsTitle={vocabulary.tenantsTitle} />
    <p className="fm-meta">Planned: Threads, LinkedIn, X and more.</p>
  </SettingsPage>;
  if (!shell) return content;
  const role = shell.activeLocationId ? (shell.locationAdmin ? "ADMIN" : "MEMBER") : null;
  return <Suspense>
    <SettingsShell shell={shell} tenantHost={false} sections={visibleSettingsSections(shell.app, role, false)}>
      {content}
    </SettingsShell>
  </Suspense>;
}
