/**
 * Studio Trends phase 1: connection sources.
 *
 * Turn stored platform connections into TrendsConnection records for the policy.
 * This layer never reads secrets (no tokens, no ciphertext). The connection id encodes its owner. Phase 3: a
 * connection also reports the Locations its owner shares it with (active shares of the current version whose owner
 * is still a same-realm member); the authority loads another owner's connection only through such a share.
 */
import { Prisma } from "@prisma/client";
import { youtubeClientConfig } from "../../google/youtube-policy";
import type { StudioDb } from "../db";
import type { TrendsAccountType, TrendsApp, TrendsConnection, TrendsPlatform } from "./contract";
import { TRENDS_APPS } from "./contract";
import { readProviderAppConfig } from "./connections/config";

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
const META_PREFIX = { instagram: "meta_instagram", facebook: "meta_facebook" } as const;
const TIKTOK_PREFIX = "tiktok";
const MAX_ID = 255;

export type TrendsConnectionProvider = "google" | "meta" | "tiktok";
/** Which stored connection serves a platform. Instagram and Facebook are both the one `meta` row. */
export const providerForPlatform = (platform: TrendsPlatform): TrendsConnectionProvider =>
  platform === "youtube" ? "google" : platform === "tiktok" ? "tiktok" : "meta";
/** The account type a connection must hold for each platform it serves. */
export const CONNECTION_ACCOUNT_TYPE: Record<TrendsPlatform, TrendsAccountType> = {
  youtube: "youtube_channel", instagram: "instagram_professional", facebook: "facebook_page", tiktok: "tiktok_user",
};

export const youtubeConnectionId = (app: TrendsApp, ownerUserId: string) => `${YOUTUBE_PREFIX}:${app}:${ownerUserId}`;
export const metaConnectionId = (platform: "instagram" | "facebook", app: TrendsApp, ownerUserId: string) => `${META_PREFIX[platform]}:${app}:${ownerUserId}`;
export const tiktokConnectionId = (app: TrendsApp, ownerUserId: string) => `${TIKTOK_PREFIX}:${app}:${ownerUserId}`;
/** The id of the connection that serves `platform` for this owner. */
export function trendsConnectionId(platform: TrendsPlatform, app: TrendsApp, ownerUserId: string): string {
  return platform === "youtube" ? youtubeConnectionId(app, ownerUserId)
    : platform === "tiktok" ? tiktokConnectionId(app, ownerUserId) : metaConnectionId(platform, app, ownerUserId);
}

const PREFIX_PLATFORM: Record<string, TrendsPlatform> = {
  [YOUTUBE_PREFIX]: "youtube", [META_PREFIX.instagram]: "instagram", [META_PREFIX.facebook]: "facebook", [TIKTOK_PREFIX]: "tiktok",
};

/** Parse `<prefix>:<app>:<userId>` (one of the four formats). The user id may itself contain colons. Unknown formats are null. */
export function connectionOwnerFromId(id: unknown): { app: TrendsApp; platform: TrendsPlatform; ownerUserId: string } | null {
  if (typeof id !== "string" || id.length === 0 || id.length > MAX_ID || /[\u0000-\u001f\u007f]/.test(id)) return null;
  const first = id.indexOf(":");
  const second = first < 0 ? -1 : id.indexOf(":", first + 1);
  if (first < 0 || second < 0) return null;
  const platform = PREFIX_PLATFORM[id.slice(0, first)];
  const app = id.slice(first + 1, second);
  const ownerUserId = id.slice(second + 1);
  if (!platform || !(TRENDS_APPS as readonly string[]).includes(app) || !ownerUserId.trim()) return null;
  return { app: app as TrendsApp, platform, ownerUserId };
}

interface YoutubeConnectionRow {
  version: string | null;
  client_id: string | null;
  granted_scopes: string[] | null;
  connected_at: string | null;
}

/** The Locations a connection is shared with right now (SQL: active, same version, owner still a same-realm member). */
async function sharedLocations(db: StudioDb, app: TrendsApp, connectionId: string, version: string): Promise<string[]> {
  const ids = await db.call<unknown>("studio_trends_connection_shared_locations", { p_app: app, p_connection_id: connectionId, p_connection_version: version });
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

/**
 * The per-account YouTube OAuth connection in studio.platform_google_youtube_connections.
 * sharedLocationIds lists the Locations its owner shared it with (phase 3), never read from the client.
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
        sharedLocationIds: await sharedLocations(db, q.app, q.connectionId, row.version),
      };
    },
  };
}

/** What the app configuration says about one provider for one app. Never includes a secret. */
export interface TrendsProviderAppConfig { clientId: string; productAccess: readonly string[] }
export type TrendsProviderConfigReader = (app: TrendsApp, provider: "meta" | "tiktok") => TrendsProviderAppConfig | null;

interface TrendsConnectionRow {
  version: string | null;
  client_id: string | null;
  granted_scopes: string[] | null;
  account_types: string[] | null;
  status: string | null;
  expires_at: string | null;
  refresh_expires_at: string | null;
}

/**
 * Meta (Instagram professional and Facebook Page) and TikTok connections in studio.platform_trends_connections.
 * The status comes from the row, the configured client id and the grant expiry; product access comes from the app
 * configuration, never from the client. Missing configuration is `needs_reconnect`, never a working connection.
 * The query names no cipher column.
 */
export function trendsProviderConnectionSource(db: StudioDb, config: TrendsProviderConfigReader): TrendsConnectionSource {
  return {
    async load(q) {
      if (q.platform === "youtube" || !q.ownerUserId) return null;
      if (q.connectionId !== trendsConnectionId(q.platform, q.app, q.ownerUserId)) return null;
      const provider = providerForPlatform(q.platform) as "meta" | "tiktok";
      const [row] = await db.rows<TrendsConnectionRow>(Prisma.sql`select version, client_id, granted_scopes, account_types, status, expires_at, refresh_expires_at from studio.platform_trends_connections where app = ${q.app} and clerk_user_id = ${q.ownerUserId} and provider = ${provider} limit 1`);
      if (!row || typeof row.version !== "string" || !row.version) return null;
      const accountType = CONNECTION_ACCOUNT_TYPE[q.platform];
      // The connection serves a platform only when its provider account list holds that platform's account type.
      if (!Array.isArray(row.account_types) || !row.account_types.includes(accountType)) return null;
      const app = config(q.app, provider);
      let status: TrendsConnection["status"];
      if (row.status === "revoked") status = "revoked";
      else if (row.status !== "active" || !app || row.client_id !== app.clientId) status = "needs_reconnect";
      else status = "active";
      return {
        id: q.connectionId,
        app: q.app,
        platform: q.platform,
        ownerUserId: q.ownerUserId,
        accountType,
        grantedPermissions: Array.isArray(row.granted_scopes) ? row.granted_scopes.filter((s): s is string => typeof s === "string") : [],
        productAccess: app ? [...app.productAccess] : [],
        status,
        // The grant ends when its refresh token does (TikTok) or when the long-lived token does (Meta).
        expiresAt: row.refresh_expires_at ?? row.expires_at ?? null,
        version: row.version,
        sharedLocationIds: status === "revoked" ? [] : await sharedLocations(db, q.app, q.connectionId, row.version),
      };
    },
  };
}

/** No connection source: nothing loads. Used where a provider is not wired. */
export const unconfiguredConnectionSource: TrendsConnectionSource = { async load() { return null; } };

/** Dispatch by platform. `config` defaults to the environment (see connections/config.ts). */
export function defaultConnectionSource(db: StudioDb, config?: TrendsProviderConfigReader): TrendsConnectionSource {
  const youtube = youtubeProfileConnectionSource(db);
  const providers = trendsProviderConnectionSource(db, config ?? readProviderAppConfig);
  return { load: q => (q.platform === "youtube" ? youtube.load(q) : providers.load(q)) };
}
