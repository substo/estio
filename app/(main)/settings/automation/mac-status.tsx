"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight, Laptop, RefreshCw, ShieldAlert } from "lucide-react";
import { FormButton } from "@/components/form/button";
import { StudioTime } from "@/app/(main)/studio/_components/studio-time";
import {
  activeAutomationHold, automationBuckets, automationHoldMessage, automationProtocol, youtubeResumeCommand,
  type AutomationBucket, type AutomationHold, type AutomationReport,
} from "@/lib/studio/automation-policy";
import type { StudioDeviceConfig } from "@/lib/studio/devices-policy";

export type AutomationMac = {
  id: string;
  name: string;
  online: boolean;
  onlineUntil: number | null;
  paused: boolean;
  processingEnabled: boolean;
  report: AutomationReport | null;
  processingBlock: string | null;
  workingHours: StudioDeviceConfig["resources"]["workingHours"];
};

const bucketLabels = {
  comments: "Manual comments",
  background: "Background and import",
  media: "Transcription and details",
} satisfies Record<AutomationBucket, string>;

function reportedHolds(report: AutomationReport | null) {
  if (!report) return [];
  if (report.protocol === automationProtocol) {
    return automationBuckets.map(bucket => ({ label: bucketLabels[bucket], hold: report.youtube[bucket] }));
  }
  return [
    { label: bucketLabels.comments, hold: report.youtube.comments },
    { label: "Background, transcription and details", hold: report.youtube.media },
  ];
}

const retryAt = (hold: AutomationHold | null) => hold && "retryAt" in hold ? hold.retryAt : null;

function useReportClock(initialNow: number, onlineUntil: number | null, lastRetry: number | null) {
  const [now, setNow] = useState(initialNow);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    function tick() {
      clearTimeout(timer);
      const current = Date.now();
      setNow(current);
      if (onlineUntil === null || onlineUntil <= current) return;
      const untilExpiry = onlineUntil - current;
      const nextTick = lastRetry !== null && lastRetry > current ? Math.min(1_000, lastRetry - current) : untilExpiry;
      timer = setTimeout(tick, Math.min(untilExpiry, nextTick));
    }
    tick();
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [initialNow, onlineUntil, lastRetry]);
  return Math.max(initialNow, now);
}

function remaining(at: number, now: number) {
  const seconds = Math.ceil((at - now) / 1000);
  const number = new Intl.NumberFormat();
  if (seconds >= 3600) return `${number.format(Math.floor(seconds / 3600))} hr ${number.format(Math.floor(seconds % 3600 / 60))} min`;
  if (seconds >= 60) return `${number.format(Math.floor(seconds / 60))} min ${number.format(seconds % 60)} sec`;
  return `${number.format(seconds)} sec`;
}

type Activity = Extract<AutomationReport, { protocol: 2 }>["youtube"]["recent"][number];

const activityLabels = {
  completed: "Job completed",
  failed: "Job failed",
  rate_limit: "YouTube rate limit",
  verification: "YouTube requested verification",
  verification_resumed: "Resumed after verification",
} satisfies Record<Activity["event"], string>;

function RecentActivity({ items, timeZone }: { items: Activity[]; timeZone: string | null }) {
  if (items.length === 0) return null;
  return <details className="group min-w-0 border-t border-form-line pt-2">
    <summary className="fm-body flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-form-accent [&::-webkit-details-marker]:hidden">
      <ChevronRight className="size-4 shrink-0 group-open:rotate-90" aria-hidden="true" />
      Recent YouTube activity <span className="fm-meta">· {activityLabels[items[0].event]}</span>
    </summary>
    <ul className="mt-2 grid divide-y divide-form-line">
      {items.map((item, index) => <li key={`${item.at}-${item.event}-${index}`} className="grid gap-1 py-2">
        <p className="fm-body">{activityLabels[item.event]}{"bucket" in item ? ` · ${bucketLabels[item.bucket]}` : ""}</p>
        <p className="fm-meta"><StudioTime value={item.at} timeZone={timeZone} /></p>
        {"workload" in item ? <p className="fm-meta">{item.workload.rows} rows · {item.workload.requests} observed requests · {item.workload.operations} operations · {Math.ceil(item.workload.durationMs / 1000)} s measured</p> : null}
        {item.event === "rate_limit" ? <p className="fm-meta">Cooldown scheduled until <StudioTime value={item.retryAt} timeZone={timeZone} style="long" />.</p> : null}
      </li>)}
    </ul>
  </details>;
}

export function RefreshMacStatus() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return <FormButton size="sm" loading={pending} icon={<RefreshCw className="size-4" aria-hidden="true" />}
    onClick={() => startTransition(() => router.refresh())}>Refresh status</FormButton>;
}

export function MacStatus({ device, version, devicesHref, now: initialNow, timeZone }: {
  device: AutomationMac; version: number; devicesHref: string; now: number; timeZone: string | null;
}) {
  const { report, paused, processingEnabled, processingBlock, workingHours } = device;
  const current = report?.protocol === automationProtocol ? report : null;
  const onlineUntil = device.online ? device.onlineUntil : null;
  const reported = reportedHolds(report);
  const processingAllowed = !paused && processingEnabled && !processingBlock;
  const lastRetry = processingAllowed ? Math.max(0, ...reported.map(item => retryAt(item.hold) ?? 0)) : null;
  const now = useReportClock(initialNow, onlineUntil, lastRetry);
  const online = onlineUntil !== null && now < onlineUntil;
  const ready = online && processingAllowed;
  const holds = ready ? reported.flatMap(({ label, hold }) => {
    const active = activeAutomationHold(hold, now);
    return active ? [{ label, hold: active }] : [];
  }) : [];
  const common = holds[0]?.hold;
  const visibleHolds = common && holds.length === reported.length
    && holds.every(({ hold }) => hold.reason === common.reason && retryAt(hold) === retryAt(common))
    ? [{ label: "YouTube activity", hold: common }] : holds;
  const setupHref = `${devicesHref}#setup-${device.id}`;
  const linkName = `Working hours for ${device.name}`;
  const state = !online ? device.online ? "Check-in expired" : "Offline"
    : paused ? "Paused" : !processingEnabled ? "Processing off"
    : processingBlock ? "Processing blocked" : visibleHolds.length ? "Hold reported" : "Online";
  const applied = current?.configVersion === version;
  const running = ready && current?.youtube.running;
  return <li className="grid min-w-0 content-start gap-3 rounded-xl bg-form-surface p-3 sm:p-4">
    <div className="flex flex-wrap items-start gap-2">
      <Laptop className="mt-0.5 size-4 shrink-0 text-form-muted" aria-hidden="true" />
      <h3 className="fm-h4 min-w-0 flex-1 break-words">{device.name}</h3>
      <span className={visibleHolds.length || (online && processingBlock) ? "fm-tag fm-tag--notice" : "fm-tag"}>{state}</span>
    </div>
    {!current ? <p className="fm-meta">Update to Companion 113 or later for the revised limits and activity history.</p>
      : <p className="fm-meta">{applied ? online ? "Settings applied" : "Settings applied at last report"
        : online ? "Settings pending until the Mac checks in" : "Settings pending · waiting for the Mac to reconnect"}</p>}
    {!online ? <p className="fm-meta">{device.online ? "Refresh status for a current check-in." : "Start Companion on this Mac to check in."}</p> : null}
    {online && !paused && processingEnabled && processingBlock ? <p className="fm-body">{processingBlock}</p> : null}
    {running ? <p className="fm-body">Running · {bucketLabels[running]}</p> : null}
    {visibleHolds.length ? <ul className="grid gap-2">
      {visibleHolds.map(({ label, hold }) => <li key={label} className="flex min-w-0 items-start gap-2 rounded-lg bg-form-notice-bg p-3">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-form-notice" aria-hidden="true" />
        <div className="grid min-w-0 gap-1">
          <p className="fm-h4">{label}</p>
          <p className="fm-meta">{hold.reason === "verification" ? "YouTube asked for verification." : automationHoldMessage(hold)}</p>
          {"retryAt" in hold ? <p className="fm-meta">
            <strong className="font-medium tabular-nums">Earliest retry in {remaining(hold.retryAt, now)}</strong>{" · "}
            <StudioTime value={hold.retryAt} timeZone={timeZone} style="long" />
          </p> : null}
        </div>
      </li>)}
    </ul> : null}
    {visibleHolds.some(({ hold }) => hold.reason === "verification") ? <p className="fm-meta">
      Complete the check in Chrome on this Mac. Then run this command from the Companion checkout.
      <code className="mt-1 block whitespace-pre-wrap break-words rounded-md bg-form-soft p-2">{youtubeResumeCommand}</code>
    </p> : null}
    <p className="fm-meta">
      <a className="fm-link" href={setupHref} aria-label={linkName}>Working hours</a>
      {workingHours ? <> · {workingHours.start}–{workingHours.end} ({workingHours.timeZone})</> : null}
    </p>
    {current ? <RecentActivity items={current.youtube.recent} timeZone={timeZone} /> : null}
  </li>;
}
