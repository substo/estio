/**
 * Test support for the phase 3 monitor adapters. NOT part of the runtime: nothing here is imported by production code.
 *
 * - `FIXTURE_REGISTER` is a copy of the real register with every API entry marked verified and a fixture review date, plus
 *   own-account `monitor.schedule` entries (the real register has none). It exists only inside tests and is injected
 *   through `createTrendsAuthority({ register })`. No flag, no environment variable and no runtime mode switches it on.
 * - `fixtureAuthority` builds a real authority over fake actors, connections and opt-in. Grants are issued by the real
 *   policy at stage `pre_external`; nothing here builds a grant by hand.
 * - Provider payloads are invented. No test using them makes a network call.
 */
import assert from "node:assert/strict";
import { createTrendsAuthority, type TrendsAuthority } from "../authority";
import { CAPABILITY_REGISTER } from "../capability-register";
import type {
  CapabilityEvidence, CapabilityGrant, TrendsAccountType, TrendsConnection, TrendsOperation, TrendsPlatform, TrendsScope,
} from "../contract";
import { jsonResponse, recordingFetcher, type FakeHandler, type RecordedCall } from "../fixtures/platform-responses";
import { LOC_ESTIO_A, USER_OWNER } from "../fixtures/policy-fixtures";
import type { MonitorDueCheck, MonitorMode, MonitorPageRequest, MonitorRunInput } from "./types";

export { jsonResponse, recordingFetcher, type FakeHandler, type RecordedCall, LOC_ESTIO_A, USER_OWNER };

export const FIXTURE_NOW = new Date("2026-12-18T12:00:00.000Z");
export const NOW_ISO = FIXTURE_NOW.toISOString();
export const HOUR = 3_600_000;
export const ago = (ms: number): string => new Date(FIXTURE_NOW.getTime() - ms).toISOString();
/** Meta writes offsets as +0000. */
export const metaTime = (ms: number): string => ago(ms).replace(".000Z", "+0000");
export const epochSeconds = (ms: number): number => Math.floor((FIXTURE_NOW.getTime() - ms) / 1000);

// ---- Register ---------------------------------------------------------------------------------------------------------

const OWN_MONITOR: ReadonlyArray<[TrendsPlatform, TrendsAccountType]> = [
  ["instagram", "instagram_professional"], ["facebook", "facebook_page"], ["tiktok", "tiktok_user"], ["youtube", "youtube_channel"],
];

function fixtureRegister(): CapabilityEvidence[] {
  const copy: CapabilityEvidence[] = CAPABILITY_REGISTER.map(e => {
    if (e.status === "blocked") return e;
    let allowedFields = e.allowedFields;
    // Fields the provider marks but the real register does not list yet; a probe would add them.
    if (e.platform === "tiktok" && e.operation === "account.read_own_media") allowedFields = [...allowedFields, "brand_content_toggle"];
    if (e.platform === "facebook" && e.scope === "own_account" && e.operation === "account.read_own_media") allowedFields = [...allowedFields, "is_hidden", "is_published"];
    return { ...e, status: "verified" as const, reviewExpiresOn: "2027-03-01", allowedFields };
  });
  const base = CAPABILITY_REGISTER.find(e => e.platform === "instagram" && e.operation === "monitor.schedule")!;
  for (const [platform, accountType] of OWN_MONITOR) {
    copy.push({
      ...base, id: `fixture.${platform}.${accountType}.own_account.monitor.schedule.api_hosted`, platform, accountType, scope: "own_account",
      status: "verified", reviewExpiresOn: "2027-03-01", requiredGrant: { permissions: [], productAccess: [], appReview: false }, allowedFields: [],
      connection: "required",
    });
  }
  return copy;
}

export const FIXTURE_REGISTER: readonly CapabilityEvidence[] = Object.freeze(fixtureRegister());

// ---- Authority and grants ---------------------------------------------------------------------------------------------

export const CONNECTION_IDS = {
  instagram: `meta_instagram:estio:${USER_OWNER}`,
  facebook: `meta_facebook:estio:${USER_OWNER}`,
  tiktok: `tiktok:estio:${USER_OWNER}`,
  youtube: `google_youtube:estio:${USER_OWNER}`,
} as const;
export const CONNECTION_VERSION = "11111111-1111-4111-8111-111111111111";

const ACCOUNT_TYPE: Record<TrendsPlatform, TrendsAccountType> = {
  instagram: "instagram_professional", facebook: "facebook_page", tiktok: "tiktok_user", youtube: "youtube_channel",
};

/** A connection holding every permission and product access any register entry asks for, shared with the fixture Location. */
export function fixtureConnection(platform: TrendsPlatform, over: Partial<TrendsConnection> = {}): TrendsConnection {
  const entries = CAPABILITY_REGISTER.filter(e => e.platform === platform && e.status !== "blocked");
  return {
    id: CONNECTION_IDS[platform], app: "estio", platform, ownerUserId: USER_OWNER, accountType: ACCOUNT_TYPE[platform],
    grantedPermissions: [...new Set(entries.flatMap(e => e.requiredGrant.permissions))],
    productAccess: [...new Set(entries.flatMap(e => e.requiredGrant.productAccess))],
    status: "active", expiresAt: null, version: CONNECTION_VERSION, sharedLocationIds: [LOC_ESTIO_A], ...over,
  };
}

export interface FixtureWorld {
  register?: readonly CapabilityEvidence[];
  role?: "ADMIN" | "MEMBER" | null;
  optIn?: boolean;
  connections?: Partial<Record<TrendsPlatform, TrendsConnection>>;
}

export function fixtureAuthority(world: FixtureWorld = {}): TrendsAuthority {
  const connections = world.connections ?? {};
  return createTrendsAuthority({
    register: world.register ?? FIXTURE_REGISTER,
    now: () => FIXTURE_NOW,
    actors: { load: async () => ({ locationApp: "estio", role: world.role === undefined ? "ADMIN" : world.role }) },
    optIn: { read: async () => ({ enabled: world.optIn ?? true }) },
    connections: {
      load: async q => {
        const platform = q.platform;
        const c = Object.hasOwn(connections, platform) ? connections[platform] : fixtureConnection(platform);
        return c && c.id === q.connectionId ? c : null;
      },
    },
  });
}

export interface GrantSpec {
  platform: TrendsPlatform;
  operation: TrendsOperation;
  scope: TrendsScope;
  /** `null`: no connection (a public YouTube read). Default: the platform's fixture connection. */
  connectionId?: string | null;
  fields?: string[];
  stage?: "dispatch" | "pre_external" | "commit";
  locationId?: string;
}

/** Issue a grant through the real policy. Fails the test when the policy denies it. */
export async function issueGrant(authority: TrendsAuthority, spec: GrantSpec): Promise<CapabilityGrant> {
  const decision = await authority.authorize({
    app: "estio", userId: USER_OWNER, locationId: spec.locationId ?? LOC_ESTIO_A, platform: spec.platform, accountType: ACCOUNT_TYPE[spec.platform],
    operation: spec.operation, scope: spec.scope, route: "api_hosted", provenance: "scheduled_monitor",
    connectionId: spec.connectionId === undefined ? CONNECTION_IDS[spec.platform] : spec.connectionId, fields: spec.fields ?? [], stage: spec.stage ?? "pre_external",
  });
  assert.ok(decision.allowed, decision.allowed ? "" : `${decision.reason}: ${decision.detail}`);
  return decision.grant;
}

// ---- Monitor input ----------------------------------------------------------------------------------------------------

export const IG_OWN_ID = "17841400000000001";
export const IG_RIVAL = "rival_demo.studio";
export const FB_PAGE = "220000000000001";
export const FB_RIVAL = "rival.demo.page";
export const TT_OPEN_ID = "open-id-fixture-0001";
export const YT_CHANNEL = "UCfixtureChannel00000001";
export const YT_PLAYLIST = "UUfixtureChannel00000001";
export const YT_API_KEY = "YT_API_KEY_FIXTURE_SECRET_0123456789";
export const TOKEN = "FIXTURE_ACCESS_TOKEN_SECRET";
export const ECHO = "ECHOED_PROVIDER_IDENTIFIER_98765";

export interface MonitorSpec {
  platform: TrendsPlatform;
  scope: TrendsScope;
  externalAccountId: string;
  mode?: MonitorMode;
  cursor?: string | null;
  connected?: boolean;
  dueChecks?: MonitorDueCheck[];
  accountType?: TrendsAccountType;
}

export function makeMonitor(spec: MonitorSpec): MonitorRunInput {
  const connected = spec.connected ?? !(spec.platform === "youtube" && spec.scope === "rival_public");
  return {
    runId: "run-1", monitorId: "mon-1", mode: spec.mode ?? "discover", app: "estio", platform: spec.platform,
    accountType: spec.accountType ?? ACCOUNT_TYPE[spec.platform], scope: spec.scope, externalAccountId: spec.externalAccountId,
    connectionId: connected ? CONNECTION_IDS[spec.platform] : null, connectionVersion: connected ? CONNECTION_VERSION : null, route: "api_hosted",
    fields: [], languages: [], markets: [], topics: [], cadenceMinutes: 60, dailyCallBudget: 100, consentVersion: 2, startedBy: USER_OWNER,
    evidenceIds: ["fixture"], operations: ["monitor.schedule"], cursor: spec.cursor ?? null, cursorVersion: 1, reservedCalls: 4,
    dueChecks: spec.dueChecks ?? [],
  };
}

/** A due check for a post published `publishedAgoMs` ago at checkpoint `h`: due at `published + h`. */
export function dueCheck(externalId: string, publishedAgoMs: number, h: number): MonitorDueCheck {
  return { externalId, checkpointHours: h, dueAt: new Date(FIXTURE_NOW.getTime() - publishedAgoMs + h * HOUR).toISOString(), contenderId: `c-${externalId}` };
}

export function makeRequest(monitor: MonitorRunInput, over: Partial<MonitorPageRequest> = {}): MonitorPageRequest {
  return { monitor, mode: monitor.mode, cursor: monitor.cursor, dueExternalIds: monitor.dueChecks.map(c => c.externalId), now: FIXTURE_NOW, ...over };
}

// ---- Provider payloads ------------------------------------------------------------------------------------------------

export interface IgItem { id: string; ageMs: number; type?: string; product?: string; likes?: number | null; comments?: number | null; permalink?: string | null }

export function igItem(item: IgItem): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: item.id, timestamp: metaTime(item.ageMs), media_type: item.type ?? "VIDEO", media_product_type: item.product ?? "REELS", caption: `Invented caption ${item.id}`,
  };
  if (item.permalink !== null) out.permalink = item.permalink ?? `https://www.instagram.com/reel/${item.id}/`;
  if (item.likes !== null) out.like_count = item.likes ?? 100;
  if (item.comments !== null) out.comments_count = item.comments ?? 5;
  return out;
}

export function igOwnPage(items: IgItem[], after: string | null = null): unknown {
  return { data: items.map(igItem), paging: after ? { cursors: { after }, next: "https://graph.facebook.com/v24.0/next?after=" + after } : { cursors: {} } };
}

export function igDiscoveryPage(items: IgItem[], after: string | null = null): unknown {
  return {
    business_discovery: {
      username: IG_RIVAL, followers_count: 25000, media_count: 310,
      media: { data: items.map(igItem), paging: after ? { cursors: { after }, next: "https://graph.facebook.com/v24.0/next?after=" + after } : { cursors: {} } },
    },
    id: IG_OWN_ID,
  };
}

export function igInsights(values: Record<string, number>): unknown {
  return { data: Object.entries(values).map(([name, value]) => ({ name, period: "lifetime", values: [{ value }] })) };
}

export interface FbItem { id: string; ageMs: number; shares?: number | null; reactions?: number; comments?: number; reel?: boolean; hidden?: boolean; published?: boolean }

export function fbItem(item: FbItem): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: item.id, created_time: metaTime(item.ageMs), permalink_url: `https://www.facebook.com/${item.reel ? "reel" : "estio.demo/posts"}/${item.id.split("_").pop()}`,
    message: `Invented post ${item.id}`, reactions: { data: [], summary: { total_count: item.reactions ?? 40 } }, comments: { data: [], summary: { total_count: item.comments ?? 3 } },
  };
  if (item.shares !== null) out.shares = { count: item.shares ?? 2 };
  if (item.hidden !== undefined) out.is_hidden = item.hidden;
  if (item.published !== undefined) out.is_published = item.published;
  return out;
}

export function fbPage(items: FbItem[], after: string | null = null): unknown {
  return { data: items.map(fbItem), paging: after ? { cursors: { after }, next: "https://graph.facebook.com/v24.0/next?after=" + after } : { cursors: {} } };
}

export const fbManagedPages = { data: [{ id: FB_PAGE, name: "Estio Demo Page", access_token: "PAGE_TOKEN_FIXTURE_SECRET" }] };

export function fbPublicPage(items: Array<{ id: string; ageMs: number }>): unknown {
  return {
    id: "330000000000001", name: "Rival Demo Page", followers_count: 91000,
    posts: { data: items.map(i => ({ id: i.id, created_time: metaTime(i.ageMs), permalink_url: `https://www.facebook.com/rival.demo/posts/${i.id.split("_").pop()}`, message: `Rival post ${i.id}` })) },
  };
}

export interface TtItem { id: string; ageMs: number; views?: number | null; likes?: number | null; brand?: boolean }

export function ttItem(item: TtItem): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: item.id, title: `Invented title ${item.id}`, create_time: epochSeconds(item.ageMs), share_url: `https://www.tiktok.com/@demo/video/${item.id}`,
    cover_image_url: "https://p16-sign.tiktokcdn.com/fixture/cover.jpeg", duration: 21, comment_count: 4, share_count: 2,
  };
  if (item.views !== null) out.view_count = item.views ?? 1000;
  if (item.likes !== null) out.like_count = item.likes ?? 50;
  if (item.brand !== undefined) out.brand_content_toggle = item.brand;
  return out;
}

export function ttPage(items: TtItem[], cursor: number | null = null): unknown {
  return { data: { videos: items.map(ttItem), cursor: cursor ?? 0, has_more: cursor !== null }, error: { code: "ok", message: "", log_id: "L" } };
}

export interface YtItem { id: string; ageMs: number; views?: number | null; likes?: number | null; comments?: number | null; live?: "none" | "live"; title?: string }

export function ytVideo(item: YtItem): Record<string, unknown> {
  const stats: Record<string, string> = {};
  if (item.views !== null) stats.viewCount = String(item.views ?? 1000);
  if (item.likes !== null) stats.likeCount = String(item.likes ?? 40);
  if (item.comments !== null) stats.commentCount = String(item.comments ?? 3);
  return {
    kind: "youtube#video", id: item.id,
    snippet: { publishedAt: ago(item.ageMs), channelId: YT_CHANNEL, title: item.title ?? `Invented title ${item.id}`, channelTitle: "Invented Channel", liveBroadcastContent: item.live ?? "none",
      thumbnails: { high: { url: `https://i.ytimg.com/vi/${item.id}/hq.jpg` } } },
    contentDetails: { duration: "PT45S" },
    statistics: stats,
  };
}

export const ytVideos = (items: YtItem[]): unknown => ({ kind: "youtube#videoListResponse", items: items.map(ytVideo) });
export const ytPlaylist = (ids: string[], next: string | null = null): unknown => ({
  kind: "youtube#playlistItemListResponse", items: ids.map(videoId => ({ contentDetails: { videoId } })), ...(next ? { nextPageToken: next } : {}),
});
export const ytChannelsMine = { kind: "youtube#channelListResponse", items: [{ id: YT_CHANNEL, contentDetails: { relatedPlaylists: { uploads: YT_PLAYLIST } } }] };

// ---- Errors ------------------------------------------------------------------------------------------------------------

export const metaErrorBody = (code: number, subcode?: number): unknown => ({
  error: { message: `(#${code}) failed for ${ECHO} with ${TOKEN}`, type: "OAuthException", code, ...(subcode !== undefined ? { error_subcode: subcode } : {}) },
});
export const tiktokErrorBody = (code: string): unknown => ({ data: {}, error: { code, message: `failed for ${ECHO}`, log_id: "L" } });
export const youtubeErrorBody = (status: number, reason: string): unknown => ({
  error: { code: status, message: `failed for ${ECHO}`, errors: [{ message: ECHO, domain: "youtube.quota", reason }] },
});

export function jsonWith(body: unknown, status: number, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

/** Route by URL. The first route whose predicate matches answers; anything else is a 404 and shows up as a test failure. */
export interface Route { match: (call: RecordedCall) => boolean; respond: (call: RecordedCall) => Response }

export function router(routes: Route[]): FakeHandler {
  return call => {
    for (const route of routes) if (route.match(call)) return route.respond(call);
    return jsonResponse({ error: { code: 404 } }, 404);
  };
}

export const path = (re: RegExp) => (call: RecordedCall) => re.test(call.parsed.pathname);
export const fieldsStart = (prefix: string) => (call: RecordedCall) => (call.parsed.searchParams.get("fields") ?? "").startsWith(prefix);

// ---- Assertions --------------------------------------------------------------------------------------------------------

import { MonitorRunError, type MonitorFailure } from "./errors";

/** The classified failure an adapter run ends with. Fails the test when the run succeeds or throws something else. */
export async function failureOf(run: Promise<unknown>): Promise<MonitorFailure> {
  const error = await run.then(() => null, (e: unknown) => e);
  assert.ok(error instanceof MonitorRunError, `expected MonitorRunError, got ${error instanceof Error ? error.name : String(error)}`);
  return error.failure;
}

/** A run that must stop before any provider request. */
export async function refusedBeforeFetch(run: Promise<unknown>, calls: { length: number }, expectedCode?: string): Promise<unknown> {
  const error = await run.then(() => null, (e: unknown) => e);
  assert.ok(error instanceof Error, "expected the run to be refused");
  assert.equal(calls.length, 0, "no provider request is made when the run is refused");
  if (expectedCode) assert.equal((error as { code?: string }).code ?? (error as MonitorRunError).failure?.reason, expectedCode);
  return error;
}

// ---- YouTube catalog router ---------------------------------------------------------------------------------------------

/** A `videos.list` answer that returns only the requested ids that exist in the catalog (private and deleted ids are absent). */
export function ytVideosRoute(catalog: YtItem[]): Route {
  return {
    match: path(/\/youtube\/v3\/videos$/),
    respond: call => {
      const wanted = (call.parsed.searchParams.get("id") ?? "").split(",");
      return jsonResponse(ytVideos(catalog.filter(v => wanted.includes(v.id))));
    },
  };
}
