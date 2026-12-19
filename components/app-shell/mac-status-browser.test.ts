import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium, type BrowserContext, type Page, type Route } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

const endpoint = "/studio/mac-status/api";
const connected = "Mac connected";
const checking = "Checking Mac…";
const unavailable = "Mac status unavailable";

async function assets() {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { AppHeader } from "./components/app-shell/app-header";
      import { FormScope } from "./components/form/scope";
      import StudioLibraryPage from "./app/(main)/studio/(tenant)/library/page";
      import StudioOverview from "./app/(main)/studio/(tenant)/page";

      const query = Object.fromEntries(new URLSearchParams(location.search));
      const app = location.hostname.split(".")[0];
      const product = location.pathname === "/admin" ? "crm" : "studio";
      const channel = query.view === "channels";
      const record = {
        id: "fixture-record", title: channel ? "Example channel" : "Example source", approved: true,
        label: "Fixture source", archived: false, kind: channel ? "channel" : "reference", source_url: null, summary: null,
      };
      const records = query.empty ? [] : [record];
      const root = createRoot(document.querySelector("#root"));
      const props = { params: Promise.resolve({}), searchParams: Promise.resolve(query) };
      window.fixture = {
        auth: { isLoaded: true, sessionId: "session-owner", actor: null },
        locationId: "location-a", records, app,
        locationName: "Example Location",
        role: query.member ? "MEMBER" : "ADMIN",
      };
      const leaf = location.pathname === "/studio/library" ? StudioLibraryPage
        : location.pathname === "/studio" ? StudioOverview : null;
      const body = leaf ? await leaf(props) : <main><h1>CRM fixture</h1></main>;

      function render() {
        const { locationId, role } = window.fixture;
        root.render(<FormScope><AppHeader
          app={app} product={product}
          productConfig={{ homeHref: product === "crm" ? "/admin" : "/studio", navGroups: [] }}
          studioLocationId={product === "studio" ? locationId : null}
          activeLocationId={locationId} locations={[{ id: locationId, name: "Example Location" }]}
          platformLoginLocations={null} canViewAiUsage={role === "ADMIN"}
          macStatus={role === "ADMIN" ? { sessionId: "session-owner", snapshot: window.fixture.snapshot } : null}
        />{body}</FormScope>);
      }
      function report(state) {
        const checkedAt = Date.now();
        return { state, checkedAt, expiresAt: checkedAt + Number(query.ttl || 60000) };
      }
      window.fixture.snapshot = query.slow
        ? new Promise(resolve => { window.fixture.finish = () => resolve(report("connected")); })
        : Promise.resolve(report("connected"));
      window.fixture.select = () => {
        window.fixture.locationId = "location-b";
        window.fixture.snapshot = Promise.resolve(report("unpaired"));
        render();
      };
      window.fixture.replaceSession = () => {
        window.fixture.auth.sessionId = "another-session";
        render();
      };
      window.fixture.visibility = value => {
        Object.defineProperty(document, "visibilityState", { configurable: true, value });
        document.dispatchEvent(new Event("visibilitychange"));
      };
      render();
    ` },
    bundle: true, write: false, jsx: "automatic", platform: "browser", format: "esm",
    define: { "process.env": "{}", "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [{
      name: "mac-status-fixture",
      setup(plugin) {
        const mocks: Record<string, string> = {
          "next/link": 'import { createElement, forwardRef } from "react"; export default forwardRef(({ href, prefetch, ...props }, ref) => createElement("a", { href, ref, ...props }));',
          "next/navigation": 'const router = { push() {}, refresh() {} }; export const useRouter = () => router; export function notFound() { throw new Error("not found"); } export const redirect = notFound;',
          "@/config": "export default { auth: { enabled: true } };",
          "@clerk/nextjs": "export function useAuth() { return window.fixture.auth; }",
          "@clerk/nextjs/server": 'export async function auth() { return { userId: "fixture-owner" }; }',
          "@/components/deploy/live-deploy-guard": "export const AppUpdateSlot = () => null;",
          "@/components/mode-toggle": "export default () => null;",
          "@/components/ai-cost-badge": "export const AICostBadge = () => null;",
          "@/components/notifications/admin-notification-bell": "export const AdminNotificationBell = () => null;",
          "@/components/product-switcher": "export const ProductSwitcher = () => null;",
          "@/components/tenant-header-selector": `export const TenantHeaderSelector = ({ locations }) => locations[0].name;`,
          "@/components/user-profile": "export const UserProfile = () => null;",
          "@/app/(main)/admin/_components/admin-navigation": "export const AdminNavigationGroups = () => null;",
          "@/app/(main)/admin/viewings/sessions/_components/quick-assist-start-button": "export const QuickAssistStartButton = () => null;",
          "@/lib/brand-profile/service": "export async function getBrandProfile() { return {}; }",
          "@/lib/onboarding/auto-open": "export async function onboardingRedirectFor() { return null; }",
          "@/lib/studio/access": "export async function getStudioAccess() { return window.fixture; }",
          "@/lib/studio/route-context": "export async function studioRouteParams() { return window.fixture; }",
          "@/lib/studio/library": "export async function listStudioLibrary() { return { records: window.fixture.records, access: window.fixture, page: 0, hasNext: false }; }",
          "@/lib/studio/library-search": "export async function searchStudio() { return []; }",
          "@/lib/studio/trends/inbox": "export async function getTrendsInboxAccess() { return null; }",
          "@/lib/studio/trends/monitors": "export const monitors = { list: async () => ({ ok: true, data: null }) };",
          "../../_components/trends-view": "export const isTrendsRequest = () => false, TrendsView = () => null;",
          "../../_components/trends-monitor": "export const TrendsMonitorCoverage = () => null, WatchedChannelMonitoring = () => null;",
          "./library-add-dialog": "export const LibraryAddDialog = () => null;",
          "../_components/library-add-dialog": "export const LibraryAddDialog = () => null;",
          "./library-item-menu": "export const LibraryItemActions = () => null;",
        };
        plugin.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(mocks, path) ? { path, namespace: "fixture" } : undefined);
        plugin.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: mocks[path], resolveDir: process.cwd() }));
      },
    }],
  });
  const globals = await postcss([tailwindcss]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
  const css = (await readFile("components/form/tokens.css", "utf8")) + globals.css + (await readFile("components/form/form.css", "utf8"));
  return { js: bundle.outputFiles[0].text, css };
}

async function setup(context: BrowserContext, fixture: Awaited<ReturnType<typeof assets>>) {
  const calls: { tenant?: string; session?: string }[] = [];
  let read = (route: Route) => reply(route, "offline");
  await context.route("**/*", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: fixture.js });
    if (path === "/fixture.css") return route.fulfill({ contentType: "text/css", body: fixture.css });
    if (path === endpoint) {
      const headers = route.request().headers();
      calls.push({ tenant: headers["x-studio-tenant"], session: headers["x-studio-session"] });
      return read(route);
    }
    if (path === "/settings/computer") return route.fulfill({ contentType: "text/html", body: "<h1>Devices</h1>" });
    if (!["/admin", "/studio", "/studio/library"].includes(path)) throw new Error(`Unexpected fixture request ${path}`);
    return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>' });
  });
  return { calls, setRead: (fn: typeof read) => { read = fn; } };
}

function reply(route: Route, state: "connected" | "offline" | "unpaired") {
  const checkedAt = Date.now();
  return route.fulfill({ status: 200, json: { state, checkedAt, expiresAt: checkedAt + 60_000 } });
}

async function keyboardOpen(page: Page, name: string) {
  const button = page.getByRole("button", { name, exact: true });
  await button.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Mac status" });
  await dialog.waitFor();
  return { button, dialog, recheck: dialog.getByRole("button", { name: "Recheck" }), devices: dialog.getByRole("link", { name: "Open Devices" }) };
}

async function openPage(context: BrowserContext) {
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on("pageerror", error => console.error("Mac fixture:", error.message));
  return page;
}

test("the header shows the initial connection in both editions and products on desktop and phone", { timeout: 90_000 }, async () => {
  const fixture = await assets();
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const app of ["estio", "substo"]) {
      for (const width of [1440, 390]) {
        const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width === 390, hasTouch: width === 390 });
        try {
          const { calls } = await setup(context, fixture);
          const page = await openPage(context);
          for (const scenario of [
            { path: "/admin", product: "crm", content: "CRM fixture" },
            { path: "/studio", product: "studio", content: "Recent sources" },
            { path: "/studio?empty=1", product: "studio", content: "Start your research collection" },
            { path: "/studio/library", product: "studio", content: "Example source" },
            { path: "/studio/library?empty=1", product: "studio", content: "Start your research collection" },
            { path: "/studio/library?view=channels", product: "studio", content: "Example channel" },
            { path: "/studio/library?view=channels&empty=1", product: "studio", content: "Start your channel watchlist" },
          ]) {
            await page.goto(`https://${app}.fixture.invalid${scenario.path}`);
            const header = page.locator("[data-app-header]");
            const trigger = header.getByRole("button", { name: connected, exact: true });
            await trigger.waitFor();
            const heading = page.getByRole("heading", { name: scenario.content, exact: true });
            await heading.waitFor();
            assert.ok((await heading.boundingBox())!.y < 844, scenario.path);
            assert.equal(await page.getByRole("button", { name: connected, exact: true }).count(), 1);
            assert.doesNotMatch(await page.locator("body").innerText(), /No computer connected|is connected · processing blocked|Mac video setup/);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
            assert.equal(calls.length, 0, "fresh page needs no browser status request");
            if (scenario.path === "/admin" || scenario.path === "/studio/library") {
              assert.equal(await trigger.getByText(connected).isVisible(), width === 1440);
              const { button, dialog, recheck, devices } = await keyboardOpen(page, connected);
              await page.waitForFunction(() => document.activeElement?.textContent === "Recheck");
              await recheck.press("Tab");
              await page.waitForFunction(() => document.activeElement?.textContent === "Open Devices");
              assert.equal(await devices.getAttribute("href"), `/settings/computer?from=${scenario.product}`);
              await devices.press("Shift+Tab");
              await page.waitForFunction(() => document.activeElement?.textContent === "Recheck");
              await page.keyboard.press("Escape");
              await dialog.waitFor({ state: "hidden" });
              await page.waitForFunction(label => document.activeElement?.getAttribute("aria-label") === label, connected);
              assert.equal(await button.getAttribute("aria-expanded"), "false");
              assert.equal(calls.length, 0, "opening a fresh report does not recheck");
            }
          }
        } finally { await context.close(); }
      }
    }
  } finally { await browser.close(); }
});

test("expiry, resume, errors and scope changes clear or revalidate the header report", { timeout: 60_000 }, async () => {
  const fixture = await assets();
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await openPage(context);
    const { calls, setRead } = await setup(context, fixture);
    await page.clock.install();
    await page.goto("https://substo.fixture.invalid/studio/library?slow=1&ttl=10000");
    await page.getByRole("heading", { name: "Research library" }).waitFor();
    const loading = await keyboardOpen(page, checking);
    assert.equal(await loading.recheck.getAttribute("aria-disabled"), "true");
    assert.equal(await loading.devices.getAttribute("href"), "/settings/computer?from=studio");
    await page.evaluate("window.fixture.finish()");
    await loading.dialog.getByText(connected, { exact: true }).waitFor();
    assert.equal(await loading.devices.getAttribute("href"), "/settings/computer?from=studio");
    await loading.dialog.press("Escape");
    await page.getByRole("button", { name: connected }).waitFor();
    assert.equal(calls.length, 0);
    await page.clock.fastForward(10_000);
    await page.getByRole("button", { name: "Mac offline" }).waitFor();
    assert.deepEqual(calls, [{ tenant: "location-a", session: "session-owner" }]);

    setRead(route => reply(route, "connected"));
    await page.evaluate('window.fixture.visibility("hidden")');
    await page.evaluate('window.fixture.visibility("visible"); window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))');
    await page.getByRole("button", { name: connected }).waitFor();
    assert.equal(calls.length, 2, "resume and pageshow share one request");

    setRead(route => route.fulfill({ status: 409, json: { error: "selection changed" } }));
    const current = await keyboardOpen(page, connected);
    await current.recheck.press("Enter");
    await current.dialog.getByText("The selection changed.", { exact: false }).waitFor();
    assert.equal(await current.devices.getAttribute("href"), "/settings/computer?from=studio");
    assert.equal(calls.length, 3);

    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    setRead(async route => {
      await pending;
      await reply(route, "connected").catch(() => {});
    });
    const request = page.waitForRequest(response => new URL(response.url()).pathname === endpoint);
    await current.recheck.press("Enter");
    await request;
    await current.dialog.getByText(checking, { exact: true }).waitFor();
    assert.equal(await current.devices.getAttribute("href"), "/settings/computer?from=studio");
    await page.evaluate("window.fixture.select()");
    await page.getByRole("button", { name: "No Mac paired" }).waitFor();
    release();
    assert.equal(await page.getByRole("button", { name: connected }).count(), 0);

    const next = await keyboardOpen(page, "No Mac paired");
    setRead(route => route.fulfill({ status: 503, json: {} }));
    await next.recheck.press("Enter");
    await next.dialog.getByText(unavailable, { exact: true }).waitFor();
    assert.deepEqual(calls.at(-1), { tenant: "location-b", session: "session-owner" });
    await next.devices.press("Enter");
    await page.getByRole("heading", { name: "Devices" }).waitFor();
    assert.equal(new URL(page.url()).search, "?from=studio");

    await page.goto("https://substo.fixture.invalid/admin");
    await page.getByRole("button", { name: connected }).waitFor();
    await page.evaluate("window.fixture.replaceSession()");
    await page.getByRole("button", { name: connected }).waitFor({ state: "detached" });
    await page.goto("https://estio.fixture.invalid/studio?member=1");
    await page.getByRole("heading", { name: "Recent sources" }).waitFor();
    assert.equal(await page.getByRole("button", { name: connected }).count(), 0);
  } finally { await browser.close(); }
});
