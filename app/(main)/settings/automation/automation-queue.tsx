"use client";

import { FormButton } from "@/components/form/button";
import { automationJobLabels, type AutomationDashboardMac, type AutomationJob } from "@/lib/studio/automation-dashboard";
import { automationHoldMessage, type AutomationHold } from "@/lib/studio/automation-policy";
import { SettingsCard } from "../_components/settings-ui";
import { AutomationTime, bucketNames, useDashboardTime } from "./dashboard-time";
import type { LiveAutomation } from "./use-automation-dashboard";

const reasons = {
  running: "The Mac has claimed this job.",
  mac_unavailable: "The assigned Mac is unavailable.",
  offline: "The Mac is offline. Start Companion to reconnect.",
  paused: "Processing is paused.",
  processing_off: "Processing is off.",
  processing_blocked: "The Mac’s processing requirements are not met.",
  working_hours: "Outside the Mac’s working hours.",
  resources: "Waiting for available resources on the Mac.",
  setup: "Check this Mac’s Setup in Devices.",
  settings_pending: "Waiting for the Mac to receive its settings.",
  mac_busy: "The Mac is busy with another job.",
  server_retry: "Waiting for the server to allow another attempt.",
  awaiting_claim: "Waiting for the Mac to claim this job.",
} satisfies Record<Exclude<AutomationJob["reason"], AutomationHold["reason"]>, string>;

function explanation(job: AutomationJob, mac?: AutomationDashboardMac) {
  if (job.reason === "processing_blocked" && mac?.processingBlock) return mac.processingBlock;
  if (job.reason === "verification") return "YouTube asked for verification on this Mac.";
  if (job.hold?.reason === job.reason) return automationHoldMessage(job.hold);
  return Object.hasOwn(reasons, job.reason) ? reasons[job.reason as keyof typeof reasons] : "Waiting for a Mac update.";
}

const librarySource = /^\/studio\/library\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function QueueRow({ job, mac, now, stale }: {
  job: AutomationJob; mac?: AutomationDashboardMac; now: number; stale: boolean;
}) {
  const { countdown } = useDashboardTime();
  const label = automationJobLabels[job.type];
  const running = job.status === "running";
  const retry = job.retryAt;
  return <li className="fm-set-item min-w-0 [overflow-wrap:anywhere]">
    <div className="grid min-w-0 flex-[1_1_14rem] gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className={running && !stale ? "fm-tag fm-tag--ok" : "fm-tag"}>{running ? "Running" : "Queued"}</span>
        <span className="fm-h4">{job.href && librarySource.test(job.href)
          ? <a href={job.href} className="fm-link">{label}<span className="sr-only"> in Library</span></a>
          : label}</span>
      </div>
      <p className="fm-meta">
        {mac && <><a className="fm-link" href={`#automation-mac-${encodeURIComponent(mac.id)}`}><bdi>{mac.name || "Paired Mac"}</bdi></a> · </>}
        {bucketNames[job.bucket]}
      </p>
    </div>
    <div className="grid min-w-0 flex-[1.4_1_17rem] gap-1">
      <p className="fm-set-status">{stale && job.reason === "verification" ? "YouTube reported a verification hold." : explanation(job, mac)}</p>
      {retry !== null && <p className="fm-meta tabular-nums">
        {!stale && <strong className="text-form-ink">{retry > now ? `${countdown(retry - now)} left` : "Checking again…"} · </strong>}
        Earliest retry <AutomationTime at={retry} />
      </p>}
    </div>
  </li>;
}

export function AutomationQueue({ live }: { live: LiveAutomation | null }) {
  if (!live) return <div className="fm-set-item">
    <p role="alert" className="fm-body">Your selection or access changed. Reload to check access.</p>
    <FormButton size="sm" onClick={() => window.location.reload()}>Reload Automation</FormButton>
  </div>;
  const { snapshot: { queue, macs, asOf }, now, stale, status } = live;
  const total = queue.running + queue.queued;
  if (!total && !queue.expired && !stale) return null;
  const devices = new Map(macs.map(mac => [mac.id, mac]));
  const rows = queue.jobs.map(job => <QueueRow key={job.id} job={job} mac={devices.get(job.macId ?? "")} now={now} stale={stale} />);
  return <SettingsCard id="automation-queue" title={stale ? "Last known YouTube queue" : "YouTube queue"}
    actions={stale && <FormButton size="sm" loading={live.refreshing} onClick={live.refresh}
      disabled={status === "offline"}>Retry</FormButton>}>
    {stale && <p className="fm-body" role="status">
      {status === "offline" ? "You’re offline. Updates resume when you reconnect." : "Live updates are unavailable. Retrying automatically."}
      {" "}Queue and Mac data are from <AutomationTime at={asOf} />.
    </p>}
    {total > 0 && <p className="fm-set-status tabular-nums">
      <strong className="text-form-ink">{queue.running} running · {queue.queued} queued</strong>
      {total > queue.jobs.length && <> · First {queue.jobs.length} of {total} available</>}
      {" "}· Mac jobs only. Retry times are the earliest possible attempts.
    </p>}
    {queue.expired > 0 && <p className="fm-meta">
      {queue.expired} expired {queue.expired === 1 ? "lease awaits" : "leases await"} a server check. Active counts exclude these jobs.
    </p>}
    {rows.length > 0 && <ul className="fm-set-list">{rows.slice(0, 3)}</ul>}
    {rows.length > 3 && <details className="fm-details min-w-0">
      <summary>{rows.length - 3} more {rows.length === 4 ? "job" : "jobs"}</summary>
      <ul className="fm-set-list pt-2">{rows.slice(3)}</ul>
    </details>}
  </SettingsCard>;
}

export function SettingsVersionNotice({ live }: { live: LiveAutomation }) {
  if (live.awaitingSave) return <p className="fm-meta" role="status">Saved. Waiting for the updated limits…</p>;
  if (!live.settingsChanged) return null;
  return <p className="fm-body" role="status">
    Someone changed the saved limits. This form still has your values. Copy any edits before reloading to see the new settings.
  </p>;
}
