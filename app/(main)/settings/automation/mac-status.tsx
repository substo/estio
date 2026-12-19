import Link from "next/link";
import {
  activeAutomationHold, automationBuckets, automationHistoryLimit, automationHoldMessage,
  automationProtocol, automationRetryLabel, youtubeResumeCommand,
  type AutomationBucket, type AutomationReport,
} from "@/lib/studio/automation-policy";
import type { StudioDeviceConfig } from "@/lib/studio/devices-policy";

export type AutomationMac = {
  id: string;
  name: string;
  online: boolean;
  paused: boolean;
  processingEnabled: boolean;
  report: AutomationReport | null;
  processingBlock: string | null;
  workingHours: StudioDeviceConfig["resources"]["workingHours"];
};

const bucketLabels = {
  comments: "Manual Fetch comments",
  background: "Background and import",
  media: "Transcription and Fetch details",
} satisfies Record<AutomationBucket, string>;

function Timestamp({ at }: { at: number }) {
  return <time dateTime={new Date(at).toISOString()}>{automationRetryLabel(at)}</time>;
}

type Activity = Extract<AutomationReport, { protocol: 2 }>["youtube"]["recent"][number];

function ActivityDetails({ item }: { item: Activity }) {
  switch (item.event) {
    case "completed":
    case "failed":
      return <>{item.event === "completed" ? "Job completed" : "Job failed"} · {item.workload.rows} rows, {item.workload.requests} observed requests, {item.workload.operations} operations, {Math.ceil(item.workload.durationMs / 1000)} s measured</>;
    case "rate_limit":
      return <>YouTube rate limit. Platform retry time <Timestamp at={item.retryAt} />.</>;
    case "verification":
      return <>YouTube requested verification.</>;
    case "verification_resumed":
      return <>Companion resumed after verification.</>;
  }
}

export function MacStatus({ device, version, devicesHref, now }: {
  device: AutomationMac; version: number; devicesHref: string; now: number;
}) {
  const { report, online, paused, processingEnabled, processingBlock, workingHours } = device;
  const current = report?.protocol === automationProtocol ? report : null;
  const ready = online && !paused && processingEnabled && !processingBlock;
  const setupHref = `${devicesHref}#setup-${device.id}`;
  const holds = automationBuckets.map(bucket => ({
    label: report?.protocol === 1 && bucket === "media" ? "Background, transcription and details" : bucketLabels[bucket],
    hold: activeAutomationHold(bucket === "background" ? current?.youtube.background : report?.youtube[bucket], now),
  }));
  const common = holds[0].hold;
  const visibleHolds = common && holds.every(({ hold }) =>
    hold?.reason === common.reason && ("retryAt" in hold ? hold.retryAt : null) === ("retryAt" in common ? common.retryAt : null))
    ? [{ label: "YouTube", hold: common }] : holds;
  const verification = visibleHolds.some(({ hold }) => hold?.reason === "verification");
  const recent = current?.youtube.recent.slice(0, automationHistoryLimit);
  return <li className="grid min-w-0 gap-2 rounded-lg border p-3">
    <strong className="fm-body break-words">{device.name}</strong>
    {!online ? <p className="fm-meta">Offline. Start Companion on this Mac to check in.</p> : null}
    {!current ? <p className="fm-meta">Update to Companion 113 or later to apply the revised limits and see recent activity.{" "}
      <Link className="fm-link" href={devicesHref}>Open Devices</Link></p>
      : current.configVersion === version ? null : <p className="fm-meta">Settings pending. This Mac will apply them when it checks in.</p>}
    {online && (paused || !processingEnabled) ? <p className="fm-meta">
      {paused ? "Processing paused." : "Processing off."} <Link className="fm-link" href={devicesHref}>Manage processing in Devices</Link>
    </p> : null}
    {online && !paused && processingEnabled && processingBlock ? <p className="fm-meta">{processingBlock}</p> : null}
    {ready && current?.youtube.running ? <p className="fm-meta">Running · {bucketLabels[current.youtube.running]}</p> : null}
    {ready ? visibleHolds.map(({ label, hold }) => hold ? <p key={label} className="fm-meta">
      {label} · {automationHoldMessage(hold)}{"retryAt" in hold ? <> Earliest retry <Timestamp at={hold.retryAt} />.</> : null}
    </p> : null) : null}
    {ready && verification ? <div className="grid min-w-0 gap-1">
      <p className="fm-meta">Complete YouTube’s check in Chrome on this Mac. Then run this command from the Companion checkout.</p>
      <code className="block overflow-x-auto rounded-md bg-muted p-2 text-sm">{youtubeResumeCommand}</code>
    </div> : null}
    <p className="fm-meta">
      <a className="fm-link" href={setupHref}>Working hours</a>
      {workingHours ? <> · {workingHours.start}–{workingHours.end} ({workingHours.timeZone})</> : null}
      {current?.configVersion === version ? <> · Settings applied</> : null}
    </p>
    {recent?.length ? <details className="min-w-0">
      <summary className="fm-body cursor-pointer">Recent YouTube activity ({recent.length})</summary>
      <ul className="mt-2 grid gap-2">
        {recent.map((item, index) => <li key={`${item.at}-${item.event}-${index}`} className="fm-meta">
          <Timestamp at={item.at} /> · {"bucket" in item ? <>{bucketLabels[item.bucket]} · </> : null}<ActivityDetails item={item} />
        </li>)}
      </ul>
    </details> : null}
  </li>;
}
