import {
  automationBuckets, completionInterval, youtubePacingPolicy, type AutomationBucket, type AutomationConfig,
  type AutomationHold, type AutomationReport, type AutomationWorkload,
} from "./automation-policy";
import type { StudioDeviceConfig } from "./devices-policy";

export const automationDashboardPath = "/api/studio/automation";
export const automationJobLimit = 25;
export const automationMacLimit = 100;
export const automationPollMs = 10_000;

type Youtube = Extract<AutomationReport, { protocol: 2 }>["youtube"];
type Measurement = { at: number; workload: AutomationWorkload; bucket: AutomationBucket };
type Interval = ReturnType<typeof completionInterval> & { configVersion: number; eligibleAt: number };

export function spacingClock(at: number, intervalMs: number, now: number) {
  const elapsedMs = Math.max(0, now - at);
  const creditedMs = Math.min(intervalMs, elapsedMs);
  return { elapsedMs, creditedMs, remainingMs: intervalMs - creditedMs };
}

export type AutomationDelay = Measurement & {
  atCompletion: Interval | null;
  current: (Interval & ReturnType<typeof spacingClock>) | null;
  reason: "offline" | "running" | "pending" | "unconfirmed" | null;
};

/** A restriction event has its own timestamp. On 113 it can supersede an older
 * completion without recording the new workload. Never search past that gap. */
export function explainAutomationDelay(youtube: Youtube, config: AutomationConfig,
  appliedVersion: number | null, online: boolean, now: number): AutomationDelay | null {
  const latest = youtube.recent[0];
  const saved = youtube.completion;
  const measurement = saved === undefined && latest && "workload" in latest ? latest : saved;
  if (!measurement || measurement.at > now) return null;
  const { at, bucket, workload } = measurement;
  const interval = (policy: Parameters<typeof completionInterval>[0], configVersion: number) => {
    const details = completionInterval(policy, workload);
    return { ...details, configVersion, eligibleAt: at + details.intervalMs };
  };
  const atCompletion = saved ? interval(saved, saved.configVersion) : null;
  const current = interval(youtubePacingPolicy(config.value), config.version);
  // A 113 report can confirm a live interval via its exact guard retry time.
  // Never claim a historical interval from an acknowledgment alone.
  const holds = automationBuckets.map(key => youtube[key]);
  const policyConflict = atCompletion && (atCompletion.configVersion > config.version ||
    atCompletion.configVersion === config.version && (atCompletion.minIntervalSeconds !== current.minIntervalSeconds ||
      atCompletion.maxIntervalSeconds !== current.maxIntervalSeconds));
  const inconsistent = policyConflict || holds.some(h => h?.reason === "storage" || h?.reason === "interrupted" ||
    h?.reason === "minimum_spacing" && h.retryAt !== current.eligibleAt);
  const confirmed = saved || holds.some(h => h?.reason === "minimum_spacing" && h.retryAt === current.eligibleAt);
  const reason = !online ? "offline" : youtube.running ? "running"
    : appliedVersion !== config.version ? "pending" : inconsistent || !confirmed ? "unconfirmed" : null;
  return { at, bucket, workload, atCompletion, reason,
    current: reason ? null : { ...current, ...spacingClock(at, current.intervalMs, now) } };
}

export type AutomationDashboardMac = {
  id: string;
  name: string;
  seenAt: number | null;
  online: boolean;
  paused: boolean;
  processingEnabled: boolean;
  processingBlock: string | null;
  outsideWorkingHours: boolean;
  workingHours: StudioDeviceConfig["resources"]["workingHours"];
  setupApplied: boolean;
  protocol: 1 | 2 | null;
  configVersion: number | null;
  settings: "pending" | "applied" | "upgrade" | "unavailable";
  running: AutomationBucket | null;
  holds: Record<AutomationBucket, AutomationHold | null>;
  platformRetryAt: number | null;
  recent: Youtube["recent"];
  delay: AutomationDelay | null;
};

export const automationJobLabels = {
  comments: "Fetch comments",
  details: "Fetch details",
  watch: "Background details and comments",
  import: "Import video",
  transcription: "Transcribe video",
  slides: "Redo slides",
} as const;

export type AutomationJob = {
  id: string;
  macId: string | null;
  type: keyof typeof automationJobLabels;
  bucket: AutomationBucket;
  href: string | null;
  status: "queued" | "running";
  createdAt: number;
  runAfter: number;
  reason: "running" | "mac_unavailable" | "offline" | "paused" | "processing_off" | "processing_blocked"
    | "working_hours" | "resources" | "setup" | "settings_pending" | "mac_busy" | "server_retry"
    | "awaiting_claim" | AutomationHold["reason"];
  hold: AutomationHold | null;
  retryAt: number | null;
};

export type AutomationDashboard = {
  asOf: number;
  config: AutomationConfig;
  macs: AutomationDashboardMac[];
  moreMacs: boolean;
  queue: { queued: number; running: number; expired: number; jobs: AutomationJob[] };
};
