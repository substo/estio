/**
 * Studio Trends phase 2: browser fixtures for the Library Trends view (installed Chrome, esbuild bundle, routed fake API).
 * No Next.js server, no signed-in session, no remote database: every response is a synthetic fixture. The server-side
 * decision runs through the Library page and TrendsView, with server reads replaced by fixture data.
 * Evidence limits are listed in documentation/2026-12-18-trends-phase2/browser-evidence.md.
 */
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type BrowserContext, type Page, type Route } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import type { ContenderItem } from "../../lib/studio/trends/inbox-service";
import { createTrendsProcessingHandlers } from "../../lib/studio/trends/processing-route-handlers";
import type { ProcessingConfirmation, ProcessingPlanInput } from "../../lib/studio/trends/processing-policy";
import { createDeviceRouteHandlers } from "../../lib/studio/trends/devices/route-handlers";
import { buildSummary, deviceFailure, OPERATION_LIMITS, type DeviceCommand, type GrantView } from "../../lib/studio/trends/devices/policy";
import type { RecommendationPage, RecommendationExplanation, RecommendationPattern, RecommendationQuery } from "../../lib/studio/trends/ranking/recommendations";
import type { RankingPreferenceBoard } from "../../lib/studio/trends/ranking/preferences";
import type { RankingFeedbackState } from "../../lib/studio/trends/ranking/commands";
import { parseInboxFilters } from "../../lib/studio/trends/inbox-policy";

const origin = "https://trends.fixture.invalid";
const LOCATION = "loc_fixture";
const EVIDENCE = process.env.STUDIO_TRENDS_BROWSER_EVIDENCE_DIR ?? "/tmp/estio-trends-browser";
const CHANNEL = "c0000000-0000-4000-8000-000000000001";

type Edition = { app: "estio" | "substo"; name: string; word: string };
const ESTIO: Edition = { app: "estio", name: "Paphos Homes", word: "location" };
const SUBSTO: Edition = { app: "substo", name: "Night Sky Studio", word: "brand" };

// ---- Bundle ---------------------------------------------------------------------------------------------------------

let assetsPromise: Promise<{ js: string; css: string }> | null = null;
function assets() {
  assetsPromise ??= (async () => {
    const fixture = {
      "next/link": `import { createElement, forwardRef } from "react";
        export default forwardRef(function Link({ href, prefetch, scroll, replace, ...props }, ref) { return createElement("a", { ref, href, ...props }); });`,
      "next/image": `import { createElement } from "react"; export default function Image({ src, alt, priority, ...props }) { return createElement("img", { src: typeof src === "string" ? src : "", alt: alt || "", ...props }); }`,
      "next/navigation": `export const useRouter = () => ({ refresh() { window.__refreshes = (window.__refreshes || 0) + 1; }, push() {}, replace() {} });
        export function notFound() { throw new Error("notFound"); }`,
      "@/app/(main)/_review/document": `export async function reviewDocument() { return null; }`,
      "@/lib/build/library-draft-owner": `export async function libraryDraftOwner() { return false; }`,
      "@/lib/build/library-feedback": `export async function feedbackPage() { return null; }`,
      "@/lib/studio/trends/inbox": `export async function getTrendsInboxAccess() { return window.__CFG__.access; }
        export async function getContender(locationId, id) {
          const contender = window.__CFG__.items.find(item => item.id === id);
          return contender ? { ok: true, contender } : { ok: false };
        }`,
      "@/lib/studio/trends/ranking/recommendations-runtime": `export async function listTrendsRecommendations(locationId, query) {
        window.__serverQueries.push({ locationId, query });
        const cfg = window.__CFG__;
        const data = query.channelRecordId ? cfg.channelPages?.[query.sort] : cfg.list;
        return { ok: true, data };
      }`,
      "@/lib/studio/route-context": `export async function studioRouteParams() { return { locationId: window.__CFG__.locationId }; }`,
      "@/lib/studio/library": `export async function listStudioLibrary() {
        return { access: window.__CFG__.access.access, records: window.__CFG__.channelRecords ?? [], page: 0, hasNext: false };
      }`,
      "@/lib/studio/library-search": `export async function searchStudio() { throw new Error("Unrequested Library search"); }`,
      "@/lib/studio/trends/monitors": `export const monitors = { list: async () => ({ ok: true, data: window.__CFG__.monitorBoard ?? null }) };`,
      "./library-add-dialog": `export function LibraryAddDialog() { return null; }`,
      "./library-item-menu": `export function LibraryItemActions() { return null; }`,
      "@clerk/nextjs/server": `export async function auth() { return {}; }`,
      "../_components/context": `export async function requireSettingsContext() {
        const cfg = window.__CFG__;
        return { ...cfg.access.access, access: cfg.access.access };
      }`,
      "@/lib/platform/profile": `export async function getPlatformProfile() { return null; }`,
      "@/lib/studio/devices": `export async function getStudioDevices() { return window.__CFG__.computers; }`,
      "./companion-settings": `export function CompanionSettings() { return "Existing companion settings"; }`,
      "./mobile-devices": `export function MobileDevices() { return "Existing mobile settings"; }`,
    } as Record<string, string>;
    const bundle = await build({
      stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
        import { createRoot } from "react-dom/client";
        import StudioLibraryPage from "./app/(main)/studio/(tenant)/library/page";
        import { TrendsView } from "./app/(main)/studio/_components/trends-view";
        import DevicesPage from "./app/(main)/settings/computer/page";
        import { StudioUploadTranscripts } from "./app/(main)/studio/_components/studio-uploads";
        const cfg = window.__CFG__;
        const root = createRoot(document.querySelector("#root"));
        const searchParams = { ...cfg.query, ...Object.fromEntries(new URLSearchParams(location.search)) };
        if (location.pathname === "/studio/content") {
          root.render(<StudioUploadTranscripts uploads={cfg.footage ?? []} />);
        } else {
          const read = location.pathname === "/settings/computer" ? DevicesPage : StudioLibraryPage;
          read({ params: Promise.resolve({}), searchParams: Promise.resolve(searchParams) })
            .then(async element => root.render(element.type === TrendsView ? await TrendsView(element.props) : element));
        }
      ` },
      outfile: "/virtual/fixture.js", bundle: true, write: false, jsx: "automatic", platform: "browser", logLevel: "silent",
      define: { "process.env.NODE_ENV": JSON.stringify("production"), "process.env": "__fixtureEnv" },
      plugins: [{
        name: "fixture-modules",
        setup(plugin) {
          plugin.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(fixture, path) ? { path, namespace: "fixture" } : undefined);
          plugin.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: fixture[path], resolveDir: process.cwd(), loader: "js" }));
        },
      }],
    });
    const file = (suffix: string) => bundle.outputFiles.find(output => output.path.endsWith(suffix))?.text ?? "";
    const globals = await postcss([tailwindcss]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
    const css = (await readFile("components/form/tokens.css", "utf8")) + globals.css + (await readFile("components/form/form.css", "utf8")) + file(".css");
    return { js: file(".js"), css };
  })();
  return assetsPromise;
}

// ---- Synthetic data -------------------------------------------------------------------------------------------------

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
interface Item {
  id: string; platform: ContenderItem["platform"]; linkKind: string; externalId: string | null; canonicalUrl: string; format: string; author: string | null;
  topic: string | null; language: string | null; market: string | null; createdAt: string; createdBy: string | null;
  provenance?: "manual_link" | "scheduled_monitor";
  originSummary: ContenderItem["originSummary"];
  review: { state: string; version: number; decidedAt: string | null; decidedBy: string | null; dismissReason: string | null; sourceRecordId: string | null; sourceAvailable: boolean; sourceArchived: boolean };
  seen: boolean;
}
function item(n: number, over: Partial<Item> & { state?: string; version?: number } = {}): Item {
  const { state = "new", version = 1, ...rest } = over;
  return {
    id: uuid(n), platform: "instagram", linkKind: "post", externalId: `ext${n}`, canonicalUrl: `https://www.instagram.com/reel/POST${n}/`, format: "reel",
    author: `creator${n}`, topic: null, language: null, market: null, createdAt: ago(n), createdBy: "Maria K.", originSummary: { count: 1, latest: "paste" },
    review: { state, version, decidedAt: null, decidedBy: null, dismissReason: null, sourceRecordId: null, sourceAvailable: false, sourceArchived: false },
    seen: false, ...rest,
  };
}
const dataset = () => [
  item(1, { canonicalUrl: "https://www.instagram.com/reel/ABC1/", author: "paphos.homes", topic: "Paphos buyers", language: "en", market: "Cyprus", createdAt: ago(2), originSummary: { count: 1, latest: "share" } }),
  item(2, { platform: "tiktok", canonicalUrl: "https://www.tiktok.com/@villatours/video/7001", author: "villatours", format: "unknown", createdAt: ago(5), createdBy: "Alex P.", seen: true }),
  item(3, { platform: "youtube", canonicalUrl: "https://www.youtube.com/shorts/abcdefghijk", author: null, format: "short", createdAt: ago(26), originSummary: { count: 2, latest: "paste" } }),
  item(4, { platform: "facebook", canonicalUrl: "https://www.facebook.com/coastalagents/posts/123", author: "coastalagents", format: "unknown", state: "shortlisted", version: 2, seen: true }),
  item(5, { linkKind: "profile", canonicalUrl: "https://www.instagram.com/a_very_long_creator_handle_that_keeps_going_and_going_in_2026_for_testing/", author: "a_very_long_creator_handle_that_keeps_going_and_going_in_2026_for_testing", format: "unknown", createdAt: ago(60) }),
  item(6, { platform: "tiktok", canonicalUrl: "https://www.tiktok.com/@oldnews/video/7006", author: "oldnews", format: "unknown", state: "dismissed", version: 3, seen: true }),
];

const facetsOf = (items: Item[]) => {
  const uniq = <T extends string>(values: (T | null)[]) => [...new Set(values.filter((value): value is T => value !== null))].sort();
  return { topics: uniq(items.map(entry => entry.topic)), languages: uniq(items.map(entry => entry.language)), markets: uniq(items.map(entry => entry.market)), platforms: uniq(items.map(entry => entry.platform)) };
};

interface Recorded { method: string; path: string; query: URLSearchParams; tenant: string | undefined; body: any }
interface ApiOptions { pageSize?: number; failIntakeOnce?: boolean; conflictFor?: string[] }
type RecommendationReply = { status: 200; page: RecommendationPage } | { status: 403 | 409; error: string };
const entry = (item: Item, recommendation: RecommendationExplanation | null = null) =>
  ({ item: { provenance: "manual_link", ...item } as ContenderItem, recommendation });

/** The routed fake of /api/studio/trends. It keeps decisions in memory and records every call with its tenant header. */
class FakeApi {
  items: Item[]; log: Recorded[] = []; stray: string[] = []; opts: ApiOptions; pageRequests = 0;
  recommendations?: (query: URLSearchParams) => RecommendationReply;
  preferences?: RankingPreferenceBoard;
  phase5?: (route: Route, path: string, url: URL) => Promise<void>;
  conflictPreference = false;
  conflictSplit = false;
  conflictFeedback = false;
  patternSplit = false;
  private feedback = new Map<string, RankingFeedbackState>();
  private intakeFailed = false; private conflicted = new Set<string>(); private nextId = 100; private previous = new Map<string, string>();
  constructor(items: Item[], opts: ApiOptions = {}) { this.items = items; this.opts = opts; }

  list(query: URLSearchParams) {
    const filters = parseInboxFilters(query);
    const matching = this.items.filter(entry => (filters.state === "all" || entry.review.state === filters.state)
      && (!filters.platform || entry.platform === filters.platform) && (!filters.q || (entry.author ?? "").toLowerCase().includes(filters.q.toLowerCase()))
      && (!filters.topic || entry.topic === filters.topic) && (!filters.language || entry.language === filters.language)
      && (!filters.market || entry.market === filters.market));
    const size = this.opts.pageSize ?? 24;
    const start = Number(query.get("cursor")?.replace("o:", "") ?? 0) || 0;
    const page = matching.slice(start, start + size);
    return { items: page, nextCursor: start + size < matching.length ? `o:${start + size}` : null, facets: facetsOf(this.items) };
  }
  recent(query: URLSearchParams, rankingStatus: RecommendationPage["rankingStatus"] = "off"): RecommendationPage {
    const page = this.list(query);
    return {
      ...page, requestedSort: (query.get("sort") || "recommended") as RecommendationPage["requestedSort"], effectiveSort: "latest",
      items: page.items.map(item => entry(item)), topPicks: [], patterns: [], rankingStatus, asOf: ago(0), reset: false,
    };
  }
  calls(method: string, pattern: RegExp) { return this.log.filter(entry => entry.method === method && pattern.test(entry.path)); }
  assertTenantHeader() {
    assert.ok(this.log.length > 0, "the fixture made no API call");
    for (const entry of this.log) assert.equal(entry.tenant, LOCATION, `${entry.method} ${entry.path} lacks X-Studio-Tenant`);
    assert.deepEqual(this.stray, [], "a request left the fixture origin");
  }

  async route(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) { this.stray.push(request.url()); return route.abort(); }
    if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "application/javascript", body: (await assets()).js });
    if (url.pathname === "/fixture.css") return route.fulfill({ contentType: "text/css", body: (await assets()).css });
    if (url.pathname === "/studio/library" || url.pathname === "/settings/computer" || url.pathname === "/studio/content") {
      return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>' });
    }
    if (!url.pathname.startsWith("/api/studio/trends/")) { this.stray.push(request.url()); return route.abort(); }
    const path = url.pathname.slice("/api/studio/trends/".length);
    const body = request.method() === "POST" ? request.postDataJSON() : undefined;
    this.log.push({ method: request.method(), path, query: url.searchParams, tenant: request.headers()["x-studio-tenant"], body });
    if (this.phase5 && (path === "devices" || path === "devices/cloud-browser/interactive" || /^contenders\/[^/]+\/processing$/.test(path))) return this.phase5(route, path, url);
    const json = (status: number, payload: unknown) => route.fulfill({ status, contentType: "application/json", headers: { "Cache-Control": "no-store" }, body: JSON.stringify(payload) });
    let match: RegExpMatchArray | null;
    if (request.method() === "GET" && path === "recommendations") {
      const result = this.recommendations?.(url.searchParams);
      if (!result) return json(200, this.recent(url.searchParams));
      return result.status === 200 ? json(200, result.page)
        : json(result.status, { error: result.error, reason: result.status === 409 ? "conflict" : "not_member" });
    }
    if (path === "preferences" && this.preferences) {
      if (request.method() === "GET") return json(200, this.preferences);
      if (this.conflictPreference) {
        this.conflictPreference = false;
        this.preferences.personal.version++;
        return json(409, { reason: "conflict", error: "Preferences changed." });
      }
      const scope = body.scope as "team" | "personal";
      assert.equal(body.expectedVersion, this.preferences[scope].version);
      this.preferences[scope] = { ...body.preferences, version: body.expectedVersion + 1 };
      return json(200, { scope, preferences: this.preferences[scope] });
    }
    if (request.method() === "POST" && path === "patterns/split") {
      this.patternSplit = true;
      return this.conflictSplit
        ? json(409, { reason: "conflict", error: "Pattern changed." })
        : json(200, { split: { ...body, decidedAt: ago(0) } });
    }
    if ((match = path.match(/^contenders\/([^/]+)\/feedback$/))) {
      const found = this.items.find(entry => entry.id === match![1]);
      if (!found) return json(404, { error: "Post unavailable." });
      const state = this.feedback.get(found.id) ?? { reviewVersion: found.review.version, usedAsIdea: null, usefulness: null };
      state.reviewVersion = found.review.version;
      if (request.method() === "GET") return json(200, state);
      if (this.conflictFeedback) {
        this.conflictFeedback = false;
        found.review.version++;
        found.review.state = "shortlisted";
        return json(409, { reason: "conflict", error: "Review changed." });
      }
      assert.equal(body.expectedReviewVersion, found.review.version);
      const feedback = { action: body.action, value: body.value ?? null, version: body.expectedVersion + 1, recordedAt: ago(0) };
      if (body.action === "usefulness") {
        assert.equal(body.expectedVersion, state.usefulness?.version ?? 0);
        state.usefulness = feedback;
      } else {
        assert.equal(body.expectedVersion, 0);
        state.usedAsIdea = feedback;
      }
      this.feedback.set(found.id, state);
      return json(200, { feedback });
    }
    if (request.method() === "GET" && (match = path.match(/^contenders\/([^/]+)$/))) {
      const found = this.items.find(entry => entry.id === match![1]);
      if (!found) return json(404, { error: "This link is not in the Trends inbox.", reason: "not_found" });
      return json(200, { contender: { ...found, origins: [{ origin: found.originSummary.latest ?? "paste", createdAt: found.createdAt, actorName: found.createdBy }],
        events: found.review.state === "new" ? [] : [{ action: found.review.state, fromState: "new", toState: found.review.state, reason: null, actorName: "Alex P.", createdAt: ago(1) }] } });
    }
    if (request.method() === "POST" && path === "seen") {
      for (const id of body.ids as string[]) { const found = this.items.find(entry => entry.id === id); if (found) found.seen = true; }
      return json(200, { marked: body.ids.length });
    }
    if (request.method() === "POST" && path === "settings") return json(200, { enabled: body.enabled, version: body.expectedVersion + 1 });
    if (request.method() === "POST" && path === "contenders") return this.intake(body, json);
    if (request.method() === "POST" && (match = path.match(/^contenders\/([^/]+)\/(decision|import)$/))) {
      const found = this.items.find(entry => entry.id === match![1]);
      if (!found) return json(404, { error: "This link is not in the Trends inbox.", reason: "not_found" });
      if ((this.opts.conflictFor ?? []).includes(found.id) && !this.conflicted.has(found.id)) {
        this.conflicted.add(found.id);
        found.review.state = "dismissed"; found.review.version = 5;
        return json(409, { error: "A teammate changed this. The latest state is shown.", reason: "conflict", current: { state: "dismissed", version: 5 } });
      }
      if (body.expectedVersion !== found.review.version) return json(409, { error: "A teammate changed this. The latest state is shown.", reason: "conflict", current: { state: found.review.state, version: found.review.version } });
      const before = found.review.state;
      if (match[2] === "import") {
        found.review = { ...found.review, state: "imported", version: found.review.version + 1, sourceRecordId: `rec-${found.id.slice(-2)}`, sourceAvailable: true };
        return json(200, { recordId: found.review.sourceRecordId, reused: false, state: "imported", version: found.review.version, item: found });
      }
      const next = body.action === "shortlist" ? "shortlisted" : body.action === "dismiss" ? "dismissed" : this.previous.get(found.id) ?? "new";
      this.previous.set(found.id, before);
      found.review = { ...found.review, state: next, version: found.review.version + 1, dismissReason: body.action === "dismiss" ? body.reason : null };
      return json(200, { state: next, version: found.review.version, item: found });
    }
    return json(404, { error: "Unknown fixture route", reason: "not_found" });
  }

  private intake(body: any, json: (status: number, payload: unknown) => Promise<void>) {
    if (this.opts.failIntakeOnce && !this.intakeFailed && !/example\.com/.test(body.url)) {
      this.intakeFailed = true;
      return json(503, { error: "Trends could not finish this request. Try again later.", reason: "unavailable" });
    }
    if (/example\.com/.test(body.url)) return json(400, { error: "Trends accepts links from Instagram, TikTok, Facebook and YouTube.", reason: "invalid_link", linkReason: "unsupported_platform" });
    const canonical = String(body.url).split("?")[0].replace(/\/?$/, "/").replace("/video/7001/", "/video/7001");
    const existing = this.items.find(entry => entry.canonicalUrl === canonical || entry.canonicalUrl === body.url);
    if (existing) return json(200, { contenderId: existing.id, created: false, state: existing.review.state, version: existing.review.version, item: existing });
    const created = item(this.nextId++, { canonicalUrl: canonical, author: "newcreator", createdAt: new Date().toISOString(), createdBy: "You", topic: body.topic ?? null, language: body.language ?? null, market: body.market ?? null,
      originSummary: { count: 1, latest: body.origin } });
    this.items.unshift(created);
    return json(201, { contenderId: created.id, created: true, state: "new", version: 1, item: created });
  }
}

// ---- Page helpers ---------------------------------------------------------------------------------------------------

interface Cfg {
  locationId: string; query: Record<string, string>; access: any; list: RecommendationPage;
  items: Item[]; channelPages?: Partial<Record<RecommendationQuery["sort"], RecommendationPage>>;
  channelRecords?: object[]; monitorBoard?: object; clock?: boolean;
  env?: Record<string, string>;
  footage?: { original_filename: string; id: string; transcript: { text: string; model: string } }[];
  computers?: { canManage: boolean; ownedDeviceIds: string[]; devices: { id: string; name: string; online: boolean; capabilities: object }[] };
}
const access = (edition: Edition, over: Record<string, unknown> = {}) => ({
  access: { app: edition.app, userId: "user_1", locationId: LOCATION, locationName: edition.name, role: "ADMIN" },
  member: true, isAdmin: true, available: true, enabled: true, settingsVersion: 4, ...over,
});
const config = (edition: Edition, api: FakeApi, over: Partial<Cfg> & { accessOver?: Record<string, unknown> } = {}): Cfg => {
  const { accessOver, ...rest } = over;
  const query = rest.query ?? { view: "trends" };
  const page = api.recent(new URLSearchParams(query));
  return { locationId: LOCATION, query, access: access(edition, accessOver), list: page, items: api.items, ...rest };
};

interface Opened { page: Page; context: BrowserContext; api: FakeApi; appRequests: () => number }
async function open(browser: Browser, width: number, cfg: Cfg, api: FakeApi, search = ""): Promise<Opened> {
  // Compile the fixture before the page navigation timeout starts.
  await assets();
  const mobile = width < 500;
  const context = await browser.newContext({ viewport: { width, height: mobile ? 844 : 800 }, isMobile: mobile, hasTouch: mobile, reducedMotion: "reduce" });
  await context.route("**/*", route => api.route(route));
  const page = await context.newPage();
  if (cfg.clock) await page.clock.install({ time: new Date() });
  page.setDefaultTimeout(6000);
  page.on("pageerror", error => console.error("PAGE ERROR:", error.message));
  page.on("console", message => { if (message.type() === "error") console.error("CONSOLE ERROR:", message.text()); });
  await context.addInitScript({ content: `window.__CFG__ = ${JSON.stringify(cfg)}; window.__fixtureEnv = window.__CFG__.env || {}; window.__intervals = 0; window.__eventSources = 0; window.__serverQueries = [];
    const setIntervalOriginal = window.setInterval; window.setInterval = function () { window.__intervals++; return setIntervalOriginal.apply(window, arguments); };
    if (window.EventSource) { const Original = window.EventSource; window.EventSource = function () { window.__eventSources++; return new Original(...arguments); }; }` });
  const requests: string[] = [];
  page.on("request", request => { const path = new URL(request.url()).pathname; if (!/^\/(fixture\.(js|css)|studio\/library)$/.test(path)) requests.push(`${request.method()} ${path}`); });
  await page.goto(`${origin}/studio/library?view=trends${search}`);
  return { page, context, api, appRequests: () => requests.length };
}
async function expectNoOverflow(page: Page, label: string) {
  const size = await page.evaluate(() => ({
    layout: document.documentElement.clientWidth, document: document.scrollingElement?.scrollWidth, window: window.innerWidth,
  }));
  if (size.document !== page.viewportSize()?.width) {
    const overflow = await page.evaluate(() => [...document.querySelectorAll("body *")].filter(node => {
      const box = node.getBoundingClientRect();
      return box.right > document.documentElement.clientWidth + 1 && !node.closest(".trends-picks-row");
    }).slice(0, 15).map(node => [node.tagName, node.className, Math.round(node.getBoundingClientRect().right)]));
    assert.deepEqual(size, { layout: page.viewportSize()?.width, document: page.viewportSize()?.width, window: page.viewportSize()?.width }, `${label}: ${JSON.stringify(overflow)}`);
  }
  assert.equal(size.layout, page.viewportSize()?.width, label);
}
async function shot(page: Page, name: string) { await mkdir(EVIDENCE, { recursive: true }); await page.screenshot({ path: `${EVIDENCE}/${name}.png`, type: "png" }); }
async function eventually(check: () => void | Promise<void>, timeout = 4000) {
  const end = Date.now() + timeout;
  for (;;) { try { await check(); return; } catch (error) { if (Date.now() > end) throw error; await new Promise(resolve => setTimeout(resolve, 50)); } }
}
const activeId = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset?.contenderId ?? null);
async function expectFocus(page: Page, id: string, message: string) {
  await eventually(async () => assert.equal(await activeId(page), id, message), 3000);
}
const activeText = (page: Page) => page.evaluate(() => (document.activeElement?.textContent ?? "").trim());
const inDialog = (page: Page) => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"], [role="alertdialog"]')));
async function tabToCard(page: Page, id: string) {
  for (let step = 0; step < 60; step++) {
    await page.keyboard.press("Tab");
    if ((await activeId(page)) === id) return;
  }
  throw new Error(`Tab never reached card ${id}`);
}
/**
 * After a quiet period, no request may have been made. A request here would be background work.
 * The window opens 600 ms after the last user action so the reload that action itself starts has finished.
 */
async function expectIdle(opened: Opened, label: string) {
  await opened.page.waitForTimeout(600);
  const before = opened.appRequests();
  await opened.page.waitForTimeout(5000);
  assert.equal(opened.appRequests(), before, `unrequested network activity: ${label}`);
}
async function expectNoTimers(page: Page) {
  assert.equal(await page.evaluate(() => (window as any).__intervals), 0, "setInterval was used");
  assert.equal(await page.evaluate(() => (window as any).__eventSources), 0, "EventSource was used");
}

const EDITIONS: [Edition, number][] = [[ESTIO, 1280], [SUBSTO, 390]];

// ---- Tests ----------------------------------------------------------------------------------------------------------

test("the inbox renders populated, empty and caught-up states in both editions at 1280 and 390", { timeout: 240_000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const [edition, width] of [[ESTIO, 1280], [ESTIO, 390], [SUBSTO, 1280], [SUBSTO, 390]] as [Edition, number][]) {
      const label = `${edition.app}@${width}`;
      // Populated.
      {
        const api = new FakeApi(dataset());
        const opened = await open(browser, width, config(edition, api), api);
        const { page } = opened;
        await page.getByRole("heading", { name: "Latest", level: 2 }).waitFor();
        const tabs = page.getByRole("navigation", { name: "Library views" });
        assert.deepEqual(await tabs.getByRole("link").allTextContents(), ["Imported", "Trends", "Watched channels"], label);
        assert.equal(await tabs.getByRole("link", { name: "Trends" }).getAttribute("aria-current"), "page");
        assert.equal(await page.getByText("Videos & posts").count(), 0);
        assert.equal(await page.locator(".trends-card").count(), 4, "four New links");
        assert.equal(await page.getByRole("region", { name: "Top picks" }).count(), 0, "phase 2 supplies no picks");
        const first = page.locator(".trends-card").first();
        const text = (await first.innerText()).replace(/\s+/g, " ");
        for (const part of ["Instagram", "Reel", "@paphos.homes", "instagram.com/reel/ABC1", "Added by Maria K.", "Shared", "Paphos buyers", "English", "Cyprus", "New"]) assert.ok(text.includes(part), `${label}: card lacks "${part}": ${text}`);
        assert.equal(await first.locator(".fm-sr", { hasText: "New to you" }).count(), 1, "unseen text for screen readers");
        assert.equal(await page.locator(".trends-card[data-contender-id='" + uuid(2) + "'] .fm-sr").count(), 0, "a seen card has no unseen text");
        assert.ok((await page.locator(".trends-card").nth(2).innerText()).includes("Unknown creator"));
        assert.ok(!/#\d|rank|score|views|likes|trending/i.test(await page.locator(".trends-list").innerText()), "no rank or invented metric");
        assert.equal(await page.getByRole("radiogroup", { name: "Review state" }).getByRole("radio").count(), 5);
        assert.equal(await page.getByRole("link", { name: "Manage channels" }).getAttribute("href"), "/studio/library?view=channels");
        for (const name of ["Topic", "Language", "Market"]) await page.getByLabel(name, { exact: true }).waitFor();
        await expectNoOverflow(page, `${label} populated`);
        if (edition === ESTIO && width === 1280) await shot(page, "estio-desktop-populated");
        if (edition === SUBSTO && width === 390) await shot(page, "substo-mobile-populated");
        await expectIdle(opened, `${label} after first render`);
        await expectNoTimers(page);
        assert.equal(api.log.length, 0, "the first page is server-rendered: no API call on load");
        await opened.context.close();
      }
      // No contenders at all.
      {
        const api = new FakeApi([]);
        const opened = await open(browser, width, config(edition, api), api);
        const { page } = opened;
        await page.getByText("Paste or share a post link to start your team's inbox").waitFor();
        assert.equal(await page.locator(".trends-card").count(), 0);
        assert.equal(await page.getByLabel("Topic", { exact: true }).count(), 0, "facet selects appear only when contenders carry values");
        await expectNoOverflow(page, `${label} empty`);
        assert.equal(opened.appRequests(), 0, "nothing opens or fetches on its own");
        if (edition === ESTIO && width === 1280) await shot(page, "estio-desktop-empty");
        await page.getByRole("button", { name: "Add your first link" }).click();
        await page.getByRole("dialog", { name: "Add link" }).waitFor();
        await opened.context.close();
      }
      // Caught up: contenders exist, none are New.
      {
        const api = new FakeApi(dataset().map(entry => ({ ...entry, review: { ...entry.review, state: "dismissed" } })));
        const opened = await open(browser, width, config(edition, api), api);
        const { page } = opened;
        await page.getByText("You're caught up").waitFor();
        await expectNoOverflow(page, `${label} caught up`);
        if (edition === SUBSTO && width === 390) await shot(page, "substo-mobile-caught-up");
        await opened.context.close();
      }
    }
  } finally { await browser.close(); }
});

test("filters update the address and the list, search waits for typing to stop, filtered-empty clears, Load more pages", { timeout: 120_000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const [edition, width] of EDITIONS) {
      const api = new FakeApi(dataset(), { pageSize: 2 });
      const opened = await open(browser, width, config(edition, api), api);
      const { page } = opened;
      await page.locator(".trends-card").first().waitFor();
      assert.equal(await page.locator(".trends-card").count(), 2, "page size 2");
      // Load more.
      await page.getByRole("button", { name: "Load more" }).click();
      await eventually(async () => assert.equal(await page.locator(".trends-card").count(), 4));
      assert.equal(api.calls("GET", /^recommendations$/).at(-1)?.query.get("cursor"), "o:2");
      assert.equal(await page.getByRole("button", { name: "Load more" }).count(), 0);
      // Platform filter.
      await page.getByLabel("Platform", { exact: true }).selectOption("tiktok");
      await eventually(async () => assert.equal(await page.locator(".trends-card").count(), 1));
      assert.ok(page.url().includes("platform=tiktok") && page.url().includes("view=trends"), page.url());
      assert.equal(api.calls("GET", /^recommendations$/).at(-1)?.query.get("platform"), "tiktok");
      // Filtered-empty: shortlisted TikTok links do not exist.
      await page.getByRole("radio", { name: "Shortlisted" }).click();
      await page.getByText("No links match these filters").waitFor();
      await expectNoOverflow(page, "filtered empty");
      await page.getByRole("button", { name: "Clear filters" }).first().click();
      await eventually(async () => assert.equal(await page.locator(".trends-card").count(), 2));
      assert.ok(!page.url().includes("platform=") && !page.url().includes("state="), page.url());
      assert.equal(await page.getByLabel("Platform", { exact: true }).inputValue(), "");
      // Creator search: one request after typing stops.
      const before = api.calls("GET", /^recommendations$/).length;
      await page.getByRole("searchbox", { name: "Creator" }).pressSequentially("paphos");
      await page.waitForTimeout(1200);
      const searches = api.calls("GET", /^recommendations$/).slice(before);
      assert.equal(searches.length, 1, "typing sends one request");
      assert.equal(searches[0].query.get("q"), "paphos");
      assert.equal(await page.locator(".trends-card").count(), 1);
      assert.ok(page.url().includes("q=paphos"));
      // Keyboard on the state control: arrow keys move and select.
      await page.getByRole("radio", { name: "New" }).focus();
      await page.keyboard.press("ArrowRight");
      await eventually(async () => assert.equal(await page.getByRole("radio", { name: "Shortlisted" }).getAttribute("aria-checked"), "true"));
      await expectNoTimers(page);
      api.assertTenantHeader();
      await opened.context.close();
    }
  } finally { await browser.close(); }
});

async function reviewFlow(browser: Browser, edition: Edition, width: number) {
  const label = `${edition.app}@${width}`;
  const api = new FakeApi(dataset(), { conflictFor: [uuid(5)] });
  const opened = await open(browser, width, config(edition, api), api);
  const { page } = opened;
  const dialog = page.getByRole("dialog");
  await page.locator(".trends-card").first().waitFor();

  // Tab to the first card, Enter opens the dialog with a sensible first focus.
  await tabToCard(page, uuid(1));
  await page.keyboard.press("Enter");
  await dialog.waitFor();
  assert.equal(await activeText(page), "Shortlist", `${label}: initial focus is the first action`);
  await eventually(() => { assert.equal(api.calls("POST", /^seen$/).length, 1); assert.equal(api.calls("GET", /^contenders\/[^/]+$/).length, 1); });
  assert.deepEqual(api.calls("POST", /^seen$/)[0].body, { ids: [uuid(1)] });
  const original = dialog.getByRole("link", { name: /Open original post/ });
  assert.equal(await original.getAttribute("target"), "_blank");
  assert.match((await original.getAttribute("rel")) ?? "", /noopener/);
  assert.match((await original.getAttribute("rel")) ?? "", /noreferrer/);
  assert.equal(await original.getAttribute("href"), "https://www.instagram.com/reel/ABC1/");
  await dialog.getByText("No observations yet. This link was added by hand.").waitFor();
  await dialog.getByRole("heading", { name: "Origins" }).waitFor();
  const dialogText = (await dialog.innerText()).replace(/\s+/g, " ");
  for (const part of ["Instagram · Reel", "@paphos.homes", "Paphos buyers", "English", "Cyprus", "Shared", "Import link", "Nothing is transcribed or summarized"]) assert.ok(dialogText.includes(part), `${label}: dialog lacks "${part}"`);
  assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, "dialog does not overflow");
  await expectNoOverflow(page, `${label} dialog open`);
  if (edition === ESTIO) await shot(page, "estio-desktop-card-dialog"); else await shot(page, "substo-mobile-card-dialog");
  // Tab and Shift+Tab stay inside.
  for (let step = 0; step < 14; step++) { await page.keyboard.press("Tab"); assert.equal(await inDialog(page), true, `${label}: Tab escaped at step ${step}`); }
  for (let step = 0; step < 14; step++) { await page.keyboard.press("Shift+Tab"); assert.equal(await inDialog(page), true, `${label}: Shift+Tab escaped at step ${step}`); }
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await expectFocus(page, uuid(1), `${label}: focus returns to the card`);
  // Reopening does not POST seen again.
  await page.keyboard.press("Enter");
  await dialog.waitFor();
  await page.waitForTimeout(300);
  assert.equal(api.calls("POST", /^seen$/).length, 1, "seen is sent once");
  // Shortlist by keyboard.
  await page.getByRole("button", { name: "Shortlist" }).focus();
  await page.keyboard.press("Enter");
  await eventually(() => assert.equal(api.calls("POST", /decision$/).length, 1));
  assert.deepEqual(api.calls("POST", /decision$/)[0].body, { action: "shortlist", expectedVersion: 1, reason: null });
  await dialog.getByText("Shortlisted", { exact: false }).first().waitFor();
  await eventually(async () => assert.equal(await inDialog(page), true));
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await expectFocus(page, uuid(1), "focus is on the expected card");
  const firstCard = page.locator(`.trends-card[data-contender-id="${uuid(1)}"]`);
  assert.ok((await firstCard.innerText()).includes("Shortlisted"), "the card shows the new state in place");
  assert.equal(await page.locator(".trends-card").count(), 4, "the list keeps its order and size during the visit");
  assert.equal(await page.locator(".trends-card").first().getAttribute("data-contender-id"), uuid(1));
  await page.getByRole("button", { name: "Show new picks" }).waitFor();

  // Dismiss with a reason, inline Undo.
  await page.keyboard.press("Tab");
  await expectFocus(page, uuid(2), "focus is on the expected card");
  await page.keyboard.press("Enter");
  await dialog.waitFor();
  await dialog.getByLabel("Reason for dismissing (optional)").focus();
  await dialog.getByLabel("Reason for dismissing (optional)").selectOption("off_topic");
  await page.keyboard.press("Tab");
  assert.equal(await activeText(page), "Dismiss");
  await page.keyboard.press("Enter");
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(api.calls("POST", /decision$/)[1].body, { action: "dismiss", expectedVersion: 1, reason: "off_topic" });
  await page.getByText("Dismissed.", { exact: true }).waitFor();
  await expectFocus(page, uuid(2), `${label}: focus returns to the dismissed card`);
  await expectNoOverflow(page, `${label} after dismiss`);
  await page.getByRole("button", { name: "Undo" }).focus();
  await page.keyboard.press("Enter");
  await page.getByText("Dismissal undone.").waitFor();
  assert.deepEqual(api.calls("POST", /decision$/)[2].body, { action: "restore", expectedVersion: 2, reason: null });
  await eventually(async () => assert.equal(await activeId(page), uuid(2)));
  assert.ok((await page.locator(`.trends-card[data-contender-id="${uuid(2)}"]`).innerText()).includes("New"));
  // Show new picks: the shortlisted card leaves the New list.
  await page.getByRole("button", { name: "Show new picks" }).click();
  await eventually(async () => assert.equal(await page.locator(".trends-card").count(), 3));
  assert.equal(await page.getByRole("button", { name: "Show new picks" }).count(), 1);

  // Import by keyboard, then Open source.
  await page.locator(`.trends-card[data-contender-id="${uuid(3)}"]`).focus();
  await page.keyboard.press("Enter");
  await dialog.waitFor();
  for (let step = 0; step < 3; step++) await page.keyboard.press("Tab");
  assert.equal(await activeText(page), "Import link");
  await page.keyboard.press("Enter");
  await eventually(() => assert.equal(api.calls("POST", /import$/).length, 1));
  assert.deepEqual(api.calls("POST", /import$/)[0].body, { expectedVersion: 1 });
  const source = dialog.getByRole("link", { name: "Open source" });
  await source.waitFor();
  assert.equal(await source.getAttribute("href"), `/studio/library/rec-${uuid(3).slice(-2)}`);
  await eventually(async () => assert.equal(await activeText(page), "Open source"));
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await expectFocus(page, uuid(3), "focus is on the expected card");
  assert.ok((await page.locator(`.trends-card[data-contender-id="${uuid(3)}"]`).innerText()).includes("Imported"));

  // A teammate changed the link first (409): the latest state is applied, and the next action uses it.
  await page.locator(`.trends-card[data-contender-id="${uuid(5)}"]`).focus();
  await page.keyboard.press("Enter");
  await dialog.waitFor();
  await page.getByRole("button", { name: "Shortlist" }).focus();
  await page.keyboard.press("Enter");
  await dialog.getByText("A teammate changed this. The latest state is shown.").waitFor();
  await eventually(async () => assert.ok((await dialog.innerText()).includes("Dismissed")));
  assert.equal(api.calls("GET", /^contenders\/[^/]+$/).filter(call => call.path.endsWith(uuid(5))).length >= 2, true, "the card reloads after a conflict");
  await page.getByRole("button", { name: "Shortlist" }).focus();
  await page.keyboard.press("Enter");
  await eventually(() => assert.equal(api.calls("POST", /decision$/).at(-1)?.body.expectedVersion, 5));
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await expectFocus(page, uuid(5), "focus is on the expected card");

  // Nothing runs in the background after the dialogs close.
  await expectIdle(opened, `${label} after closing dialogs`);
  await expectNoTimers(page);
  assert.equal(await page.evaluate(() => (window as any).__refreshes ?? 0), 0, "a review never refreshes the page");
  api.assertTenantHeader();
  await opened.context.close();
}

test("keyboard review: open, containment, shortlist, dismiss, undo, import, conflict and focus return (desktop, estio)", { timeout: 120_000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try { await reviewFlow(browser, ESTIO, 1280); } finally { await browser.close(); }
});
test("keyboard review: open, containment, shortlist, dismiss, undo, import, conflict and focus return (phone, substo)", { timeout: 120_000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try { await reviewFlow(browser, SUBSTO, 390); } finally { await browser.close(); }
});

async function intakeFlow(browser: Browser, edition: Edition, width: number) {
  const label = `${edition.app}@${width}`;
  const api = new FakeApi(dataset(), { failIntakeOnce: true });
  const shared = "Look at this https://www.instagram.com/reel/ABC123/?utm_source=ig_web_copy_link&igsh=xyz great";
  const opened = await open(browser, width, config(edition, api, { query: { view: "trends", share_text: shared } }), api, `&share_text=${encodeURIComponent(shared)}`);
  const { page } = opened;
  const dialog = page.getByRole("dialog", { name: "Add link" });
  await dialog.waitFor();
  const field = dialog.getByLabel("Post or profile link");
  assert.equal(await field.inputValue(), "https://www.instagram.com/reel/ABC123/", "tracking parameters are removed from the share");
  assert.equal(await activeText(page), "", "focus is in the field");
  assert.equal(await field.evaluate(node => node === document.activeElement), true);
  const text = (await dialog.innerText()).replace(/\s+/g, " ");
  assert.ok(text.includes(`Add to ${edition.name} Trends`), `${label}: destination button`);
  assert.ok(text.includes(`the ${edition.word} ${edition.name}`), `${label}: destination names the ${edition.word}`);
  assert.equal(api.log.length, 0, "a share saves nothing until confirmed");
  await expectNoOverflow(page, `${label} intake dialog`);
  if (edition === ESTIO) await shot(page, "estio-desktop-share-intake");
  // Confirm the shared link unchanged: origin "share".
  await dialog.getByRole("button", { name: `Add to ${edition.name} Trends` }).click();
  // First submit fails once (503) so the dialog keeps the details and the retry reuses the key.
  await dialog.getByText("Trends could not finish this request. Try again later.").waitFor();
  assert.equal(await dialog.isVisible(), true, "errors stay in the dialog");
  await dialog.getByRole("button", { name: `Add to ${edition.name} Trends` }).click();
  await dialog.waitFor({ state: "hidden" });
  const posts = api.calls("POST", /^contenders$/);
  assert.equal(posts.length, 2);
  assert.equal(posts[0].body.idempotencyKey, posts[1].body.idempotencyKey, "a retry of the same link reuses the key");
  assert.match(posts[0].body.idempotencyKey, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(posts[1].body.origin, "share");
  assert.equal(posts[1].body.url, "https://www.instagram.com/reel/ABC123/");
  assert.equal(posts[1].body.destinationLocationId, LOCATION);
  const top = page.locator(".trends-card").first();
  assert.ok((await top.innerText()).includes("instagram.com/reel/ABC123"), `${label}: the new card is first`);
  await page.getByText("Added to the inbox.").waitFor();
  assert.ok(!page.url().includes("share_text"), "the share parameters leave the address once handled");

  // A second dialog: invalid link error stays in the dialog, new key per open.
  await page.getByRole("button", { name: "Add link" }).click();
  await dialog.waitFor();
  assert.equal(await field.inputValue(), "");
  await field.fill("https://example.com/not-supported");
  await field.press("Enter");
  const alert = dialog.getByRole("alert");
  await alert.waitFor();
  assert.equal((await alert.innerText()).trim(), "Trends accepts links from Instagram, TikTok, Facebook and YouTube.");
  assert.equal(await dialog.isVisible(), true);
  await field.fill("https://www.instagram.com/reel/NEW456/");
  await dialog.getByLabel("Topic (optional)").fill("Rentals");
  await dialog.getByLabel("Language (optional)").selectOption("el");
  await dialog.getByLabel("Market (optional)").fill("Limassol");
  await dialog.getByRole("button", { name: `Add to ${edition.name} Trends` }).click();
  await dialog.waitFor({ state: "hidden" });
  const after = api.calls("POST", /^contenders$/);
  assert.equal(after.length, 4);
  assert.notEqual(after[2].body.idempotencyKey, posts[0].body.idempotencyKey, "a new dialog open gets a new key");
  assert.notEqual(after[3].body.idempotencyKey, after[2].body.idempotencyKey, "changed details get a new key");
  assert.deepEqual([after[3].body.topic, after[3].body.language, after[3].body.market, after[3].body.origin], ["Rentals", "el", "Limassol", "paste"]);
  assert.ok((await page.locator(".trends-card").first().innerText()).includes("NEW456"));
  assert.ok((await page.locator(".trends-card").first().innerText()).includes("Rentals"), "chips appear");

  // A link already in the inbox: say so and focus its card.
  await page.getByRole("button", { name: "Add link" }).click();
  await dialog.waitFor();
  await field.fill("https://www.tiktok.com/@villatours/video/7001");
  await field.press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await page.getByText("Already in the inbox (New).").waitFor();
  await eventually(async () => assert.equal(await activeId(page), uuid(2)));
  await expectNoOverflow(page, `${label} after intake`);
  await expectNoTimers(page);
  api.assertTenantHeader();
  await opened.context.close();

  // A share without a usable link opens the dialog with a plain message and nothing saved.
  const none = new FakeApi(dataset());
  const bare = await open(browser, width, config(edition, none, { query: { view: "trends", share_text: "just words" } }), none, "&share_text=just%20words");
  const bareDialog = bare.page.getByRole("dialog", { name: "Add link" });
  await bareDialog.getByText("No link was found in what you shared. Paste the link to one post or profile.").waitFor();
  assert.equal(none.log.length, 0);
  await bare.context.close();
}

test("link intake with share prefill, destination, in-dialog errors, retry key and existing link (desktop, estio)", { timeout: 120_000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try { await intakeFlow(browser, ESTIO, 1280); } finally { await browser.close(); }
});
test("link intake with share prefill, destination, in-dialog errors, retry key and existing link (phone, substo)", { timeout: 120_000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try { await intakeFlow(browser, SUBSTO, 390); } finally { await browser.close(); }
});

test("disabled, member, unavailable and denied states are decided by the server and use the edition's words", { timeout: 120_000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const [edition, width] of EDITIONS) {
      const label = `${edition.app}@${width}`;
      // Admin: opt-in card.
      {
        const api = new FakeApi(dataset());
        const opened = await open(browser, width, config(edition, api, { accessOver: { enabled: false, settingsVersion: 3 } }), api);
        const { page } = opened;
        await page.getByRole("heading", { name: "Turn on Trends inbox" }).waitFor();
        const text = (await page.locator("main").innerText()).replace(/\s+/g, " ");
        assert.ok(/only keeps links your team adds/.test(text) && /Nothing is monitored, fetched or processed/.test(text), text);
        assert.ok(text.includes(`this ${edition.word}`));
        assert.equal(await page.locator(".trends-card").count(), 0);
        assert.equal(await page.getByRole("link", { name: "Trends" }).count(), 1, "the Trends tab shows when the kill switch allows it");
        await expectNoOverflow(page, `${label} opt-in`);
        if (edition === SUBSTO) await shot(page, "substo-mobile-trends-off-admin");
        await page.getByRole("button", { name: "Turn on Trends inbox" }).click();
        await eventually(async () => assert.equal(await page.evaluate(() => (window as any).__refreshes), 1));
        assert.deepEqual(api.calls("POST", /^settings$/)[0].body, { enabled: true, expectedVersion: 3 });
        api.assertTenantHeader();
        await opened.context.close();
      }
      // Member: ask an admin.
      {
        const api = new FakeApi(dataset());
        const opened = await open(browser, width, config(edition, api, { accessOver: { enabled: false, isAdmin: false, access: { ...access(edition).access, role: "USER" } } }), api);
        await opened.page.getByText("Ask an admin to turn on Trends.").waitFor();
        assert.equal(await opened.page.getByRole("button", { name: /Turn on/ }).count(), 0);
        assert.equal(opened.appRequests(), 0);
        await opened.context.close();
      }
      // Kill switch denies.
      {
        const api = new FakeApi(dataset());
        const opened = await open(browser, width, config(edition, api, { accessOver: { available: false, enabled: false } }), api);
        await opened.page.getByRole("heading", { name: `Trends is not available for this ${edition.word}` }).waitFor();
        assert.equal(await opened.page.getByRole("link", { name: "Back to Imported" }).getAttribute("href"), "/studio/library?view=sources");
        assert.equal(await opened.page.getByRole("navigation", { name: "Library views" }).getByRole("link", { name: "Trends" }).count(), 0, "no Trends tab");
        assert.equal(opened.appRequests(), 0);
        await expectNoOverflow(opened.page, `${label} unavailable`);
        await opened.context.close();
      }
      // Not a member (a platform admin without a membership).
      {
        const api = new FakeApi(dataset());
        const opened = await open(browser, width, config(edition, api, { accessOver: { member: false, isAdmin: false, enabled: false } }), api);
        await opened.page.getByRole("heading", { name: `You are not a member of this ${edition.word}` }).waitFor();
        assert.equal(await opened.page.locator(".trends-card").count(), 0);
        await expectNoOverflow(opened.page, `${label} denied`);
        await opened.context.close();
      }
      // On, admin: Turn off Trends is unobtrusive and keeps data.
      {
        const api = new FakeApi(dataset());
        const opened = await open(browser, width, config(edition, api), api);
        const { page } = opened;
        const trigger = page.getByRole("button", { name: "Turn off Trends" });
        await trigger.click();
        const alertDialog = page.getByRole("alertdialog");
        await alertDialog.waitFor();
        assert.ok((await alertDialog.innerText()).includes("are kept"), "says the data is kept");
        assert.equal(await activeText(page), "Cancel");
        await page.keyboard.press("Escape");
        await alertDialog.waitFor({ state: "hidden" });
        assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Turn off Trends", "focus returns to the control");
        await trigger.click();
        await alertDialog.getByRole("button", { name: "Turn off Trends" }).click();
        await eventually(async () => assert.equal(await page.evaluate(() => (window as any).__refreshes), 1));
        assert.deepEqual(api.calls("POST", /^settings$/)[0].body, { enabled: false, expectedVersion: 4 });
        api.assertTenantHeader();
        await opened.context.close();
      }
      // On, member: no turn-off control.
      {
        const api = new FakeApi(dataset());
        const opened = await open(browser, width, config(edition, api, { accessOver: { isAdmin: false } }), api);
        await opened.page.locator(".trends-card").first().waitFor();
        assert.equal(await opened.page.getByRole("button", { name: "Turn off Trends" }).count(), 0);
        await opened.context.close();
      }
    }
  } finally { await browser.close(); }
});

test("Top picks scroll with buttons, arrow keys and touch scrolling, and render only when picks are supplied", { timeout: 90_000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const width of [1280, 390]) {
      const picks = [1, 2, 3, 4, 5, 6].map(n => item(n, { author: `pick${n}`, canonicalUrl: `https://www.instagram.com/reel/PICK${n}/`, seen: true }));
      const api = new FakeApi(dataset());
      const list = ready(api, picks.map(item => entry(item, comparison())), []);
      const opened = await open(browser, width, config(ESTIO, api, { list }), api);
      const { page } = opened;
      const region = page.getByRole("region", { name: "Top picks" });
      await region.waitFor();
      const row = region.locator(".trends-picks-row");
      assert.equal(await row.evaluate(node => getComputedStyle(node).overflowX), "auto", "touch scrolling");
      assert.equal(await row.locator("button[data-contender-id]").count(), 6);
      const overflowing = await row.evaluate(node => node.scrollWidth > node.clientWidth);
      assert.equal(overflowing, true, `${width}: the row scrolls sideways`);
      await expectNoOverflow(page, `picks @${width}`);
      const previous = region.getByRole("button", { name: "Previous picks" }), next = region.getByRole("button", { name: "Next picks" });
      assert.equal(await previous.isDisabled(), true, `${width}: ${JSON.stringify(await row.evaluate(node => ({ left: node.scrollLeft, w: node.scrollWidth, c: node.clientWidth })))}`);
      assert.equal(await next.isDisabled(), false);
      await next.click();
      await eventually(async () => assert.ok(await row.evaluate(node => node.scrollLeft) > 0, "Next moved the row"));
      await eventually(async () => assert.equal(await previous.isDisabled(), false));
      await previous.click();
      await eventually(async () => assert.equal(await row.evaluate(node => node.scrollLeft), 0));
      // Arrow keys move between cards; Home and End jump.
      await row.locator("button[data-contender-id]").first().focus();
      await page.keyboard.press("ArrowRight");
      await expectFocus(page, uuid(2), "focus is on the expected card");
      await page.keyboard.press("ArrowLeft");
      await expectFocus(page, uuid(1), "focus is on the expected card");
      await page.keyboard.press("End");
      await expectFocus(page, uuid(6), "focus is on the expected card");
      await eventually(async () => assert.equal(await next.isDisabled(), true));
      await page.keyboard.press("Home");
      await expectFocus(page, uuid(1), "focus is on the expected card");
      // A pick opens the same dialog and focus returns to it.
      await page.keyboard.press("Enter");
      await page.getByRole("dialog").waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await expectFocus(page, uuid(1), "focus is on the expected card");
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Dismiss", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      await row.locator(`button[data-contender-id="${uuid(1)}"]`).waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await page.getByText("Dismissal undone.").waitFor();
      assert.equal(await row.locator(`button[data-contender-id="${uuid(1)}"]`).count(), 0);
      await expectNoTimers(page);
      await opened.context.close();
    }
  } finally { await browser.close(); }
});


test("monitor origins identify automated intake without implying manual submissions", { timeout: 90_000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const itemId = uuid(1);
    const api = new FakeApi([item(1, {
      platform: "youtube",
      canonicalUrl: "https://www.youtube.com/watch?v=fixture0001",
      provenance: "scheduled_monitor",
      originSummary: { count: 1, latest: "monitor", hasMonitor: true },
    })]);
    const { page, context } = await open(browser, 390, config(SUBSTO, api), api);
    try {
      const card = page.locator(".trends-card[data-contender-id='" + itemId + "']");
      await card.getByText(/Found by monitoring/).waitFor();
      assert.doesNotMatch(await card.innerText(), /Pasted|Shared|Added by Maria/);
      await tabToCard(page, itemId);
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("region", { name: "Where this link came from" }).getByText(/Found by monitoring/).waitFor();
      assert.doesNotMatch(await dialog.innerText(), /added by hand|Pasted|Shared/);
      await page.keyboard.press("Escape");
      await expectFocus(page, itemId, "focus returns to the monitored card");
      assert.deepEqual(api.calls("POST", /.*/).map(call => call.path), ["seen"]);
    } finally { await context.close(); }
  } finally { await browser.close(); }
});

function comparison(over: Partial<RecommendationExplanation> = {}): RecommendationExplanation {
  return {
    kind: "proven", reason: "breakout", confidence: "strong",
    group: { id: "instagram-likes", platform: "instagram", format: "reel", scope: "rival_public", metric: "likes", definition: "instagram.like_count.v1", sponsored: false },
    matchedTopic: "Paphos buyers", lift: 4, paceMultiple: null, paceTrend: "unknown", historicalBreakout: null,
    peerCount: 18, ageSeconds: 21600, publishedAt: ago(6.5), observedAt: ago(0.5), freshUntil: ago(-1), evidenceExpiresAt: ago(-2), ...over,
  };
}

function patternFixture(over: Partial<RecommendationPattern> = {}): RecommendationPattern {
  const windows = [4, 3, 2, 1, 0].map(offset => ({
    startExclusive: ago(72 * (offset + 1)), endInclusive: ago(72 * offset), activeCreators: 5, panelCreatorsUsingPattern: offset === 0 ? 3 : 1,
  }));
  return {
    id: "a".repeat(64), version: "trends-pattern-v1", topic: "Home tours", platform: "instagram", scope: "rival_public", audience: null,
    format: "reel", market: "Cyprus", kind: "trend", reason: "share_increased", window: windows[4],
    coverage: { windows, stablePanelCreators: 4, currentPanelCoverage: 0.8 }, creatorCount: 3,
    posts: [1, 7, 8, 9].map((id, index) => ({ contenderId: uuid(id), publishedAt: ago(8 + index), countsTowardCreatorTotal: index < 3 })),
    currentPanelShare: 0.75, baselinePanelShare: 0.25, shareMultiple: 3, evidenceExpiresAt: ago(-1),
    creatorIdentity: "provider_accounts", duplicateDetection: "stable_post_ids_and_likely_text_copies", ...over,
  };
}

function ready(api: FakeApi, topPicks: RecommendationPage["topPicks"], items: RecommendationPage["items"], over: Partial<RecommendationPage> = {}): RecommendationPage {
  return {
    ...api.recent(new URLSearchParams()), rankingStatus: "ready", effectiveSort: "recommended",
    items, topPicks, patterns: [], nextCursor: null, ...over,
  };
}

const cardIds = (page: Page) => page.locator("button[data-contender-id]").evaluateAll(cards => cards.map(card => card.getAttribute("data-contender-id")));
const results = (page: Page) => page.getByRole("radiogroup", { name: "Results view" });
const serverQueries = (page: Page) => page.evaluate(() => (window as unknown as { __serverQueries: { locationId: string; query: RecommendationQuery }[] }).__serverQueries);

test("Phase 4 renders comparisons and independent pattern links through Library in both editions", { timeout: 90_000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const [edition, width] of EDITIONS) {
      const fixture = [...dataset(), item(7), item(8), item(9)];
      const api = new FakeApi(fixture);
      const breakout = comparison({
        reason: "historical_breakout", paceMultiple: 0.7, paceTrend: "slowing",
        historicalBreakout: { lift: 7, ageSeconds: 21600, peerCount: 21, observedAt: ago(10) },
      });
      const top = [entry(fixture[0], breakout), ...fixture.slice(-3).map(post => entry(post, comparison({
        kind: "exploration", reason: "rising", confidence: "provisional", paceMultiple: 2.4, peerCount: 9,
      })))];
      const patterns = [
        patternFixture(),
        patternFixture({ id: "b".repeat(64), topic: "Walkthroughs", market: null, kind: "new_pattern", reason: "sparse_baseline", shareMultiple: null }),
      ];
      const first = ready(api, top, [entry(fixture[2])], { patterns });
      api.recommendations = query => ({ status: 200, page: query.get("sort") === "rising"
        ? ready(api, top, [], { requestedSort: "rising", effectiveSort: "rising", patterns })
        : api.recent(query, "ready") });
      const { page, context } = await open(browser, width, config(edition, api, { list: first }), api);
      try {
        const picks = page.getByRole("region", { name: "Top picks" });
        await picks.waitFor();
        assert.equal((await serverQueries(page))[0].query.sort, "recommended");
        assert.equal(api.log.length, 0);
        const firstCard = picks.locator("button[data-contender-id]").first();
        const text = (await firstCard.innerText()).replace(/\s+/g, " ");
        for (const part of ["Earlier breakout · Proven", "Instagram likes", "instagram.like_count.v1", "4× usual at the same age", "6 h old",
          "Current pace 0.7× usual · Slowing", "Last check", "18 comparable posts", "Strong confidence", "7× usual", "21 comparable posts"]) assert.ok(text.includes(part), part);
        assert.match(await picks.innerText(), /Rising · Exploration/);
        assert.deepEqual(await cardIds(page), [uuid(1), uuid(7), uuid(8), uuid(9), uuid(3)]);
        const group = page.getByRole("region", { name: "Patterns" });
        await expectNoOverflow(page, `Phase 4 ${edition.app} ${width}px`);
        const growth = group.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Home tours" }) });
        assert.match(await growth.innerText(), /Growing pattern · Instagram · Reel · Cyprus/);
        assert.match(await growth.innerText(), /3 independent creators in 72 hours/);
        assert.match(await growth.innerText(), /4 accounts active in all five windows · 80%/);
        const support = growth.getByRole("list", { name: "Independent supporting posts" });
        assert.equal(await support.getByRole("link").count(), 3);
        await growth.getByText("Prior-window coverage").click();
        assert.equal(await growth.locator("details li").count(), 4);
        const newPattern = group.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Walkthroughs" }) });
        assert.match(await newPattern.innerText(), /New pattern/);
        assert.doesNotMatch(await newPattern.innerText(), /Cyprus|× usual share/);
        await expectNoOverflow(page, `Phase 4 ${edition.app} ${width}px`);
        await shot(page, `phase4-${edition.app}-${width}`);

        const post = support.getByRole("link", { name: /Supporting post 2/ });
        assert.equal(new URL(await post.getAttribute("href") ?? "", origin).searchParams.get("post"), uuid(7));
        await post.focus();
        const scroll = await page.evaluate(() => scrollY);
        await page.keyboard.press("Enter");
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("link", { name: /Open original post/ }).waitFor();
        assert.equal(await dialog.getByRole("link", { name: /Open original post/ }).getAttribute("href"), fixture[6].canonicalUrl);
        for (const key of ["Tab", "Shift+Tab"]) {
          for (let i = 0; i < 10; i++) { await page.keyboard.press(key); assert.equal(await inDialog(page), true); }
        }
        await page.keyboard.press("Escape");
        await eventually(async () => assert.equal(await post.evaluate(node => node === document.activeElement), true));
        assert.equal(await page.evaluate(() => scrollY), scroll);
        await results(page).getByRole("radio", { name: "Rising" }).click();
        await page.getByRole("heading", { name: "Rising", exact: true }).waitFor();
        await page.getByText(/No more matches beyond Top picks/).waitFor();
        await results(page).getByRole("radio", { name: "All results" }).click();
        await page.getByRole("heading", { name: "All results", exact: true }).waitFor();
        await eventually(async () => assert.equal(await picks.count(), 0));
        const latest = api.calls("GET", /^recommendations$/).at(-1)?.query;
        assert.equal(latest?.get("sort"), "latest");
        assert.equal(latest?.get("includeFeatured"), "1");
        await results(page).getByRole("radio", { name: "Latest" }).click();
        await page.getByRole("heading", { name: "Latest", exact: true }).waitFor();
        assert.equal(api.calls("GET", /^recommendations$/).at(-1)?.query.has("includeFeatured"), false);
        api.assertTenantHeader();
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
});

test("Phase 4 keeps filters and visit cursors, replaces resets, and reloads a cursor conflict", { timeout: 90_000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  const fixtures = dataset();
  const api = new FakeApi(fixtures);
  let mode: "append" | "revoked" | "conflict" | "collecting" | "denied" = "append";
  const first = () => ready(api, [entry(fixtures[0], comparison())], [entry(fixtures[1], comparison())], {
    patterns: [patternFixture()], nextCursor: "visit-page-2",
  });
  api.recommendations = query => {
    if (mode === "revoked") return { status: 200, page: { ...api.recent(query, "unavailable"), items: [entry(fixtures[2])], reset: true, nextCursor: "fallback-cursor" } };
    if (mode === "conflict") {
      if (query.has("cursor")) return { status: 409, error: "Results changed." };
      return { status: 200, page: { ...api.recent(query, "collecting"), items: [entry(fixtures[3])], nextCursor: null } };
    }
    if (mode === "collecting") return { status: 200, page: api.recent(query, "collecting") };
    if (mode === "denied") return { status: 403, error: "You are not a member of this Location." };
    if (query.has("cursor")) return { status: 200, page: ready(api, [entry(fixtures[0], comparison())], [entry(fixtures[4], comparison())], { nextCursor: "visit-page-3" }) };
    return { status: 200, page: first() };
  };
  const { page, context } = await open(browser, 390, config(SUBSTO, api, { list: first() }), api);
  try {
    for (const [name, value] of [["Platform", "instagram"], ["Language", "en"], ["Market", "Cyprus"], ["Published within", "24h"]]) {
      await page.getByLabel(name, { exact: true }).selectOption(value);
    }
    await page.getByLabel("Creator", { exact: true }).fill("paphos");
    await page.getByLabel("Topic", { exact: true }).fill("home tour alias");
    await page.getByLabel("Topic", { exact: true }).press("Enter");
    await eventually(() => {
      const last = api.calls("GET", /^recommendations$/).at(-1)?.query;
      for (const [key, val] of Object.entries({ platform: "instagram", language: "en", market: "Cyprus", since: "24h", q: "paphos", topic: "home tour alias", sort: "recommended" })) assert.equal(last?.get(key), val);
    });
    const firstQuery = api.calls("GET", /^recommendations$/).at(-1)?.query;
    await page.getByRole("button", { name: "Load more" }).click();
    await eventually(async () => assert.deepEqual(await cardIds(page), [uuid(1), uuid(2), uuid(5)]));
    const next = new URLSearchParams(api.calls("GET", /^recommendations$/).at(-1)?.query);
    assert.equal(next.get("cursor"), "visit-page-2");
    next.delete("cursor");
    assert.equal(next.toString(), firstQuery?.toString());
    assert.equal(await page.getByRole("region", { name: "Patterns" }).count(), 0);
    assert.doesNotMatch(await page.locator(`[data-contender-id="${uuid(2)}"]`).innerText(), /4× usual/);

    mode = "revoked";
    await page.getByRole("button", { name: "Load more" }).click();
    await page.getByText("Current comparison evidence is unavailable. Showing Latest.").waitFor();
    assert.deepEqual(await cardIds(page), [uuid(3)]);
    assert.equal(await page.locator(".trends-evidence").count(), 0);
    assert.equal(api.calls("GET", /^recommendations$/).at(-1)?.query.get("cursor"), "visit-page-3");
    mode = "conflict";
    await page.getByRole("button", { name: "Load more" }).click();
    await page.getByText("Results changed. Trends loaded the current order.").waitFor();
    assert.equal(api.calls("GET", /^recommendations$/).at(-2)?.query.get("cursor"), "fallback-cursor");
    assert.equal(api.calls("GET", /^recommendations$/).at(-1)?.query.has("cursor"), false);
    await page.getByText("There is too little matching history for recommendations. Showing Latest.").waitFor();
    assert.deepEqual(await cardIds(page), [uuid(4)]);

    mode = "collecting";
    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await results(page).getByRole("radio", { name: "Latest" }).click();
    for (const [name, id] of [["Shortlisted", 4], ["Dismissed", 6]] as const) {
      await page.getByRole("radio", { name, exact: true }).click();
      await eventually(async () => assert.deepEqual(await cardIds(page), [uuid(id)]));
    }
    await expectNoOverflow(page, "Phase 4 mobile with filters and fallback");
    mode = "denied";
    await page.getByRole("button", { name: "Show new picks" }).click();
    await page.getByRole("alert").getByText("You are not a member of this brand.").waitFor();
    assert.deepEqual(await cardIds(page), []);
    api.assertTenantHeader();
  } finally { await context.close(); await browser.close(); }
});

test("Phase 4 expires comparison and pattern evidence locally without requesting more data", { timeout: 45_000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  const api = new FakeApi(dataset());
  const expiring = comparison({ freshUntil: new Date(Date.now() + 8_000).toISOString(), evidenceExpiresAt: ago(-1) });
  const pattern = patternFixture({ evidenceExpiresAt: new Date(Date.now() + 12_000).toISOString() });
  const list = ready(api, [entry(api.items[0], expiring)], [entry(api.items[1], expiring)], { patterns: [pattern] });
  const { page, context } = await open(browser, 390, config(SUBSTO, api, { list, clock: true }), api);
  try {
    await page.getByRole("region", { name: "Top picks" }).waitFor();
    await page.locator(`[data-contender-id="${uuid(2)}"]`).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("region", { name: "Recommendation evidence" }).waitFor();
    await eventually(() => assert.equal(api.calls("GET", new RegExp(`^contenders/${uuid(2)}$`)).length, 1));
    const before = api.log.length;
    await page.clock.fastForward(9_000);
    await dialog.getByRole("region", { name: "Recommendation evidence" }).waitFor({ state: "hidden" });
    await page.getByRole("region", { name: "Top picks" }).waitFor({ state: "hidden" });
    await page.clock.fastForward(5_000);
    await page.keyboard.press("Escape");
    await page.getByRole("region", { name: "Patterns" }).waitFor({ state: "hidden" });
    assert.equal(api.log.length, before);
    await expectFocus(page, uuid(2), "focus returns to the ordinary post card after expiry");
  } finally { await context.close(); await browser.close(); }
});

test("Phase 4 opens Best recent and Latest from normal watched-channel controls", { timeout: 60_000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const [edition, width] of EDITIONS) {
      const api = new FakeApi(dataset());
      const best = ready(api, [], [entry(api.items[0], comparison())]);
      const latest = { ...api.recent(new URLSearchParams("sort=latest"), "ready"), items: [entry(api.items[1]), entry(api.items[0])] };
      api.recommendations = query => ({ status: 200, page: query.get("sort") === "latest" ? latest : best });
      const { page, context } = await open(browser, width, config(edition, api, {
        channelRecords: [{ id: CHANNEL, kind: "channel", title: "Watched homes", source_url: null, summary: null, approved: false, archived: false }],
        monitorBoard: { enabled: true, canManage: false, monitors: [], preferences: { version: 1, topics: [], markets: [], languages: [] } },
        channelPages: { recommended: best, latest },
      }), api);
      try {
        await page.getByRole("link", { name: "Manage channels" }).click();
        const channel = page.getByRole("navigation", { name: "Trends for Watched homes" });
        for (const name of ["Best recent", "Latest"]) {
          const href = await channel.getByRole("link", { name }).getAttribute("href");
          assert.ok(href?.includes(`channelRecordId=${CHANNEL}`));
          assert.doesNotMatch(href!, /locationId|loc_fixture/);
        }
        await channel.getByRole("link", { name: "Best recent" }).click();
        await page.getByRole("heading", { name: "Best recent", exact: true }).waitFor();
        const [request] = await serverQueries(page);
        assert.equal(request.query.channelRecordId, CHANNEL);
        assert.equal(request.query.includeFeatured, true);
        assert.deepEqual(await cardIds(page), [uuid(1)]);
        await results(page).getByRole("radio", { name: "Latest" }).click();
        await eventually(async () => assert.deepEqual(await cardIds(page), [uuid(2), uuid(1)]));
        const latestRequest = api.calls("GET", /^recommendations$/).at(-1)?.query;
        assert.equal(latestRequest?.get("sort"), "latest");
        assert.equal(latestRequest?.get("channelRecordId"), CHANNEL);
        assert.equal(latestRequest?.get("includeFeatured"), "1");
        await expectNoOverflow(page, `watched channel ${edition.app} ${width}px`);
        api.assertTenantHeader();
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
});

test("Phase 4 applies versioned preferences, feedback corrections, and pattern splits", { timeout: 90_000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const [edition, width] of EDITIONS) {
      const api = new FakeApi([...dataset(), item(7), item(8), item(9)]);
      const empty = { version: 4, topics: [], markets: [], languages: [], excludedTopics: [], excludedMarkets: [], excludedLanguages: [], aliases: [] };
      api.preferences = {
        team: { ...empty }, personal: { ...empty }, canManageTeam: edition === ESTIO,
        suggestions: { topics: ["Home tours"], markets: ["Cyprus"], languages: ["en"] },
      };
      api.conflictPreference = true;
      api.conflictFeedback = true;
      api.conflictSplit = edition === SUBSTO;
      const pattern = patternFixture();
      const first = () => ready(api, [entry(api.items[0], comparison())], [entry(api.items[1])], { patterns: api.patternSplit ? [] : [pattern] });
      api.recommendations = () => ({ status: 200, page: first() });
      const { page, context } = await open(browser, width, config(edition, api, { list: first() }), api);
      try {
        const prefButton = page.getByRole("button", { name: "Preferences", exact: true });
        await prefButton.focus();
        await page.keyboard.press("Enter");
        const dialog = page.getByRole("dialog");
        await dialog.getByLabel("Apply to").selectOption("team");
        if (edition === SUBSTO) {
          await dialog.getByText("A brand admin can edit team preferences.").waitFor();
          assert.equal(await dialog.getByRole("button", { name: "Save preferences" }).count(), 0);
        } else {
          await dialog.getByLabel("Topics", { exact: true }).fill("Team tours");
          // Save the team after exercising a conflict on the personal version.
          await dialog.getByLabel("Apply to").selectOption("personal");
        }
        await dialog.getByLabel("Apply to").selectOption("personal");
        await dialog.getByRole("button", { name: "Fill from confirmed profile" }).click();
        assert.equal(await dialog.getByLabel("Topics", { exact: true }).inputValue(), "Home tours");
        assert.equal(await api.calls("POST", /^preferences$/).length, 0);
        await dialog.getByRole("button", { name: "Save preferences" }).click();
        await dialog.getByRole("alert").getByText(/Preferences changed/).waitFor();
        await dialog.getByRole("button", { name: "Reload preferences" }).click();
        await dialog.getByRole("button", { name: "Fill from confirmed profile" }).click();
        await dialog.getByLabel("Topics", { exact: true }).fill("Edited walkthroughs");
        await dialog.getByLabel("Excluded topics", { exact: true }).fill("Sponsored tours");
        await dialog.getByLabel("Excluded markets", { exact: true }).fill("Australia");
        await dialog.getByLabel("Excluded language codes", { exact: true }).fill("de");
        await dialog.getByRole("button", { name: "Add alias", exact: true }).click();
        await dialog.getByLabel("Topic 1", { exact: true }).fill("Edited walkthroughs");
        await dialog.getByLabel("Phrases 1", { exact: true }).fill("property tour\nwalk through");
        await dialog.getByRole("button", { name: "Save preferences" }).click();
        await dialog.getByText("Preferences saved. Use Show new picks to apply them.").waitFor();
        assert.deepEqual(api.calls("POST", /^preferences$/).at(-1)?.body, {
          scope: "personal", expectedVersion: 5, preferences: {
            topics: ["Edited walkthroughs"], markets: ["Cyprus"], languages: ["en"],
            excludedTopics: ["Sponsored tours"], excludedMarkets: ["Australia"], excludedLanguages: ["de"],
            aliases: [{ topic: "Edited walkthroughs", phrases: ["property tour", "walk through"] }],
          },
        });
        if (edition === ESTIO) {
          await dialog.getByLabel("Apply to").selectOption("team");
          await dialog.getByLabel("Topics", { exact: true }).fill("Team tours");
          await dialog.getByRole("button", { name: "Save preferences" }).click();
          await dialog.getByText("Preferences saved. Use Show new picks to apply them.").waitFor();
          assert.equal(api.calls("POST", /^preferences$/).at(-1)?.body.scope, "team");
        }
        await expectNoOverflow(page, `preferences ${edition.app} ${width}px`);
        await page.keyboard.press("Escape");
        await eventually(async () => assert.equal(await prefButton.evaluate(node => node === document.activeElement), true));

        const pick = page.locator(`[data-contender-id="${uuid(1)}"]`);
        await pick.click();
        await dialog.getByText("Feedback", { exact: true }).click();
        await dialog.getByRole("button", { name: "Useful", exact: true }).click();
        await dialog.getByText("Feedback or review changed. The latest values are shown.").waitFor();
        await dialog.getByRole("button", { name: "Useful", exact: true }).click();
        await dialog.getByText("Usefulness saved.").waitFor();
        await dialog.getByRole("button", { name: "Not useful", exact: true }).click();
        await eventually(async () => assert.equal(await dialog.getByRole("button", { name: "Not useful", exact: true }).getAttribute("aria-pressed"), "true"));
        await dialog.getByRole("button", { name: "Used as an idea", exact: true }).click();
        await dialog.getByText("Marked as used as an idea.").waitFor();
        const commands = api.calls("POST", /\/feedback$/).map(call => call.body);
        assert.deepEqual(commands.map(({ action, value, expectedReviewVersion, expectedVersion }) => [action, value, expectedReviewVersion, expectedVersion]),
          [["usefulness", "useful", 1, 0], ["usefulness", "useful", 2, 0], ["usefulness", "not_useful", 2, 1], ["used_as_idea", undefined, 2, 0]]);
        assert.equal(new Set(commands.map(command => command.idempotencyKey)).size, 4);
        await page.keyboard.press("Escape");
        await expectFocus(page, uuid(1), "focus returns to the reviewed pick");
        assert.deepEqual(await cardIds(page), [uuid(1), uuid(2)]);

        const split = page.getByRole("button", { name: "Split pattern", exact: true });
        await split.focus();
        await page.keyboard.press("Enter");
        const example = dialog.getByLabel("Example to split");
        await eventually(async () => assert.equal(await example.evaluate(node => node === document.activeElement), true));
        await page.keyboard.press("Escape");
        await eventually(async () => assert.equal(await split.evaluate(node => node === document.activeElement), true));
        await page.keyboard.press("Enter");
        await example.selectOption(uuid(7));
        await dialog.getByRole("button", { name: "Split selected post" }).click();
        await page.getByText(edition === ESTIO ? "Pattern split saved." : "This pattern changed. Trends reloaded the current results.").waitFor();
        assert.deepEqual(await cardIds(page), [uuid(1), uuid(2)]);
        assert.equal(await page.getByRole("region", { name: "Patterns" }).count(), 0);
        const recommendationsHeading = page.getByRole("heading", { name: "Recommended", exact: true });
        await eventually(async () => assert.equal(await recommendationsHeading.evaluate(node => node === document.activeElement), true));
        const command = api.calls("POST", /^patterns\/split$/)[0].body;
        assert.deepEqual({ ...command, idempotencyKey: Boolean(command.idempotencyKey) }, {
          action: "split", patternId: pattern.id, contenderId: uuid(7), asOf: pattern.window.endInclusive, idempotencyKey: true,
        });
        assert.equal(api.calls("GET", /^recommendations$/).at(-1)?.query.has("cursor"), false);
        assert.equal(api.calls("POST", /^monitors$|\/import$/).length, 0);
        api.assertTenantHeader();
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
});

// Phase 5 T6 exercises the browser UI through the real request handlers with synthetic stores.
const phase5Env = {
  STUDIO_TRENDS_ENABLED: "1", STUDIO_TRENDS_LOCATION_IDS: LOCATION, STUDIO_TRENDS_PROCESSING_ENABLED: "1",
  STUDIO_TRENDS_DEVICES_ENABLED: "1", STUDIO_TRENDS_DEVICES_LOCATION_IDS: LOCATION,
};
const SOURCE = uuid(120);
const MAC = uuid(121);
const LEGACY_MAC = uuid(122);
const EVIDENCE_VERSION = "a".repeat(64);
const PHASE5_VIEWPORTS: [Edition, number][] = [[ESTIO, 1280], [ESTIO, 390], [SUBSTO, 1280], [SUBSTO, 390]];

function phase5Fixture(edition: Edition, api: FakeApi, options: {
  processingOff?: boolean; denied?: boolean; noRoutes?: boolean; saved?: boolean;
  lost?: "transport" | "503"; conflict?: boolean; devicesOff?: boolean; historicalLease?: boolean;
  ownerBrowser?: { frame?: Buffer; loseRoute?: boolean; viewport?: string };
} = {}) {
  const identity = access(edition, { member: !options.denied });
  const plan: ProcessingPlanInput = {
    post: true, expectedVersion: 1, source: options.saved ? {
      recordId: SOURCE, archived: false, reference: true, evidenceVersion: EVIDENCE_VERSION, recordVersion: 3, pending: false,
    } : null,
    routes: options.noRoutes ? [] : [
      { deviceId: MAC, kind: "device_codex", model: "fixture-model", deviceLabel: "Review Mac", readiness: "mac_offline" },
      { deviceId: MAC, kind: "device_claude", model: null, deviceLabel: "Review Mac", readiness: "ready" },
    ],
    intent: null,
  };
  if (options.saved) Object.assign(api.items[0].review, { state: "imported", sourceAvailable: true, sourceRecordId: SOURCE });
  const receipts = new Map<unknown, ProcessingConfirmation>();
  let lose = options.lost;
  let conflict = options.conflict;
  const processing = createTrendsProcessingHandlers({
    getAccess: async () => identity, isImpersonating: async () => false, enabled: () => !options.processingOff,
    db: { async call<T>(procedure: string, args: Record<string, unknown> = {}) {
      assert.equal(args.p_app, edition.app);
      assert.equal(args.p_location_id, LOCATION);
      assert.equal(args.p_user, "user_1");
      if (procedure === "studio_trends_processing_plan") return plan as T;
      assert.equal(procedure, "studio_trends_confirm_processing");
      const prior = receipts.get(args.p_request_id);
      if (prior) return { ...prior, reused: true } as T;
      if (conflict) {
        conflict = false;
        plan.expectedVersion++;
        if (plan.source) {
          plan.source.recordVersion++;
          plan.source.evidenceVersion = "b".repeat(64);
        }
        api.items[0].review.version = plan.expectedVersion;
        throw { code: "TP002" };
      }
      assert.equal(args.p_expected_version, plan.expectedVersion);
      assert.equal(args.p_confirm_rights, true);
      assert.equal(args.p_evidence_version, plan.source?.evidenceVersion ?? null);
      assert.equal(args.p_record_version, plan.source?.recordVersion ?? null);
      assert.equal(args.p_record_id, plan.source?.recordId ?? null);
      const selectedRoute = plan.routes.find(route => route.deviceId === args.p_device_id && route.kind === args.p_route_kind && route.model === args.p_model);
      assert.ok(selectedRoute);
      const { deviceId, kind, model, readiness } = selectedRoute;
      plan.source ??= { recordId: SOURCE, recordVersion: 1, evidenceVersion: EVIDENCE_VERSION, archived: false, reference: true, pending: false };
      plan.intent = {
        jobId: uuid(123), recordId: SOURCE, sourceAvailable: true, evidenceCurrent: true, evidenceVersion: plan.source.evidenceVersion!,
        selectedRoute: { deviceId, kind, model },
        state: readiness === "mac_offline" ? "waiting_for_mac" : "queued", reason: readiness === "mac_offline" ? "mac_offline" : null,
      };
      plan.expectedVersion++;
      Object.assign(api.items[0].review, { state: "imported", version: plan.expectedVersion, sourceAvailable: true, sourceRecordId: SOURCE });
      const receipt: ProcessingConfirmation = { recordId: SOURCE, reused: false, state: "imported", version: plan.expectedVersion, intent: plan.intent };
      receipts.set(args.p_request_id, receipt);
      return receipt as T;
    } },
  });

  const shareGrant: GrantView = {
    id: uuid(125), app: edition.app, connectionId: null, deviceKind: "mac_companion", deviceId: MAC, operation: "local_browser_share",
    platforms: ["youtube"], destinations: [], limits: OPERATION_LIMITS.local_browser_share, version: 1, createdAt: ago(1),
    expiresAt: ago(-1), revokedAt: null, revokeReason: null, status: "active", mine: true,
    device: { label: "Review Mac", found: true, supported: true, online: false, why: "no_heartbeat" }, leases: [],
  };
  const remote: GrantView = {
    ...shareGrant, id: uuid(128), deviceId: uuid(129), deviceKind: "android_relay", operation: "cloud_browser", mine: false,
    device: { label: "Fixture Android", found: true, supported: true, online: true, why: "ok" },
    limits: OPERATION_LIMITS.cloud_browser,
    leases: [{
      id: uuid(126), grantId: uuid(128), operation: "cloud_browser", platform: "youtube", deviceKind: "android_relay", deviceId: uuid(129),
      sessionId: "fixture_lease", grantVersion: 1, ttlSeconds: 600, openedAt: ago(0), lastRenewedAt: ago(0),
      expiresAt: ago(-1), renewCount: 1, stoppedAt: null, stopReason: null,
      usage: { bytes: 2048, seconds: 8, requests: 2 }, limits: OPERATION_LIMITS.cloud_browser,
    }],
  };
  const interactive = {
    ...remote, mine: true, deviceKind: "mac_companion" as const, deviceId: MAC,
    connectionId: `google_youtube:${edition.app}:fixture_owner`, leases: [],
    device: { ...remote.device, label: "Review Mac" },
  };
  const grants = options.ownerBrowser ? [interactive, remote] : options.historicalLease ? [remote] : options.devicesOff ? [shareGrant] : [];
  const devices = createDeviceRouteHandlers({
    async summary(locationId, scope) {
      assert.equal(locationId, LOCATION);
      if (options.denied) return { ok: false, error: deviceFailure("not_member") };
      const summary = buildSummary({ role: "ADMIN", trendsEnabled: true, grants: grants.filter(grant => scope === "location" || grant.mine) }, {
        devices: !options.devicesOff, remoteExecutionVerified: Boolean(options.ownerBrowser),
        operations: { local_browser_share: !options.devicesOff, local_browser_read: false, device_relay: Boolean(options.ownerBrowser), cloud_browser: Boolean(options.ownerBrowser) },
      });
      if (options.ownerBrowser) summary.interactivePlatforms = ["youtube"];
      return { ok: true, data: summary };
    },
    async command(locationId, command: DeviceCommand) {
      assert.equal(locationId, LOCATION);
      if (command.action === "create") {
        assert.equal(command.operation, "local_browser_share");
        assert.equal(command.deviceId, MAC);
        grants.push({ ...shareGrant, platforms: command.platforms });
      } else if (command.action === "stop_lease") {
        const lease = remote.leases[0];
        assert.equal(command.leaseId, lease.id);
        remote.leases = [];
        return { ok: true, data: { changed: true, lease } };
      } else if (command.action === "revoke") {
        const grant = grants.find(entry => entry.id === command.grantId);
        assert.ok(grant && grant.version === command.expectedVersion);
        grants.splice(grants.indexOf(grant), 1);
      } else assert.fail(`Unrequested device command: ${command.action}`);
      return { ok: true, data: { stoppedLeases: 0 } };
    },
  });
  api.phase5 = async (route, path, url) => {
    const browserRequest = route.request();
    const method = browserRequest.method();
    const headers = await browserRequest.allHeaders();
    assert.equal(headers["x-studio-tenant"], LOCATION);
    const request = new Request(url, { method, headers, body: browserRequest.postData() ?? undefined });
    if (path === "devices/cloud-browser/interactive") {
      const fixture = options.ownerBrowser;
      assert.ok(fixture);
      assert.equal(headers.origin, origin);
      const command = browserRequest.postDataJSON();
      const handle = uuid(140);
      if (command.action === "prepare") {
        assert.equal(command.consent, true);
        assert.equal(command.grantId, interactive.id);
        fixture.viewport = command.viewport;
        return route.fulfill({ json: { state: "prepared", handle, leaseId: uuid(141) } });
      }
      assert.equal(command.handle, handle);
      if (command.action === "connect") return route.fulfill({ json: { state: "active", expiresAt: Date.now() + 60_000, viewport: fixture.viewport } });
      if (command.action === "frame") {
        if (fixture.loseRoute) return route.fulfill({ status: 409, json: { error: "The selected device disconnected." } });
        assert.ok(fixture.frame);
        return route.fulfill({ contentType: "image/jpeg", body: fixture.frame });
      }
      if (command.action === "input") return route.fulfill({ json: { state: "applied" } });
      if (command.action === "select") return route.fulfill({ json: { state: "selected", url: "https://www.youtube.com/watch?v=fixture_001" } });
      if (command.action === "share") {
        assert.equal(command.publicLink, true);
        return route.fulfill({ json: { state: "shared" } });
      }
      return route.fulfill({ json: { state: "stopped" } });
    }
    const contenderId = path.split("/")[1];
    const response = path === "devices"
      ? await (method === "POST" ? devices.command : devices.summary)(request, LOCATION)
      : await (method === "POST" ? processing.post(request, LOCATION, contenderId) : processing.get(LOCATION, contenderId));
    if (method === "POST" && path.endsWith("/processing") && response.ok && lose) {
      const mode = lose;
      lose = undefined;
      if (mode === "transport") return route.abort("connectionreset");
      return route.fulfill({ status: 503, body: "Fixture gateway response loss" });
    }
    return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
  };

  return {
    plan, receipts,
    config: config(edition, api, {
      env: { ...phase5Env, ...(options.processingOff ? { STUDIO_TRENDS_PROCESSING_ENABLED: "0" } : {}),
        ...(options.devicesOff ? { STUDIO_TRENDS_DEVICES_ENABLED: "0" } : {}) },
      computers: { canManage: true, ownedDeviceIds: [MAC, LEGACY_MAC], devices: [
        { id: MAC, name: "Review Mac", online: false, capabilities: { trendsBrowser: { protocolVersion: 1, operations: ["local_browser_share"] } } },
        { id: LEGACY_MAC, name: "Older Mac", online: true, capabilities: {} },
        { id: uuid(130), name: "Another account’s Mac", online: true, capabilities: { trendsBrowser: { protocolVersion: 1, operations: ["local_browser_share"] } } },
      ] },
      footage: [{ original_filename: "authorized.mov", id: uuid(131), transcript: { text: "A fixture transcript from the uploaded video.", model: "parakeet-local" } }],
    }),
  };
}

test("Phase 5 T6 uses explicit rights, offline funding, keyboard recovery and current-evidence status in both editions", { timeout: 120_000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const [edition, width] of PHASE5_VIEWPORTS) {
      const post = item(1, { originSummary: { count: 1, latest: "mac_browser" } });
      const api = new FakeApi([post]);
      const fixture = phase5Fixture(edition, api, { lost: edition.app === "estio" ? "503" : "transport" });
      const { page, context } = await open(browser, width, fixture.config, api);
      const card = page.locator(`[data-contender-id="${post.id}"]`);
      await card.waitFor();
      assert.match(await card.innerText(), /Sent from a Mac/);
      const filters = page.getByRole("group", { name: "Filters" });
      assert.ok((await filters.boundingBox())!.y < (await card.boundingBox())!.y);
      assert.ok((await card.boundingBox())!.y < page.viewportSize()!.height);
      await tabToCard(page, post.id);
      await page.keyboard.press("Enter");
      const detail = page.getByRole("dialog", { name: "@creator1" });
      await detail.getByRole("button", { name: "Import link", exact: true }).waitFor();
      assert.equal(api.calls("GET", /processing$/).length, 0);
      await detail.getByRole("button", { name: "Import and process", exact: true }).focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: "Import and process" });
      await dialog.getByLabel("Paste a transcript").waitFor();
      assert.equal(await dialog.getByRole("button", { name: "Confirm and request summary" }).isDisabled(), true);
      await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement?.closest('[role="dialog"]')?.querySelector("h2")?.textContent), "Import and process"));
      for (const key of ["Tab", "Shift+Tab"]) {
        for (let step = 0; step < 10; step++) {
          await page.keyboard.press(key);
          assert.equal(await page.evaluate(() => document.activeElement?.closest('[role="dialog"]')?.querySelector("h2")?.textContent), "Import and process");
        }
      }
      await dialog.getByLabel("Paste a transcript").fill("A synthetic transcript that can be used in a summary.");
      await dialog.getByLabel("Mac, subscription and model").selectOption({ label: "Review Mac · Codex · fixture-model" });
      await dialog.getByText("This request waits for the selected Mac to reconnect.").waitFor();
      await dialog.getByText(/Funding uses your personal subscription/).waitFor();
      const confirmation = dialog.getByRole("button", { name: "Confirm and request summary" });
      assert.equal(await confirmation.isDisabled(), true);
      const upload = dialog.getByText("Get a transcript from authorized footage");
      await upload.focus();
      await page.keyboard.press("Enter");
      const contentLink = dialog.getByRole("link", { name: "Open Content" });
      assert.equal(await contentLink.getAttribute("href"), "/studio/content");
      await dialog.getByText(`That job uses this ${edition.word}’s OpenAI key`, { exact: false }).waitFor();
      const [content] = await Promise.all([page.waitForEvent("popup"), contentLink.click()]);
      const disclosure = content.getByText("Footage transcripts");
      await disclosure.focus();
      await content.keyboard.press("Enter");
      await content.getByText("authorized.mov").focus();
      await content.keyboard.press("Enter");
      const transcript = content.getByRole("textbox", { name: "Transcript" });
      assert.equal(await transcript.inputValue(), "A fixture transcript from the uploaded video.");
      assert.equal(await transcript.getAttribute("readonly"), "");
      await content.close();
      await upload.focus();
      await page.keyboard.press("Enter");
      await dialog.getByRole("checkbox", { name: /I have the right/ }).focus();
      await page.keyboard.press("Space");
      assert.equal(await confirmation.isEnabled(), true);
      await expectNoOverflow(page, `${edition.app} processing dialog`);
      assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
      await shot(page, `${edition.app}-${width}-t6-processing`);
      await confirmation.focus();
      await page.keyboard.press("Enter");
      await dialog.getByRole("alert").filter({ hasText: "could not confirm the response" }).waitFor();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      await eventually(async () => assert.equal(await activeText(page), "Recover processing request"));
      await page.keyboard.press("Escape");
      await detail.waitFor({ state: "hidden" });
      await expectFocus(page, post.id, "Focus returns to the Trends card after response loss");
      await page.keyboard.press("Enter");
      await detail.getByRole("button", { name: "Recover processing request" }).focus();
      await page.keyboard.press("Enter");
      const retry = dialog.getByRole("button", { name: "Retry same request" });
      await eventually(async () => assert.equal(await retry.isEnabled(), true));
      await retry.focus();
      await page.keyboard.press("Enter");
      await dialog.getByRole("heading", { name: "Waiting for the selected Mac" }).waitFor();
      await dialog.getByText("This request uses the current transcript.").waitFor();
      assert.equal(fixture.receipts.size, 1);
      const [first, second] = api.calls("POST", /processing$/);
      assert.deepEqual(first.body, second.body);
      assert.deepEqual(first.body.evidence, { type: "paste_transcript", recordId: null, recordVersion: null, transcript: "A synthetic transcript that can be used in a summary." });
      assert.deepEqual(first.body.route, { deviceId: MAC, kind: "device_codex", model: "fixture-model" });
      assert.equal(await dialog.getByRole("link", { name: "Open source", exact: true }).getAttribute("href"), `/studio/library/${SOURCE}`);
      assert.equal(await dialog.getByRole("link", { name: "Review Knowledge in Library" }).getAttribute("href"), `/studio/library/${SOURCE}#knowledge`);
      fixture.plan.intent = { ...fixture.plan.intent!, state: "failed", reason: "summary_execution_uncertain" };
      await dialog.getByRole("button", { name: "Refresh status" }).click();
      await dialog.getByRole("heading", { name: "Processing failed" }).waitFor();
      assert.equal(await dialog.getByRole("button", { name: "Confirm and request summary" }).count(), 0);
      fixture.plan.intent = { ...fixture.plan.intent!, state: "ready", reason: null };
      await dialog.getByRole("button", { name: "Refresh status" }).click();
      await dialog.getByRole("heading", { name: "Summary ready" }).waitFor();
      fixture.plan.intent.evidenceCurrent = false;
      await dialog.getByRole("button", { name: "Refresh status" }).click();
      await dialog.getByRole("heading", { name: "Previous summary" }).waitFor();
      await dialog.getByText("This request used an earlier version of the evidence.").waitFor();
      fixture.plan.intent.sourceAvailable = false;
      fixture.plan.source = null;
      await dialog.getByRole("button", { name: "Refresh status" }).click();
      await dialog.getByText("The Library source is unavailable.").waitFor();
      assert.equal(await dialog.getByRole("link", { name: "Open source" }).count(), 0);
      assert.equal(await dialog.getByRole("link", { name: /Knowledge/ }).count(), 0);
      assert.equal(api.calls("POST", /import$|knowledge|lease|cloud-browser/).length, 0);
      assert.equal(api.calls("POST", /processing$/).length, 2);
      await expectNoTimers(page);
      api.assertTenantHeader();
      await context.close();
    }
  } finally { await browser.close(); }
});

test("Phase 5 T6 refreshes saved transcript conflicts and keeps link-only and unavailable states independent", { timeout: 90_000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const api = new FakeApi([item(1)]);
    const fixture = phase5Fixture(SUBSTO, api, { saved: true, conflict: true });
    const { page, context } = await open(browser, 390, { ...fixture.config, query: { view: "trends", state: "all" }, list: api.recent(new URLSearchParams("state=all")) }, api);
    await page.locator(".trends-card").click();
    await page.getByRole("button", { name: "Import and process" }).click();
    const dialog = page.getByRole("dialog", { name: "Import and process" });
    await dialog.getByText(/current Library transcript and any saved correction/).waitFor();
    assert.equal(await dialog.getByLabel("Paste a transcript").count(), 0);
    const select = dialog.getByLabel("Mac, subscription and model");
    const rights = dialog.getByRole("checkbox", { name: /I have the right/ });
    const confirm = dialog.getByRole("button", { name: "Confirm and request summary" });
    await select.selectOption({ label: "Review Mac · Claude Code · Native default" });
    await rights.check();
    await confirm.click();
    await dialog.getByRole("alert").filter({ hasText: "transcript changed" }).waitFor();
    await select.waitFor();
    assert.equal(await confirm.isDisabled(), true);
    assert.equal(await rights.isChecked(), false);
    await select.selectOption({ label: "Review Mac · Claude Code · Native default" });
    await rights.check();
    await confirm.click();
    await dialog.getByRole("heading", { name: "Queued for the selected Mac" }).waitFor();
    const [before, after] = api.calls("POST", /processing$/).map(call => call.body);
    assert.notEqual(before.requestId, after.requestId);
    assert.deepEqual(before.evidence, { type: "saved_transcript", evidenceVersion: EVIDENCE_VERSION, recordVersion: 3, recordId: SOURCE });
    assert.deepEqual(after.evidence, { type: "saved_transcript", evidenceVersion: "b".repeat(64), recordVersion: 4, recordId: SOURCE });
    assert.deepEqual(after.route, { deviceId: MAC, kind: "device_claude", model: null });
    await context.close();

    for (const [edition, width] of PHASE5_VIEWPORTS) {
      const emptyApi = new FakeApi([]);
      for (const off of [false, true]) {
        const empty = phase5Fixture(edition, emptyApi, { processingOff: off, devicesOff: off });
        const emptyPage = await open(browser, width, empty.config, emptyApi);
        await emptyPage.page.getByRole("button", { name: "Add your first link" }).waitFor();
        assert.equal(await emptyPage.page.getByRole("link", { name: "Trends device settings" }).count(), off ? 0 : 1);
        await expectNoOverflow(emptyPage.page, `${edition.app} empty with switches ${off ? "off" : "on"}`);
        await emptyPage.context.close();
      }

      const offApi = new FakeApi([item(1)]);
      const off = phase5Fixture(edition, offApi, { processingOff: true, devicesOff: true });
      const offPage = await open(browser, width, off.config, offApi);
      await offPage.page.locator(".trends-card").click();
      assert.equal(await offPage.page.getByRole("button", { name: "Import and process" }).count(), 0);
      await offPage.page.getByRole("button", { name: "Import link", exact: true }).click();
      await offPage.page.getByRole("link", { name: "Open source", exact: true }).waitFor();
      assert.equal(offApi.calls("POST", /import$/).length, 1);
      assert.equal(offApi.calls("GET", /processing$/).length, 0);
      await offPage.context.close();

      for (const deny of [false, true]) {
        const blockedApi = new FakeApi([item(1)]);
        const blocked = phase5Fixture(edition, blockedApi, { noRoutes: true, denied: deny });
        const blockedPage = await open(browser, width, blocked.config, blockedApi);
        await blockedPage.page.locator(".trends-card").click();
        await blockedPage.page.getByRole("button", { name: "Import and process" }).click();
        const blockedDialog = blockedPage.page.getByRole("dialog", { name: "Import and process" });
        await blockedDialog.getByText(deny ? `You are not a member of this ${edition.word}.` : /Pair your Mac and enable/).waitFor();
        assert.equal(await blockedDialog.getByRole("button", { name: "Confirm and request summary" }).count(), 0);
        assert.equal(blockedApi.calls("POST", /processing$/).length, 0);
        await blockedPage.context.close();
      }
    }
  } finally { await browser.close(); }
});

test("Phase 5 T6 shows scoped permissions and keeps remote execution disabled in Computer settings", { timeout: 90_000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const [edition, width] of PHASE5_VIEWPORTS) {
      const api = new FakeApi([item(1)]);
      const fixture = phase5Fixture(edition, api, { historicalLease: true });
      const { page, context } = await open(browser, width, fixture.config, api);
      const entry = page.getByRole("link", { name: "Trends device settings" });
      assert.equal(await entry.getAttribute("href"), "/settings/computer?trends=1#trends-devices");
      await entry.focus();
      await page.keyboard.press("Enter");
      const panel = page.locator("#trends-devices");
      const pairedMac = panel.getByLabel("Paired Mac");
      await pairedMac.waitFor();
      assert.match(await pairedMac.innerText(), /Review Mac · Offline/);
      assert.doesNotMatch(await pairedMac.innerText(), /Older Mac|Another account’s Mac/);
      await panel.getByText(/Update the companion/).waitFor();
      await panel.getByText(/capability policy blocks cloud visits/).waitFor();
      await pairedMac.selectOption(MAC);
      const platform = panel.getByRole("checkbox", { name: "YouTube" });
      await platform.focus();
      await page.keyboard.press("Space");
      await panel.getByRole("button", { name: "Allow link sharing" }).focus();
      await page.keyboard.press("Enter");
      await panel.getByText(/Selected route · Your permission · Offline/).waitFor();
      await panel.getByText("Limit of 20 sends per 10 minutes").waitFor();
      const how = panel.getByText("Send a link from your Mac", { exact: true });
      await how.focus();
      await page.keyboard.press("Enter");
      await panel.getByText(/npm run start:studio-companion -- trends-send/).waitFor();
      const disconnect = panel.getByRole("button", { name: "Disconnect Send to Trends" });
      await disconnect.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("alertdialog", { name: "Disconnect Send to Trends" });
      await dialog.waitFor();
      await eventually(async () => assert.equal(await activeText(page), "Cancel"));
      await page.keyboard.press("Shift+Tab");
      assert.equal(await inDialog(page), true);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      await eventually(async () => assert.equal(await activeText(page), "Disconnect Send to Trends"));
      await page.keyboard.press("Enter");
      await dialog.getByRole("button", { name: "Disconnect Send to Trends" }).focus();
      await page.keyboard.press("Enter");
      await panel.getByText("Trends permission removed.", { exact: true }).waitFor();
      await eventually(async () => assert.equal(await activeText(page), "Trends permission removed."));
      const scope = panel.getByLabel("Permission scope");
      await scope.selectOption("location");
      assert.match(await scope.innerText(), new RegExp(`This ${edition.word}`));
      await panel.getByText(/Cloud document visit · Fixture Android/).waitFor();
      await panel.getByText(/2 KiB of 100 MiB · 8 of 3600 seconds · 2 of 4000 requests/).waitFor();
      assert.equal(await panel.getByRole("button", { name: /sign in|open browser|start session/i }).count(), 0);
      await expectNoOverflow(page, `${edition.app} Computer settings`);
      await shot(page, `${edition.app}-${width}-t6-devices`);
      await panel.getByRole("button", { name: "Stop session" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Stop session" }).click();
      await panel.getByText("Trends session stopped.").waitFor();
      assert.equal(await panel.getByRole("button", { name: "Stop session" }).count(), 0);
      assert.deepEqual(api.calls("POST", /^devices$/).map(call => call.body.action), ["create", "revoke", "stop_lease"]);
      await page.getByRole("link", { name: "Mobile" }).click();
      await page.getByText("Existing mobile settings").waitFor();
      assert.equal(await page.locator("#trends-devices").count(), 0);
      api.assertTenantHeader();
      await context.close();

      for (const denied of [false, true]) {
        const closedApi = new FakeApi([]);
        const closed = phase5Fixture(edition, closedApi, { devicesOff: true, denied });
        const closedPage = await open(browser, width, closed.config, closedApi);
        await closedPage.page.goto(`${origin}/settings/computer`);
        const disclosure = closedPage.page.locator("#trends-devices summary");
        await disclosure.waitFor();
        assert.equal(closedApi.calls("GET", /^devices$/).length, 0);
        await disclosure.focus();
        await closedPage.page.keyboard.press("Space");
        await closedPage.page.getByText(denied ? `You need to be a member of this ${edition.word}.` : `Trends device access is off for this ${edition.word}.`).waitFor();
        assert.equal(await closedPage.page.getByRole("button", { name: "Allow link sharing" }).count(), 0);
        assert.equal(await closedPage.page.getByRole("button", { name: "Disconnect Send to Trends" }).count(), denied ? 0 : 1);
        await closedPage.context.close();
      }
    }
  } finally { await browser.close(); }
});

test("owner cloud display uses explicit consent, controls, link confirmation and keyboard return in both editions", { timeout: 90_000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const [edition, width] of PHASE5_VIEWPORTS) {
      const api = new FakeApi([item(1)]);
      const ownerBrowser: { frame?: Buffer; loseRoute?: boolean; viewport?: string } = {};
      const fixture = phase5Fixture(edition, api, { ownerBrowser });
      const { page, context } = await open(browser, width, fixture.config, api);
      const data = await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 900;
        canvas.height = 640;
        const draw = canvas.getContext("2d")!;
        draw.fillStyle = "#123456";
        draw.fillRect(0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/jpeg").split(",")[1];
      });
      ownerBrowser.frame = Buffer.from(data, "base64");
      await page.goto(`${origin}/settings/computer?trends=1`);
      const panel = page.locator("#trends-devices");
      const opener = panel.getByRole("button", { name: "Open cloud browser" });
      await opener.waitFor();
      const scope = panel.getByLabel("Permission scope");
      await scope.selectOption("location");
      await panel.getByText("Another account’s permission", { exact: false }).waitFor();
      assert.equal(await opener.count(), 0);
      await scope.selectOption("mine");
      await opener.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: "Cloud browser for YouTube" });
      await dialog.waitFor();
      const consent = dialog.getByRole("checkbox");
      await eventually(async () => assert.equal(await consent.evaluate(node => node === document.activeElement), true));
      const prepare = dialog.getByRole("button", { name: "Prepare session" });
      assert.equal(await prepare.isDisabled(), true);
      await page.keyboard.press("Space");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      await dialog.getByText("npm run start:studio-companion -- trends-relay", { exact: false }).waitFor();
      const connect = dialog.getByRole("button", { name: "Connect secure browser" });
      await connect.focus();
      await page.keyboard.press("Enter");
      const display = dialog.getByRole("application", { name: "Private provider browser" });
      await display.waitFor();
      assert.equal(ownerBrowser.viewport, width === 390 ? "phone" : "desktop");
      assert.equal(await display.getAttribute("width"), width === 390 ? "420" : "900");
      await eventually(async () => {
        assert.ok(await display.evaluate(node => (node as HTMLCanvasElement).getContext("2d")!.getImageData(5, 5, 1, 1).data[3]));
      });
      await expectNoOverflow(page, `${edition.app} private browser at ${width}`);
      assert.equal(await dialog.locator("input[type=password]").count(), 0);
      await display.focus();
      await page.keyboard.press("Enter");
      await page.keyboard.press("Tab");
      await page.keyboard.press("k");
      assert.equal(await inDialog(page), true);
      await page.keyboard.press("F6");
      await eventually(async () => assert.equal(await activeText(page), "End session"));
      await dialog.getByRole("button", { name: "Select current public link" }).click();
      const confirm = dialog.getByRole("button", { name: "Send link to Trends" });
      await confirm.waitFor();
      assert.equal(await confirm.isDisabled(), true);
      await dialog.getByRole("checkbox", { name: `I confirm this is a public link for this ${edition.word}.`, exact: false }).check();
      await confirm.click();
      await dialog.getByText("Link sent to Trends.").waitFor();
      if (width === 390) {
        ownerBrowser.loseRoute = true;
        await dialog.getByRole("alert").getByText("The selected device disconnected.").waitFor();
        assert.equal(await display.count(), 0);
      }
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      await eventually(async () => assert.equal(await activeText(page), "Open cloud browser"));
      await context.close();
    }
  } finally { await browser.close(); }
});
