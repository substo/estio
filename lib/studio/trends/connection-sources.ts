/**
 * Studio Trends phase 1: connection sources.
 *
 * Turn stored platform connections into TrendsConnection records for the policy.
 * This layer never reads secrets (no refresh tokens, no ciphertext). A user can load
 * only the connection their own id names: the connection id encodes its owner.
 */
import { Prisma } from "@prisma/client";
import { youtubeClientConfig } from "../../google/youtube-policy";
import type { StudioDb } from "../db";
import type { TrendsApp, TrendsConnection, TrendsPlatform } from "./contract";
import { TRENDS_APPS } from "./contract";

export interface TrendsConnectionQuery {
  app: TrendsApp;
  platform: TrendsPlatform;
  ownerUserId: string;
  connectionId: string;
}

export interface TrendsConnectionSource {
  load(q: TrendsConnectionQuery): Promise<TrendsConnection | null>;
}

const YOUTUBE_PREFIX = "google_youtube";
const MAX_ID = 255;

export const youtubeConnectionId = (app: TrendsApp, ownerUserId: string) => `${YOUTUBE_PREFIX}:${app}:${ownerUserId}`;

/** Parse `google_youtube:<app>:<userId>`. The user id may itself contain colons. Unknown formats are null. */
export function connectionOwnerFromId(id: unknown): { app: TrendsApp; platform: TrendsPlatform; ownerUserId: string } | null {
  if (typeof id !== "string" || id.length === 0 || id.length > MAX_ID) return null;
  const first = id.indexOf(":");
  const second = first < 0 ? -1 : id.indexOf(":", first + 1);
  if (first < 0 || second < 0) return null;
  if (id.slice(0, first) !== YOUTUBE_PREFIX) return null;
  const app = id.slice(first + 1, second);
  const ownerUserId = id.slice(second + 1);
  if (!(TRENDS_APPS as readonly string[]).includes(app) || !ownerUserId) return null;
  return { app: app as TrendsApp, platform: "youtube", ownerUserId };
}

interface YoutubeConnectionRow {
  version: string | null;
  client_id: string | null;
  granted_scopes: string[] | null;
  connected_at: string | null;
}

/**
 * The per-account YouTube OAuth connection in studio.platform_google_youtube_connections.
 * Team sharing of connections does not exist yet (phase 3), so sharedLocationIds is empty.
 */
export function youtubeProfileConnectionSource(
  db: StudioDb,
  clientId: () => string | null = () => youtubeClientConfig()?.clientId ?? null,
): TrendsConnectionSource {
  return {
    async load(q) {
      if (q.platform !== "youtube") return null;
      if (!q.ownerUserId || q.connectionId !== youtubeConnectionId(q.app, q.ownerUserId)) return null;
      const [row] = await db.rows<YoutubeConnectionRow>(Prisma.sql`select version, client_id, granted_scopes, connected_at from studio.platform_google_youtube_connections where app = ${q.app} and clerk_user_id = ${q.ownerUserId} limit 1`);
      if (!row || typeof row.version !== "string" || !row.version) return null;
      const current = clientId();
      return {
        id: q.connectionId,
        app: q.app,
        platform: "youtube",
        ownerUserId: q.ownerUserId,
        accountType: "youtube_channel",
        grantedPermissions: Array.isArray(row.granted_scopes) ? row.granted_scopes.filter((s): s is string => typeof s === "string") : [],
        productAccess: [],
        status: current && row.client_id === current ? "active" : "needs_reconnect",
        expiresAt: null,
        version: row.version,
        sharedLocationIds: [],
      };
    },
  };
}

/**
 * Instagram, Facebook and TikTok have no OAuth connection in the app yet, so nothing loads.
 * Phase 3 adds these connections in the encrypted settings store per documentation/credentials.md.
 */
export const unconfiguredConnectionSource: TrendsConnectionSource = { async load() { return null; } };

/** Dispatch by platform. */
export function defaultConnectionSource(db: StudioDb): TrendsConnectionSource {
  const youtube = youtubeProfileConnectionSource(db);
  return {
    load(q) {
      return q.platform === "youtube" ? youtube.load(q) : unconfiguredConnectionSource.load(q);
    },
  };
}
