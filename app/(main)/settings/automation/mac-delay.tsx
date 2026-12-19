"use client";

import { spacingClock, type AutomationDashboardMac, type AutomationDelay } from "@/lib/studio/automation-dashboard";
import { automationWorkloadBounds, workloadContribution, type AutomationWorkload } from "@/lib/studio/automation-policy";
import { AutomationTime, bucketNames, useDashboardTime } from "./dashboard-time";

const unavailable = {
  offline: "This Mac is offline.",
  running: "Another YouTube job is running.",
  pending: "This Mac has not confirmed the saved limits.",
  unconfirmed: "The Mac report does not confirm the interval.",
} satisfies Record<NonNullable<AutomationDelay["reason"]>, string>;

const metrics = {
  rows: "Rows",
  requests: "Observed requests",
  operations: "Operations",
  durationMs: "Network time",
} satisfies Record<keyof AutomationWorkload, string>;

function MeasuredWork({ workload }: { workload: AutomationWorkload }) {
  const { seconds } = useDashboardTime();
  const { ratio, dominant } = workloadContribution(workload);
  const keys = Object.keys(metrics) as (keyof AutomationWorkload)[];
  const percent = ratio > 0 && ratio < 0.001 ? "under 0.1%" : `${Number((ratio * 100).toFixed(1))}%`;
  return <>
    <p>{dominant.length
      ? <>The largest share was <strong>{percent}</strong> ({dominant.map(key => metrics[key].toLowerCase()).join(" and ")}).</>
      : "All measurements were zero. The minimum interval applies."}
      {" "}The Mac adds this share of the range to the minimum and rounds up to whole seconds.</p>
    <dl className="grid gap-1">
      {keys.map(key => {
        const format = (n: number) => key === "durationMs" ? seconds(n) : n;
        return <div key={key} className="flex flex-wrap justify-between gap-x-3">
          <dt className={dominant.includes(key) ? "font-semibold text-form-ink" : undefined}>{metrics[key]}</dt>
          <dd className="tabular-nums">{format(workload[key])} / {format(automationWorkloadBounds[key])}</dd>
        </div>;
      })}
    </dl>
  </>;
}

function Interval({ value }: { value: NonNullable<AutomationDelay["atCompletion"]> }) {
  const { seconds } = useDashboardTime();
  const { minIntervalSeconds: min, maxIntervalSeconds: max } = value;
  return <><strong>{seconds(value.intervalMs)}</strong> ({min === max ? "fixed" : `${min}–${max} s`}, settings v{value.configVersion})</>;
}

export function MacDelayEvidence({ device, now, stale }: {
  device: AutomationDashboardMac; now: number; stale: boolean;
}) {
  const { seconds } = useDashboardTime();
  const { delay } = device;
  if (!delay) {
    // A Mac with no reported activity needs no empty report.
    if (!device.recent.length && !Object.values(device.holds).some(Boolean)) return null;
    return <p className="fm-meta">No reliable workload measurement is available for the last job.</p>;
  }
  const { at, atCompletion, current, reason } = delay;
  const samePolicy = current && atCompletion?.configVersion === current.configVersion;
  const clock = !stale && current && spacingClock(at, current.intervalMs, now);
  return <details className="fm-details min-w-0 [overflow-wrap:anywhere]">
    <summary>Time between jobs{clock && <> · {clock.remainingMs > 0
      ? `${seconds(clock.remainingMs)} left` : "Interval complete"}</>}</summary>
    <div className="fm-meta grid gap-2 pt-2">
      <p>{bucketNames[delay.bucket]} · Last network job finished <AutomationTime at={at} />.</p>
      <MeasuredWork workload={delay.workload} />
      {atCompletion ? <p>{samePolicy && !stale ? "At completion and now" : "At completion"} · <Interval value={atCompletion} /></p>
        : <p>The Mac did not report the limits in effect at completion.</p>}
      {stale ? <p>Current interval unavailable until live updates resume.</p>
        : current && clock ? <>
          {!samePolicy && <p>Current interval · <Interval value={current} /></p>}
          <p className="tabular-nums">{seconds(clock.creditedMs)} of {seconds(current.intervalMs)} credited since completion.
            {" "}Time spent reading counts too. Other limits can delay the next job.</p>
        </> : <p>Current interval unavailable. {unavailable[reason ?? "unconfirmed"]}</p>}
    </div>
  </details>;
}
