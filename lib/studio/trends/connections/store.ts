/**
 * Studio Trends phase 3: the encrypted connection store (database side). Tokens are stored only as `encryptStudioSecret`
 * ciphertext whose context binds app, user, provider and purpose (config.ts `trendsConnectionContext`). Every write is a
 * SQL command that takes the owner from the caller, fences profile deletion and bumps the version when grants change.
 * Not "server-only": tests inject a fake StudioDb. Readers here never select a cipher column (credentials.ts does, for the worker).
 */
import { Prisma } from "@prisma/client";
import type { StudioDb } from "../../db";
import { encryptStudioSecret, type StudioSecretCiphertext } from "../../secrets";
import type { TrendsApp } from "../contract";
import { trendsConnectionContext, type TrendsProvider } from "./config";
import type { ExternalAccount } from "./meta";

export interface OAuthPrincipal { app: TrendsApp; userId: string; sessionHash: string }
export type OAuthAction = "begin" | "consume" | "commit";

export interface CommitConnection {
  clientId: string; accessToken: string; refreshToken: string | null; scopes: string[]; productAccess: readonly string[];
  accountTypes: string[]; accounts: ExternalAccount[]; providerUserId: string | null; expiresAt: Date | null; refreshExpiresAt: Date | null;
}

type Env = Record<string, string | undefined>;
export const sealTrendsToken = (token: string, app: TrendsApp, userId: string, provider: TrendsProvider, purpose: "access" | "refresh", env?: Env): StudioSecretCiphertext =>
  encryptStudioSecret(token, trendsConnectionContext(app, userId, provider, purpose), env);

export async function trendsOAuthRpc(db: Pick<StudioDb, "call">, who: OAuthPrincipal, provider: TrendsProvider, action: OAuthAction, stateHash: string, commit?: CommitConnection, env?: Env): Promise<boolean> {
  const base = { p_action: action, p_app: who.app, p_user: who.userId, p_provider: provider, p_session_hash: who.sessionHash, p_state_hash: stateHash };
  if (!commit) return Boolean(await db.call<boolean>("platform_trends_oauth", base));
  return Boolean(await db.call<boolean>("platform_trends_oauth", {
    ...base,
    p_client_id: commit.clientId,
    p_access_cipher: sealTrendsToken(commit.accessToken, who.app, who.userId, provider, "access", env),
    p_refresh_cipher: commit.refreshToken ? sealTrendsToken(commit.refreshToken, who.app, who.userId, provider, "refresh", env) : null,
    p_scopes: commit.scopes, p_product_access: [...commit.productAccess], p_account_types: commit.accountTypes, p_external_accounts: commit.accounts,
    p_provider_user_id: commit.providerUserId, p_expires_at: commit.expiresAt?.toISOString() ?? null, p_refresh_expires_at: commit.refreshExpiresAt?.toISOString() ?? null,
  }));
}

export async function clearTrendsConnection(db: Pick<StudioDb, "call">, app: TrendsApp, userId: string, provider: TrendsProvider): Promise<{ cleared: boolean; sharesRevoked: number }> {
  const result = await db.call<{ cleared?: boolean; sharesRevoked?: number }>("platform_trends_clear_connection", { p_app: app, p_user: userId, p_provider: provider });
  return { cleared: result?.cleared === true, sharesRevoked: Number(result?.sharesRevoked) || 0 };
}

export interface StoredConnectionSummary {
  provider: TrendsProvider; status: "active" | "needs_reconnect" | "revoked"; clientId: string; version: string; grantedScopes: string[];
  accountTypes: string[]; accounts: ExternalAccount[]; connectedAt: string; expiresAt: string | null; refreshExpiresAt: string | null;
}
interface SummaryRow {
  provider: TrendsProvider; status: StoredConnectionSummary["status"]; client_id: string; version: string; granted_scopes: string[] | null;
  account_types: string[] | null; external_accounts: ExternalAccount[] | null; connected_at: string; expires_at: string | null; refresh_expires_at: string | null;
}

/** The user's Meta and TikTok connections for the account page. No cipher column is selected. */
export async function readStoredConnections(db: Pick<StudioDb, "rows">, app: TrendsApp, userId: string): Promise<StoredConnectionSummary[]> {
  const rows = await db.rows<SummaryRow>(Prisma.sql`select provider, status, client_id, version, granted_scopes, account_types, external_accounts, connected_at, expires_at, refresh_expires_at
    from studio.platform_trends_connections where app = ${app} and clerk_user_id = ${userId} and status <> 'revoked' order by provider`);
  return rows.map(row => ({
    provider: row.provider, status: row.status, clientId: row.client_id, version: row.version, grantedScopes: row.granted_scopes ?? [],
    accountTypes: row.account_types ?? [], accounts: Array.isArray(row.external_accounts) ? row.external_accounts : [], connectedAt: row.connected_at,
    expiresAt: row.expires_at, refreshExpiresAt: row.refresh_expires_at,
  }));
}

export interface OwnedShare { locationId: string; connectionId: string; connectionVersion: string; sharedAt: string }
/** Active shares the user made, in any Location. */
export async function readOwnShares(db: Pick<StudioDb, "rows">, app: TrendsApp, userId: string): Promise<OwnedShare[]> {
  const rows = await db.rows<{ location_id: string; connection_id: string; connection_version: string; shared_at: string }>(Prisma.sql`
    select location_id, connection_id, connection_version, shared_at from studio.studio_trends_connection_shares
    where app = ${app} and owner_clerk_user_id = ${userId} and revoked_at is null order by location_id, connection_id`);
  return rows.map(row => ({ locationId: row.location_id, connectionId: row.connection_id, connectionVersion: row.connection_version, sharedAt: row.shared_at }));
}

export interface MemberLocation { id: string; name: string }
/** Locations of the same realm where the user is a member (a direct membership row). Platform-admin access does not count. */
export async function readMemberLocations(db: Pick<StudioDb, "rows">, app: TrendsApp, userId: string): Promise<MemberLocation[]> {
  const rows = await db.rows<{ id: string; name: string | null }>(Prisma.sql`
    select l.id, l.name from public."UserLocationRole" m
    join public."User" u on u.id = m."userId" join public."Location" l on l.id = m."locationId"
    where u."clerkId" = ${userId} and u."authRealm"::text = ${app} and l."authRealm"::text = ${app} order by l.name, l.id limit 100`);
  return rows.map(row => ({ id: row.id, name: row.name?.trim() || row.id }));
}

export async function setConnectionShare(db: Pick<StudioDb, "call">, command: { locationId: string; app: TrendsApp; userId: string; connectionId: string; share: boolean }): Promise<{ shared: boolean; changed: boolean }> {
  const result = await db.call<{ shared?: boolean; changed?: boolean }>("studio_trends_share_connection", {
    p_location_id: command.locationId, p_app: command.app, p_user: command.userId, p_connection_id: command.connectionId, p_share: command.share });
  return { shared: result?.shared === true, changed: result?.changed === true };
}
