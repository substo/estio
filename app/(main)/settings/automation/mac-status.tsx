"use client";

import { Laptop, ShieldAlert } from "lucide-react";
import {
  activeAutomationHold, automationBuckets, automationHoldMessage, youtubeResumeCommand, type AutomationHold,
} from "@/lib/studio/automation-policy";
import type { AutomationDashboardMac } from "@/lib/studio/automation-dashboard";
import { AutomationTime, bucketNames, useDashboardTime } from "./dashboard-time";
import { checkInExpires } from "./dashboard-poll";
import { MacDelayEvidence } from "./mac-delay";

const retryAt = (hold: AutomationHold) => "retryAt" in hold ? hold.retryAt : null;

function groupedHolds(device: AutomationDashboardMac, now: number) {
  const groups: { labels: string[]; hold: AutomationHold }[] = [];
  for (const bucket of automationBuckets) {
    const hold = activeAutomationHold(device.holds[bucket], now);
    if (!hold) continue;
    const match = groups.find(group => group.hold.reason === hold.reason && retryAt(group.hold) === retryAt(hold));
    if (match) match.labels.push(bucketNames[bucket]);
    else groups.push({ labels: [bucketNames[bucket]], hold });
  }
  return groups;
}

type Activity = AutomationDashboardMac["recent"][number];

const activityLabels = {
  completed: "Job completed",
  failed: "Job failed",
  rate_limit: "YouTube rate limit",
  verification: "YouTube requested verification",
  verification_resumed: "Resumed after verification",
} satisfies Record<Activity["event"], string>;

function RecentActivity({ items }: { items: Activity[] }) {
  const { seconds } = useDashboardTime();
  if (items.length === 0) return null;
  return <details className="fm-details min-w-0 border-t border-form-line pt-2">
    <summary>Recent YouTube activity <span className="fm-meta">({items.length})</span></summary>
    <ul className="mt-2 grid divide-y divide-form-line">
      {items.map((item, index) => <li key={`${item.at}-${item.event}-${index}`} className="grid gap-1 py-2">
        <p className="fm-body">{activityLabels[item.event]}{"bucket" in item ? ` · ${bucketNames[item.bucket]}` : ""}</p>
        <p className="fm-meta"><AutomationTime at={item.at} /></p>
        {"workload" in item ? <p className="fm-meta">{item.workload.rows} rows · {item.workload.requests} observed requests · {item.workload.operations} operations · {seconds(item.workload.durationMs)} measured</p> : null}
        {item.event === "rate_limit" ? <p className="fm-meta">Cooldown scheduled until <AutomationTime at={item.retryAt} />.</p> : null}
      </li>)}
    </ul>
  </details>;
}

function settingsLabel(device: AutomationDashboardMac, live: boolean) {
  switch (device.settings) {
    case "upgrade": return "Update to Companion 113 or later for the revised limits and activity history.";
    case "unavailable": return "Automation report unavailable";
    case "pending": return live ? "Settings pending until the Mac checks in" : "Settings pending at last report";
    case "applied": return live ? "Settings applied" : "Settings applied at last report";
  }
}

export function MacStatus({ device, devicesHref, now, stale }: {
  device: AutomationDashboardMac; devicesHref: string; now: number; stale: boolean;
}) {
  const { paused, processingEnabled, processingBlock, workingHours, platformRetryAt } = device;
  const { countdown } = useDashboardTime();
  const expired = device.online && checkInExpires(device) <= now;
  const live = !stale && device.online && !expired;
  const ready = live && !paused && processingEnabled && !processingBlock && !device.outsideWorkingHours;
  const holds = ready ? groupedHolds(device, now) : [];
  const holdReported = holds.length > 0 || (stale && Object.values(device.holds).some(Boolean));
  const state = !device.online ? "Offline" : expired ? "Check-in expired"
    : paused ? "Paused" : !processingEnabled ? "Processing off"
    : processingBlock || device.outsideWorkingHours ? "Processing blocked" : holdReported ? "Hold reported" : "Online";
  const cooldown = ready && platformRetryAt !== null && platformRetryAt > now
    && !holds.some(({ hold }) => hold.reason === "rate_limit" && retryAt(hold) === platformRetryAt);
  return <li id={`automation-mac-${device.id}`} tabIndex={-1}
    className="grid min-w-0 scroll-mt-20 content-start gap-3 rounded-xl bg-form-surface p-3 [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-form-accent sm:p-4">
    <div className="flex flex-wrap items-start gap-2">
      <Laptop className="mt-0.5 size-4 shrink-0 text-form-muted" aria-hidden="true" />
      <h3 className="fm-h4 min-w-0 flex-1"><bdi>{device.name || "Paired Mac"}</bdi></h3>
      <span className={holds.length || (live && processingBlock) ? "fm-tag fm-tag--notice" : "fm-tag"}>
        {stale ? `Last known · ${state}` : state}
      </span>
    </div>
    <div className="grid gap-1">
      <p className="fm-meta">{settingsLabel(device, live)}</p>
      {device.seenAt !== null && <p className="fm-meta">Last check-in <AutomationTime at={device.seenAt} /></p>}
      {!stale && !live && <p className="fm-meta">Start Companion on this Mac to check in.</p>}
      {live && !paused && processingEnabled && processingBlock && <p className="fm-body">{processingBlock}</p>}
      {ready && device.running && <p className="fm-body">Running · {bucketNames[device.running]}</p>}
    </div>
    {holds.length > 0 && <ul className="grid gap-2">
      {holds.map(({ labels, hold }) => <li key={labels[0]} className="flex min-w-0 items-start gap-2 rounded-lg bg-form-notice-bg p-3">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-form-notice" aria-hidden="true" />
        <div className="grid min-w-0 gap-1">
          <p className="fm-h4">{labels.length === automationBuckets.length ? "YouTube activity" : labels.join(" · ")}</p>
          <p className="fm-meta">{hold.reason === "verification" ? "YouTube asked for verification." : automationHoldMessage(hold)}</p>
          {"retryAt" in hold && <p className="fm-meta">
            <strong className="font-medium tabular-nums">Earliest retry in {countdown(hold.retryAt - now)}</strong>{" · "}
            <AutomationTime at={hold.retryAt} />
          </p>}
        </div>
      </li>)}
    </ul>}
    {cooldown && <p className="fm-meta">YouTube cooldown until <AutomationTime at={platformRetryAt} />. Other limits can last longer.</p>}
    {holds.some(({ hold }) => hold.reason === "verification") && <p className="fm-meta">
      Complete the check in Chrome on this Mac. Then run this command from the Companion checkout.
      <code className="mt-1 block whitespace-pre-wrap rounded-md bg-form-soft p-2">{youtubeResumeCommand}</code>
    </p>}
    <p className="fm-meta">
      <a className="fm-link" href={`${devicesHref}#setup-${device.id}`} aria-label={`Working hours for ${device.name}`}>Working hours</a>
      {workingHours && <> · {workingHours.start}–{workingHours.end} ({workingHours.timeZone})</>}
      {!device.setupApplied && " · Setup pending"}
    </p>
    <MacDelayEvidence device={device} now={now} stale={stale || expired} />
    <RecentActivity items={device.recent} />
  </li>;
}
