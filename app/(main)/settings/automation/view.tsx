import Link from "next/link";
import { FormButtonLink } from "@/components/form/button";
import {
  activeAutomationHold, automationHoldMessage, automationRetryLabel, studioSchedulesHref, youtubeResumeCommand,
  type AutomationConfig, type AutomationReport,
} from "@/lib/studio/automation-policy";
import { SettingsCard, SettingsPage } from "../_components/settings-ui";
import { PacingForm } from "./pacing-form";

export type AutomationMac = {
  id: string;
  name: string;
  online: boolean;
  paused: boolean;
  processingEnabled: boolean;
  report: AutomationReport | null;
};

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
  const verification = macs.some(device => device.report?.youtube.comments?.reason === "verification");
  return <SettingsPage title="Automation" lead={`Manage automation for ${locationName}, the current ${tenantTitle}.`}
    actions={<FormButtonLink href={`${studioSchedulesHref}${from ? `?from=${from}` : ""}`}>Studio schedules</FormButtonLink>}>
    <SettingsCard id="youtube-pacing" title="YouTube pacing"
      help="These limits apply separately on each paired Mac. Jobs count over the previous 60 minutes.">
      <p className="fm-body">{config.value.youtube ? "Custom limits" : "Recommended limits"}{canEdit ? "" : " · Only admins can change these limits."}</p>
      <PacingForm key={locationId} locationId={locationId} config={config} canEdit={canEdit} />
      <p className="fm-meta">Fetch comments uses one slot across yt-dlp and Chrome. Comments loaded during an import or Fetch details count with that job.</p>
      <p className="fm-meta">These limits cover Library fetches and YouTube transcription on paired Macs. Discovery and Trends use separate controls.</p>
      <p className="fm-meta">Recommended limits leave time between jobs. YouTube can still limit access. A rate limit pauses these jobs, and a verification request requires action on the Mac.</p>
    </SettingsCard>
    <SettingsCard id="pacing-macs" title="Paired Macs" help="A saved change takes effect when the Mac next checks in. Current work keeps its slot.">
      {macs.length ? <ul className="grid gap-3">
        {macs.map(device => {
          const status = !device.online ? "Offline" : !device.report ? "Companion update required"
            : device.report.configVersion !== config.version ? "Waiting for settings"
            : device.paused || !device.processingEnabled ? "Settings applied · Processing paused or off" : "Settings applied";
          const comments = device.online ? activeAutomationHold(device.report?.youtube.comments, now) : null;
          const media = device.online ? activeAutomationHold(device.report?.youtube.media, now) : null;
          const shared = comments && media && comments.reason === media.reason
            && ("retryAt" in comments ? "retryAt" in media && comments.retryAt === media.retryAt : !("retryAt" in media));
          const holds = shared ? [{ label: "YouTube", hold: comments }] : [
            { label: "Fetch comments", hold: comments }, { label: "Transcription and details", hold: media },
          ];
          return <li key={device.id} className="grid min-w-0 gap-1">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <strong className="fm-body break-all">{device.name}</strong><span className="fm-meta">{status}</span>
            </div>
            {holds.map(({ label, hold }) => hold ? <p key={label} className="fm-meta">
              {label} · {automationHoldMessage(hold)}{"retryAt" in hold ? <> Earliest retry <time dateTime={new Date(hold.retryAt).toISOString()}>{automationRetryLabel(hold.retryAt)}</time>.</> : null}
            </p> : null)}
          </li>;
        })}
      </ul> : <p className="fm-body">No Macs are paired with this {tenantTitle}. New Macs use these limits after pairing.</p>}
      {verification ? <div className="grid gap-2">
        <p className="fm-body">Complete YouTube’s check in Chrome on the affected Mac. Then run this command on that Mac.</p>
        <code className="block overflow-x-auto rounded-md bg-muted p-2 text-sm">{youtubeResumeCommand}</code>
      </div> : null}
      <p><Link className="fm-link" href={`/settings/computer${from ? `?from=${from}` : ""}`}>Open Devices</Link></p>
    </SettingsCard>
  </SettingsPage>;
}
