import { automationBounds, recommendedAutomationPacing, type PlatformPacing } from "@/lib/studio/automation-policy";

export const pacingFields = {
  commentsPerHour: { label: "Manual Fetch comments", bounds: automationBounds.jobsPerHour },
  backgroundPerHour: { label: "Background and import", bounds: automationBounds.jobsPerHour },
  mediaPerHour: { label: "Transcription and Fetch details", bounds: automationBounds.jobsPerHour },
  minIntervalSeconds: { label: "Minimum interval", bounds: automationBounds.intervalSeconds },
  maxIntervalSeconds: { label: "Maximum interval", bounds: automationBounds.intervalSeconds },
} as const;

export type PacingField = keyof typeof pacingFields;
export type PacingDraft = Record<PacingField, string>;
const keys = Object.keys(pacingFields) as PacingField[];

export const pacingPresets = {
  recommended: recommendedAutomationPacing,
  conservative: {
    ...recommendedAutomationPacing,
    backgroundPerHour: 1,
    mediaPerHour: 1,
    minIntervalSeconds: 30,
    maxIntervalSeconds: 120,
  },
} satisfies Record<string, PlatformPacing>;

export type PacingPreset = keyof typeof pacingPresets | "custom";

export function pacingDraft(pacing: PlatformPacing): PacingDraft {
  return {
    commentsPerHour: pacing.commentsPerHour?.toString() ?? "",
    backgroundPerHour: String(pacing.backgroundPerHour),
    mediaPerHour: String(pacing.mediaPerHour),
    minIntervalSeconds: String(pacing.minIntervalSeconds),
    maxIntervalSeconds: String(pacing.maxIntervalSeconds),
  };
}

export function samePacingDraft(first: PacingDraft, second: PacingDraft) {
  return keys.every(key => first[key] === second[key]);
}

export function matchingPreset(draft: PacingDraft): PacingPreset {
  if (samePacingDraft(draft, pacingDraft(pacingPresets.recommended))) return "recommended";
  if (samePacingDraft(draft, pacingDraft(pacingPresets.conservative))) return "conservative";
  return "custom";
}

export function pacingErrors(draft: PacingDraft) {
  const errors: Partial<Record<PacingField, string>> = {};
  for (const key of keys) {
    const value = draft[key];
    if (key === "commentsPerHour" && value === "") continue;
    const { min, max } = pacingFields[key].bounds;
    if (!/^\d{1,10}$/.test(value) || Number(value) < min || Number(value) > max) {
      errors[key] = `Enter a whole number from ${min} to ${max}.`;
    }
  }
  if (!errors.minIntervalSeconds && !errors.maxIntervalSeconds && Number(draft.maxIntervalSeconds) < Number(draft.minIntervalSeconds)) {
    errors.maxIntervalSeconds = "Set the maximum at or above the minimum.";
  }
  return errors;
}
