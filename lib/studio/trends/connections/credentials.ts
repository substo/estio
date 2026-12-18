/**
 * Studio Trends phase 3: the worker's credential reader. Decrypts a stored Meta or TikTok connection, refreshes when needed,
 * and is version checked. SERVER AND WORKER ONLY: the access token leaves this function only to the connector that makes the call.
 * T4 calls `readTrendsCredential` after the authority issued a grant and passes the grant's connection version.
 *
 * Throws `TrendsCredentialError` (typed). `needs_reconnect` is final: the connection is marked and the owner must reconnect.
 * `unavailable` is transient (provider or database unreachable): retry later. The error message never carries a token.
 */
import { Prisma } from "@prisma/client";
import type { StudioDb } from "../../db";
import { decryptStudioSecret, type StudioSecretCiphertext } from "../../secrets";
import type { TrendsApp } from "../contract";
import { providerForPlatform } from "../connection-sources";
import type { TrendsPlatform } from "../contract";
import { readProviderClient, trendsConnectionContext, type ProviderClient, type TrendsProvider } from "./config";
import { refreshMetaToken } from "./meta";
import { createProviderHttp, ProviderConnectionError, type ProviderFetcher, type ProviderHttp } from "./provider-http";
import { refreshTiktokToken } from "./tiktok";
import { sealTrendsToken } from "./store";

export type TrendsCredentialErrorCode = "needs_reconnect" | "not_configured" | "version_changed" | "unavailable";
export class TrendsCredentialError extends Error {
  constructor(public readonly code: TrendsCredentialErrorCode, message: string) { super(message); this.name = "TrendsCredentialError"; }
}

export interface TrendsCredential { accessToken: string; version: string; expiresAt: string | null; grantedScopes: string[]; refreshed: boolean }

export interface CredentialDeps {
  db: Pick<StudioDb, "rows" | "call">;
  fetcher?: ProviderFetcher;
  http?: (provider: TrendsProvider) => ProviderHttp;
  now?: () => Date;
  env?: Record<string, string | undefined>;
  /** Refresh a Meta token when it expires within this many days. Default 7. */
  metaRefreshDays?: number;
}
export interface CredentialQuery { app: TrendsApp; ownerUserId: string; platform: TrendsPlatform; expectedVersion?: string | null }

interface Row {
  version: string; client_id: string; status: string; granted_scopes: string[] | null; access_cipher: StudioSecretCiphertext | null;
  refresh_cipher: StudioSecretCiphertext | null; expires_at: string | null; refresh_expires_at: string | null;
}
const ACCESS_MARGIN_MS = 120_000;

async function readRow(db: Pick<StudioDb, "rows">, app: TrendsApp, userId: string, provider: TrendsProvider): Promise<Row | null> {
  const [row] = await db.rows<Row>(Prisma.sql`select version, client_id, status, granted_scopes, access_cipher, refresh_cipher, expires_at, refresh_expires_at
    from studio.platform_trends_connections where app = ${app} and clerk_user_id = ${userId} and provider = ${provider} limit 1`);
  return row ?? null;
}

function open(cipher: StudioSecretCiphertext | null, app: TrendsApp, userId: string, provider: TrendsProvider, purpose: "access" | "refresh", env?: Record<string, string | undefined>): string | null {
  if (!cipher) return null;
  try { return decryptStudioSecret(cipher, trendsConnectionContext(app, userId, provider, purpose), env); }
  catch { throw new TrendsCredentialError("needs_reconnect", "Reconnect this account: its stored access could not be opened."); }
}

export async function readTrendsCredential(deps: CredentialDeps, query: CredentialQuery): Promise<TrendsCredential> {
  const now = deps.now?.() ?? new Date();
  const { app, ownerUserId: userId } = query;
  if (query.platform === "youtube") throw new TrendsCredentialError("not_configured", "YouTube connections use the profile YouTube reader.");
  const provider = providerForPlatform(query.platform) as TrendsProvider;
  let row: Row | null;
  try { row = await readRow(deps.db, app, userId, provider); } catch { throw new TrendsCredentialError("unavailable", "The connection could not be read. Try again later."); }
  if (!row || row.status === "revoked") throw new TrendsCredentialError("needs_reconnect", "This account is not connected. Connect it again.");
  if (query.expectedVersion && row.version !== query.expectedVersion) throw new TrendsCredentialError("version_changed", "The connection changed since this work was authorized.");
  const client = readProviderClient(app, provider, deps.env);
  if (!client) throw new TrendsCredentialError("not_configured", "The provider app is not configured on this server.");
  if (row.client_id !== client.clientId) throw new TrendsCredentialError("needs_reconnect", "The provider app changed. Connect this account again.");
  if (row.status !== "active") throw new TrendsCredentialError("needs_reconnect", "This connection needs to be reconnected.");
  const grantEnds = row.refresh_cipher ? row.refresh_expires_at ?? row.expires_at : row.expires_at;
  if (grantEnds && Date.parse(grantEnds) <= now.getTime()) {
    await markNeedsReconnect(deps, app, userId, provider, row.version);
    throw new TrendsCredentialError("needs_reconnect", "The provider access expired. Connect this account again.");
  }
  const scopes = row.granted_scopes ?? [];
  const access = open(row.access_cipher, app, userId, provider, "access", deps.env);
  if (!access) throw new TrendsCredentialError("needs_reconnect", "This account is not connected. Connect it again.");
  const accessEnds = row.expires_at ? Date.parse(row.expires_at) : null;
  const accessValid = accessEnds === null || accessEnds - ACCESS_MARGIN_MS > now.getTime();
  const metaDue = provider === "meta" && accessEnds !== null && accessEnds - now.getTime() < (deps.metaRefreshDays ?? 7) * 86_400_000;
  if (accessValid && !metaDue) return { accessToken: access, version: row.version, expiresAt: row.expires_at, grantedScopes: scopes, refreshed: false };

  const http = deps.http?.(provider) ?? createProviderHttp(provider, deps.fetcher);
  try {
    if (provider === "tiktok") {
      const refresh = open(row.refresh_cipher, app, userId, provider, "refresh", deps.env);
      if (!refresh) throw new ProviderConnectionError("rejected");
      const grant = await refreshTiktokToken(http, client, refresh, now);
      return await store(deps, row, app, userId, provider, grant.accessToken, grant.refreshToken, grant.expiresAt, grant.refreshExpiresAt, scopes);
    }
    const grant = await refreshMetaToken(http, client, access, now);
    return await store(deps, row, app, userId, provider, grant.accessToken, null, grant.expiresAt, null, scopes);
  } catch (error) {
    if (error instanceof TrendsCredentialError) throw error;
    // An extension is optional while the current token is still valid (Meta may refuse to extend a recently extended token).
    if (accessValid) return { accessToken: access, version: row.version, expiresAt: row.expires_at, grantedScopes: scopes, refreshed: false };
    if (error instanceof ProviderConnectionError && error.code === "rejected") return afterRejectedRefresh(deps, row, app, userId, provider, client, scopes, now);
    // A transient failure with an expired access token.
    throw new TrendsCredentialError("unavailable", "The provider could not be reached to renew access. Try again later.");
  }
}

async function store(deps: CredentialDeps, row: Row, app: TrendsApp, userId: string, provider: TrendsProvider, access: string, refresh: string | null,
  expiresAt: Date | null, refreshExpiresAt: Date | null, scopes: string[]): Promise<TrendsCredential> {
  let stored: boolean;
  try {
    stored = Boolean(await deps.db.call<boolean>("platform_trends_store_refreshed", {
      p_app: app, p_user: userId, p_provider: provider, p_expected_version: row.version,
      p_access_cipher: sealTrendsToken(access, app, userId, provider, "access", deps.env),
      p_refresh_cipher: refresh ? sealTrendsToken(refresh, app, userId, provider, "refresh", deps.env) : null,
      p_expires_at: expiresAt?.toISOString() ?? null, p_refresh_expires_at: refreshExpiresAt?.toISOString() ?? null }));
  } catch { throw new TrendsCredentialError("unavailable", "The renewed access could not be saved. Try again later."); }
  // Not stored: the connection was reconnected, revoked or marked while this refresh ran. Do not use or keep the new token.
  if (!stored) throw new TrendsCredentialError("version_changed", "The connection changed while access was renewed.");
  return { accessToken: access, version: row.version, expiresAt: expiresAt?.toISOString() ?? null, grantedScopes: scopes, refreshed: true };
}

/** The provider refused the refresh. Another worker may have rotated the token meanwhile; otherwise the owner must reconnect. */
async function afterRejectedRefresh(deps: CredentialDeps, row: Row, app: TrendsApp, userId: string, provider: TrendsProvider, _client: ProviderClient, scopes: string[], now: Date): Promise<TrendsCredential> {
  let latest: Row | null = null;
  try { latest = await readRow(deps.db, app, userId, provider); } catch { /* treated as unchanged */ }
  if (latest && latest.version === row.version && latest.status === "active" && latest.access_cipher
    && JSON.stringify(latest.access_cipher) !== JSON.stringify(row.access_cipher)) {
    const token = open(latest.access_cipher, app, userId, provider, "access", deps.env);
    const ends = latest.expires_at ? Date.parse(latest.expires_at) : null;
    if (token && (ends === null || ends - ACCESS_MARGIN_MS > now.getTime())) return { accessToken: token, version: latest.version, expiresAt: latest.expires_at, grantedScopes: scopes, refreshed: false };
  }
  await markNeedsReconnect(deps, app, userId, provider, row.version);
  throw new TrendsCredentialError("needs_reconnect", "The provider refused to renew access. Connect this account again.");
}

async function markNeedsReconnect(deps: CredentialDeps, app: TrendsApp, userId: string, provider: TrendsProvider, version: string) {
  try { await deps.db.call("platform_trends_mark_needs_reconnect", { p_app: app, p_user: userId, p_provider: provider, p_expected_version: version }); } catch { /* the typed error below still stops the call */ }
}

/** The stored access token, decrypted without any refresh, for best-effort provider revocation when the owner disconnects. */
export async function readAccessTokenForRevoke(deps: Pick<CredentialDeps, "db" | "env">, app: TrendsApp, userId: string, provider: TrendsProvider): Promise<string | null> {
  const row = await readRow(deps.db, app, userId, provider);
  if (!row || row.status === "revoked") return null;
  try { return open(row.access_cipher, app, userId, provider, "access", deps.env); } catch { return null; }
}
