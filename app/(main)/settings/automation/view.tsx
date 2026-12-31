"use client";

import { CalendarClock, ListTodo, MonitorCog, RefreshCw } from "lucide-react";
import { FormPage } from "@/components/form/content";
import { FormButton, FormButtonLink } from "@/components/form/button";
import { studioSchedulesHref } from "@/lib/studio/automation-policy";
import type { AutomationDashboard } from "@/lib/studio/automation-dashboard";
import { SettingsCard, SettingsPage } from "../_components/settings-ui";
import { useAutomationDashboard } from "./use-automation-dashboard";
import { AutomationQueue, SettingsVersionNotice } from "./automation-queue";
import { MacStatus } from "./mac-status";
import { PacingForm } from "./pacing-form";

export type AutomationLinks = {
  discovery: boolean;
  trends: boolean;
  connections: readonly ("meta" | "tiktok")[];
};

export function AutomationSettingsView({ locationId, locationName, tenantTitle, initial, canEdit, from, links }: {
  locationId: string;
  locationName: string;
  tenantTitle: string;
  initial: AutomationDashboard;
  canEdit: boolean;
  from: "crm" | "studio" | null;
  links: AutomationLinks;
}) {
  const live = useAutomationDashboard(locationId, initial);
  // Once access changes, remove all navigation and controls bound to the previous selection.
  if (!live) return <FormPage width="form"><h1 className="fm-title fm-title--compact">Automation</h1><AutomationQueue live={null} /></FormPage>;
  const { snapshot, now, stale } = live;
  const { macs, moreMacs } = snapshot;
  const config = canEdit ? live.formConfig : snapshot.config;
  const origin = from ? `?from=${from}` : "";
  const devicesHref = `/settings/computer${origin}`;
  return <SettingsPage width="page" title="Automation" lead={<span className="[overflow-wrap:anywhere]">Mac protection and activity limits for <bdi>{locationName}</bdi>.</span>}
    actions={<>
      <FormButtonLink size="sm" href={`${studioSchedulesHref}${origin}`} icon={<CalendarClock className="hidden size-4 sm:inline" aria-hidden="true" />}>Studio Schedules</FormButtonLink>
      <FormButtonLink size="sm" href={`/studio/jobs${origin}`} icon={<ListTodo className="hidden size-4 sm:inline" aria-hidden="true" />}>Jobs</FormButtonLink>
      <FormButtonLink size="sm" href={devicesHref} icon={<MonitorCog className="hidden size-4 sm:inline" aria-hidden="true" />}>Devices</FormButtonLink>
    </>}>
    <AutomationQueue live={live} />
    <SettingsCard id="pacing-macs" title="Paired Mac protection" help={macs.length ? "Check holds and confirm which Macs have applied the saved limits." : undefined}
      actions={macs.length > 0 && !stale ? <FormButton size="sm" variant="surface" onClick={live.refresh}
        icon={<RefreshCw className="size-4" aria-hidden="true" />}>Refresh status</FormButton> : undefined}>
      {macs.length > 0 ? <ul className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(min(100%,21rem),1fr))]">
        {macs.map(device => <MacStatus key={device.id} device={device} devicesHref={devicesHref} now={now} stale={stale} />)}
      </ul> : <p className="fm-body">No Macs are paired with this {tenantTitle}. <a className="fm-link" href={devicesHref}>Open Devices</a> to see pairing instructions.</p>}
      {moreMacs && <p className="fm-meta">Showing the first {macs.length} paired Macs.</p>}
    </SettingsCard>
    <SettingsCard id="youtube-pacing" title="Pacing and hourly limits"
      help="Each paired Mac applies these limits. Hourly limits count jobs in the previous 60 minutes.">
      {!canEdit ? <p className="fm-meta">Sign in as an admin for this {tenantTitle} to change these settings.</p> : null}
      {canEdit && <SettingsVersionNotice live={live} />}
      <fieldset className="grid min-w-0 gap-3" disabled={live.awaitingSave}>
        <legend className="sr-only">Pacing and hourly limits</legend>
        <PacingForm key={locationId} locationId={locationId} config={config} canEdit={canEdit}
          onSavedAction={live.onSaved} awaitingSave={live.awaitingSave} />
      </fieldset>
      <details>
        <summary className="fm-body w-fit cursor-pointer rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-form-accent">How pacing works</summary>
        <div className="mt-2 grid gap-2 fm-meta">
          <p>Manual Fetch comments counts as one job across yt-dlp and Chrome. Comments read during an import or Fetch details count with that job.</p>
          <p>The Mac measures rows, requests, operations and time spent fetching. Larger workloads can use more of the configured interval.</p>
          <p>The wait starts when a job finishes. If you spend the full interval reading, the Mac can accept another job when the other limits allow it.</p>
        </div>
      </details>
    </SettingsCard>
    <SettingsCard id="other-automation-controls" title="Discovery and Trends"
      help="Discovery searches and Trends monitoring use separate controls.">
      {links.discovery || links.trends || links.connections.length > 0 ? <div className="flex flex-wrap gap-2">
        {links.discovery ? <FormButtonLink size="sm" variant="surface" href={`/studio/youtube${origin}`}>YouTube Discovery</FormButtonLink> : null}
        {links.trends ? <FormButtonLink size="sm" variant="surface" href={`/studio/library?view=trends${from ? `&from=${from}` : ""}`}>Studio Trends</FormButtonLink> : null}
        {links.connections.map(provider => <FormButtonLink key={provider} size="sm" variant="surface" href={`/account/connections${origin}#${provider}-trends`}>
          {provider === "meta" ? "Meta connection" : "TikTok connection"}
        </FormButtonLink>)}
      </div> : null}
    </SettingsCard>
  </SettingsPage>;
}
