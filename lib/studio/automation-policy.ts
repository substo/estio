import { z } from "zod";

export const automationProtocol = 2;
export const automationHref = "/settings/automation";
export const studioSchedulesHref = "/studio/schedules";
export const automationBuckets = ["comments", "background", "media"] as const;
export type AutomationBucket = typeof automationBuckets[number];

export const automationBounds = {
  jobsPerHour: { min: 1, max: 6 },
  intervalSeconds: { min: 1, max: 600 },
} as const;
const jobs = z.number().int().min(automationBounds.jobsPerHour.min).max(automationBounds.jobsPerHour.max);
const interval = z.number().int().min(automationBounds.intervalSeconds.min).max(automationBounds.intervalSeconds.max);
export const platformPacingSchema = z.object({
  commentsPerHour: jobs.nullable(),
  backgroundPerHour: jobs,
  mediaPerHour: jobs,
  minIntervalSeconds: interval,
  maxIntervalSeconds: interval,
  legacySharedMediaPerHour: jobs.optional(),
}).strict().refine(value => value.minIntervalSeconds <= value.maxIntervalSeconds, {
  path: ["maxIntervalSeconds"], message: "Maximum interval must be at least the minimum interval.",
});
export type PlatformPacing = z.infer<typeof platformPacingSchema>;

export const recommendedAutomationPacing: Readonly<PlatformPacing> = {
  commentsPerHour: null,
  backgroundPerHour: 2,
  mediaPerHour: 2,
  minIntervalSeconds: 1,
  maxIntervalSeconds: 60,
};

export const automationSettingsSchema = z.object({
  schemaVersion: z.literal(2),
  defaults: platformPacingSchema,
  youtube: platformPacingSchema.nullable(),
}).strict();
export type AutomationSettings = z.infer<typeof automationSettingsSchema>;
export const defaultAutomationSettings: AutomationSettings = {
  schemaVersion: 2, defaults: recommendedAutomationPacing, youtube: null,
};

const legacyPacing = z.object({
  commentsPerHour: jobs, mediaPerHour: jobs, spacingSeconds: z.number().int().min(30).max(600),
}).strict();
const legacySettings = z.object({ youtube: legacyPacing.nullable() }).strict();
export const storedAutomationSettingsSchema = z.union([automationSettingsSchema, legacySettings.transform((value): AutomationSettings => ({
  ...defaultAutomationSettings,
  youtube: value.youtube && {
    commentsPerHour: value.youtube.commentsPerHour,
    backgroundPerHour: value.youtube.mediaPerHour,
    mediaPerHour: value.youtube.mediaPerHour,
    minIntervalSeconds: value.youtube.spacingSeconds,
    maxIntervalSeconds: value.youtube.spacingSeconds,
    legacySharedMediaPerHour: value.youtube.mediaPerHour,
  },
}))]);

export const automationConfigSchema = z.object({ version: z.number().int().nonnegative(), value: storedAutomationSettingsSchema });
export type AutomationConfig = z.infer<typeof automationConfigSchema>;

export const youtubePacingPolicy = (settings: AutomationSettings) => settings.youtube ?? settings.defaults;

export function legacyAutomationConfig(config: AutomationConfig) {
  const policy = youtubePacingPolicy(config.value);
  return { version: config.version, value: { youtube: {
    commentsPerHour: policy.commentsPerHour ?? 2,
    // Both background and media shared this allowance in protocol 1.
    mediaPerHour: Math.min(policy.backgroundPerHour, policy.mediaPerHour, policy.legacySharedMediaPerHour ?? Infinity),
    spacingSeconds: Math.max(30, policy.maxIntervalSeconds),
  } } };
}

// The source-details RPC owns this marker and the legacy idempotency key.
export function sourceDetailsAutomationBucket(payload: Record<string, unknown>, idempotencyKey?: string | null): AutomationBucket {
  return sourceDetailsBucket(payload.mode, payload.automationBucket,
    typeof payload.recordId === "string" && Boolean(idempotencyKey?.startsWith(`source-details:${payload.recordId}:`)));
}

export function sourceDetailsBucket(mode: unknown, marker: unknown, manualKey: boolean): AutomationBucket {
  if (marker === "background") return "background";
  return mode === "comments" && (marker === "comments" || manualKey) ? "comments" : "media";
}

// These classifications come from the server's video enqueue paths.
export function videoAutomationBucket(origin: unknown, gated: boolean): "background" | "media" {
  return gated || origin === "paste" ? "background" : "media";
}

export const automationTimestamp = z.number().int().nonnegative().max(8_640_000_000_000_000);
const timedHold = z.object({ reason: z.enum(["hourly_limit", "minimum_spacing", "rate_limit", "busy", "interrupted"]), retryAt: automationTimestamp });
export const automationHoldSchema = z.union([timedHold, z.object({ reason: z.enum(["verification", "storage"]) })]);
export type AutomationHold = z.infer<typeof automationHoldSchema>;

export const automationHistoryLimit = 12;
export const automationWorkloadBounds = { rows: 250, requests: 100, operations: 20, durationMs: 120_000 } as const;
export const automationWorkloadSchema = z.object({
  rows: z.number().int().min(0).max(automationWorkloadBounds.rows),
  requests: z.number().int().min(0).max(automationWorkloadBounds.requests),
  operations: z.number().int().min(0).max(automationWorkloadBounds.operations),
  durationMs: z.number().int().min(0).max(automationWorkloadBounds.durationMs),
});
export type AutomationWorkload = z.infer<typeof automationWorkloadSchema>;

const bucket = z.enum(automationBuckets);
// Keep the calculation identical for admission and display, including the legacy
// unknown-workload fallback. A zero measurement has no dominant input.
type Interval = Pick<PlatformPacing, "minIntervalSeconds" | "maxIntervalSeconds">;
const inputs = Object.keys(automationWorkloadBounds) as (keyof AutomationWorkload)[];
export function workloadContribution(work: AutomationWorkload | null) {
  const ratio = work ? Math.min(1, Math.max(...inputs.map(key => work[key] / automationWorkloadBounds[key]))) : 1;
  const dominant = work && ratio > 0 ? inputs.filter(key => work[key] / automationWorkloadBounds[key] === ratio) : [];
  return { ratio, dominant };
}

export function completionInterval(policy: Interval, work: AutomationWorkload | null) {
  const { ratio, dominant } = workloadContribution(work);
  const { minIntervalSeconds, maxIntervalSeconds } = policy;
  const intervalMs = (minIntervalSeconds + Math.ceil(ratio * (maxIntervalSeconds - minIntervalSeconds))) * 1000;
  return { minIntervalSeconds, maxIntervalSeconds, ratio, dominant, intervalMs };
}

export function completionIntervalMs(policy: Interval, work: AutomationWorkload | null) {
  return completionInterval(policy, work).intervalMs;
}

// Optional since Companion 114. The interval in force at completion cannot be
// reconstructed from a later config acknowledgment.
export const automationCompletionSchema = z.object({
  at: automationTimestamp, bucket, workload: automationWorkloadSchema,
  configVersion: z.number().int().nonnegative(),
  minIntervalSeconds: interval, maxIntervalSeconds: interval,
}).refine(value => value.minIntervalSeconds <= value.maxIntervalSeconds);

export const automationActivitySchema = z.discriminatedUnion("event", [
  z.object({ event: z.enum(["completed", "failed"]), at: automationTimestamp, bucket, workload: automationWorkloadSchema }),
  z.object({ event: z.literal("rate_limit"), at: automationTimestamp, bucket, retryAt: automationTimestamp }),
  z.object({ event: z.literal("verification"), at: automationTimestamp, bucket }),
  z.object({ event: z.literal("verification_resumed"), at: automationTimestamp }),
]);
const configVersion = z.number().int().nonnegative().nullable();
const legacyHolds = z.object({ comments: automationHoldSchema.nullable(), media: automationHoldSchema.nullable() });
export const automationReportSchema = z.discriminatedUnion("protocol", [
  z.object({ protocol: z.literal(1), configVersion, youtube: legacyHolds }),
  z.object({ protocol: z.literal(automationProtocol), configVersion, youtube: legacyHolds.extend({
    background: automationHoldSchema.nullable(), running: bucket.nullable(),
    recent: z.array(automationActivitySchema).max(automationHistoryLimit),
    completion: automationCompletionSchema.nullable().optional().catch(null),
  }) }),
]);
export type AutomationReport = z.infer<typeof automationReportSchema>;

export const automationPolicyPendingMessage = "Waiting for your Mac to receive its automation settings.";

export function automationPolicyPending(value: unknown) {
  const report = automationReportSchema.safeParse(value);
  return report.success && report.data.protocol === automationProtocol && report.data.configVersion === null;
}

export function reportedAutomationHold(value: unknown, bucket: AutomationBucket, now = Date.now()) {
  const report = automationReportSchema.safeParse(value);
  if (!report.success) return null;
  const { data } = report;
  return activeAutomationHold(data.protocol === 2 ? data.youtube[bucket] : data.youtube[bucket === "comments" ? "comments" : "media"], now);
}

export function activeAutomationHold(hold: AutomationHold | null | undefined, now = Date.now()) {
  return hold && (!("retryAt" in hold) || hold.retryAt > now) ? hold : null;
}

export function automationHoldMessage(hold: AutomationHold, platform = "YouTube") {
  switch (hold.reason) {
    case "hourly_limit": return "This Mac reached its configured hourly limit.";
    case "minimum_spacing": return "This Mac is waiting for the configured time between jobs.";
    case "interrupted": return `This Mac is waiting after an interrupted ${platform} request.`;
    case "busy": return `This Mac is finishing another ${platform} request.`;
    case "rate_limit": return `${platform} rate-limited this Mac.`;
    case "verification": return `${platform} asked for verification. Complete the check on this Mac, then resume automation.`;
    case "storage": return "This Mac cannot read or save its automation history. Check the Companion log.";
  }
}

export function canEditAutomation(role: string | null | undefined, tenantHost: boolean, impersonating: boolean) {
  return role === "ADMIN" && !tenantHost && !impersonating;
}

export const youtubeResumeCommand = "npm run start:studio-companion -- youtube-resume --verified";
export const automationRetryLabel = (time: number) => new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium", timeStyle: "medium", timeZone: "UTC",
}).format(time) + " UTC";
