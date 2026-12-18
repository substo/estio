/**
 * Studio Trends phase 1: opt-in source. Trends is OFF by default.
 *
 * Phase 2 replaces this with the per-Location switch in Studio settings. The env pair
 * stays as a server kill switch afterwards: both the switch and the env must allow.
 * Pure: the environment is passed in.
 */
import type { TrendsApp, TrendsLocationOptIn } from "./contract";

export interface TrendsOptInSource {
  read(app: TrendsApp, locationId: string): Promise<TrendsLocationOptIn>;
}

const OFF: TrendsLocationOptIn = { enabled: false };
const MAX_ID = 255;

/** Parse a comma-separated id list. Trims entries, drops empty or over-long ones. */
export function parseLocationIdList(raw: string | undefined): Set<string> {
  const ids = new Set<string>();
  if (typeof raw !== "string") return ids;
  for (const part of raw.split(",")) {
    const id = part.trim();
    if (id && id.length <= MAX_ID) ids.add(id);
  }
  return ids;
}

/**
 * Enabled only when STUDIO_TRENDS_ENABLED is exactly "1" AND the Location id is listed
 * in STUDIO_TRENDS_LOCATION_IDS. Anything else is disabled.
 */
export function envOptInSource(env: Record<string, string | undefined> = process.env): TrendsOptInSource {
  return {
    async read(_app, locationId) {
      if (env.STUDIO_TRENDS_ENABLED !== "1") return OFF;
      if (typeof locationId !== "string" || !locationId || locationId.length > MAX_ID) return OFF;
      return parseLocationIdList(env.STUDIO_TRENDS_LOCATION_IDS).has(locationId) ? { enabled: true } : OFF;
    },
  };
}
