import { z } from "zod";

export const automationProtocol = 1;
export const automationHref = "/settings/automation";
export const studioSchedulesHref = "/studio/schedules";
export const automationBuckets = ["comments", "media"] as const;
export type AutomationBucket = typeof automationBuckets[number];

export const automationBounds = { jobsPerHour: { min: 1, max: 6 }, spacingSeconds: { min: 30, max: 600 } } as const;
const jobs = z.number().int().min(automationBounds.jobsPerHour.min).max(automationBounds.jobsPerHour.max);
export const platformPacingSchema = z.object({
  commentsPerHour: jobs,
  mediaPerHour: jobs,
  spacingSeconds: z.number().int().min(automationBounds.spacingSeconds.min).max(automationBounds.spacingSeconds.max),
}).strict();
export type PlatformPacing = z.infer<typeof platformPacingSchema>;

export const recommendedYoutubePacing: Readonly<PlatformPacing> = {
  commentsPerHour: 2,
  mediaPerHour: 2,
  spacingSeconds: 60,
};
export const automationSettingsSchema = z.object({ youtube: platformPacingSchema.nullable() }).strict();
export type AutomationSettings = z.infer<typeof automationSettingsSchema>;
export const defaultAutomationSettings: AutomationSettings = { youtube: null };
export const automationConfigSchema = z.object({ version: z.number().int().nonnegative(), value: automationSettingsSchema });
export type AutomationConfig = z.infer<typeof automationConfigSchema>;

const timestamp = z.number().int().nonnegative().max(8_640_000_000_000_000);
const timedHold = z.object({ reason: z.enum(["hourly_limit", "minimum_spacing", "rate_limit", "busy", "interrupted"]), retryAt: timestamp });
export const automationHoldSchema = z.union([timedHold, z.object({ reason: z.enum(["verification", "storage"]) })]);
export type AutomationHold = z.infer<typeof automationHoldSchema>;
export const automationReportSchema = z.object({
  protocol: z.literal(automationProtocol),
  configVersion: z.number().int().nonnegative().nullable(),
  youtube: z.object({ comments: automationHoldSchema.nullable(), media: automationHoldSchema.nullable() }),
});
export type AutomationReport = z.infer<typeof automationReportSchema>;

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
  dateStyle: "medium", timeStyle: "short", timeZone: "UTC",
}).format(time) + " UTC";
