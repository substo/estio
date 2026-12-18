/**
 * Studio Trends phase 3: monitoring types, the run input, and the commit serializer and validator.
 *
 * - `MonitorRunInput` mirrors the `ready` answer of `studio_trends_begin_run` field for field.
 * - `MonitorPage` is what an adapter returns for one bounded page (the adapter page contract).
 * - `toCommitArgs` turns a page into the exact `p_posts`, `p_observations` and `p_meta` JSON that
 *   `studio_trends_commit_page` accepts, and `validateCommitArgs` rejects anything SQL would reject (and any unknown key),
 *   so a malformed page fails in TypeScript before the commit call.
 *
 * Pure TypeScript. No database, no network, no environment.
 */
import type {
  CapabilityGrant, TrendsApp, TrendsAccountType, TrendsObservation, TrendsPlatform, TrendsPost, TrendsPostFormat, TrendsScope,
} from "../contract";
import { PLATFORM_ACCOUNT_TYPES, TRENDS_APPS, TRENDS_PLATFORMS, TRENDS_POST_FORMATS, TRENDS_SCOPES } from "../contract";
import type { TrendsConnectorDeps } from "../connectors";
import { addDays } from "../retention";

export type MonitorMode = "discover" | "observe";
export type MonitorVisibility = "visible" | "hidden" | "removed";
export type MonitorPrecision = "exact" | "rounded" | "abbreviated" | "unknown";
export const MONITOR_PRECISIONS: readonly MonitorPrecision[] = ["exact", "rounded", "abbreviated", "unknown"];
export const MONITOR_VISIBILITIES: readonly MonitorVisibility[] = ["visible", "hidden", "removed"];

/** One planned check returned by `studio_trends_begin_run` (at most 50). */
export interface MonitorDueCheck {
  externalId: string;
  checkpointHours: number;
  /** ISO timestamp. */
  dueAt: string;
  contenderId: string;
}

/** The `ready` answer of `studio_trends_begin_run`. Field names are the SQL JSON keys. */
export interface MonitorRunInput {
  runId: string;
  monitorId: string;
  mode: MonitorMode;
  app: TrendsApp;
  platform: TrendsPlatform;
  accountType: TrendsAccountType;
  scope: TrendsScope;
  /** Validated platform identity: YouTube channel id, Instagram username or user id, Facebook Page id, TikTok open_id. */
  externalAccountId: string;
  connectionId: string | null;
  connectionVersion: string | null;
  route: "api_hosted";
  fields: string[];
  languages: string[];
  markets: string[];
  topics: string[];
  cadenceMinutes: number;
  dailyCallBudget: number;
  consentVersion: number;
  startedBy: string;
  evidenceIds: string[];
  operations: string[];
  cursor: string | null;
  cursorVersion: number;
  reservedCalls: number;
  dueChecks: MonitorDueCheck[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown, max = 255): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const strList = (v: unknown, maxItems = 200, maxLen = 255): string[] | null =>
  Array.isArray(v) && v.length <= maxItems && v.every(x => isStr(x, maxLen)) ? (v as string[]) : null;
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);

/** Parse the JSON answer of `studio_trends_begin_run`. null for `already_committed`, any other outcome or any malformed field. */
export function parseMonitorRunInput(raw: unknown): MonitorRunInput | null {
  if (!isRecord(raw) || raw.outcome !== "ready") return null;
  const platform = raw.platform;
  if (typeof platform !== "string" || !(TRENDS_PLATFORMS as readonly string[]).includes(platform)) return null;
  const app = raw.app;
  if (typeof app !== "string" || !(TRENDS_APPS as readonly string[]).includes(app)) return null;
  const accountType = raw.accountType;
  if (typeof accountType !== "string" || !(PLATFORM_ACCOUNT_TYPES[platform as TrendsPlatform] as readonly string[]).includes(accountType)) return null;
  const scope = raw.scope;
  if (typeof scope !== "string" || !(TRENDS_SCOPES as readonly string[]).includes(scope)) return null;
  if (raw.mode !== "discover" && raw.mode !== "observe") return null;
  if (raw.route !== "api_hosted") return null;
  const fields = strList(raw.fields), languages = strList(raw.languages), markets = strList(raw.markets), topics = strList(raw.topics);
  const evidenceIds = strList(raw.evidenceIds), operations = strList(raw.operations);
  if (!fields || !languages || !markets || !topics || !evidenceIds || !operations) return null;
  if (!isStr(raw.runId) || !isStr(raw.monitorId) || !isStr(raw.externalAccountId) || !isStr(raw.startedBy)) return null;
  const connectionId = raw.connectionId === null || raw.connectionId === undefined ? null : isStr(raw.connectionId) ? raw.connectionId : undefined;
  const connectionVersion = raw.connectionVersion === null || raw.connectionVersion === undefined ? null : isStr(raw.connectionVersion) ? raw.connectionVersion : undefined;
  if (connectionId === undefined || connectionVersion === undefined) return null;
  const cursor = raw.cursor === null || raw.cursor === undefined ? null : typeof raw.cursor === "string" && raw.cursor.length <= 4096 ? raw.cursor : undefined;
  if (cursor === undefined) return null;
  if (!isInt(raw.cadenceMinutes) || !isInt(raw.dailyCallBudget) || !isInt(raw.consentVersion) || !isInt(raw.cursorVersion) || !isInt(raw.reservedCalls)) return null;
  if (!Array.isArray(raw.dueChecks) || raw.dueChecks.length > 50) return null;
  const dueChecks: MonitorDueCheck[] = [];
  for (const item of raw.dueChecks) {
    if (!isRecord(item) || !isStr(item.externalId) || !isInt(item.checkpointHours) || !isStr(item.dueAt, 64) || !isStr(item.contenderId)) return null;
    if (!Number.isFinite(Date.parse(item.dueAt))) return null;
    dueChecks.push({ externalId: item.externalId, checkpointHours: item.checkpointHours, dueAt: item.dueAt, contenderId: item.contenderId });
  }
  return {
    runId: raw.runId, monitorId: raw.monitorId, mode: raw.mode, app: app as TrendsApp, platform: platform as TrendsPlatform,
    accountType: accountType as TrendsAccountType, scope: scope as TrendsScope, externalAccountId: raw.externalAccountId,
    connectionId, connectionVersion, route: "api_hosted", fields, languages, markets, topics, cadenceMinutes: raw.cadenceMinutes,
    dailyCallBudget: raw.dailyCallBudget, consentVersion: raw.consentVersion, startedBy: raw.startedBy, evidenceIds, operations, cursor,
    cursorVersion: raw.cursorVersion, reservedCalls: raw.reservedCalls, dueChecks,
  };
}

// ---- The adapter page contract ----------------------------------------------------------------------------------------

export interface MonitorPageRequest {
  monitor: MonitorRunInput;
  mode: MonitorMode;
  cursor: string | null;
  /** External ids to re-read (observe mode). At most 50. Build it with `selectDueIds` in planner.ts. */
  dueExternalIds: string[];
  now: Date;
  /** YouTube: ids whose URL was a verified /shorts/ link. The only way a video becomes `short`. */
  shortsVideoIds?: readonly string[];
  /** YouTube: video ids from WebSub notifications. Merge them with `mergeNotifiedVideoIds`. */
  notifiedVideoIds?: readonly string[];
}

export type MonitorPost = TrendsPost & { linkKind: "post"; sponsored: boolean | null; visibility: MonitorVisibility };
export type MonitorObservation = TrendsObservation & { precision: MonitorPrecision };

export interface MonitorPage {
  posts: MonitorPost[];
  observations: MonitorObservation[];
  /** Asked for but not returned, or reported deleted. */
  removedExternalIds: string[];
  /** Metrics the provider hides (recorded as hidden, never zero). */
  hiddenCount: number;
  /** Expected fields absent from the response. */
  missingCount: number;
  droppedFields: string[];
  nextCursor: string | null;
  /** Provider calls used, counted at the fetcher. Exact. */
  calls: number;
}

/**
 * Credentials and companion grants for one run. `TrendsConnectorDeps` is the phase 1 shape; the rest is optional.
 * Every grant here is a `pre_external` grant issued by the policy for this run's Location, actor and connection.
 */
export interface MonitorAdapterDeps extends TrendsConnectorDeps {
  /** Instagram rival discovery: the connected professional account's own Instagram user id (the caller of Business Discovery). */
  callerAccountId?: string;
  /**
   * YouTube public monitors: the grant for `post.read_public_metadata`. The `grant` argument is then the
   * `post.read_public_metrics` grant. The two read different fields, so each call needs its own grant.
   */
  metadataGrant?: CapabilityGrant;
  /** Instagram own monitors: the grant for `account.read_own_insights`. Never accepted for a rival monitor. */
  insightsGrant?: CapabilityGrant;
}

export type MonitorAdapter = (grant: CapabilityGrant, request: MonitorPageRequest, deps: MonitorAdapterDeps) => Promise<MonitorPage>;

// ---- Serialization to studio_trends_commit_page ------------------------------------------------------------------------

export interface CommitPostJson {
  externalId: string;
  canonicalUrl: string;
  format: TrendsPostFormat;
  author: string | null;
  authorExternalId: string | null;
  publishedAt: string | null;
  visibility: MonitorVisibility;
  displayFields: Record<string, string | number | boolean | null> | null;
  deleteBy: string;
  evidenceId: string;
}

export interface CommitObservationJson {
  externalId: string;
  metric: string;
  value: number | null;
  state: "observed" | "hidden" | "unavailable";
  precision: MonitorPrecision;
  definition: string;
  observedAt: string;
  deleteBy: string;
  evidenceId: string;
}

export interface CommitMetaJson {
  removedExternalIds: string[];
  hiddenCount: number;
  missingCount: number;
  droppedFields: string[];
  notifiedVideoIds?: string[];
  notificationCutoff?: string;
}

/** The page-dependent arguments of `studio_trends_commit_page`. The worker adds location, run, job, worker and lease. */
export interface CommitPageArgs {
  p_expected_cursor_version: number;
  p_next_cursor: string | null;
  p_posts: CommitPostJson[];
  p_observations: CommitObservationJson[];
  p_calls: number;
  p_meta: CommitMetaJson;
}

export class MonitorPayloadError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super("The monitor page cannot be committed.");
    this.name = "MonitorPayloadError";
    this.problems = problems;
  }
}

/** Fields that name the author on each platform. Used only when the grant allows the field. */
const AUTHOR_FIELD: Record<TrendsPlatform, string | null> = {
  instagram: "username", facebook: "name", youtube: "channelTitle", tiktok: null,
};
/** Provider-supplied fields that are never display text. */
const NOT_DISPLAY = new Set(["id"]);

const MAX_DISPLAY_KEYS = 30;
const MAX_DISPLAY_TEXT = 2000;
/** SQL accepts at most 400 days; a grant that keeps data longer is cut to this. */
export const MAX_DELETE_BY_DAYS = 399;

export interface CommitContext {
  platform: TrendsPlatform;
  grant: CapabilityGrant;
  postGrant?: CapabilityGrant;
  observationGrants?: readonly CapabilityGrant[];
  /** Time of the page read: the `observedAt` of every observation. */
  now: Date;
  /** `cursorVersion` of the run input. */
  expectedCursorVersion: number;
  notifiedVideoIds?: readonly string[];
}

/** The delete-by date every stored datum of this page carries. Throws when the grant allows no storage. */
export function pageDeleteBy(grant: Pick<CapabilityGrant, "retentionMaxDays">, observedAt: string): string {
  if (grant.retentionMaxDays === null || grant.retentionMaxDays <= 0) throw new MonitorPayloadError(["retention"]);
  return addDays(observedAt, Math.min(grant.retentionMaxDays, MAX_DELETE_BY_DAYS));
}

function displayFields(post: MonitorPost, allowed: ReadonlySet<string>): CommitPostJson["displayFields"] {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [name, value] of Object.entries(post.fields)) {
    if (!allowed.has(name) || NOT_DISPLAY.has(name)) continue;
    if (Object.keys(out).length >= MAX_DISPLAY_KEYS) break;
    out[name] = typeof value === "string" ? value.slice(0, MAX_DISPLAY_TEXT) : value;
  }
  return out;
}

/**
 * Serialize a page for `studio_trends_commit_page`. Display fields keep only names the grant allows. Names are unchanged
 * (`media.caption` stays `media.caption`). The result is validated: a page SQL would refuse throws `MonitorPayloadError`.
 */
export function toCommitArgs(page: MonitorPage, ctx: CommitContext): CommitPageArgs {
  const observedAt = ctx.now.toISOString();
  const postGrant = ctx.postGrant ?? ctx.grant;
  const allowed = new Set(postGrant.allowedFields);
  const authorField = AUTHOR_FIELD[ctx.platform];
  const posts: CommitPostJson[] = page.posts.map(post => {
    if (post.platform !== ctx.platform || postGrant.platform !== ctx.platform) throw new MonitorPayloadError(["posts.platform"]);
    const author = authorField && allowed.has(authorField) && typeof post.fields[authorField] === "string"
      ? (post.fields[authorField] as string).trim().slice(0, 200) || null : null;
    return {
      externalId: post.externalId ?? "",
      canonicalUrl: post.canonicalUrl ?? "",
      format: post.format,
      author,
      authorExternalId: post.authorExternalId,
      publishedAt: post.publishedAt,
      visibility: post.visibility,
      displayFields: displayFields(post, allowed),
      deleteBy: pageDeleteBy(postGrant, observedAt),
      evidenceId: postGrant.evidenceId,
    };
  });
  const observations: CommitObservationJson[] = page.observations.map(o => {
    const evidence = ctx.observationGrants?.find(grant => grant.evidenceId === o.evidenceId) ?? (ctx.grant.evidenceId === o.evidenceId ? ctx.grant : null);
    if (!evidence || evidence.platform !== ctx.platform) throw new MonitorPayloadError(["observations.evidenceId"]);
    const deleteBy = pageDeleteBy(evidence, o.observedAt);
    return {
      externalId: o.externalPostId, metric: o.metric, value: o.value, state: o.state, precision: o.precision, definition: o.definition,
      observedAt: o.observedAt,
      deleteBy: o.deleteBy !== null && Date.parse(o.deleteBy) < Date.parse(deleteBy) ? o.deleteBy : deleteBy,
      evidenceId: evidence.evidenceId,
    };
  });
  const args: CommitPageArgs = {
    p_expected_cursor_version: ctx.expectedCursorVersion,
    p_next_cursor: page.nextCursor,
    p_posts: posts,
    p_observations: observations,
    p_calls: page.calls,
    p_meta: {
      removedExternalIds: [...new Set(page.removedExternalIds)],
      hiddenCount: page.hiddenCount,
      missingCount: page.missingCount,
      droppedFields: page.droppedFields.slice(0, 50),
      ...(ctx.notifiedVideoIds?.length ? { notifiedVideoIds: [...ctx.notifiedVideoIds], notificationCutoff: observedAt } : {}),
    },
  };
  assertValidCommitArgs(args, { now: ctx.now, allowedFields: postGrant.allowedFields, provenance: ctx.grant.provenance, observations: page.observations });
  return args;
}

export interface CommitValidationOptions {
  /** Defaults to the current time. SQL compares with its own `now()`. */
  now?: Date;
  /** `display` keys must be a subset. Omit to skip that check. */
  allowedFields?: readonly string[];
  /** Every observation of a monitor page must carry `scheduled_monitor`. */
  provenance?: string;
  /** The typed observations behind `p_observations`, to check provenance and one metric family per provider. */
  observations?: readonly MonitorObservation[];
  /** `created_at` of the run. SQL refuses an `observedAt` earlier than this minus 5 minutes. */
  runCreatedAt?: Date;
}

const CONTROL = /[\u0000-\u001f\u007f]/;
const URL_RE = /^https:\/\/[^/?#\s\u0000-\u001f\u007f]+([/?#][^\s\u0000-\u001f\u007f]*)?$/;
const METRIC_RE = /^[a-z][a-z0-9_]{0,39}$/;
const DAY_MS = 86_400_000;
const POST_KEYS = ["externalId", "canonicalUrl", "format", "author", "authorExternalId", "publishedAt", "visibility", "displayFields", "deleteBy", "evidenceId"];
const OBS_KEYS = ["externalId", "metric", "value", "state", "precision", "definition", "observedAt", "deleteBy", "evidenceId"];
const META_KEYS = ["removedExternalIds", "hiddenCount", "missingCount", "droppedFields", "notifiedVideoIds", "notificationCutoff"];

const extraKeys = (value: object, allowed: readonly string[]) => Object.keys(value).filter(k => !allowed.includes(k));
const cleanText = (v: unknown, min: number, max: number): v is string => typeof v === "string" && v.length >= min && v.length <= max && !CONTROL.test(v);

/** Problems with a commit payload, mirroring `studio_trends_commit_page`. An empty list means SQL will not raise `invalid_*`. */
export function validateCommitArgs(args: unknown, options: CommitValidationOptions = {}): string[] {
  const problems: string[] = [];
  if (!isRecord(args)) return ["args"];
  const now = (options.now ?? new Date()).getTime();
  const a = args as Record<string, unknown>;
  for (const key of extraKeys(a, ["p_expected_cursor_version", "p_next_cursor", "p_posts", "p_observations", "p_calls", "p_meta"])) problems.push(`args.${key}`);
  if (!isInt(a.p_expected_cursor_version) || a.p_expected_cursor_version < 1) problems.push("p_expected_cursor_version");
  if (a.p_next_cursor !== null && !(typeof a.p_next_cursor === "string" && a.p_next_cursor.length <= 4096 && !CONTROL.test(a.p_next_cursor))) problems.push("p_next_cursor");
  if (!isInt(a.p_calls) || a.p_calls < 0 || a.p_calls > 1000) problems.push("p_calls");

  const allowed = options.allowedFields ? new Set(options.allowedFields) : null;
  const postIds = new Set<string>();
  if (!Array.isArray(a.p_posts) || a.p_posts.length > 200) problems.push("p_posts");
  else a.p_posts.forEach((post: unknown, i) => {
    const at = `p_posts[${i}]`;
    if (!isRecord(post)) { problems.push(at); return; }
    for (const key of extraKeys(post, POST_KEYS)) problems.push(`${at}.${key}`);
    if (!cleanText(post.externalId, 1, 255)) problems.push(`${at}.externalId`);
    else if (postIds.has(post.externalId)) problems.push(`${at}.duplicate`);
    else postIds.add(post.externalId);
    if (!(typeof post.canonicalUrl === "string" && post.canonicalUrl.length <= 2048 && URL_RE.test(post.canonicalUrl))) problems.push(`${at}.canonicalUrl`);
    if (!(TRENDS_POST_FORMATS as readonly string[]).includes(post.format as string)) problems.push(`${at}.format`);
    if (!(MONITOR_VISIBILITIES as readonly string[]).includes(post.visibility as string)) problems.push(`${at}.visibility`);
    if (post.author !== null && !cleanText(post.author, 1, 200)) problems.push(`${at}.author`);
    if (post.authorExternalId !== null && !cleanText(post.authorExternalId, 1, 255)) problems.push(`${at}.authorExternalId`);
    if (post.publishedAt !== null) {
      const ms = typeof post.publishedAt === "string" ? Date.parse(post.publishedAt) : NaN;
      if (!Number.isFinite(ms) || ms > now + 5 * 60_000 || ms < Date.parse("2005-01-01T00:00:00Z")) problems.push(`${at}.publishedAt`);
    }
    if (post.displayFields !== null) {
      if (!isRecord(post.displayFields)) problems.push(`${at}.displayFields`);
      else {
        const keys = Object.keys(post.displayFields);
        if (keys.length > MAX_DISPLAY_KEYS) problems.push(`${at}.displayFields.size`);
        for (const key of keys) {
          const v = (post.displayFields as Record<string, unknown>)[key];
          if (allowed && !allowed.has(key)) problems.push(`${at}.displayFields.${key.replace(/[^A-Za-z0-9_.]/g, "?").slice(0, 40)}`);
          if (!(v === null || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && v.length <= MAX_DISPLAY_TEXT))) problems.push(`${at}.displayFields.value`);
        }
      }
    }
    const del = typeof post.deleteBy === "string" ? Date.parse(post.deleteBy) : NaN;
    if (!Number.isFinite(del) || del <= now || del > now + 400 * DAY_MS) problems.push(`${at}.deleteBy`);
    if (!cleanText(post.evidenceId, 1, 200)) problems.push(`${at}.evidenceId`);
  });

  const seenPairs = new Set<string>();
  if (!Array.isArray(a.p_observations) || a.p_observations.length > 1000) problems.push("p_observations");
  else a.p_observations.forEach((ob: unknown, i) => {
    const at = `p_observations[${i}]`;
    if (!isRecord(ob)) { problems.push(at); return; }
    for (const key of extraKeys(ob, OBS_KEYS)) problems.push(`${at}.${key}`);
    if (!cleanText(ob.externalId, 1, 255)) problems.push(`${at}.externalId`);
    if (typeof ob.metric !== "string" || !METRIC_RE.test(ob.metric)) problems.push(`${at}.metric`);
    if (cleanText(ob.externalId, 1, 255) && typeof ob.metric === "string") {
      const pair = `${ob.externalId}\u0000${ob.metric}`;
      if (seenPairs.has(pair)) problems.push(`${at}.duplicate`); else seenPairs.add(pair);
    }
    if (ob.state !== "observed" && ob.state !== "hidden" && ob.state !== "unavailable") problems.push(`${at}.state`);
    if (!(MONITOR_PRECISIONS as readonly string[]).includes(ob.precision as string)) problems.push(`${at}.precision`);
    if (!cleanText(ob.definition, 1, 200)) problems.push(`${at}.definition`);
    // An observed value is a non-negative number. Hidden and unavailable are never a number, and never zero.
    const hasValue = typeof ob.value === "number" && Number.isFinite(ob.value) && ob.value >= 0;
    if ((ob.state === "observed") !== hasValue) problems.push(`${at}.value`);
    if (ob.value !== null && typeof ob.value !== "number") problems.push(`${at}.value`);
    const at_ms = typeof ob.observedAt === "string" ? Date.parse(ob.observedAt) : NaN;
    if (!Number.isFinite(at_ms) || at_ms > now + 60_000 || (options.runCreatedAt && at_ms < options.runCreatedAt.getTime() - 5 * 60_000)) problems.push(`${at}.observedAt`);
    const del = typeof ob.deleteBy === "string" ? Date.parse(ob.deleteBy) : NaN;
    if (!Number.isFinite(del) || del <= at_ms || del <= now || del > now + 400 * DAY_MS) problems.push(`${at}.deleteBy`);
    if (!cleanText(ob.evidenceId, 1, 200)) problems.push(`${at}.evidenceId`);
  });

  if (options.observations) {
    const families = new Set(options.observations.map(o => o.definition.split(".")[0]));
    if (families.size > 1) problems.push("definitions.mixed_providers");
    const platforms = new Set(options.observations.map(o => o.platform));
    if (platforms.size > 1) problems.push("observations.mixed_platforms");
    if (options.provenance && options.observations.some(o => o.provenance !== options.provenance)) problems.push("observations.provenance");
    if (options.provenance !== undefined && options.provenance !== "scheduled_monitor") problems.push("provenance");
  }

  const meta = a.p_meta;
  if (!isRecord(meta)) problems.push("p_meta");
  else {
    for (const key of extraKeys(meta, META_KEYS)) problems.push(`p_meta.${key}`);
    const removed = meta.removedExternalIds;
    if (!Array.isArray(removed) || removed.length > 200 || removed.some(x => !cleanText(x, 1, 255)) || new Set(removed).size !== removed.length) problems.push("p_meta.removedExternalIds");
    if (!isInt(meta.hiddenCount) || meta.hiddenCount < 0) problems.push("p_meta.hiddenCount");
    if (!isInt(meta.missingCount) || meta.missingCount < 0) problems.push("p_meta.missingCount");
    if (!Array.isArray(meta.droppedFields) || meta.droppedFields.length > 50 || meta.droppedFields.some(x => !cleanText(x, 1, 64))) problems.push("p_meta.droppedFields");
    if (meta.notifiedVideoIds !== undefined || meta.notificationCutoff !== undefined) {
      if (!Array.isArray(meta.notifiedVideoIds) || meta.notifiedVideoIds.length > 25 ||
        meta.notifiedVideoIds.some(id => typeof id !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(id))) problems.push("p_meta.notifiedVideoIds");
      const cutoff = typeof meta.notificationCutoff === "string" ? Date.parse(meta.notificationCutoff) : NaN;
      if (!Number.isFinite(cutoff) || cutoff > now) problems.push("p_meta.notificationCutoff");
    }
    if (JSON.stringify(meta).length > 8192) problems.push("p_meta.size");
  }
  return problems;
}

/** Throws `MonitorPayloadError` (problem paths only, never values) when `validateCommitArgs` finds a problem. */
export function assertValidCommitArgs(args: unknown, options: CommitValidationOptions = {}): asserts args is CommitPageArgs {
  const problems = validateCommitArgs(args, options);
  if (problems.length) throw new MonitorPayloadError(problems);
}
