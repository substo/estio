import { CalendarClock, ListTodo, MonitorCog } from "lucide-react";
import { FormButtonLink } from "@/components/form/button";
import { studioSchedulesHref, type AutomationConfig } from "@/lib/studio/automation-policy";
import { SettingsCard, SettingsPage } from "../_components/settings-ui";
import { MacStatus, RefreshMacStatus, type AutomationMac } from "./mac-status";
import { PacingForm } from "./pacing-form";

export type AutomationLinks = {
  discovery: boolean;
  trends: boolean;
  connections: readonly ("meta" | "tiktok")[];
};

export function AutomationSettingsView({ locationId, locationName, tenantTitle, config, canEdit, macs, from, links, timeZone, now }: {
  locationId: string;
  locationName: string;
  tenantTitle: string;
  config: AutomationConfig;
  canEdit: boolean;
  macs: AutomationMac[];
  from: "crm" | "studio" | null;
  links: AutomationLinks;
  timeZone: string | null;
  now: number;
}) {
  const origin = from ? `?from=${from}` : "";
  const devicesHref = `/settings/computer${origin}`;
  return <SettingsPage width="page" title="Automation" lead={`Mac protection and activity limits for ${locationName}.`}
    actions={<>
      <FormButtonLink size="sm" href={`${studioSchedulesHref}${origin}`} icon={<CalendarClock className="size-4" aria-hidden="true" />}>Studio Schedules</FormButtonLink>
      <FormButtonLink size="sm" href={`/studio/jobs${origin}`} icon={<ListTodo className="size-4" aria-hidden="true" />}>Jobs</FormButtonLink>
      <FormButtonLink size="sm" href={devicesHref} icon={<MonitorCog className="size-4" aria-hidden="true" />}>Devices</FormButtonLink>
    </>}>
    {/* Insert live queue and delay evidence here when the queue read model is available. */}
    <SettingsCard id="pacing-macs" title="Paired Mac protection" help="Check holds and confirm which Macs have applied the saved limits."
      actions={macs.length > 0 ? <RefreshMacStatus /> : undefined}>
      {macs.length > 0 ? <ul className="grid gap-3 md:grid-cols-[repeat(auto-fit,minmax(min(100%,23rem),1fr))]">
        {macs.map(device => <MacStatus key={device.id} device={device} version={config.version} devicesHref={devicesHref} now={now} timeZone={timeZone} />)}
      </ul> : <p className="fm-body">No Macs are paired with this {tenantTitle}. <a className="fm-link" href={devicesHref}>Open Devices</a> to see pairing instructions.</p>}
    </SettingsCard>
    <SettingsCard id="youtube-pacing" title="Pacing and hourly limits"
      help="Each paired Mac applies these limits. Hourly limits count jobs in the previous 60 minutes.">
      {!canEdit ? <p className="fm-meta">Sign in as an admin for this {tenantTitle} to change these settings.</p> : null}
      <PacingForm key={locationId} locationId={locationId} config={config} canEdit={canEdit} />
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
        {links.discovery ? <FormButtonLink size="sm" href={`/studio/youtube${origin}`}>YouTube Discovery</FormButtonLink> : null}
        {links.trends ? <FormButtonLink size="sm" href={`/studio/library?view=trends${from ? `&from=${from}` : ""}`}>Studio Trends</FormButtonLink> : null}
        {links.connections.map(provider => <FormButtonLink key={provider} size="sm" href={`/account/connections?from=studio#${provider}-trends`}>
          {provider === "meta" ? "Meta connection" : "TikTok connection"}
        </FormButtonLink>)}
      </div> : null}
    </SettingsCard>
  </SettingsPage>;
}
