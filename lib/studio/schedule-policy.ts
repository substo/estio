import { validTimeZone } from "./format-time";

/** Last resort when a Location has no valid time zone. */
export const SCHEDULE_FALLBACK_TIME_ZONE = "Asia/Nicosia";

/** The zone a schedule saves with: the Location's own zone, or the fallback when it has none or an invalid one. */
export function scheduleTimeZone(locationTimeZone: string | null | undefined): string {
  const zone = locationTimeZone?.trim();
  return validTimeZone(zone) ? zone : SCHEDULE_FALLBACK_TIME_ZONE;
}

export const schedulePresets = {
  "youtube-discovery": "YouTube discovery",
  "idea-review": "Idea review",
  "script-brief": "Script brief",
} as const;

export interface ScheduleDraft {
  presetId: keyof typeof schedulePresets;
  query: string;
  intervalHours: 24 | 168;
  dailyTime: string;
}

export function readScheduleDraft(form: FormData): ScheduleDraft {
  const presetId = form.get("presetId");
  const query = form.get("query") ?? "";
  const interval = form.get("intervalHours");
  const dailyTime = form.get("dailyTime");
  if (typeof presetId !== "string" || !Object.hasOwn(schedulePresets, presetId)) throw new Error("Choose a workflow.");
  if (typeof query !== "string" || query.length > 160 || /[\x00-\x1f\x7f]/.test(query)) throw new Error("Focus must be at most 160 characters without control characters.");
  if (interval !== "24" && interval !== "168") throw new Error("Choose daily or every seven days.");
  if (typeof dailyTime !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(dailyTime)) throw new Error("Choose a valid daily time.");
  return { presetId: presetId as ScheduleDraft["presetId"], query, intervalHours: Number(interval) as 24 | 168, dailyTime };
}

export function isScheduleRequest(id: string, version: number): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    && Number.isSafeInteger(version) && version >= 0;
}

/** One wording for a schedule's frequency on the list and detail pages. */
export function scheduleFrequency(schedule: { interval_hours: number; daily_time: string; time_zone: string }) {
  return schedule.interval_hours === 24 ? `Daily at ${schedule.daily_time.slice(0, 5)} ${schedule.time_zone}` : "Every 7 days";
}

const scheduleOutcomes: Record<string, string> = {
  enabled: "Turned on",
  paused: "Turned off",
  queued: "Started a run",
  busy: "Skipped: a run was still active",
  inputs_changed: "Turned off: the inputs changed",
  definition_changed: "Turned off: the draft changed",
  charge_review_required: "Turned off: a charge needs review",
  authority_revoked: "Turned off: authorization was removed",
  authorization_expired: "Turned off: authorization expired",
  profile_deleted: "Turned off: the account was deleted",
  profile_grant_changed: "Turned off: the YouTube connection changed",
};
/** Plain wording for a recurring schedule's last outcome or a due-run outcome. */
export function scheduleOutcomeLabel(outcome: string): string {
  return scheduleOutcomes[outcome] ?? "Updated";
}
