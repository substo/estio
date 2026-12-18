/**
 * Studio Trends phase 3: helpers every monitor adapter shares. Pure TypeScript over the phase 1 connector.
 *
 * - `countingFetcher` counts provider requests at the fetcher, so `calls` is exact (failed requests count too).
 * - `guarded` turns anything an adapter step throws into a `MonitorRunError` with a classified, text-free failure.
 * - `checkGrant` makes sure a grant belongs to this monitor before the connector is called. The connector then
 *   re-checks that the grant was issued by the policy, is frozen, is `pre_external` and `api_hosted`, before any request.
 * - `assemblePage` turns a connector result into a `MonitorPage` (formats, visibility, sponsorship, precision).
 */
import { runTrendsConnector, TrendsConnectorError, type TrendsConnectorInput, type TrendsConnectorDeps } from "../../connectors";
import { isIssuedGrant } from "../../capability-policy";
import type { CapabilityGrant, TrendsConnectorResult, TrendsObservation, TrendsOperation, TrendsPlatform, TrendsPost, TrendsScope } from "../../contract";
import type { TrendsFetcher } from "../../http/read-only-fetch";
import { definitionProvider, precisionFor, sponsoredFromFields, visibilityFromFields } from "../classify";
import { classifyMonitorError, MonitorAdapterError, MonitorRunError, type ClassifyContext } from "../errors";
import { MAX_DUE_IDS } from "../planner";
import type { MonitorAdapterDeps, MonitorObservation, MonitorPage, MonitorPageRequest, MonitorPost } from "../types";

/** Discovery pages stop here: a page whose oldest post is older than this ends the cycle (`nextCursor` null). */
export const DISCOVERY_HORIZON_DAYS = 30;
/** Items asked per page for the list endpoints. */
export const LIST_PAGE_SIZE = 25;

const DAY_MS = 86_400_000;

export interface CountingFetcher { fetcher: TrendsFetcher; count(): number }

/** Wrap a fetcher. Every invocation, including one that rejects, is one provider call. */
export function countingFetcher(inner: TrendsFetcher): CountingFetcher {
  let n = 0;
  return { fetcher: (input, init) => { n += 1; return inner(input, init); }, count: () => n };
}

export interface RunContext {
  counter: CountingFetcher;
  /** Connector deps: the counting fetcher, one observation time for the whole page, and the credentials. */
  deps: TrendsConnectorDeps;
}

export function runContext(request: MonitorPageRequest, deps: MonitorAdapterDeps): RunContext {
  if (typeof deps?.fetcher !== "function") throw new MonitorAdapterError("missing_input");
  const counter = countingFetcher(deps.fetcher);
  const observedAt = request.now;
  return {
    counter,
    deps: {
      fetcher: counter.fetcher,
      ...(deps.token !== undefined ? { token: deps.token } : {}),
      ...(deps.apiKey !== undefined ? { apiKey: deps.apiKey } : {}),
      ...(deps.metaGraphVersion !== undefined ? { metaGraphVersion: deps.metaGraphVersion } : {}),
      // Every observation of the page carries the time the page read started.
      now: () => observedAt,
    },
  };
}

/** Run an adapter body. Any throw becomes `MonitorRunError` with the calls made so far. Nothing from the cause is kept. */
export async function guarded<T>(request: MonitorPageRequest, context: Pick<ClassifyContext, "platform" | "credential">, counter: CountingFetcher | null, body: () => Promise<T>): Promise<T> {
  try {
    return await body();
  } catch (error) {
    throw new MonitorRunError(classifyMonitorError(error, { ...context, calls: counter?.count() ?? 0, now: request.now }));
  }
}

const isDate = (d: unknown): d is Date => d instanceof Date && !Number.isNaN(d.getTime());

/** Shape checks on the request that need no network. Throws `MonitorAdapterError` (nothing has been sent yet). */
export function checkRequest(request: MonitorPageRequest, platform: TrendsPlatform): void {
  const m = request?.monitor;
  if (!m || typeof m !== "object" || m.platform !== platform) throw new MonitorAdapterError("grant_mismatch");
  if (request.mode !== m.mode || (request.mode !== "discover" && request.mode !== "observe")) throw new MonitorAdapterError("missing_input");
  if (!isDate(request.now)) throw new MonitorAdapterError("missing_input");
  const due = request.dueExternalIds;
  if (!Array.isArray(due) || due.length > MAX_DUE_IDS || due.some(id => typeof id !== "string" || id.length === 0 || id.length > 255) || new Set(due).size !== due.length) {
    throw new MonitorAdapterError("missing_input");
  }
  if (request.cursor !== null && (typeof request.cursor !== "string" || request.cursor.length > 4096)) throw new MonitorAdapterError("missing_input");
}

export interface GrantExpectation {
  platform: TrendsPlatform;
  operation: TrendsOperation;
  scope: TrendsScope;
}

/**
 * The grant must be one the policy issued, for exactly this monitor: same app, platform, scope and operation, the
 * `scheduled_monitor` provenance (every stored observation says so), and the monitor's connection and connection version.
 */
export function checkGrant(grant: CapabilityGrant, request: MonitorPageRequest, expected: GrantExpectation): void {
  if (!isIssuedGrant(grant)) throw new TrendsConnectorError("grant_invalid");
  const m = request.monitor;
  const ok = grant.platform === expected.platform && grant.operation === expected.operation && grant.scope === expected.scope &&
    m.platform === expected.platform && m.scope === expected.scope && grant.app === m.app &&
    grant.provenance === "scheduled_monitor" && grant.route === "api_hosted" &&
    // A grant whose evidence needs no connection (a public YouTube read with the app's key) carries none to compare.
    (grant.connectionId === null || (grant.connectionId === m.connectionId && grant.connectionVersion === m.connectionVersion));
  if (!ok) throw new MonitorAdapterError("grant_mismatch");
}

/** Run the phase 1 connector. It checks the grant (issued, frozen, `pre_external`, `api_hosted`) before any request. */
export function readOnce(grant: CapabilityGrant, input: TrendsConnectorInput, ctx: RunContext): Promise<TrendsConnectorResult> {
  return runTrendsConnector(grant, input, ctx.deps);
}

// ---- Page assembly -----------------------------------------------------------------------------------------------------

export interface AssembleOptions {
  platform: TrendsPlatform;
  result: TrendsConnectorResult;
  /** Format, from the provider's own statements. */
  formatOf: (post: TrendsPost) => TrendsPost["format"];
  /** Only these ids are kept (observe mode). Omit to keep every post. */
  keepIds?: ReadonlySet<string>;
  /** Names of post fields the grant allows and the provider should have returned (missing ones are counted). */
  expectedFields?: readonly string[];
  allowedFields: readonly string[];
}

export interface AssembledPage {
  posts: MonitorPost[];
  observations: MonitorObservation[];
  missingCount: number;
  hiddenCount: number;
  /** Every id the provider returned, kept or not. */
  returnedIds: Set<string>;
}

/** Posts without an id or an https URL cannot be committed: they are counted as missing and left out. */
export function assemblePage(options: AssembleOptions): AssembledPage {
  const { platform, result } = options;
  const allowed = new Set(options.allowedFields);
  const posts: MonitorPost[] = [];
  const returnedIds = new Set<string>();
  let missing = 0;
  for (const post of result.posts) {
    if (post.externalId === null) { missing += 1; continue; }
    returnedIds.add(post.externalId);
    if (options.keepIds && !options.keepIds.has(post.externalId)) continue;
    if (post.canonicalUrl === null) { missing += 1; continue; }
    for (const name of options.expectedFields ?? []) if (allowed.has(name) && (post.fields[name] === undefined || post.fields[name] === null)) missing += 1;
    const fields = post.fields as Record<string, unknown>;
    posts.push({
      ...post,
      format: options.formatOf(post),
      linkKind: "post",
      sponsored: sponsoredFromFields(platform, fields),
      visibility: visibilityFromFields(platform, fields),
    });
  }
  const kept = new Set(posts.map(p => p.externalId as string));
  const observations: MonitorObservation[] = [];
  let hidden = 0;
  for (const o of result.observations) {
    if (!kept.has(o.externalPostId)) continue;
    observations.push(withPrecision(o, platform));
    if (o.state === "hidden") hidden += 1;
  }
  return { posts, observations, missingCount: missing, hiddenCount: hidden, returnedIds };
}

/** Attach precision. A definition from another provider, or an unknown family, never enters a page. */
export function withPrecision(o: TrendsObservation, platform: TrendsPlatform): MonitorObservation {
  if (o.platform !== platform) throw new MonitorAdapterError("invalid_page");
  const provider = definitionProvider(o.definition);
  if (provider !== platform) throw new MonitorAdapterError("invalid_page");
  return { ...o, precision: precisionFor(o.definition) };
}

// ---- Removals and the discovery horizon ----------------------------------------------------------------------------------

/** When a due id was published, from its planned check (`dueAt - checkpoint`). null when the request has no check for it. */
export function publishedMsFromChecks(request: MonitorPageRequest, id: string): number | null {
  const check = request.monitor.dueChecks.find(c => c.externalId === id);
  if (!check) return null;
  const due = Date.parse(check.dueAt);
  return Number.isFinite(due) ? due - check.checkpointHours * 3_600_000 : null;
}

export interface CoverageInput {
  request: MonitorPageRequest;
  /** Ids the provider returned on the newest page. */
  returnedIds: ReadonlySet<string>;
  /** `publishedAt` (ms) of the posts on the page. */
  publishedMs: readonly number[];
  /** True when the provider says older pages exist (or when the endpoint cannot tell). */
  hasMore: boolean;
}

/**
 * Due ids that are absent from the newest page and that the page certainly covers: either there is no older page, or the
 * post was published after the oldest post on the page. An id older than the page is not covered, so it is not reported
 * removed (it stays planned until its window closes). Newest-first list endpoints only (Instagram, Facebook).
 */
export function removedByCoverage(input: CoverageInput): string[] {
  const oldest = input.publishedMs.length ? Math.min(...input.publishedMs) : null;
  const removed: string[] = [];
  for (const id of input.request.dueExternalIds) {
    if (input.returnedIds.has(id)) continue;
    const published = publishedMsFromChecks(input.request, id);
    const covered = !input.hasMore || (published !== null && oldest !== null && published > oldest);
    if (covered) removed.push(id);
  }
  return removed;
}

/** True when the oldest post on the page is older than the discovery horizon: the cycle ends and the cursor resets. */
export function pastHorizon(publishedMs: readonly number[], now: Date): boolean {
  if (publishedMs.length === 0) return false;
  return Math.min(...publishedMs) < now.getTime() - DISCOVERY_HORIZON_DAYS * DAY_MS;
}

export function publishedMsOf(posts: readonly Pick<TrendsPost, "publishedAt">[]): number[] {
  const out: number[] = [];
  for (const p of posts) { const ms = p.publishedAt ? Date.parse(p.publishedAt) : NaN; if (Number.isFinite(ms)) out.push(ms); }
  return out;
}

/**
 * Cursor to return. Observe runs leave the discovery cursor exactly as it was (SQL stores whatever the page returns, and
 * a new version, so an observe run must hand the saved cursor back). Discover runs return the provider's next cursor,
 * or null at the end of the list or past the horizon.
 */
export function cursorOut(request: MonitorPageRequest, providerNext: string | null, publishedMs: readonly number[]): string | null {
  if (request.mode === "observe") return request.cursor;
  if (providerNext !== null && pastHorizon(publishedMs, request.now)) return null;
  return providerNext;
}

export function emptyPage(request: MonitorPageRequest, calls: number): MonitorPage {
  return {
    posts: [], observations: [], removedExternalIds: [], hiddenCount: 0, missingCount: 0, droppedFields: [],
    nextCursor: request.mode === "observe" ? request.cursor : null, calls,
  };
}

export const NUMERIC_ID = /^\d{1,30}$/;
