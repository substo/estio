/**
 * Studio Trends phase 2: the review inbox service.
 *
 * Not "server-only" so tests can inject fakes; `inbox.ts` wires the real session, database and authority.
 * Rules: the actor is always the session account. Every write goes through a SQL function that fences the
 * membership and the Location switch again. Reads need a direct membership and an enabled Trends.
 * Expected failures are returned as `{ ok: false, error }`, never thrown. Nothing here makes a network call.
 */
import { Prisma } from "@prisma/client";
import type { StudioDb } from "../db";
import type { StudioAccess } from "../access";
import type { TrendsApp, TrendsPlatform, TrendsRole } from "./contract";
import type { TrendsActorSource } from "./actor";
import type { TrendsAuthority } from "./authority";
import {
  clampInboxLimit, CONFLICT_MESSAGE, decodeInboxCursor, encodeInboxCursor, failure, INBOX_SINCE_HOURS, isUuid, mapLinkRefusal,
  mapTrendsStoreError, type InboxFilters, type TrendsFailure, type TrendsStoreOperation,
} from "./inbox-policy";
import type { TrendsOptInSource } from "./opt-in";

export type Result<T extends object> = ({ ok: true } & T) | { ok: false; error: TrendsFailure };

export interface TrendsInboxAccess {
  access: { app: TrendsApp; userId: string; locationId: string; locationName: string; role: string };
  /** A direct Location membership. A platform admin without one is not a member. */
  member: boolean;
  /** A direct ADMIN membership. */
  isAdmin: boolean;
  /** The server kill switch (env) allows Trends for this Location. */
  available: boolean;
  /** `available` and a Location admin turned Trends on. */
  enabled: boolean;
  /** 0 when the Location has no settings row. Send it back as `expectedVersion` to change the switch. */
  settingsVersion: number;
}

export type ContenderState = "new" | "shortlisted" | "dismissed" | "imported";
export type DismissReason = "off_topic" | "already_seen" | "low_quality" | "other";

type ContenderOrigin = "paste" | "share" | "monitor" | "mac_browser";

export interface ContenderItem {
  id: string;
  platform: TrendsPlatform;
  linkKind: "post" | "profile" | "short_link";
  externalId: string | null;
  canonicalUrl: string;
  format: string;
  author: string | null;
  topic: string | null;
  language: string | null;
  market: string | null;
  /** ISO timestamp. */
  createdAt: string;
  /** Display name of the person who added it, or null. Never an email address. */
  createdBy: string | null;
  provenance: "manual_link" | "scheduled_monitor";
  originSummary: { count: number; latest: ContenderOrigin | null; hasMonitor?: true };
  review: {
    state: ContenderState;
    version: number;
    decidedAt: string | null;
    decidedBy: string | null;
    dismissReason: DismissReason | null;
    sourceRecordId: string | null;
    /** The source exists and is not in the bin. */
    sourceAvailable: boolean;
    sourceArchived: boolean;
  };
  /** This member has opened it. */
  seen: boolean;
}

export interface ContenderDetail extends ContenderItem {
  origins: Array<{ origin: ContenderOrigin; createdAt: string; actorName: string | null }>;
  events: Array<{ action: string; fromState: string | null; toState: string; reason: string | null; actorName: string | null; createdAt: string }>;
}

export interface InboxFacets {
  topics: string[];
  languages: string[];
  markets: string[];
  platforms: TrendsPlatform[];
}

export interface InboxListOptions {
  asOf?: string;
  channelRecordId?: string;
  excludeIds?: readonly string[];
}

export interface RankingCandidate {
  id: string;
  topic: string | null;
  language: string | null;
  market: string | null;
  createdAt: string;
}

export interface SubmitCommand {
  url: unknown;
  origin: "paste" | "share";
  topic?: string | null;
  language?: string | null;
  market?: string | null;
  idempotencyKey: string;
  /** The Location the person confirmed. It must equal the active Location. */
  destinationLocationId: string;
}

export interface TrendsInboxDeps {
  db: Pick<StudioDb, "call" | "rows" | "one">;
  getAccess(locationId: string): Promise<StudioAccess | null>;
  isImpersonating(): Promise<boolean>;
  actors: TrendsActorSource;
  authority: Pick<TrendsAuthority, "authorizeManualLink">;
  /** The env kill switch. */
  envOptIn: TrendsOptInSource;
}

const FACET_LIMIT = 50;
const EVENT_LIMIT = 50;
const SEEN_MAX = 100;
const TEXT_MAX = 80;
const LANGUAGE = /^[a-z]{2,3}(-[A-Z]{2})?$/;

const fail = (error: TrendsFailure): { ok: false; error: TrendsFailure } => ({ ok: false, error });
const DENIED = failure(403, "forbidden", "You do not have access to Studio for this Location.");
const NOT_MEMBER = failure(403, "not_member", "You are not a member of this Location.");
const UNAVAILABLE = failure(403, "trends_unavailable", "Trends is not available for this Location.");
const DISABLED = failure(403, "trends_disabled", "Trends is turned off for this Location.");
const IMPERSONATING = failure(403, "forbidden", "Trends cannot be changed while you view Studio as another person.");

/** A display name that is never an email address. Used inside SQL: `n` is the candidate name. */
const DISPLAY_NAME = (user: string) => Prisma.raw(`(select nullif(case when strpos(n, '@') > 0 then '' else n end, '') from (select coalesce(
  nullif(btrim(concat_ws(' ', to_jsonb(${user})->>'firstName', to_jsonb(${user})->>'lastName')), ''), nullif(btrim(to_jsonb(${user})->>'name'), '')) as n) names)`);

interface ContenderRow {
  id: string; platform: TrendsPlatform; linkKind: ContenderItem["linkKind"]; externalId: string | null; canonicalUrl: string; format: string;
  author: string | null; topic: string | null; language: string | null; market: string | null; createdAt: string; createdAtText: string;
  createdBy: string | null; provenance: ContenderItem["provenance"]; originCount: number; latestOrigin: ContenderOrigin | null; hasMonitor: boolean;
  state: ContenderState; version: number | string; decidedAt: string | null; decidedBy: string | null; dismissReason: DismissReason | null;
  sourceRecordId: string | null; sourceAvailable: boolean; sourceArchived: boolean; seen: boolean;
}

const toItem = ({ createdAtText: _text, originCount, latestOrigin, hasMonitor, state, version, decidedAt, decidedBy, dismissReason, sourceRecordId, sourceAvailable, sourceArchived, seen, ...row }: ContenderRow): ContenderItem => ({
  ...row,
  originSummary: { count: Number(originCount) || 0, latest: latestOrigin, ...(hasMonitor ? { hasMonitor: true as const } : {}) },
  review: { state, version: Number(version), decidedAt, decidedBy, dismissReason, sourceRecordId, sourceAvailable: sourceAvailable === true, sourceArchived: sourceArchived === true },
  seen: seen === true,
});

const escapeLike = (value: string) => value.replace(/[\\%_]/g, "\\$&");
const cleanText = (value: unknown): string | null => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim() || null : null);

export function createTrendsInbox(deps: TrendsInboxDeps) {
  const { db } = deps;

  async function getTrendsInboxAccess(locationId: string): Promise<TrendsInboxAccess | null> {
    const studio = await deps.getAccess(locationId);
    if (!studio) return null;
    const { app, userId } = studio;
    const [role, available] = await Promise.all([
      deps.actors.load({ app, locationId: studio.locationId, userId }).then(actor => actor.role as TrendsRole | null),
      deps.envOptIn.read(app, studio.locationId).then(optIn => optIn.enabled),
    ]);
    const settings = available
      ? await db.one<{ enabled: boolean; version: number | string }>(Prisma.sql`
          select enabled, version from studio.studio_trends_settings where location_id = ${studio.locationId} and app = ${app}`)
      : null;
    return {
      access: { app, userId, locationId: studio.locationId, locationName: studio.locationName, role: String(studio.role) },
      member: role !== null,
      isAdmin: role === "ADMIN",
      available,
      enabled: available && settings?.enabled === true,
      settingsVersion: settings ? Number(settings.version) : 0,
    };
  }

  /** Reads need a direct membership and Trends on. Otherwise a typed failure, not an exception. */
  async function readContext(locationId: string): Promise<{ ok: true; ctx: TrendsInboxAccess } | { ok: false; error: TrendsFailure }> {
    const ctx = await getTrendsInboxAccess(locationId);
    if (!ctx) return fail(DENIED);
    if (!ctx.member) return fail(NOT_MEMBER);
    if (!ctx.available) return fail(UNAVAILABLE);
    if (!ctx.enabled) return fail(DISABLED);
    return { ok: true, ctx };
  }

  /** Writes also refuse impersonation sessions. The SQL function fences membership and the switch again. */
  async function writeContext(locationId: string, options: { admin?: boolean; turningOn?: boolean } = {}): Promise<{ ok: true; ctx: TrendsInboxAccess } | { ok: false; error: TrendsFailure }> {
    const ctx = await getTrendsInboxAccess(locationId);
    if (!ctx) return fail(DENIED);
    if (await deps.isImpersonating()) return fail(IMPERSONATING);
    if (!ctx.member) return fail(NOT_MEMBER);
    if (options.admin) {
      if (!ctx.isAdmin) return fail(failure(403, "admin_required", "Only a Location admin can turn Trends on or off."));
      if (options.turningOn && !ctx.available) return fail(UNAVAILABLE);
      return { ok: true, ctx };
    }
    if (!ctx.available) return fail(UNAVAILABLE);
    if (!ctx.enabled) return fail(DISABLED);
    return { ok: true, ctx };
  }

  const args = (ctx: TrendsInboxAccess) => ({ p_location_id: ctx.access.locationId, p_app: ctx.access.app, p_user: ctx.access.userId });

  /** The shared contender select. Names come from the same realm and are never emails. */
  const contenderSelect = (ctx: TrendsInboxAccess) => Prisma.sql`
    select c.id, c.platform, c.link_kind as "linkKind", c.external_id as "externalId", c.canonical_url as "canonicalUrl", c.format, c.author,
      c.topic, c.language, c.market, c.provenance, c.created_at as "createdAt", c.created_at::text as "createdAtText", cb.name as "createdBy",
      (select count(*)::int from studio.studio_trends_origins o where o.location_id = c.location_id and o.contender_id = c.id) as "originCount",
      (select o.origin from studio.studio_trends_origins o where o.location_id = c.location_id and o.contender_id = c.id order by o.id desc limit 1) as "latestOrigin",
      exists (select 1 from studio.studio_trends_origins o where o.location_id = c.location_id
        and o.contender_id = c.id and o.origin = 'monitor') as "hasMonitor",
      r.state, r.version, r.decided_at as "decidedAt", dn.name as "decidedBy", r.dismiss_reason as "dismissReason", r.source_record_id as "sourceRecordId",
      (s.id is not null and s.deleted_at is null) as "sourceAvailable", coalesce(s.archived and s.deleted_at is null, false) as "sourceArchived",
      exists (select 1 from studio.studio_trends_seen z where z.location_id = c.location_id and z.contender_id = c.id and z.clerk_user_id = ${ctx.access.userId}) as seen
    from studio.studio_trends_contenders c
    join studio.studio_trends_reviews r on r.location_id = c.location_id and r.contender_id = c.id
    left join studio.studio_records s on s.location_id = r.location_id and s.id = r.source_record_id
    left join lateral (select ${DISPLAY_NAME("u")} as name from public."User" u
      where u."clerkId" = c.created_by_clerk_user_id and u."authRealm"::text = ${ctx.access.app} limit 1) cb on true
    left join lateral (select ${DISPLAY_NAME("u")} as name from public."User" u
      where u."clerkId" = r.decided_by and u."authRealm"::text = ${ctx.access.app} limit 1) dn on true`;

  async function itemFor(ctx: TrendsInboxAccess, id: string): Promise<ContenderItem | null> {
    const row = await db.one<ContenderRow>(Prisma.sql`${contenderSelect(ctx)} where c.location_id = ${ctx.access.locationId} and c.id = ${id}::uuid`);
    return row ? toItem(row) : null;
  }
  /** The fresh item after a write. A failed re-read must not hide a write that succeeded. */
  const freshItem = (ctx: TrendsInboxAccess, id: string) => itemFor(ctx, id).catch(() => null);

  async function facets(ctx: TrendsInboxAccess): Promise<InboxFacets> {
    const loc = ctx.access.locationId;
    const row = await db.one<InboxFacets>(Prisma.sql`select
      array(select distinct topic from studio.studio_trends_contenders where location_id = ${loc} and topic is not null order by topic limit ${FACET_LIMIT}) as topics,
      array(select distinct language from studio.studio_trends_contenders where location_id = ${loc} and language is not null order by language limit ${FACET_LIMIT}) as languages,
      array(select distinct market from studio.studio_trends_contenders where location_id = ${loc} and market is not null order by market limit ${FACET_LIMIT}) as markets,
      array(select distinct platform from studio.studio_trends_contenders where location_id = ${loc} order by platform limit ${FACET_LIMIT}) as platforms`);
    return { topics: row?.topics ?? [], languages: row?.languages ?? [], markets: row?.markets ?? [], platforms: row?.platforms ?? [] };
  }

  const channelFilter = (channelRecordId: string) => Prisma.sql`exists (
    select 1 from studio.studio_trends_origins o
    join studio.studio_trends_monitors m on m.location_id = o.location_id and m.id = o.monitor_id
    join studio.studio_records ch on ch.location_id = m.location_id and ch.id = m.channel_record_id
      and ch.kind = 'channel' and ch.deleted_at is null
    where o.location_id = c.location_id and o.contender_id = c.id and m.app = c.app
      and m.channel_record_id = ${channelRecordId}::uuid)`;

  function inboxWhere(ctx: TrendsInboxAccess, filters: InboxFilters, options: InboxListOptions) {
    const where = [Prisma.sql`c.location_id = ${ctx.access.locationId} and c.app = ${ctx.access.app}`];
    if (filters.state !== "all") where.push(Prisma.sql`r.state = ${filters.state}`);
    if (filters.platform) where.push(Prisma.sql`c.platform = ${filters.platform}`);
    const creator = filters.q ? escapeLike(filters.q.replace(/^@+/, "").toLowerCase()) : "";
    if (creator) where.push(Prisma.sql`lower(c.author) like ${`%${creator}%`} escape '\\'`);
    const asOf = options.asOf ? Prisma.sql`${options.asOf}::timestamptz` : Prisma.sql`now()`;
    if (options.asOf) where.push(Prisma.sql`c.created_at <= ${asOf}`);
    if (filters.since) where.push(Prisma.sql`c.created_at >= ${asOf} - make_interval(hours => ${INBOX_SINCE_HOURS[filters.since]}::int)`);
    if (filters.topic) where.push(Prisma.sql`lower(c.topic) = lower(${filters.topic})`);
    if (filters.market) where.push(Prisma.sql`lower(c.market) = lower(${filters.market})`);
    if (filters.language) where.push(Prisma.sql`c.language = ${filters.language}`);
    if (options.channelRecordId) where.push(channelFilter(options.channelRecordId));
    return where;
  }

  async function listContenders(locationId: string, filters: InboxFilters, cursor: string | null | undefined, limit?: number, options: InboxListOptions = {}): Promise<Result<{ items: ContenderItem[]; nextCursor: string | null; facets: InboxFacets }>> {
    const gate = await readContext(locationId);
    if (!gate.ok) return gate;
    const { ctx } = gate;
    const size = clampInboxLimit(limit);
    const position = decodeInboxCursor(cursor);
    const where = inboxWhere(ctx, filters, options);
    if (options.excludeIds?.length) where.push(Prisma.sql`c.id <> all(${options.excludeIds}::uuid[])`);
    // The cursor text is PostgreSQL's own created_at::text, so no microsecond is lost in the comparison.
    if (position) where.push(Prisma.sql`(c.created_at, c.id) < (${position.t}::timestamptz, ${position.id}::uuid)`);
    const rows = await db.rows<ContenderRow>(Prisma.sql`${contenderSelect(ctx)}
      where ${Prisma.join(where, " and ")} order by c.created_at desc, c.id desc limit ${size + 1}`);
    const page = rows.slice(0, size);
    const last = page[page.length - 1];
    return {
      ok: true,
      items: page.map(toItem),
      nextCursor: rows.length > size && last ? encodeInboxCursor({ t: last.createdAtText, id: last.id }) : null,
      facets: await facets(ctx),
    };
  }

  const rankable = Prisma.sql`c.link_kind = 'post' and c.visibility = 'visible' and c.deleted_at_provider is null
    and (c.provenance = 'manual_link' or c.monitor_delete_by > clock_timestamp()) and r.state in ('new', 'shortlisted')`;

  async function readRankingCandidates(ctx: TrendsInboxAccess, ids: readonly string[], filters: InboxFilters, options: InboxListOptions) {
    const where = inboxWhere(ctx, filters, options);
    const candidates: RankingCandidate[] = [];
    // Filtering uses narrow rows. Every batch is bounded and every evidence-backed ID is considered.
    for (let start = 0; start < ids.length; start += 250) {
      candidates.push(...await db.rows<RankingCandidate>(Prisma.sql`
        select c.id, c.topic, c.language, c.market, c.created_at::text as "createdAt"
        from studio.studio_trends_contenders c
        join studio.studio_trends_reviews r on r.location_id = c.location_id and r.contender_id = c.id
        where c.id = any(${ids.slice(start, start + 250)}::uuid[]) and ${rankable} and ${Prisma.join(where, " and ")}`));
    }
    return candidates;
  }

  async function hydrateRankingContenders(ctx: TrendsInboxAccess, ids: readonly string[], filters: InboxFilters, options: InboxListOptions) {
    if (!ids.length) return [];
    const where = inboxWhere(ctx, filters, options);
    const rows = await db.rows<ContenderRow>(Prisma.sql`${contenderSelect(ctx)}
      where c.id = any(${ids}::uuid[]) and ${rankable} and ${Prisma.join(where, " and ")}`);
    return rows.map(toItem);
  }

  async function getContender(locationId: string, id: string): Promise<Result<{ contender: ContenderDetail }>> {
    const gate = await readContext(locationId);
    if (!gate.ok) return gate;
    const { ctx } = gate;
    if (!isUuid(id)) return fail(mapTrendsStoreError({ code: "P0002" }, "read"));
    const item = await itemFor(ctx, id);
    if (!item) return fail(mapTrendsStoreError({ code: "P0002" }, "read"));
    const loc = ctx.access.locationId;
    const [origins, events] = await Promise.all([
      db.rows<ContenderDetail["origins"][number]>(Prisma.sql`
        select o.origin, o.created_at as "createdAt", an.name as "actorName" from studio.studio_trends_origins o
        left join lateral (select ${DISPLAY_NAME("u")} as name from public."User" u where u."clerkId" = o.actor and u."authRealm"::text = ${ctx.access.app} limit 1) an on true
        where o.location_id = ${loc} and o.contender_id = ${id}::uuid order by o.id asc limit ${EVENT_LIMIT}`),
      db.rows<ContenderDetail["events"][number]>(Prisma.sql`
        select e.action, e.from_state as "fromState", e.to_state as "toState", e.reason, an.name as "actorName", e.created_at as "createdAt"
        from studio.studio_trends_review_events e
        left join lateral (select ${DISPLAY_NAME("u")} as name from public."User" u where u."clerkId" = e.actor and u."authRealm"::text = ${ctx.access.app} limit 1) an on true
        where e.location_id = ${loc} and e.contender_id = ${id}::uuid order by e.id desc limit ${EVENT_LIMIT}`),
    ]);
    return { ok: true, contender: { ...item, origins, events } };
  }

  /** The review row after a version conflict, read from the table: the database error text carries no state. */
  async function currentReview(ctx: TrendsInboxAccess, id: string) {
    const row = await db.one<{ state: string; version: number | string }>(Prisma.sql`
      select state, version from studio.studio_trends_reviews where location_id = ${ctx.access.locationId} and contender_id = ${id}::uuid`).catch(() => null);
    return row ? { state: row.state, version: Number(row.version) } : undefined;
  }
  async function reviewFailure(ctx: TrendsInboxAccess, id: string, error: unknown, operation: TrendsStoreOperation): Promise<{ ok: false; error: TrendsFailure }> {
    const mapped = mapTrendsStoreError(error, operation);
    if (mapped.code !== "conflict") return fail(mapped);
    const current = await currentReview(ctx, id);
    return fail(current ? { ...mapped, current } : mapped);
  }

  async function submitContender(locationId: string, command: SubmitCommand): Promise<Result<{ contenderId: string; created: boolean; state: ContenderState; version: number; item: ContenderItem | null }>> {
    const gate = await writeContext(locationId);
    if (!gate.ok) return gate;
    const { ctx } = gate;
    if (command.destinationLocationId !== ctx.access.locationId) return fail(failure(400, "confirm_destination", "Confirm the destination"));
    const topic = cleanText(command.topic), market = cleanText(command.market), language = typeof command.language === "string" ? command.language.trim() || null : null;
    if (!isUuid(command.idempotencyKey) || (command.origin !== "paste" && command.origin !== "share")
      || (topic && topic.length > TEXT_MAX) || (market && market.length > TEXT_MAX) || (language && !LANGUAGE.test(language))) {
      return fail(failure(400, "invalid_request", "Check the link, topic, language and market, then try again."));
    }
    // Phase 1 authority: parses the link (no network), checks membership and the Location switch, and issues the evidence id.
    const decision = await deps.authority.authorizeManualLink({ app: ctx.access.app, userId: ctx.access.userId, locationId: ctx.access.locationId }, command.url);
    if (!decision.ok) return fail(mapLinkRefusal(decision.reason));
    const { link, grant } = decision;
    try {
      const result = await db.call<{ contenderId: string; created: boolean; state: ContenderState; version: number | string }>("studio_trends_submit_link", {
        ...args(ctx), p_request_key: command.idempotencyKey, p_origin: command.origin, p_platform: link.platform, p_link_kind: link.kind,
        p_external_id: link.externalId, p_canonical_url: link.canonicalUrl,
        // The normalized link only: tracking parameters are never stored.
        p_submitted_url: link.canonicalUrl, p_format: link.format, p_author: link.author, p_evidence_id: grant.evidenceId,
        p_topic: topic, p_language: language, p_market: market,
      });
      return { ok: true, contenderId: result.contenderId, created: result.created === true, state: result.state, version: Number(result.version), item: await freshItem(ctx, result.contenderId) };
    } catch (error) { return fail(mapTrendsStoreError(error, "submit")); }
  }

  async function decideContender(locationId: string, id: string, command: { action: "shortlist" | "dismiss" | "restore"; expectedVersion: number; reason?: string | null }): Promise<Result<{ state: ContenderState; version: number; item: ContenderItem | null }>> {
    const gate = await writeContext(locationId);
    if (!gate.ok) return gate;
    const { ctx } = gate;
    if (!isUuid(id)) return fail(mapTrendsStoreError({ code: "P0002" }, "decide"));
    try {
      const result = await db.call<{ state: ContenderState; version: number | string }>("studio_trends_decide", {
        ...args(ctx), p_contender_id: id, p_action: command.action, p_expected_version: command.expectedVersion, p_reason: command.reason ?? null,
      });
      return { ok: true, state: result.state, version: Number(result.version), item: await freshItem(ctx, id) };
    } catch (error) { return reviewFailure(ctx, id, error, "decide"); }
  }

  async function importContenderLink(locationId: string, id: string, command: { expectedVersion: number }): Promise<Result<{ recordId: string; reused: boolean; state: ContenderState; version: number; item: ContenderItem | null }>> {
    const gate = await writeContext(locationId);
    if (!gate.ok) return gate;
    const { ctx } = gate;
    if (!isUuid(id)) return fail(mapTrendsStoreError({ code: "P0002" }, "import"));
    try {
      const result = await db.call<{ recordId: string; reused: boolean; state: ContenderState; version: number | string }>("studio_trends_import_link", {
        ...args(ctx), p_contender_id: id, p_expected_version: command.expectedVersion,
      });
      return { ok: true, recordId: result.recordId, reused: result.reused === true, state: result.state, version: Number(result.version), item: await freshItem(ctx, id) };
    } catch (error) { return reviewFailure(ctx, id, error, "import"); }
  }

  async function markContendersSeen(locationId: string, ids: string[]): Promise<Result<{ marked: number }>> {
    const gate = await writeContext(locationId);
    if (!gate.ok) return gate;
    const { ctx } = gate;
    const unique = [...new Set(Array.isArray(ids) ? ids.map(id => (typeof id === "string" ? id.toLowerCase() : id)) : [])];
    if (unique.length > SEEN_MAX || !unique.every(isUuid)) return fail(failure(400, "invalid_request", "Check the list of links and try again."));
    if (!unique.length) return { ok: true, marked: 0 };
    try {
      const marked = await db.call<number | string>("studio_trends_mark_seen", { ...args(ctx), p_contender_ids: unique });
      return { ok: true, marked: Number(marked) || 0 };
    } catch (error) { return fail(mapTrendsStoreError(error, "seen")); }
  }

  async function setTrendsEnabled(locationId: string, command: { enabled: boolean; expectedVersion: number }): Promise<Result<{ enabled: boolean; version: number }>> {
    const gate = await writeContext(locationId, { admin: true, turningOn: command.enabled === true });
    if (!gate.ok) return gate;
    const { ctx } = gate;
    try {
      const result = await db.call<{ enabled: boolean; version: number | string }>("studio_trends_set_enabled", {
        ...args(ctx), p_enabled: command.enabled, p_expected_version: command.expectedVersion,
      });
      return { ok: true, enabled: result.enabled === true, version: Number(result.version) };
    } catch (error) {
      const mapped = mapTrendsStoreError(error, "settings");
      if (mapped.code !== "conflict") return fail(mapped);
      const row = await db.one<{ enabled: boolean; version: number | string }>(Prisma.sql`
        select enabled, version from studio.studio_trends_settings where location_id = ${ctx.access.locationId}`).catch(() => null);
      return fail({ ...mapped, message: CONFLICT_MESSAGE, current: { enabled: row?.enabled === true, version: row ? Number(row.version) : 0 } });
    }
  }

  return { getTrendsInboxAccess, listContenders, readRankingCandidates, hydrateRankingContenders, getContender, submitContender, decideContender, importContenderLink, markContendersSeen, setTrendsEnabled };
}

export type TrendsInbox = ReturnType<typeof createTrendsInbox>;
