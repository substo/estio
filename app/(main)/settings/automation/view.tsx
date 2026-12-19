import { FormButtonLink } from "@/components/form/button";
import { studioSchedulesHref, type AutomationConfig } from "@/lib/studio/automation-policy";
import { SettingsCard, SettingsPage } from "../_components/settings-ui";
import { MacStatus, type AutomationMac } from "./mac-status";
import { PacingForm } from "./pacing-form";

export function AutomationSettingsView({ locationId, locationName, tenantTitle, config, canEdit, macs, from }: {
  locationId: string;
  locationName: string;
  tenantTitle: string;
  config: AutomationConfig;
  canEdit: boolean;
  macs: AutomationMac[];
  from: "crm" | "studio" | null;
}) {
  const now = Date.now();
  const origin = from ? `?from=${from}` : "";
  const devicesHref = `/settings/computer${origin}`;
  return <SettingsPage title="Automation" lead={`Manage automation for ${locationName}, the current ${tenantTitle}.`}
    actions={<>
      <FormButtonLink href={devicesHref}>Devices</FormButtonLink>
      <FormButtonLink href={`${studioSchedulesHref}${origin}`}>Studio schedules</FormButtonLink>
    </>}>
    <SettingsCard id="youtube-pacing" title="Pacing and hourly limits"
      help="Each paired Mac applies the limits. Hourly limits count jobs in the previous 60 minutes.">
      {!canEdit ? <p className="fm-meta">Sign in as an admin for this {tenantTitle} to change these settings.</p> : null}
      <PacingForm key={locationId} locationId={locationId} config={config} canEdit={canEdit} />
      <details>
        <summary className="fm-body cursor-pointer">How pacing works</summary>
        <div className="mt-2 grid gap-2 fm-meta">
          <p>Manual Fetch comments counts as one job across yt-dlp and Chrome. Comments read during an import or Fetch details count with that job.</p>
          <p>Background work and imports have their own allowance. Explicit transcriptions and Fetch details use the transcription and details allowance.</p>
          <p>The Mac starts the interval when the previous job finishes. It uses the workload to choose a wait between the minimum and maximum. Time spent fetching counts toward the workload. Time you spend reading after a fetch counts toward the wait.</p>
          <p>Discovery and Trends use separate controls.</p>
        </div>
      </details>
    </SettingsCard>
    <SettingsCard id="pacing-macs" title="Paired Macs">
      {macs.length ? <ul className="grid gap-3">
        {macs.map(device => <MacStatus key={device.id} device={device} version={config.version} devicesHref={devicesHref} now={now} />)}
      </ul> : <p className="fm-body">No Macs are paired with this {tenantTitle}. Open Devices to pair a Mac.</p>}
    </SettingsCard>
  </SettingsPage>;
}
