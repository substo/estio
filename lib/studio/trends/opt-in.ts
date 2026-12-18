/**
 * Studio Trends opt-in sources. Trends is OFF by default.
 *
 * Phase 1: the env pair (STUDIO_TRENDS_ENABLED, STUDIO_TRENDS_LOCATION_IDS) is the server kill switch.
 * Phase 2: a Location admin also turns Trends on in `studio.studio_trends_settings`. Both must allow.
 * The environment and the database reader are passed in, so tests need no process state.
 */
import { Prisma } from "@prisma/client";
import type { StudioDb } from "../db";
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

/**
 * The per-Location switch a Location admin sets (`studio.studio_trends_settings`). A missing row is off.
 * A database error propagates: the authority turns it into a deny.
 */
export function studioOptInSource(db: Pick<StudioDb, "one">): TrendsOptInSource {
  return {
    async read(app, locationId) {
      if (typeof locationId !== "string" || !locationId || locationId.length > MAX_ID) return OFF;
      const row = await db.one<{ enabled: boolean }>(Prisma.sql`
        select enabled from studio.studio_trends_settings where location_id = ${locationId} and app = ${app}`);
      return row?.enabled === true ? { enabled: true } : OFF;
    },
  };
}

/**
 * Enabled only when the env kill switch allows the Location AND the Location switch is on.
 * The database is not read when the env already denies.
 */
export function combinedOptInSource(env: TrendsOptInSource, studio: TrendsOptInSource): TrendsOptInSource {
  return {
    async read(app, locationId) {
      if (!(await env.read(app, locationId)).enabled) return OFF;
      return (await studio.read(app, locationId)).enabled ? { enabled: true } : OFF;
    },
  };
}
