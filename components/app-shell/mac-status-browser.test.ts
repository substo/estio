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
      import { AppShell } from "./components/app-shell/app-shell";
      import { AppHeader } from "./components/app-shell/app-header";
      import { FormScope } from "./components/form/scope";
      import { SettingsShell } from "./app/(main)/settings/_components/settings-nav";
      import { visibleSettingsSections } from "./app/(main)/settings/_components/sections";
      import DevicesIndex from "./app/(main)/settings/devices/page";
      import MobilePage from "./app/(main)/settings/devices/mobile/page";
      import ComputerPage from "./app/(main)/settings/devices/computer/page";
      import SettingsIndex from "./app/(main)/settings/page";
      import Connections from "./app/(main)/settings/connections/page";
      import BusinessProfile from "./app/(main)/settings/general/profile/page";
      import General from "./app/(main)/settings/general/page";
      import SocialAccounts from "./app/(main)/(personal)/settings/connections/social/page";
      import ProviderPage from "./app/(main)/settings/connections/[provider]/page";
      import StudioLibraryPage from "./app/(main)/studio/(tenant)/library/page";
      import StudioOverview from "./app/(main)/studio/(tenant)/page";

      const query = Object.fromEntries(new URLSearchParams(location.search));
      const app = location.hostname.split(".")[0];
      const product = location.pathname.startsWith("/studio") ? "studio" : "crm";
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
      const settings = {
        "/settings/devices": DevicesIndex, "/settings/devices/mobile": MobilePage,
        "/settings/devices/computer": query.shell ? undefined : ComputerPage,
        "/settings": SettingsIndex, "/settings/connections": Connections, "/settings/general": General, "/settings/general/profile": BusinessProfile,
        "/settings/connections/social": SocialAccounts, "/settings/connections/openai": () => ProviderPage({params: Promise.resolve({ provider: "openai" })}),
        "/settings/connections/gemini": () => ProviderPage({params: Promise.resolve({ provider: "gemini" })}) };
      const settingsPage = settings[location.pathname];
      window.shell = { app, studioLocationId: "location-a", activeLocationId: "location-a", locations: [{ id: "location-a", name: "Example Location" }],
        tenantHost: false, locationAdmin: !query.member };
      const leaf = settingsPage ?? (location.pathname === "/studio/library" ? StudioLibraryPage
        : location.pathname === "/studio" ? StudioOverview : null);
      const body = leaf ? await leaf(props) : <main><h1>CRM fixture</h1></main>;

      function render() {
        const { locationId, role } = window.fixture;
        if (settingsPage) {
          root.render(location.pathname === "/settings/connections/social" ? body :
            <SettingsShell shell={window.shell} sections={visibleSettingsSections(app, role, false)} tenantHost={false}>{body}</SettingsShell>);
          return;
        }
        if (query.shell) {
          root.render(<AppShell
            app={app} product={product}
            studioLocationId={product === "studio" ? locationId : null}
            activeLocationId={locationId} locations={[{ id: locationId, name: "Example Location" }]}
            platformLoginLocations={null} canViewAiUsage={false} aiUsageSessionId={null} macStatus={null}
            impersonation={null} platformAccess={null} tenantHost={false} locationAdmin={true}
          ><div className="relative z-10 flex-1 bg-form-canvas">{body}</div></AppShell>);
          return;
        }
        root.render(<FormScope><AppHeader
          app={app} product={product}
          productConfig={{ homeHref: product === "crm" ? "/admin" : "/studio", navGroups: [], targets: {} }}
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
          "@/lib/access/opened": "export async function openedBusiness() {}",
          "next/navigation": 'const router = { push() {}, refresh() {} }; export const useRouter = () => router; export const usePathname = () => location.pathname; export const useSearchParams = () => new URLSearchParams(location.search); export function notFound() { throw new Error("not found"); } export const redirect = notFound;',
          "@/app/(main)/studio/_components/studio-pages.css": "",
          "./_components/context": "export const requireSettingsContext = async () => ({ app: window.fixture.app, access: window.fixture, tenantHost: false });",
          "../_components/context": "export const requireSettingsContext = async () => ({ app: window.fixture.app, access: window.fixture, tenantHost: false });",
          "./mobile-devices": "export const MobileDevices = () => null;",
          "./companion-settings": "export const CompanionSettings = () => null;",
          "./trends-device-settings": "export const TrendsDeviceSettings = () => null;",
          "@/lib/platform/profile": "export const getPlatformProfile = async () => null;",
          "@/lib/studio/devices": "export const getStudioDevices = async () => ({devices: [], ownedDeviceIds: [], canManage: true});",
          "./brand-draft": "export const BrandDraftLink = () => null, BrandDraftPage = () => null;",
          "@/components/onboarding/onboarding-page": 'import {createElement} from "react"; export const OnboardingPage = ({ homeHref }) => createElement("a", { href: homeHref }, "Back to General");',
          "../../_components/context": "export const requireSettingsContext = async () => ({locationId: window.fixture.locationId, access: window.fixture, app: window.fixture.app, tenantHost: false});",
          "@/lib/locations/substo-locations": "export const getSubstoLocationActor = async () => window.fixture;",
          "../_components/substo-location-forms": "export const RenameLocationForm = () => null;",
          "@/lib/google/profile-youtube": "export const getProfileYoutubeSummary = async () => ({ profile: {brand: window.fixture.app}, configured: true, connectedAt: window.fixture.app === 'estio' ? 'Yesterday' : null });",
          "@/lib/studio/rest": "export const isStudioProviderUnavailable = () => false;",
          "@/app/(main)/studio/_components/studio-unavailable": "export const StudioUnavailable = () => null;",
          "@/app/(main)/studio/_components/studio-shell-data": "export const getStudioShellData = async () => window.shell;",
          "@/lib/studio/trends/connections/page-data": "export const getTrendsCardsData = async () => ({});",
          "./key-status": "export const savedProviders = async () => new Set(['openai']);",
          "./tenant-provider-key": "export const TenantProviderKey = () => null;",
          "@/lib/studio/ai/connections-store": "export const getConnections = async () => ({canManage: window.fixture.role === 'ADMIN', states: [{ id:'openai', hint:'1234', prefs:{} },{ id:'google', hint:null, prefs:{} }]});",
          "../../ai/actions": "export const checkConnectionAction = () => ({}), saveConnectionKeyAction = checkConnectionAction, removeConnectionKeyAction = checkConnectionAction, setConnectionPrefsAction = checkConnectionAction;",
          "@/app/(main)/account/connections/_components/trends-connection-cards": "export const TrendsConnectionCards = () => null;",
          "@/config": "export default { auth: { enabled: true } };",
          "@clerk/nextjs": "export function useAuth() { return window.fixture.auth; }",
          "@clerk/nextjs/server": 'export async function auth() { return { userId: "fixture-owner" }; }',
          "@/components/deploy/live-deploy-guard": "export const AppUpdateSlot = () => null;",
          "@/components/mode-toggle": "export default () => null;",
          "@/components/ai-cost-badge": "export const AICostBadge = () => null;",
          "@/components/notifications/admin-notification-bell": "export const AdminNotificationBell = () => null;",
          "@/components/tenant-header-selector": `export const TenantHeaderSelector = ({ locations }) => locations[0].name;`,
          "@/components/user-profile": "export const UserProfile = () => null;",
          "@/app/(main)/admin/_components/impersonation-banner": "export const ImpersonationBanner = () => null;",
          "@/app/(main)/admin/_components/platform-access-banner": "export const PlatformAccessBanner = () => null;",
          "@/app/(main)/studio/_components/tenant-session-guard": "export const TenantSessionGuard = () => null;",
          "@/app/(main)/studio/actions": "export async function openEstioStudioLocation(formData) { window.fixture.selectedStudioLocation = formData.get('locationId'); }",
          "@/components/ai-usage/provider": "export const AiUsageProvider = ({ children }) => children;",
          "@/app/(main)/admin/viewings/sessions/_components/quick-assist-start-button": "export const QuickAssistStartButton = () => null;",
          "@/app/(main)/_review/document": "export const reviewDocument = async () => null;",
          "@/lib/build/library-draft-owner": "export const libraryDraftOwner = async () => false;",
          "@/lib/build/library-feedback": "export const feedbackPage = async () => null;",
          "../../_components/library-plan-picker": "export const LibraryPlanPicker = () => null;",
          "@/lib/brand-profile/service": "export async function getBrandProfile() { return {}; }",
          "@/lib/onboarding/auto-open": "export async function onboardingLandingFor() { return null; }",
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
  const css = (await readFile("components/form/tokens.css", "utf8")) + globals.css + (await readFile("components/form/form.css", "utf8")) + (await readFile("app/(main)/studio/_components/studio-pages.css", "utf8"));
  return { js: bundle.outputFiles[0].text, css };
}

async function setup(context: BrowserContext, fixture: Awaited<ReturnType<typeof assets>>) {
  const calls: { tenant?: string; session?: string }[] = [];
  let read = (route: Route) => reply(route, "offline");
  await context.route("**/*", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: fixture.js });
    if (path.startsWith("/images/") && path.endsWith(".png")) return route.fulfill({ path: "public" + decodeURIComponent(path) });
    if (path === "/fixture.css") return route.fulfill({ contentType: "text/css", body: fixture.css });
    if (path === endpoint) {
      const headers = route.request().headers();
      calls.push({ tenant: headers["x-studio-tenant"], session: headers["x-studio-session"] });
      return read(route);
    }
    if (path === "/api/studio/product-switch" || path === "/api/studio/tenant-switch") return route.fulfill({ status: 204 });
    if (!["/admin", "/admin/conversations", "/studio", "/studio/library", "/settings/devices", "/settings/devices/mobile", "/settings/devices/computer", "/settings", "/settings/general", "/settings/general/profile", "/settings/connections", "/settings/connections/social", "/settings/connections/openai", "/settings/connections/gemini"].includes(path)) throw new Error(`Unexpected fixture request ${path}`);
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
  return { button, dialog, recheck: dialog.getByRole("button", { name: "Recheck" }), devices: dialog.getByRole("link", { name: "Open Computer settings" }) };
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
              await page.waitForFunction(() => document.activeElement?.textContent === "Open Computer settings");
              assert.equal(await devices.getAttribute("href"), "/settings/devices/computer");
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
    assert.equal(await loading.devices.getAttribute("href"), "/settings/devices/computer");
    await page.evaluate("window.fixture.finish()");
    await loading.dialog.getByText(connected, { exact: true }).waitFor();
    assert.equal(await loading.devices.getAttribute("href"), "/settings/devices/computer");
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
    assert.equal(await current.devices.getAttribute("href"), "/settings/devices/computer");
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
    assert.equal(await current.devices.getAttribute("href"), "/settings/devices/computer");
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
    await page.getByRole("heading", { name: "Computer", exact: true }).waitFor();
    assert.equal(new URL(page.url()).search, "");

    await page.goto("https://substo.fixture.invalid/admin");
    await page.getByRole("button", { name: connected }).waitFor();
    await page.evaluate("window.fixture.replaceSession()");
    await page.getByRole("button", { name: connected }).waitFor({ state: "detached" });
    await page.goto("https://estio.fixture.invalid/studio?member=1");
    await page.getByRole("heading", { name: "Recent sources" }).waitFor();
    assert.equal(await page.getByRole("button", { name: connected }).count(), 0);
  } finally { await browser.close(); }
});

test("the shared sidebar stays clickable and Settings opens only on activation", { timeout: 60_000 }, async () => {
  const fixture = await assets();
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 844 } });
    await setup(context, fixture);
    const page = await openPage(context);
    const sidebar = page.locator("[data-app-sidebar]");
    const settings = sidebar.getByRole("navigation", { name: "Settings" });
    const trigger = settings.getByRole("button", { name: "Settings" });
    const devices = settings.getByRole("link", { name: "Devices" });
    const toggle = sidebar.getByRole("button", { name: /sidebar/ });

    async function checkWidth(width: number) {
      await page.waitForFunction(expected => document.querySelector("[data-app-sidebar]")?.getBoundingClientRect().width === expected, width);
      assert.equal(await toggle.getAttribute("aria-expanded"), String(width === 208));
    }

    async function clickToggleFromContentSide() {
      const box = (await toggle.boundingBox())!;
      const position = { x: box.width * 0.8, y: box.height / 2 };
      await page.mouse.move(box.x + position.x, box.y + position.y);
      await page.mouse.down();
      assert.equal(await toggle.evaluate((button, point) => button.contains(document.elementFromPoint(point.x, point.y)), {
        x: box.x + position.x, y: box.y + position.y,
      }), true, "the pressed button still owns the pointer on the content side");
      await page.mouse.up();
    }

    await page.goto("https://estio.fixture.invalid/admin/conversations?shell=1");
    await checkWidth(208);
    await clickToggleFromContentSide();
    await checkWidth(68);
    await page.reload();
    await checkWidth(68);
    await page.goto("https://estio.fixture.invalid/studio?shell=1");
    await checkWidth(68);
    await page.goto("https://estio.fixture.invalid/settings/devices/computer?shell=1");
    await checkWidth(68);
    await trigger.hover();
    await trigger.focus();
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    assert.equal(await devices.count(), 0);

    await trigger.click();
    await devices.waitFor();
    assert.equal(await devices.getAttribute("aria-current"), "page");
    await trigger.click();
    await devices.waitFor({ state: "hidden" });
    await trigger.press("Space");
    await devices.focus();
    await devices.press("Escape");
    await devices.waitFor({ state: "hidden" });
    assert.equal(await trigger.evaluate(button => button === document.activeElement), true);
    await trigger.press("Enter");
    await devices.waitFor();
    await page.reload();
    await checkWidth(68);
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    assert.equal(await devices.count(), 0);

    await clickToggleFromContentSide();
    await checkWidth(208);
    await page.reload();
    await checkWidth(208);

    const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await setup(mobileContext, fixture);
    const mobilePage = await openPage(mobileContext);
    await mobilePage.goto("https://estio.fixture.invalid/settings/devices/computer?shell=1");
    assert.equal(await mobilePage.evaluate(() => document.documentElement.scrollWidth), 390);
    await mobilePage.getByRole("button", { name: "Open menu" }).click();
    const sheet = mobilePage.getByRole("dialog");
    const mobileSettings = sheet.getByRole("navigation", { name: "Settings" });
    const mobileTrigger = mobileSettings.getByRole("button", { name: "Settings" });
    const mobileDevices = mobileSettings.getByRole("link", { name: "Devices" });
    assert.equal(await mobileTrigger.getAttribute("aria-expanded"), "false");
    assert.equal(await mobileDevices.count(), 0);
    await mobileTrigger.tap();
    await mobileDevices.waitFor();
    await mobileTrigger.press("Enter");
    await mobileDevices.waitFor({ state: "hidden" });
    await mobileTrigger.press("Space");
    await mobileDevices.press("Escape");
    assert.equal(await mobileTrigger.evaluate(button => button === document.activeElement), true);
    assert.equal(await mobileTrigger.getAttribute("aria-expanded"), "false");
    assert.equal(await sheet.getAttribute("data-state"), "open");
    await mobileTrigger.press("Escape");
    await sheet.waitFor({ state: "hidden" });
  } finally { await browser.close(); }
});

test("the 68px rail shows one direct switch with the current product and an accessible destination", { timeout: 60_000 }, async () => {
  const fixture = await assets();
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 844 } });
    await context.addInitScript(() => localStorage.setItem("admin-sidebar-collapsed", "true"));
    await setup(context, fixture);
    const page = await openPage(context);
    const sidebar = page.locator("[data-app-sidebar]");
    const switcher = sidebar.getByRole("group", { name: "Switch product" });
    for (const app of ["estio", "substo"]) {
      for (const product of ["crm", "studio"]) {
        await page.goto(`https://${app}.fixture.invalid/${product === "crm" ? "admin" : "studio"}?shell=1`);
        await page.waitForFunction(() => document.querySelector("[data-app-sidebar]")?.getBoundingClientRect().width === 68);
        const rail = (await sidebar.boundingBox())!;
        const current = product === "crm" ? "CRM" : "Studio";
        const destination = product === "crm" ? "Studio" : "CRM";
        const other = switcher.getByRole("button", { name: `Switch to ${destination}` });
        assert.equal(await switcher.getByRole("button").count(), 1);
        assert.equal(await other.getAttribute("title"), `Switch to ${destination}`);
        assert.equal(await other.innerText(), current);
        assert.equal(await other.locator("svg[aria-hidden=true]").count(), 1);
        const box = (await other.getByText(current, { exact: true }).boundingBox())!;
        assert.ok(box.width > 20 && box.height > 8, `${current} is visibly labelled`);
        assert.ok(box.x >= rail.x && box.x + box.width <= rail.x + rail.width, `${current} fits the rail`);
        await sidebar.getByRole("link").first().focus();
        await page.keyboard.press("Tab");
        assert.equal(await other.evaluate(button => button === document.activeElement), true);
        const activate = (app === "estio") === (product === "crm")
          ? () => other.click()
          : () => page.keyboard.press("Enter");
        if (app === "estio" && product === "crm") {
          await activate();
          await page.waitForFunction("window.fixture.selectedStudioLocation === 'location-a'");
        } else {
          const target = product === "crm" ? "/api/studio/product-switch" : "/api/studio/tenant-switch";
          const request = page.waitForRequest(request => new URL(request.url()).pathname === target);
          await activate();
          const submitted = await request;
          assert.equal(submitted.method(), "POST");
          const fields = new URLSearchParams(submitted.postData()!);
          assert.equal(fields.get("product"), product === "crm" ? "studio" : "crm");
          assert.equal(fields.get(product === "crm" ? "brandId" : "locationId"), "location-a");
        }
      }
    }
  } finally { await browser.close(); }
});

test("Settings keeps the same menu, ownership and return path from either product", { timeout: 90000 }, async t => {
  const fixture = await assets();
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  for (const app of ["estio", "substo"]) {
    for (const from of ["studio", "crm"]) {
      const width = (app === "estio") === (from === "studio") ? 390 : 1440;
      const context = await browser.newContext({ viewport: { width, height: 844 } });
      await setup(context, fixture);
      const page = await openPage(context);
      const base = `https://${app}.fixture.invalid`;
      const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
      const menu = page.getByRole("navigation", { name: "Settings", exact: true });
      const openMenu = page.getByRole("button", { name: "Open menu" });
      async function check(path: string, label: string) {
        await crumbs.getByText(label, { exact: true }).waitFor();
        assert.equal(page.url(), base + path);
        assert.equal(await crumbs.locator('[aria-current="page"]').innerText(), label);
        assert.equal(await crumbs.locator("a").first().getAttribute("href"), "/settings");
        assert.doesNotMatch(await crumbs.innerText(), /CRM|Studio/);
        assert.equal(await page.locator('a[href^="/settings/ai/connections"], a[href="/account/connections"], a[href^="/settings/integrations"]').count(), 0);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      }
      const previous = from === "crm" ? "/admin" : "/studio";
      await page.goto(base + previous + "?shell=1");
      if (width === 390) await openMenu.click();
      await menu.getByRole("button", { name: "Settings" }).press("Enter");
      await menu.getByRole("link", { name: "Overview" }).press("Enter");
      await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
      assert.equal(page.url(), base + "/settings");
      assert.equal(await crumbs.count(), 0);
      const directory = page.locator("main .fm-row");
      const rows = await directory.evaluateAll(links => links.map(link => link.getAttribute("href")));
      if (width === 390) await openMenu.click();
      assert.deepEqual(await menu.locator("a").evaluateAll(links => links.map(link => link.getAttribute("href"))), [previous, "/settings", ...rows]);
      assert.equal(await page.locator('a[href*="from="]').count(), 0);
      assert.equal(await page.getByRole("button", { name: "Settings", exact: true }).count(), 0);
      if (width === 390) await menu.getByRole("link", { name: "Overview" }).press("Escape");
      await page.locator('main .fm-row[href="/settings/devices"]').press("Enter");
      await check("/settings/devices", "Devices");
      const tabs = page.getByRole("navigation", { name: "Device type" });
      for (const label of ["Mobile", "Computer"]) {
        await tabs.getByRole("link", { name: label, exact: true }).press("Enter");
        const path = "/settings/devices/" + label.toLowerCase();
        await check(path, label);
        assert.equal(await tabs.locator('[aria-current="page"]').getAttribute("href"), path);
        assert.equal(await page.locator("main h1").innerText(), label);
        assert.equal(await crumbs.getByRole("link", { name: "Devices" }).getAttribute("href"), "/settings/devices");
      }
      await page.goBack();
      await check("/settings/devices/mobile", "Mobile");
      await crumbs.getByRole("link", { name: "Settings" }).press("Enter");
      await directory.filter({ hasText: "Connections" }).press("Enter");
      await check("/settings/connections", "Connections");
      assert.equal(await directory.filter({ hasText: "Google Workspace" }).count(), app === "estio" ? 1 : 0);
      await directory.filter({ hasText: "Social accounts" }).press("Enter");
      await check("/settings/connections/social", "Social accounts");
      await page.getByText(app === "estio" ? "Connected" : "Not connected", { exact: true }).waitFor();
      await crumbs.getByRole("link", { name: "Connections" }).press("Enter");
      await check("/settings/connections", "Connections");
      const openai = directory.filter({ hasText: "OpenAI API" });
      assert.match(await openai.innerText(), /Key saved/);
      await openai.press("Enter");
      await check("/settings/connections/openai", "OpenAI API");
      assert.equal(await page.getByRole("navigation", { name: "AI settings by type" }).count(), 0);
      assert.equal(await page.getByRole("button", { name: "Check connection" }).count(), 1);
      await crumbs.getByRole("link", { name: "Connections" }).press("Enter");
      await directory.filter({ hasText: "Google Gemini" }).press("Enter");
      await check("/settings/connections/gemini", "Google Gemini");
      assert.equal(await page.locator('input[type="password"]').count(), 1);
      await crumbs.getByRole("link", { name: "Settings" }).press("Enter");
      await directory.filter({ hasText: "General" }).press("Enter");
      await check("/settings/general", "General");
      await page.getByRole("link", { name: "Open business profile" }).press("Enter");
      await check("/settings/general/profile", "Business profile");
      await page.reload();
      await page.getByRole("link", { name: "Back to General" }).press("Enter");
      await check("/settings/general", "General");
      if (width === 390) await openMenu.click();
      assert.equal(await menu.getByRole("link", { name: "Back to app" }).getAttribute("href"), previous);
      await page.goto(base + "/settings/connections/openai?member=1");
      await check("/settings/connections/openai?member=1", "OpenAI API");
      assert.equal(await page.getByRole("button", { name: /Check connection|Replace|Disconnect/ }).count(), 0);
      await page.goto(base + "/settings/connections/gemini?member=1");
      await check("/settings/connections/gemini?member=1", "Google Gemini");
      assert.equal(await page.locator('input[type="password"]').count(), 0);
      await context.close();
    }
  }
});
