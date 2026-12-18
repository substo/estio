import { Prisma } from "@prisma/client";
import { StudioDbError, type StudioDb } from "../db";
import type { TrendsAuthority } from "./authority";
import { connectionOwnerFromId, type TrendsConnectionSource } from "./connection-sources";
import type { ConnectionsService, UsableConnection } from "./connections/service";
import { readStoredConnections } from "./connections/store";
import type { CapabilityGrant, TrendsApp, TrendsOperation, TrendsPlatform, TrendsScope } from "./contract";
import type { TrendsInboxAccess } from "./inbox-service";
import { grantRequirements, scheduledGrantRequirements } from "./monitoring/adapters";
import { budgetProviderOf, minimumDailyCallBudget, parseStoppedProviders } from "./monitoring/budget";
import { authorizeRequirements } from "./monitoring/gate";
import { monitorIssue, watchedChannelTarget, type MonitorCommand, type MonitorIdentity, type MonitorIssue, type MonitorPreferences, type WatchedChannel } from "./monitor-policy";

export interface Monitor extends MonitorIdentity {
  id: string;
  channelRecordId: string;
  scope: TrendsScope;
  status: "draft" | "active" | "paused" | "revoked";
  statusReason: string | null;
  consentVersion: number;
  fields: string[];
  languages: string[];
  markets: string[];
  topics: string[];
  cadenceMinutes: number;
  dailyCallBudget: number;
  version: number;
  connectionId: string | null;
  nextRunAt: string | null;
  backoffUntil: string | null;
  lastSuccessAt: string | null;
  lastErrorCode: string | null;
  lastErrorAt: string | null;
  callsToday: number;
  coverage: { postsTracked: number; observations: number; lastObservedAt: string | null };
}
export interface MonitorRow extends Monitor {
  channelTitle: string | null;
  legacyOverlap: boolean;
  issue: MonitorIssue | null;
}
export interface MonitorBoard {
  enabled: boolean;
  canManage: boolean;
  preferences: MonitorPreferences;
  monitors: MonitorRow[];
}
export interface MonitorOptions {
  identity: MonitorIdentity | null;
  connections: Array<Pick<UsableConnection, "id" | "relation" | "ownerName" | "accountLabel" | "status" | "sharedWithLocation">>;
  usesApiKey: boolean;
  fields: Array<{ operation: TrendsOperation; optional: boolean; names: string[]; requiredField?: string }>;
  issue: MonitorIssue | null;
  legacyOverlap: boolean;
  minimumBudget: number;
}
export interface MonitorActionResult {
  monitorId: string;
  status?: Monitor["status"];
  version?: number;
  outcome?: "running" | "backoff" | "budget" | "scheduled";
  until?: string;
}
interface Failure extends MonitorIssue { status: number }
export type MonitorResult<T> = { ok: true; data: T } | { ok: false; error: Failure };
const ok = <T>(data: T): MonitorResult<T> => ({ ok: true, data });
const failed = (issue: MonitorIssue, status = 409): { ok: false; error: Failure } => ({ ok: false, error: { ...issue, status } });

interface MonitorServiceDeps {
  db: StudioDb;
  transaction<T>(work: (db: StudioDb) => Promise<T>): Promise<T>;
  getAccess(locationId: string): Promise<TrendsInboxAccess | null>;
  isImpersonating(): Promise<boolean>;
  authority: TrendsAuthority;
  connections: Pick<ConnectionsService, "list">;
  connectionSource: TrendsConnectionSource;
  credentialIssue(app: TrendsApp, platform: TrendsPlatform, credential: "token" | "apiKey"): MonitorIssue | null;
  env?: Record<string, string | undefined>;
  now?: () => Date;
}

type Context = TrendsInboxAccess["access"];
type ExistingConsent = {
  started_by: string;
  operations: string[];
  evidence_ids: string[];
  connection_version: string | null;
};
type Setup = MonitorOptions & { grants: CapabilityGrant[]; requiredFieldsMissing: boolean };
const defaultPreferences: MonitorPreferences = { version: 0, languages: [], markets: [], topics: [] };
const stopAllowed = (action: MonitorCommand["action"]) => action === "pause" || action === "revoke";
const args = (ctx: Context) => ({ p_location_id: ctx.locationId, p_app: ctx.app, p_user: ctx.userId });
const tenant = (ctx: Context) => ctx.app === "substo" ? "brand" : "location";

function sqlFailure(error: unknown): Failure {
  const code = error instanceof StudioDbError ? error.code : null;
  if (code === "42501") return { ...monitorIssue("not_member"), status: 403 };
  if (code === "P0002") return { code: "monitor_not_found", message: "This monitor is no longer available.", status: 404 };
  if (code === "40001" || code === "40P01") return { code: "version_conflict", message: "This monitor or its settings changed. Reload and try again.", status: 409 };
  if (code === "23505") return { code: "monitor_exists", message: "A monitor already exists for this account and access mode.", status: 409 };
  if (code === "55000") return { code: "monitor_changed", message: "The monitor, its consent or its connection changed. Reload and check its settings.", status: 409 };
  if (code === "22023") return { ...monitorIssue("invalid_request"), status: 400 };
  return { ...monitorIssue("unavailable"), status: 503 };
}

async function channel(db: StudioDb, ctx: Context, id: string, lock = false) {
  return db.one<WatchedChannel>(Prisma.sql`
    select id, title, source_url, payload from studio.studio_records
    where location_id = ${ctx.locationId} and id = ${id}::uuid and kind = 'channel' and deleted_at is null
    ${lock ? Prisma.sql`for share` : Prisma.empty}`);
}

async function legacyChannels(db: StudioDb, ctx: Context) {
  const rows = await db.rows<{ channel_id: string }>(Prisma.sql`
    select distinct a.channel_id from studio.platform_youtube_schedule_authorizations a
    join studio.studio_schedule_recurring r on r.location_id = a.location_id and r.schedule_id = a.schedule_id
    join studio.studio_schedules s on s.location_id = a.location_id and s.id = a.schedule_id
    where a.location_id = ${ctx.locationId} and a.app = ${ctx.app} and r.actor_app = a.app
      and r.enabled and r.activation_token = a.activation_token and r.schedule_version = s.version
      and s.preset_id = 'youtube-discovery' and a.expires_at > now() and a.channel_id <> ''`);
  return new Set(rows.map(row => row.channel_id));
}

function sameIdentity(left: MonitorIdentity, right: MonitorIdentity) {
  return left.platform === right.platform && left.accountType === right.accountType && left.externalAccountId === right.externalAccountId;
}

export function createMonitorService(deps: MonitorServiceDeps) {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const stopped = (platform: TrendsPlatform) => parseStoppedProviders((deps.env ?? process.env).STUDIO_TRENDS_STOPPED_PROVIDERS)
    .includes(budgetProviderOf(platform));

  async function connectionIssue(ctx: Context, monitor: MonitorIdentity, scope: TrendsScope, id: string | null) {
    const issue = (code: string) => monitorIssue(code, tenant(ctx));
    if (!id) return issue("connection_required");
    const owner = connectionOwnerFromId(id);
    if (!owner || owner.app !== ctx.app || owner.platform !== monitor.platform) return issue("connection_platform_mismatch");
    const connection = await deps.connectionSource.load({ ...owner, connectionId: id });
    if (!connection || (owner.ownerUserId !== ctx.userId && !connection.sharedLocationIds.includes(ctx.locationId))) return issue("connection_missing");
    if (connection.status === "revoked") return issue("connection_revoked");
    if (connection.status === "expired" || (connection.expiresAt !== null &&
        !(Date.parse(connection.expiresAt) > now().getTime()))) return issue("connection_expired");
    if (connection.status !== "active") return issue("connection_needs_reconnect");
    if (!connection.sharedLocationIds.includes(ctx.locationId)) return issue("connection_not_shared_with_location");
    // T4 validates YouTube ownership on its first due read. Google profile OAuth stores no channel ids.
    if (monitor.platform === "youtube" || (scope === "rival_public" && monitor.platform !== "instagram")) return null;
    const provider = monitor.platform === "tiktok" ? "tiktok" : "meta";
    const stored = (await readStoredConnections(db, ctx.app, owner.ownerUserId)).find(row =>
      row.provider === provider && row.status === "active" && row.version === connection.version);
    const matches = stored?.accounts.some(account => account?.platform === monitor.platform &&
      (scope === "rival_public" ? /^\d{1,30}$/.test(account.id) :
        account.id === monitor.externalAccountId || (monitor.platform === "instagram" &&
          account.username?.toLowerCase() === monitor.externalAccountId)));
    return matches ? null : issue("connection_account_mismatch");
  }

  async function setup(ctx: Context, identity: MonitorIdentity, scope: TrendsScope, connectionId: string | null, selected?: string[]): Promise<Setup> {
    const usesApiKey = identity.platform === "youtube" && scope === "rival_public";
    const empty = { identity, usesApiKey, connections: [], fields: [], grants: [], requiredFieldsMissing: false, legacyOverlap: false,
      minimumBudget: minimumDailyCallBudget(identity.platform, scope) };
    const issue = (code: string) => ({ ...empty, issue: monitorIssue(code, tenant(ctx)) });
    if (stopped(identity.platform)) return issue("provider_stopped");
    const requirements = grantRequirements({ ...identity, scope });
    if (usesApiKey && connectionId) return issue("connection_platform_mismatch");
    const config = deps.credentialIssue(ctx.app, identity.platform, requirements.credential);
    // Check schedule evidence even when a connection has yet to be picked. This exposes pending reviews.
    const all = scheduledGrantRequirements(requirements);
    const target = { ...ctx, platform: identity.platform, connectionId };
    const options = { stage: "dispatch", credential: requirements.credential } as const;
    const schedule = await authorizeRequirements(deps.authority, target, all.slice(0, 1), options);
    if (!schedule.ok && !schedule.reason.startsWith("connection_")) return issue(schedule.reason);
    if (config) return { ...empty, issue: config };
    if (!usesApiKey) {
      const connection = await connectionIssue(ctx, identity, scope, connectionId);
      if (connection) return { ...empty, issue: connection };
    }
    if (!schedule.ok) return issue(schedule.reason);

    const groups: MonitorOptions["fields"] = [];
    const grants = [schedule.grants.scheduleGrant!];
    let requiredFieldsMissing = false;
    for (const requirement of requirements.grants) {
      const unrestricted = await authorizeRequirements(deps.authority, target, [{ ...requirement, need: "required" }], options);
      if (!unrestricted.ok) {
        if (requirement.need === "required") return issue(unrestricted.reason);
        continue;
      }
      const grant = unrestricted.grants[requirement.slot]!;
      if (grant.connectionVersion !== grants[0].connectionVersion || grant.connectionId !== grants[0].connectionId) return issue("connection_version_changed");
      if (!grant.allowedFields.length || !grant.retentionMaxDays) {
        if (requirement.need === "required") return issue("field_not_permitted");
        continue;
      }
      const requiredField = requirement.slot !== "grant" ? undefined :
        identity.platform === "instagram" ? (scope === "own_account" ? "permalink" : "media.permalink") :
        identity.platform === "facebook" ? (scope === "own_account" ? "permalink_url" : "posts.permalink_url") :
        identity.platform === "tiktok" ? "share_url" : undefined;
      if (requiredField && !grant.allowedFields.includes(requiredField)) return issue("field_not_permitted");
      groups.push({ operation: grant.operation, optional: requirement.need === "optional", names: [...grant.allowedFields], requiredField });
      if (!selected) continue;
      if (requiredField && !selected.includes(requiredField)) requiredFieldsMissing = true;
      const fields = selected.filter(name => grant.allowedFields.includes(name));
      if (!fields.length) {
        if (requirement.need === "required") requiredFieldsMissing = true;
        continue;
      }
      const narrowed = await authorizeRequirements(deps.authority, target, [{ ...requirement, need: "required" }], { ...options, monitorFields: fields });
      if (!narrowed.ok) return issue(narrowed.reason);
      const permitted = narrowed.grants[requirement.slot]!;
      if (permitted.connectionVersion !== grants[0].connectionVersion || permitted.evidenceId !== grant.evidenceId ||
          permitted.connectionId !== grants[0].connectionId || !permitted.retentionMaxDays ||
          fields.some(field => !permitted.allowedFields.includes(field))) return issue("evidence_changed");
      grants.push(permitted);
    }
    return { ...empty, issue: null, fields: groups, grants, requiredFieldsMissing };
  }

  async function list(locationId: string): Promise<MonitorResult<MonitorBoard | null>> {
    try {
      const access = await deps.getAccess(locationId);
      if (!access?.member || access.access.locationId !== locationId || await deps.isImpersonating()) return failed(monitorIssue("not_member"), 403);
      const ctx = access.access;
      const monitors = await db.call<Monitor[]>("studio_trends_monitor_list", args(ctx));
      // Leave existing consent visible and stoppable even while the server switch is off.
      if (!access.available && !monitors.length) return ok(null);
      const [preferences, channelRows, legacy] = await Promise.all([
        db.one<MonitorPreferences>(Prisma.sql`select version, languages, markets, topics from studio.studio_trends_settings
          where location_id = ${ctx.locationId} and app = ${ctx.app}`),
        monitors.length ? db.rows<WatchedChannel>(Prisma.sql`select id, title, source_url, payload from studio.studio_records
          where location_id = ${ctx.locationId} and kind = 'channel' and deleted_at is null
          and id in (${Prisma.join([...new Set(monitors.map(row => row.channelRecordId))].map(id => Prisma.sql`${id}::uuid`))})`) : [],
        monitors.some(row => row.platform === "youtube") ? legacyChannels(db, ctx) : new Set<string>(),
      ]);
      const channels = new Map(channelRows.map(row => [row.id, row]));
      return ok({
        enabled: access.enabled, canManage: access.isAdmin, preferences: preferences ?? defaultPreferences,
        monitors: monitors.map(row => {
          const watched = channels.get(row.channelRecordId);
          const current = watchedChannelTarget(watched ?? null, row.scope).identity;
          const reason = !access.enabled ? "feature_disabled" : stopped(row.platform) ? "provider_stopped" :
            !current || !sameIdentity(row, current) ? "channel_changed" : row.statusReason === "paused_by_admin" ? null : row.statusReason ?? row.lastErrorCode;
          return { ...row, channelTitle: watched?.title ?? null, legacyOverlap: row.platform === "youtube" && legacy.has(row.externalAccountId),
            issue: row.status === "revoked" || !reason ? null : monitorIssue(reason, tenant(ctx)) };
        }),
      });
    } catch (error) {
      const failure = sqlFailure(error);
      return { ok: false, error: failure };
    }
  }

  async function command(locationId: string, input: MonitorCommand): Promise<MonitorResult<MonitorOptions | MonitorActionResult | MonitorPreferences>> {
    let word = "location";
    try {
      const access = await deps.getAccess(locationId);
      if (!access?.member || access.access.locationId !== locationId || await deps.isImpersonating()) return failed(monitorIssue("not_member"), 403);
      const ctx = access.access;
      word = tenant(ctx);
      const issue = (code: string, status = 409) => failed(monitorIssue(code, word), status);
      if (!access.isAdmin) return issue("role_required", 403);
      if (!access.enabled && !stopAllowed(input.action)) return issue("trends_disabled", 403);
      const base = args(ctx);

      if (input.action === "preferences") {
        return ok(await db.call<MonitorPreferences>("studio_trends_set_preferences", {
          ...base, p_expected_version: input.expectedVersion,
          p_languages: [...new Set(input.languages)], p_markets: [...new Set(input.markets)], p_topics: [...new Set(input.topics)],
        }));
      }

      if (input.action === "options") {
        const watched = await channel(db, ctx, input.channelRecordId);
        const target = watchedChannelTarget(watched, input.scope);
        const empty = { ...target, minimumBudget: 1, usesApiKey: false, connections: [], fields: [], legacyOverlap: false };
        if (!target.identity) return ok(empty);
        const identity = target.identity;
        const usesApiKey = identity.platform === "youtube" && input.scope === "rival_public";
        const [connections, result, overlap] = await Promise.all([
          usesApiKey ? null : deps.connections.list(locationId),
          setup(ctx, identity, input.scope, input.connectionId),
          identity.platform === "youtube" ? legacyChannels(db, ctx) : new Set<string>(),
        ]);
        if (connections && !connections.ok) return failed({ code: connections.error.code, message: monitorIssue("unavailable").message }, connections.error.status);
        return ok({ ...empty, identity, usesApiKey, minimumBudget: result.minimumBudget, issue: result.issue, fields: result.fields,
          legacyOverlap: overlap.has(identity.externalAccountId),
          connections: connections?.connections.filter(connection => connection.platform === identity.platform)
            .map(({ id, relation, ownerName, accountLabel, status, sharedWithLocation }) =>
              ({ id, relation, ownerName, accountLabel, status, sharedWithLocation })) ?? [] });
      }

      const monitorId = input.monitorId;
      const versioned = { ...base, p_monitor_id: monitorId, p_expected_version: input.expectedVersion };
      if (input.action === "pause" || input.action === "revoke") {
        return ok(await db.call<MonitorActionResult>(`studio_trends_monitor_${input.action}`, versioned));
      }

      const monitor = monitorId ? (await db.call<Monitor[]>("studio_trends_monitor_list", { ...base, p_monitor_id: monitorId }))[0] : null;
      if (monitorId && !monitor) return failed({ code: "monitor_not_found", message: "This monitor is no longer available." }, 404);
      if (monitor && monitor.version !== input.expectedVersion) return failed({
        code: "version_conflict", message: "This monitor changed. Reload and try again.",
      });
      if (!monitor && (input.action !== "save" || input.expectedVersion !== null)) return issue("invalid_request", 400);

      if (monitor?.status === "revoked" || (monitor?.status === "active" && input.action === "save") ||
          (input.action === "resume" && monitor?.status !== "paused") || (input.action === "refresh" && monitor?.status !== "active")) {
        return failed({ code: "monitor_changed", message: "This action is unavailable in the monitor's current state. Reload and try again." });
      }
      const recordId = input.action === "save" ? input.channelRecordId : monitor!.channelRecordId;
      const scope = input.action === "save" ? input.scope : monitor!.scope;
      const target = watchedChannelTarget(await channel(db, ctx, recordId), scope);
      if (!target.identity) return failed(target.issue!);
      const identity = target.identity;
      if (monitor && (monitor.channelRecordId !== recordId || !sameIdentity(monitor, identity) ||
          (monitor.consentVersion > 0 && monitor.scope !== scope))) return issue("channel_changed");

      const selected = [...new Set(input.action === "save" ? input.fields : monitor!.fields)];
      const connectionId = input.action === "save" ? input.connectionId : monitor!.connectionId;
      const owner = connectionId ? connectionOwnerFromId(connectionId) : null;
      if (connectionId && (!owner || owner.app !== ctx.app || owner.platform !== identity.platform ||
          (identity.platform === "youtube" && scope === "rival_public"))) return issue("connection_platform_mismatch");
      if (input.action === "save" && owner && connectionId !== monitor?.connectionId) {
        const available = await deps.connections.list(locationId);
        if (!available.ok || !available.connections.some(connection => connection.id === connectionId)) return issue("connection_missing");
      }
      const minimum = minimumDailyCallBudget(identity.platform, scope);
      if ((input.action === "save" ? input.dailyCallBudget : monitor!.dailyCallBudget) < minimum) {
        return failed({ code: "daily_budget_too_low", message: `Set the daily call limit to at least ${minimum} for this monitor.` }, 400);
      }
      let consent: ExistingConsent | null = null;
      if (input.action === "resume" || input.action === "refresh") {
        consent = await db.one<ExistingConsent>(Prisma.sql`
          select m.started_by, c.operations, c.evidence_ids, c.connection_version
          from studio.studio_trends_monitors m
          join studio.studio_trends_monitor_consents c on c.location_id = m.location_id and c.monitor_id = m.id
            and c.version = m.consent_version and c.revoked_at is null and c.fields = m.fields and c.route = m.route
            and c.daily_call_budget = m.daily_call_budget and c.connection_id is not distinct from m.connection_id
          where m.location_id = ${ctx.locationId} and m.app = ${ctx.app} and m.id = ${monitorId}::uuid`);
        if (!consent) return issue("consent_required");
      }
      const authorityContext = consent ? { ...ctx, userId: consent.started_by } : ctx;
      const prepared = input.action !== "save" || selected.length > 0 ? await setup(authorityContext, identity, scope, connectionId, selected) : null;
      const unchanged = monitor && selected.length === monitor.fields.length && selected.every(field => monitor.fields.includes(field));
      if (prepared?.issue && (input.action !== "save" || !unchanged)) {
        if (consent && ["not_member", "role_required", "cross_app"].includes(prepared.issue.code)) return issue("start_again");
        return failed(prepared.issue);
      }
      if (prepared && !prepared.issue) {
        const allowed = new Set(prepared.fields.flatMap(group => group.names));
        if (selected.some(field => !allowed.has(field)) || (input.action !== "save" && prepared.requiredFieldsMissing)) return issue("field_not_permitted", 400);
      }
      if (input.action !== "save" && !selected.length) return issue("field_not_permitted", 400);
      const grants = prepared?.grants ?? [];
      const connectionVersion = grants[0]?.connectionVersion ?? null;
      if (input.action !== "save" && ((owner && !connectionVersion) || (!owner && connectionVersion))) return issue("connection_version_changed");
      if (consent && (consent.connection_version !== connectionVersion || grants.some(grant =>
        grant.operation !== "account.read_own_insights" && (!consent!.operations.includes(grant.operation) || !consent!.evidence_ids.includes(grant.evidenceId))))) {
        return issue("consent_changed");
      }

      return await deps.transaction(async tx => {
        if (owner && input.action !== "save") {
          // Share, reconnect and disconnect take this same owner lock before they touch monitor state.
          const lockKey = `platform-youtube:${ctx.app}:${owner.ownerUserId}`;
          await tx.one(Prisma.sql`select 1 as locked from pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);
        }
        await tx.call("studio_trends_require_member", { ...base, p_admin: true });
        if (consent) await tx.call("studio_trends_require_member", { ...base, p_user: consent.started_by, p_admin: true });
        if (owner && input.action !== "save") {
          await tx.call("studio_trends_require_member", { ...base, p_user: owner.ownerUserId, p_admin: false });
          const currentVersion = await tx.call<string | null>("studio_trends_connection_version", {
            p_app: ctx.app, p_connection_id: connectionId,
          });
          if (currentVersion !== connectionVersion) return issue("connection_version_changed");
          const shares = await tx.call<string[]>("studio_trends_connection_shared_locations", {
            p_app: ctx.app, p_connection_id: connectionId, p_connection_version: connectionVersion,
          });
          if (!shares.includes(ctx.locationId)) return issue("share_revoked");
        }
        await tx.call("studio_trends_require_enabled", { p_location_id: ctx.locationId });
        if (monitor) {
          const locked = await tx.call<boolean>("studio_trends_lock_monitor_version", versioned);
          if (!locked) return failed({ code: "version_conflict", message: "This monitor changed. Reload and try again." });
        }
        const current = watchedChannelTarget(await channel(tx, ctx, recordId, true), scope).identity;
        if (!current || !sameIdentity(current, identity)) return issue("channel_changed");
        if (input.action === "save") return ok(await tx.call<MonitorActionResult>("studio_trends_monitor_save", {
          ...versioned, p_channel_record_id: recordId, p_platform: identity.platform, p_account_type: identity.accountType,
          p_scope: scope, p_external_account_id: identity.externalAccountId, p_connection_id: connectionId, p_fields: selected,
          p_languages: [...new Set(input.languages)], p_markets: [...new Set(input.markets)], p_topics: [...new Set(input.topics)],
          p_cadence_minutes: input.cadenceMinutes, p_daily_call_budget: input.dailyCallBudget,
        }));
        if (input.action === "start") return ok(await tx.call<MonitorActionResult>("studio_trends_monitor_start", {
          ...versioned, p_connection_version: connectionVersion,
          p_evidence_ids: [...new Set(grants.map(grant => grant.evidenceId))], p_operations: grants.map(grant => grant.operation),
        }));
        if (input.action === "resume") return ok(await tx.call<MonitorActionResult>("studio_trends_monitor_resume", versioned));
        return ok(await tx.call<MonitorActionResult>("studio_trends_monitor_refresh", { ...base, p_monitor_id: monitorId }));
      });
    } catch (error) {
      const failure = sqlFailure(error);
      return failed(failure.code === "not_member" ? monitorIssue(failure.code, word) : failure, failure.status);
    }
  }

  return { list, command };
}
