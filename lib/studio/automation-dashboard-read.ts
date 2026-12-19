import "server-only";
import { getStudioAccess } from "./access";
import { readAutomationConfig } from "./automation-settings";
import {
  activeAutomationHold, automationReportSchema, sourceDetailsBucket, videoAutomationBucket, type AutomationConfig,
} from "./automation-policy";
import {
  automationMacLimit, explainAutomationDelay, type AutomationDashboard, type AutomationDashboardMac, type AutomationJob,
} from "./automation-dashboard";
import { automationDashboardQuery } from "./automation-dashboard-query";
import { deviceBackgroundWait, deviceOnline, deviceProcessingBlock, isIanaTimeZone } from "./devices-policy";
import { studioDb } from "./studio-db";

type MacRow = {
  id: string; name: string; created_at: string; seen_at: string | null; paused: boolean; processing_enabled: boolean;
  allowed_kinds: string[]; hours: unknown; setup_applied: boolean; transcription: boolean | null;
  report: Record<string, unknown>; busy: boolean;
};
type JobRow = {
  id: string; device_id: string; status: "running" | "queued"; created_at: string; run_after: string;
  kind: "studio.source_details" | "studio.video_transcribe"; source_id: string | null;
  mode: string | null; marker: string | null; manual: boolean | null;
  pasted: boolean | null; gated: boolean | null; slides: boolean | null;
};
type Snapshot = {
  asOf: number; queued: number; running: number; expired: number; jobs: JobRow[]; macs: MacRow[];
};

function workingHours(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const { start, end, timeZone } = value as Record<string, unknown>;
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  return typeof start === "string" && time.test(start) && typeof end === "string" && time.test(end)
    && start !== end && isIanaTimeZone(timeZone) ? { start, end, timeZone } : null;
}

function readMac(row: MacRow, config: AutomationConfig, now: number): AutomationDashboardMac {
  const { report } = row;
  const online = deviceOnline(row.seen_at, report, now);
  const automation = automationReportSchema.safeParse(report.automation).data;
  const youtube = automation?.protocol === 2 ? automation.youtube : null;
  const configVersion = automation?.configVersion ?? null;
  const settings = !automation ? "unavailable" : !youtube ? "upgrade"
    : configVersion === config.version ? "applied" : "pending";
  const seenAt = row.seen_at ? Date.parse(row.seen_at) : null;
  // 113 has no pairing stamp. Exclude observations before this registration and
  // after receipt, and never reconstruct a delay using an older filtered event.
  const pairedAt = Date.parse(row.created_at);
  const observed = (item: { at: number }) => item.at >= pairedAt && seenAt !== null && item.at <= Math.min(seenAt, now);
  const recent = youtube?.recent.filter(observed) ?? [];
  const restriction = recent.find(item => item.event === "rate_limit");
  const evidence = youtube?.completion ?? youtube?.recent[0];
  const hold = (value: AutomationJob["hold"] | undefined) => online ? activeAutomationHold(value, now) : null;
  return {
    id: row.id, name: row.name, seenAt, online, paused: row.paused, processingEnabled: row.processing_enabled,
    processingBlock: online ? deviceProcessingBlock(report) : null,
    outsideWorkingHours: online && Array.isArray(report.processingBlocked) && report.processingBlocked.includes("outside_working_hours"),
    workingHours: workingHours(row.hours), setupApplied: row.setup_applied,
    protocol: automation?.protocol ?? null, configVersion, settings,
    running: online ? youtube?.running ?? null : null, recent,
    platformRetryAt: online && restriction && restriction.retryAt > now ? restriction.retryAt : null,
    holds: {
      comments: hold(automation?.youtube.comments), media: hold(automation?.youtube.media),
      background: hold(automation?.protocol === 1 ? automation.youtube.media : youtube?.background),
    },
    delay: youtube && evidence && observed(evidence) ? explainAutomationDelay(youtube, config, configVersion, online, now) : null,
  };
}

type Mac = { row: MacRow; value: AutomationDashboardMac };

function queuedReason(job: JobRow, mac: Mac | undefined, hold: AutomationJob["hold"], retry: boolean): AutomationJob["reason"] {
  if (!mac) return "mac_unavailable";
  const { row, value } = mac;
  if (!value.online) return "offline";
  if (value.paused) return "paused";
  if (!value.processingEnabled) return "processing_off";
  if (value.outsideWorkingHours) return "working_hours";
  if (value.processingBlock) return "processing_blocked";
  if (value.settings === "pending" && value.configVersion === null) return "settings_pending";
  const { report } = row;
  if (!row.allowed_kinds.includes(job.kind) || !Array.isArray(report.handlers) || !report.handlers.includes(job.kind)) return "setup";
  if (job.kind === "studio.source_details"
    ? report.sourceDetailsReady !== true || (job.mode === "comments" && report.sourceCommentsVersion !== 1)
    : !row.transcription || report.videoReady !== true) return "setup";
  if (deviceBackgroundWait(report)) return "resources";
  if (hold) return hold.reason;
  if (row.busy || value.running) return "mac_busy";
  return retry ? "server_retry" : "awaiting_claim";
}

function readJob(job: JobRow, mac: Mac | undefined, now: number): AutomationJob {
  const source = job.kind === "studio.source_details";
  const bucket = source ? sourceDetailsBucket(job.mode, job.marker, job.manual === true)
    : videoAutomationBucket(job.pasted ? "paste" : null, job.gated === true);
  const type = source ? bucket === "background" ? "watch" : job.mode === "comments" ? "comments" : "details"
    : job.slides ? "slides" : job.pasted ? "import" : "transcription";
  const runAfter = Date.parse(job.run_after);
  const hold = job.status === "queued" ? mac?.value.holds[bucket] ?? null : null;
  const reason = job.status === "running" ? "running" : queuedReason(job, mac, hold, runAfter > now);
  // A retry is only a lower bound. Never promise a time for an untimed hold.
  const retryAt = reason === "server_retry" ? runAfter
    : hold && reason === hold.reason && "retryAt" in hold ? Math.max(runAfter, hold.retryAt) : null;
  return {
    id: job.id, macId: mac?.value.id ?? null, status: job.status, bucket, type,
    href: job.source_id ? `/studio/library/${job.source_id}` : null,
    createdAt: Date.parse(job.created_at), runAfter, reason, hold, retryAt,
  };
}

export async function readAutomationDashboard(locationId: string): Promise<AutomationDashboard | null> {
  const access = await getStudioAccess(locationId);
  if (!access || access.locationId !== locationId || (access.role !== "ADMIN" && access.role !== "MEMBER")) return null;
  const [config, snapshot] = await Promise.all([
    readAutomationConfig(access.locationId), studioDb.one<Snapshot>(automationDashboardQuery(access)),
  ]);
  if (!snapshot) throw new Error("Missing automation snapshot");
  const { asOf, queued, running, expired } = snapshot;
  const macs = new Map(snapshot.macs.slice(0, automationMacLimit).map(row =>
    [row.id, { row, value: readMac(row, config, asOf) }]));
  return {
    asOf, config, macs: Array.from(macs.values(), mac => mac.value), moreMacs: snapshot.macs.length > automationMacLimit,
    queue: { queued, running, expired, jobs: snapshot.jobs.map(row => readJob(row, macs.get(row.device_id), asOf)) },
  };
}
