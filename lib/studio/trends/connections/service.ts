/**
 * Studio Trends phase 3: the Location's view of connections, and sharing. Not "server-only" so tests inject fakes; index.ts wires
 * the session, database and connection sources.
 *
 * `list` returns the connections the active Location may use: the caller's own, and those their owners shared with this Location
 * (the same rule the authority applies, so a stale, revoked or removed-owner share never appears). It carries status and a display
 * name, never a token, a ciphertext, a version or an email address. `setShare` is owner only: the SQL command checks the caller owns
 * the connection id, is a same-realm member of the Location, and that the connection is live.
 */
import { Prisma } from "@prisma/client";
import type { StudioDb } from "../../db";
import type { TrendsInboxAccess } from "../inbox-service";
import { connectionOwnerFromId, trendsConnectionId, type TrendsConnectionSource } from "../connection-sources";
import { TRENDS_PLATFORMS, type TrendsConnection, type TrendsPlatform } from "../contract";
import { setConnectionShare } from "./store";

export interface ConnectionsFailure { status: number; code: string; message: string }
export type ConnectionsResult<T extends object> = ({ ok: true } & T) | { ok: false; error: ConnectionsFailure };
const fail = (status: number, code: string, message: string): { ok: false; error: ConnectionsFailure } => ({ ok: false, error: { status, code, message } });

export interface UsableConnection {
  id: string;
  platform: TrendsPlatform;
  accountType: string;
  /** "mine": the caller owns it. "shared": another member shared it with this Location. */
  relation: "mine" | "shared";
  ownerName: string | null;
  accountLabel: string | null;
  status: TrendsConnection["status"];
  grantedScopes: readonly string[];
  expiresAt: string | null;
  /** The owner shared this connection with the active Location (monitors need this). */
  sharedWithLocation: boolean;
}

export interface ConnectionsServiceDeps {
  db: Pick<StudioDb, "call" | "rows">;
  getAccess(locationId: string): Promise<TrendsInboxAccess | null>;
  isImpersonating(): Promise<boolean>;
  source: TrendsConnectionSource;
}

const SHARED_LIMIT = 100;
/** A display name that is never an email address (same rule as the inbox). */
const NAME = Prisma.raw(`(select nullif(case when strpos(n, '@') > 0 then '' else n end, '') from (select coalesce(
  nullif(btrim(concat_ws(' ', to_jsonb(u)->>'firstName', to_jsonb(u)->>'lastName')), ''), nullif(btrim(to_jsonb(u)->>'name'), '')) as n) names)`);

interface AccountRow { clerk_user_id: string; provider: string; external_accounts: Array<{ platform?: string; name?: string | null; username?: string | null }> | null }

function labelFor(platform: TrendsPlatform, accounts: AccountRow["external_accounts"]): string | null {
  const match = (accounts ?? []).find(a => a && a.platform === platform);
  return match ? (match.username ? `@${match.username}` : match.name ?? null) : null;
}

export function createConnectionsService(deps: ConnectionsServiceDeps) {
  const { db } = deps;

  async function memberContext(locationId: string): Promise<{ ok: true; ctx: TrendsInboxAccess } | { ok: false; error: ConnectionsFailure }> {
    const ctx = await deps.getAccess(locationId);
    if (!ctx) return fail(403, "forbidden", "You do not have access to Studio for this Location.");
    if (!ctx.member) return fail(403, "not_member", "You are not a member of this Location.");
    return { ok: true, ctx };
  }

  async function list(locationId: string): Promise<ConnectionsResult<{ connections: UsableConnection[] }>> {
    const gate = await memberContext(locationId);
    if (!gate.ok) return gate;
    const { app, userId, locationId: loc } = gate.ctx.access;
    if (!gate.ctx.available) return fail(403, "trends_unavailable", "Trends is not available for this Location.");
    const found: Array<{ connection: TrendsConnection; relation: "mine" | "shared" }> = [];
    for (const platform of TRENDS_PLATFORMS) {
      const connection = await deps.source.load({ app, platform, ownerUserId: userId, connectionId: trendsConnectionId(platform, app, userId) });
      if (connection) found.push({ connection, relation: "mine" });
    }
    const shared = await db.rows<{ connection_id: string }>(Prisma.sql`
      select connection_id from studio.studio_trends_connection_shares
      where location_id = ${loc} and app = ${app} and revoked_at is null and owner_clerk_user_id <> ${userId}
      order by shared_at, connection_id limit ${SHARED_LIMIT}`);
    for (const row of shared) {
      const owner = connectionOwnerFromId(row.connection_id);
      if (!owner || owner.app !== app) continue;
      const connection = await deps.source.load({ app, platform: owner.platform, ownerUserId: owner.ownerUserId, connectionId: row.connection_id });
      // The same rule as the authority: only a share of the current version whose owner is still a member of this Location.
      if (connection && connection.sharedLocationIds.includes(loc)) found.push({ connection, relation: "shared" });
    }
    const owners = [...new Set(found.map(f => f.connection.ownerUserId))];
    const [accounts, names] = owners.length ? await Promise.all([
      db.rows<AccountRow>(Prisma.sql`select clerk_user_id, provider, external_accounts from studio.platform_trends_connections
        where app = ${app} and clerk_user_id in (${Prisma.join(owners)})`),
      db.rows<{ clerk_id: string; name: string | null }>(Prisma.sql`select u."clerkId" as clerk_id, ${NAME} as name from public."User" u
        where u."authRealm"::text = ${app} and u."clerkId" in (${Prisma.join(owners)})`),
    ]) : [[], []];
    const nameOf = new Map(names.map(n => [n.clerk_id, n.name]));
    const connections = found.map(({ connection: c, relation }): UsableConnection => ({
      id: c.id, platform: c.platform, accountType: c.accountType, relation,
      ownerName: relation === "mine" ? null : nameOf.get(c.ownerUserId) ?? null,
      accountLabel: labelFor(c.platform, accounts.find(a => a.clerk_user_id === c.ownerUserId && (c.platform === "tiktok" ? a.provider === "tiktok" : c.platform !== "youtube" && a.provider === "meta"))?.external_accounts ?? null),
      status: c.status, grantedScopes: c.grantedPermissions, expiresAt: c.expiresAt, sharedWithLocation: c.sharedLocationIds.includes(loc),
    }));
    return { ok: true, connections };
  }

  async function setShare(locationId: string, command: { connectionId: string; share: boolean }): Promise<ConnectionsResult<{ shared: boolean; changed: boolean }>> {
    const gate = await memberContext(locationId);
    if (!gate.ok) return gate;
    if (await deps.isImpersonating()) return fail(403, "forbidden", "Connections cannot be shared while you view Studio as another person.");
    const { app, userId, locationId: loc } = gate.ctx.access;
    const owner = connectionOwnerFromId(command.connectionId);
    if (!owner) return fail(400, "invalid_request", "Check the connection and try again.");
    if (owner.app !== app || owner.ownerUserId !== userId) return fail(403, "connection_not_owned", "Only the owner of a connection can share it.");
    try {
      const result = await setConnectionShare(db, { locationId: loc, app, userId, connectionId: command.connectionId, share: command.share });
      return { ok: true, ...result };
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (code === "55000") return fail(409, "connection_not_active", "This connection is not active. Reconnect it first.");
      if (code === "42501") return fail(403, "not_member", "You are not a member of this Location.");
      if (code === "22023") return fail(400, "invalid_request", "Check the connection and try again.");
      return fail(503, "unavailable", "Connections could not finish this request. Try again later.");
    }
  }

  return { list, setShare };
}

export type ConnectionsService = ReturnType<typeof createConnectionsService>;
