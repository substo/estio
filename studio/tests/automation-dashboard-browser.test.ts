import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import { defaultAutomationSettings, storedAutomationSettingsSchema } from "../../lib/studio/automation-policy";
import { defaultDeviceConfig } from "../../lib/studio/devices-policy";

const origin = "https://automation.fixture.invalid";
const evidence = process.env.AUTOMATION_BROWSER_EVIDENCE_DIR ?? "/tmp/estio-automation-dashboard-review";
const now = Date.parse("2026-12-19T13:00:00Z");
const config = {
  version: 5,
  value: storedAutomationSettingsSchema.parse({ youtube: { commentsPerHour: 3, mediaPerHour: 2, spacingSeconds: 70 } }),
};
const measurement = { at: now - 60_000, bucket: "media", workload: { rows: 44, requests: 9, operations: 2, durationMs: 1800 } };
const limit = { reason: "rate_limit", retryAt: now + 42_000 };
const verification = { reason: "verification" };
const current = {
  protocol: 2, configVersion: 5, youtube: {
    comments: limit, background: limit, media: limit, running: null,
    completion: { ...measurement, configVersion: 4, minIntervalSeconds: 1, maxIntervalSeconds: 60 },
    recent: [{ event: "rate_limit", at: now - 61_000, bucket: "media", retryAt: now + 32_000 },
      { event: "completed", ...measurement, at: now - 200_000 }],
  },
};
function mac(id: string, name: string, report: object) {
  const capabilities: Record<string, unknown> = { automation: report };
  return {
    id, name, platform: "darwin", created_at: new Date(now - 86400_000).toISOString(),
    last_seen_at: new Date(now - 1000).toISOString(), online: true, paused: false, processingEnabled: true,
    status: "online", allowed_kinds: [], commands: [], capabilities,
    research: { ready: false, providers: [], reason: "Fixture has no subscriptions" },
    config: { version: 1, appliedVersion: 1, status: "applied", report: {}, value: {
      ...defaultDeviceConfig, resources: { ...defaultDeviceConfig.resources, workingHours: { start: "09:00", end: "18:00", timeZone: "Europe/London" } },
    } },
  };
}

const access = { app: "substo", userId: "fixture-user", locationName: "Night Sky Studio", locationId: "fixture-location", timeZone: "Asia/Nicosia", role: "ADMIN" };
const fixture = { config, access, trends: true, meta: true, devices: [
  mac("mac-one", "Desk Mac", current),
  mac("mac-two", "Edit Mac", { ...current, configVersion: 4, youtube: {
    comments: verification, background: verification, media: verification, running: null, recent: [],
  } }),
] };

const modules: Record<string, string> = {
  "server-only": "",
  "./access": `export async function getStudioAccess() { return window.fixture.access; }`,
  "@/lib/auth/tenant-context": `export async function resolveTenantContext() { return window.fixture.access; }`,
  "./automation-dashboard-query": `export function automationDashboardQuery() {}`,
  "./studio-db": `export const studioDb = { async one() {
    const { devices, jobs = [] } = window.fixture;
    if (window.failRead) throw new Error("storage");
    const handlers = ["studio.source_details", "studio.video_transcribe"];
    const macs = devices.map(d => ({
      id: d.id, name: d.name, created_at: d.created_at, seen_at: d.online ? d.last_seen_at : null,
      paused: d.paused, processing_enabled: d.processingEnabled, allowed_kinds: handlers,
      hours: d.config.value.resources.workingHours, setup_applied: d.config.status === "applied", transcription: true,
      report: { ...d.capabilities, handlers, sourceDetailsReady: true, sourceCommentsVersion: 1, videoReady: true },
    }));
    const running = jobs.filter(j => j.status === "running").length;
    return { macs, asOf: Date.now(), jobs, running, queued: jobs.length - running, expired: 0 };
  } };`,
  "next/link": `import { forwardRef } from "react"; export default forwardRef(({ href, prefetch, scroll, replace, ...props }, ref) => <a href={href} ref={ref} {...props}/>);`,
  "next/image": `export default function Image({ src, alt, ...props }) { return <img src={src} alt={alt} {...props}/>; }`,
  "next/navigation": `const router = { refresh() { window.refreshes++; window.draw(); }, replace() {}, push() {} };
    export function redirect() { throw new Error("Unexpected redirect"); } export function useRouter() { return router; } export function notFound() { throw new Error("notFound"); }`,
  "next/cache": `export function revalidatePath() { window.draw(); }`,
  "@clerk/nextjs/server": `export async function auth() { return { actor: window.fixture.actor }; }`,
  "../_components/context": `export async function requireSettingsContext() {
    return { access: window.fixture.access, app: window.fixture.access.app, locationId: window.fixture.access.locationId, tenantHost: window.fixture.tenantHost };
  }`,
  "@/lib/auth/crm-action-guard": `export async function assertCrmActionAllowed() { if (window.disconnect) throw new Error("transport"); }`,
  "@/lib/auth/active-location": `export async function resolveActiveLocation() { return { user: { id: "fixture-user" }, location: { id: window.fixture.access.locationId } }; }`,
  "@/lib/platform/profile": `export async function getPlatformProfile() { return window.fixture.actor ? null : { brand: window.fixture.access.app, userId: "fixture-user" }; }`,
  "@/lib/studio/devices": `export async function getStudioDevices() { return { canManage: window.fixture.access.role === "ADMIN", devices: window.fixture.devices, ownedDeviceIds: [] }; }`,
  "@/lib/studio/secrets": `export const hasStudioSecretsKey = () => true;`,
  "@/lib/studio/trends/inbox": `export async function getTrendsInboxAccess() { return { member: !window.fixture.actor, available: window.fixture.trends }; }`,
  "@/lib/studio/trends/connections/config": `export function providerAppSummary(_app, provider) { return { configured: window.fixture[provider] === true }; }`,
  "@/lib/settings/service": `
    import { SettingsVersionConflictError } from "@/lib/settings/errors";
    export const settingsService = {
      async getDocument() {
        const { version, value } = window.fixture.config;
        return { version, payload: value };
      },
      async upsertDocument({ expectedVersion: version, payload: value }) {
        window.saves.push({ version, value });
        await new Promise(resolve => { window.completeSave = resolve; });
        if (window.failSave) throw new Error("storage");
        if (window.fixture.config.version !== version) throw new SettingsVersionConflictError(version, window.fixture.config.version);
        window.fixture.config = { version: version + 1, value };
      },
    };`,
  "@/app/(main)/studio/_components/use-studio-command": `export function useStudioCommand() {
    return { run() { throw new Error("Unrequested device action"); }, reset() {} };
  }`,
  "./trends-device-settings": `export function TrendsDeviceSettings() { return null; }`,
  "./mobile-devices": `export function MobileDevices() { return null; }`,
};

const assets = async () => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { FormScope } from "./components/form/scope";
      import AutomationPage from "./app/(main)/settings/automation/page";
      import DevicesPage from "./app/(main)/settings/computer/page";
      const root = createRoot(document.querySelector("#root"));
      import { GET } from "./app/api/studio/automation/route";
      window.refreshes = 0;
      window.polls = 0;
      const original = window.fetch;
      window.fetch = (url, init) => {
        if (url !== "/api/studio/automation") return original(url, init);
        window.polls++;
        return GET(new Request(new URL(url, location.href), init), { params: Promise.resolve({}) });
      };
      window.saves = [];
      window.draw = async () => {
        const render = location.pathname === "/settings/computer" ? DevicesPage : AutomationPage;
        const searchParams = Promise.resolve(Object.fromEntries(new URLSearchParams(location.search)));
        // Use the real theme bridge, Settings gutters and desktop sidebar width.
        const content = await render({ searchParams });
        root.render(<FormScope className="min-h-dvh">
          <div className="grid w-full lg:[grid-template-columns:var(--admin-sidebar-width,208px)_minmax(0,1fr)]">
            <div className="hidden lg:block" aria-hidden="true" />
            <div className="min-w-0 p-4 lg:p-6">{content}</div>
          </div>
        </FormScope>);
      };
      window.draw();
    ` },
    outfile: "/virtual/fixture.js", bundle: true, write: false, jsx: "automatic", platform: "browser", logLevel: "silent",
    define: { "process.env.NODE_ENV": JSON.stringify("production"), "process.env": "{}" },
    plugins: [{
      name: "fixture-modules",
      setup(plugin) {
        plugin.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(modules, path) ? { path, namespace: "fixture" } : undefined);
        plugin.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: modules[path], resolveDir: process.cwd(), loader: "jsx" }));
      },
    }],
  });
  const globals = await postcss([tailwindcss]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
  return {
    js: bundle.outputFiles.find(file => file.path.endsWith(".js"))!.text,
    css: globals.css + (await readFile("components/form/tokens.css", "utf8")) + (await readFile("components/form/form.css", "utf8")),
  };
};

let resources: ReturnType<typeof assets> | undefined;
async function setup(browser: Browser, data: typeof fixture & { jobs?: object[]; actor?: object } = fixture, path = "/settings/automation?from=studio", fakeClock = false) {
  const { js, css } = await (resources ??= assets());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "en-US", timezoneId: "America/New_York" });
  page.setDefaultTimeout(6000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  if (fakeClock) {
    await page.clock.install({ time: now - 1000 });
    await page.clock.pauseAt(now);
  } else {
    await page.clock.setFixedTime(now);
  }
  await page.addInitScript(data => Object.assign(window, { fixture: data }), data);
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && url.pathname === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: js });
    if (url.origin === origin && url.pathname === "/fixture.css") return route.fulfill({ contentType: "text/css", body: css });
    if (url.origin === origin && (url.pathname === "/settings/automation" || url.pathname === "/settings/computer")) {
      return route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="en"><title>Automation fixture</title><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script></html>' });
    }
    errors.push(`Unexpected request to ${url.href}`);
    return route.abort();
  });
  await page.goto(origin + path);
  await page.getByRole("heading", { name: path.startsWith("/settings/computer") ? "Devices" : "Automation", exact: true }).waitFor();
  return { page, errors };
}

async function shot(page: Page, name: string) {
  await mkdir(evidence, { recursive: true });
  // Chrome can repeat the first tile in fullPage captures after resizing.
  // Capture the real scrolled viewport and verify its landmarks before each shot.
  assert.equal(await page.locator("h1").count(), 1);
  if (page.viewportSize()!.width >= 1024) {
    assert.ok(await page.locator("h1").evaluate(node => node.getBoundingClientRect().left > 208));
  }
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  for (const edge of ["top", "bottom"]) {
    await page.evaluate(y => window.scrollTo({ top: y, behavior: "instant" }), edge === "top" ? 0 : height);
    const offset = await page.evaluate(() => window.scrollY);
    assert.equal(offset, edge === "top" ? 0 : height - page.viewportSize()!.height);
    const target = page.locator(edge === "top" ? "h1" : "#other-automation-controls");
    assert.ok(await target.evaluate(node => {
      const rect = node.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= innerHeight;
    }));
    await page.screenshot({ path: `${evidence}/${name}-${edge}.png` });
  }
}

async function assertFits(page: Page, width: number) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
}

const job = {
  id: "one", device_id: "mac-one", kind: "studio.source_details", status: "queued",
  mode: "comments", marker: "comments", created_at: new Date(now - 1000).toISOString(),
  run_after: new Date(now + 56_000).toISOString(), source_id: "00000000-0000-4000-8000-000000000003",
};
const populated = { ...fixture, jobs: [
  job, { ...job, id: "two", device_id: "mac-two", mode: "details", marker: "media", source_id: null },
  { ...job, id: "three", kind: "studio.video_transcribe", pasted: true, device_id: null, source_id: null },
  { ...job, id: "four", kind: "studio.video_transcribe", slides: true },
] };

test("Mac protection is responsive, localizes retry times and stops showing stale holds", async t => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const { page, errors } = await setup(browser, populated, undefined, true);
  const macs = page.getByRole("region", { name: "Paired Mac protection" });
  assert.equal(await macs.getByText("Settings applied", { exact: true }).count(), 1);
  assert.equal(await macs.getByText(/Settings pending until/).count(), 1);
  await macs.getByText(/Earliest retry in 42 secs?/).waitFor();
  await macs.getByText(/8:00:42 AM EST/).waitFor();
  await macs.getByText(/YouTube cooldown until .*8:00:32 AM EST/).waitFor();
  const queue = page.locator("#automation-queue");
  await queue.getByText(/56 secs? left/).first().waitFor();
  assert.equal(await queue.locator("li:visible").count(), 3);
  await queue.locator("summary").focus();
  await page.keyboard.press("Space");
  assert.equal(await queue.locator("li:visible").count(), 4);
  await page.keyboard.press("Enter");
  await queue.getByRole("link", { name: "Desk Mac" }).focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.activeElement?.id === "automation-mac-mac-one");
  assert.equal(await macs.locator("code").count(), 1);
  assert.equal(await macs.getByText(/asked for verification/).count(), 1);
  assert.equal(await page.getByRole("link", { name: "Studio Schedules" }).getAttribute("href"), "/studio/schedules?from=studio");
  assert.equal(await page.getByRole("link", { name: "Jobs", exact: true }).getAttribute("href"), "/studio/jobs?from=studio");
  assert.equal(await page.getByRole("link", { name: "Meta connection" }).getAttribute("href"), "/account/connections?from=studio#meta-trends");
  assert.equal(await page.getByRole("link", { name: "TikTok connection" }).count(), 0);
  assert.equal(await page.getByRole("link", { name: "Studio Trends" }).getAttribute("href"), "/studio/library?view=trends&from=studio");
  assert.equal(await page.getByRole("link", { name: "YouTube Discovery" }).getAttribute("href"), "/studio/youtube?from=studio");
  await assertFits(page, 1440);
  await shot(page, "desktop-admin-holds");

  const summary = page.getByText("Recent YouTube activity", { exact: false }).first();
  await summary.focus();
  await page.keyboard.press("Enter");
  await macs.getByText(/44 rows · 9 observed requests/).waitFor();
  for (const [width, height, name] of [[820, 1024, "tablet-activity"], [390, 844, "mobile-admin-holds"]] as const) {
    await page.setViewportSize({ width, height });
    await assertFits(page, width);
    await shot(page, name);
  }

  const delay = macs.locator("summary").filter({ hasText: "Time between jobs" });
  await delay.focus();
  await page.keyboard.press("Enter");
  await macs.getByText(/60 secs? of 70 secs? credited/).waitFor();
  await macs.getByText(/At completion .*settings v4/).waitFor();
  for (const [width, height, name] of [[1440, 900, "desktop"], [820, 1024, "tablet"], [390, 844, "mobile"]] as const) {
    await page.setViewportSize({ width, height });
    for (const [id, part] of [["automation-mac-mac-one", "activity"], ["youtube-pacing", "presets"]]) {
      await page.locator("#" + id).evaluate(node => node.scrollIntoView({ block: "start", behavior: "instant" }));
      await assertFits(page, width);
      await page.screenshot({ path: `${evidence}/${name}-${part}.png` });
    }
  }
  await page.setViewportSize({ width: 320, height: 720 });
  await assertFits(page, 320);
  await page.clock.runFor(2000);
  await macs.getByText(/Earliest retry in 40 sec/).waitFor();
  await page.clock.runFor(8000);
  await macs.getByText(/Interval complete/).waitFor();
  await page.clock.runFor(32_000);
  await macs.getByText(/Earliest retry in/).waitFor({ state: "detached" });
  assert.equal(await macs.getByText(/asked for verification/).count(), 1);
  await page.clock.runFor(47_000);
  await page.waitForFunction(() => document.querySelectorAll("#pacing-macs code").length === 0);
  assert.equal(await macs.getByText("Offline", { exact: true }).count(), 2);
  assert.equal(await macs.getByText(/asked for verification/).count(), 0);
  assert.equal(await macs.getByText("Settings applied at last report").count(), 1);
  assert.equal(await macs.getByText(/44 rows · 9 observed requests/).count(), 1);
  const reads = await page.evaluate(() => Reflect.get(window, "polls"));
  await macs.getByRole("button", { name: "Refresh status" }).click();
  assert.equal(await page.evaluate(() => Reflect.get(window, "polls")), reads + 1);
  assert.deepEqual(errors, []);
});

test("presets stay editable, save is explicit, and the override survives failed saves and default edits", async t => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const { page, errors } = await setup(browser, fixture, "/settings/automation?from=crm#youtube-pacing");
  const save = page.getByRole("button", { name: "Save limits" });
  const overrideSummary = page.locator("summary").filter({ hasText: "YouTube override" });
  const field = (name: string) => page.locator(`input[name="${name}"]`);
  const reads = () => page.evaluate(() => Reflect.get(window, "saves"));
  await page.getByRole("radio", { name: /Conservative/ }).check();
  assert.equal(await field("defaults.backgroundPerHour").inputValue(), "1");
  assert.equal(await field("defaults.minIntervalSeconds").inputValue(), "30");
  assert.equal(await field("defaults.maxIntervalSeconds").inputValue(), "120");
  await field("defaults.maxIntervalSeconds").fill("14");
  assert.equal(await page.getByRole("radio", { name: /Custom/ }).isChecked(), true);
  await save.click();
  await page.getByText("Set the maximum at or above the minimum.").waitFor();
  await page.waitForFunction(() => document.activeElement?.id === "defaults.maxIntervalSeconds");
  assert.deepEqual(await reads(), []);
  await field("defaults.maxIntervalSeconds").fill("90");
  await page.getByRole("radio", { name: /Recommended/ }).check();
  assert.equal(await field("defaults.maxIntervalSeconds").inputValue(), "60");
  await page.getByRole("radio", { name: /Custom/ }).check();
  assert.equal(await field("defaults.maxIntervalSeconds").inputValue(), "90");

  await overrideSummary.click();
  assert.equal(await field("youtube.minIntervalSeconds").inputValue(), "70");
  await page.getByText(/legacy combined cap of 2/).waitFor();
  await field("youtube.commentsPerHour").fill("4");
  await field("youtube.maxIntervalSeconds").fill("60");
  await overrideSummary.click();
  await save.click();
  await page.waitForFunction(() => document.activeElement?.id === "youtube.maxIntervalSeconds");
  assert.deepEqual(await reads(), []);
  await field("youtube.maxIntervalSeconds").fill("70");

  await page.evaluate(() => Reflect.set(window, "failSave", true));
  await save.click();
  await page.getByRole("status").filter({ hasText: "Saving limits" }).waitFor();
  await page.evaluate(() => Reflect.get(window, "completeSave")());
  await page.getByRole("alert").filter({ hasText: "Could not save" }).waitFor();
  assert.equal(await field("defaults.maxIntervalSeconds").inputValue(), "90");
  assert.equal(await field("youtube.commentsPerHour").inputValue(), "4");
  await shot(page, "failed-save");

  await page.evaluate(() => Reflect.set(window, "failSave", false));
  await save.click();
  await page.getByRole("status").filter({ hasText: "Saving limits" }).waitFor();
  await page.evaluate(() => Reflect.get(window, "completeSave")());
  await page.getByRole("status").filter({ hasText: "Saved." }).waitFor();
  assert.deepEqual((await reads())[1], { version: 5, value: {
    schemaVersion: 2, defaults: { commentsPerHour: null, backgroundPerHour: 1, mediaPerHour: 1, minIntervalSeconds: 30, maxIntervalSeconds: 90 },
    youtube: { commentsPerHour: 4, backgroundPerHour: 2, mediaPerHour: 2, minIntervalSeconds: 70, maxIntervalSeconds: 70, legacySharedMediaPerHour: 2 },
  } });
  await overrideSummary.click();
  await page.getByText(/legacy combined cap of 2/).waitFor();
  await page.getByRole("checkbox", { name: "Use separate limits for YouTube" }).uncheck();
  await page.getByRole("checkbox", { name: "Use separate limits for YouTube" }).check();
  assert.equal(await field("youtube.commentsPerHour").inputValue(), "4");
  const restore = page.getByRole("button", { name: "Restore recommended settings" });
  await page.setViewportSize({ width: 390, height: 844 });
  await assertFits(page, 390);
  await restore.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("alertdialog", { name: "Restore recommended settings?" });
  await dialog.waitFor();
  await assertFits(page, 390);
  await page.screenshot({ path: `${evidence}/mobile-restore.png`, animations: "disabled" });
  await page.waitForFunction(() => document.activeElement?.textContent === "Cancel");
  await page.keyboard.press("Shift+Tab");
  await page.waitForFunction(() => document.activeElement?.textContent === "Restore settings");
  await page.keyboard.press("Tab");
  await page.waitForFunction(() => document.activeElement?.textContent === "Cancel");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement?.textContent === "Restore recommended settings");
  assert.equal((await reads()).length, 2);
  await restore.click();
  await dialog.getByRole("button", { name: "Restore settings" }).click();
  await page.getByRole("status").filter({ hasText: "Saving limits" }).waitFor();
  await page.evaluate(() => Reflect.get(window, "completeSave")());
  await page.getByRole("status").filter({ hasText: "Saved." }).waitFor();
  assert.deepEqual((await reads())[2], { version: 6, value: defaultAutomationSettings });
  assert.equal(await page.getByRole("radio", { name: /Recommended/ }).isChecked(), true);
  await page.getByText("Uses defaults", { exact: true }).waitFor();
  assert.deepEqual(errors, []);
});

test("members see saved limits; working-hours links open and focus the correct Mac setup", async t => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const member = { ...fixture, access: { ...access, role: "MEMBER" }, trends: false, devices: [] };
  const blank = await setup(browser, member, "/settings/automation?from=crm");
  await blank.page.setViewportSize({ width: 390, height: 844 });
  await blank.page.getByText(/No Macs are paired/).waitFor();
  assert.equal(await blank.page.getByRole("button", { name: /Save limits|Refresh status/ }).count(), 0);
  assert.equal(await blank.page.getByRole("spinbutton").count(), 0);
  assert.equal(await blank.page.getByRole("link", { name: /Studio Trends|Meta connection/ }).count(), 0);
  assert.equal(await blank.page.getByRole("link", { name: "Devices", exact: true }).getAttribute("href"), "/settings/computer?from=crm");
  await assertFits(blank.page, 390);
  await shot(blank.page, "mobile-member-empty");

  const { page, errors } = await setup(browser, { ...member, devices: fixture.devices }, "/settings/automation?from=crm");
  await page.getByRole("link", { name: "Working hours for Edit Mac" }).focus();
  await page.keyboard.press("Enter");
  await page.waitForURL("**/settings/computer?from=crm#setup-mac-two");
  await page.waitForFunction(() => document.activeElement?.id === "setup-mac-two");
  assert.equal(await page.locator("#setup-mac-two").locator("..").getAttribute("open"), "");
  assert.equal(await page.locator("#setup-mac-one").locator("..").getAttribute("open"), null);
  const setupGroup = page.getByRole("group", { name: "Setup for Edit Mac" });
  assert.equal(await setupGroup.getByRole("checkbox", { name: "Only during working hours" }).isDisabled(), true);
  await page.evaluate(() => { location.hash = "setup-mac-one"; });
  await page.waitForFunction(() => document.activeElement?.id === "setup-mac-one");
  await page.evaluate(() => history.back());
  await page.waitForFunction(() => document.activeElement?.id === "setup-mac-two");
  assert.deepEqual(blank.errors, []);
  assert.deepEqual(errors, []);
});

test("local processing restrictions take precedence over heartbeat holds", async t => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const first = fixture.devices[0];
  const legacy = mac("mac-four", "Legacy Mac", { protocol: 1, configVersion: 5, youtube: {
    comments: null, media: { reason: "hourly_limit", retryAt: now + 60_000 },
  } });
  const { page, errors } = await setup(browser, {
    ...fixture,
    devices: [
      { ...first, name: "Paused Mac", paused: true },
      { ...first, id: "mac-two", name: "Offline Mac", online: false },
      { ...first, id: "mac-three", name: "After-hours Mac", capabilities: {
        ...first.capabilities, processingBlocked: ["outside_working_hours"],
      } },
      legacy,
    ],
  });
  const macs = page.getByRole("region", { name: "Paired Mac protection" });
  await macs.getByText("Paused", { exact: true }).waitFor();
  await macs.getByText("Offline", { exact: true }).waitFor();
  await macs.getByText("Outside the working hours in Setup").waitFor();
  await macs.getByText("Update to Companion 113 or later", { exact: false }).waitFor();
  assert.equal(await macs.getByText(/rate-limited this Mac/).count(), 0);
  assert.equal(await macs.getByText(/Earliest retry in/).count(), 1);
  assert.deepEqual(errors, []);
});

test("external changes keep the draft and version, failed reads hide instructions and a tenant switch clears the page", async t => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const { page, errors } = await setup(browser, { ...populated, access: { ...access, app: "estio" } });
  const input = page.locator('input[name="defaults.commentsPerHour"]');
  await input.fill("6");
  await page.evaluate(() => {
    const data = Reflect.get(window, "fixture");
    data.config.version++;
    data.config.value.defaults.commentsPerHour = 2;
    window.dispatchEvent(new Event("focus"));
  });
  await page.getByText(/Copy any edits/).waitFor();
  assert.equal(await input.inputValue(), "6");
  assert.equal(await page.locator('input[name="version"]').inputValue(), "5");
  assert.equal(await page.locator("#pacing-macs").getByText(/Settings pending/).count(), 2);
  await page.getByRole("button", { name: "Save limits" }).click();
  await page.getByText("Saving limits…").waitFor();
  await page.evaluate(() => Reflect.get(window, "completeSave")());
  await page.getByRole("alert").filter({ hasText: /Someone changed/ }).waitFor();
  assert.equal(await input.inputValue(), "6");
  await page.evaluate(() => {
    Reflect.set(window, "failRead", true);
    window.dispatchEvent(new Event("focus"));
  });
  await page.getByText("Last known YouTube queue").waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await assertFits(page, 390);
  await shot(page, "mobile-stale");
  await page.getByText(/4 queued/).waitFor();
  assert.equal(await page.locator("#pacing-macs code").count(), 0);
  assert.doesNotMatch(await page.locator("main").innerText(), /sec left|Earliest retry in|Complete the check/);
  await page.evaluate(() => Reflect.set(window, "failRead", false));
  await page.getByRole("button", { name: "Retry" }).click();
  await page.locator("#pacing-macs code").waitFor();
  assert.equal(await input.inputValue(), "6");
  await page.evaluate(() => {
    Reflect.get(window, "fixture").access.locationId = "another-location";
    window.dispatchEvent(new Event("focus"));
  });
  await page.getByText(/selection or access changed/).waitFor();
  assert.equal(await page.locator("form, #pacing-macs, #automation-queue, a").count(), 0);
  assert.deepEqual(errors, []);
});

test("save locks editing until a fresh read and only the normalized document resets controls", async t => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const { page, errors } = await setup(browser);
  const input = page.locator('input[name="defaults.commentsPerHour"]');
  await input.fill("5");
  const save = page.getByRole("button", { name: "Save limits" });
  await save.click();
  await page.getByText("Saving limits…").waitFor();
  assert.ok(await input.isDisabled());
  await page.evaluate(() => {
    // Fail only the API refresh, after the action commits.
    const real = window.fetch;
    window.fetch = async () => { window.fetch = real; return new Response(null, { status: 503 }); };
    Reflect.get(window, "completeSave")();
  });
  await page.getByText(/Waiting for the updated limits/).waitFor();
  assert.equal(await page.getByText("Unsaved changes").count(), 0);
  assert.ok(await save.isDisabled());
  assert.ok(await input.isDisabled());
  assert.equal(await page.locator('input[name="version"]').inputValue(), "5");
  await page.getByRole("button", { name: "Retry" }).click();
  await page.getByText(/Saved. The new limits/).waitFor();
  assert.equal(await input.inputValue(), "5");
  assert.equal(await page.locator('input[name="version"]').inputValue(), "6");
  assert.ok(await save.isEnabled());
  await input.fill("4");
  assert.equal(await page.getByText(/Saved. The new limits/).count(), 0);
  await page.evaluate(() => Reflect.set(window, "disconnect", true));
  await save.click();
  await page.getByRole("alert").filter({ hasText: "Could not confirm" }).waitFor();
  assert.equal(await input.inputValue(), "4");
  assert.equal(await page.locator('input[name="version"]').inputValue(), "6");
  assert.deepEqual(errors, []);
});

test("Companion 113 supplies only confirmed spacing and read-only views follow saved settings", async t => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const old = mac("mac-one", "Mac".repeat(34), {
    protocol: 2, configVersion: 5, youtube: {
      comments: null, background: null, media: { reason: "minimum_spacing", retryAt: now + 10_000 },
      running: null, recent: [{ ...measurement, event: "completed" }],
    },
  });
  const { page, errors } = await setup(browser, {
    ...populated, devices: [old], access: { ...access, role: "MEMBER", locationName: "Brand".repeat(30) },
  });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  const delay = page.locator("#pacing-macs summary").filter({ hasText: "Time between jobs" });
  await delay.focus();
  await page.keyboard.press("Space");
  await page.getByText(/did not report the limits in effect at completion/).waitFor();
  await page.getByText(/Current interval .*settings v5/).waitFor();
  await assertFits(page, 320);
  await page.evaluate(() => {
    const data = Reflect.get(window, "fixture");
    data.config.version++;
    data.config.value.defaults.commentsPerHour = 5;
    window.dispatchEvent(new Event("focus"));
  });
  await page.getByText("5 jobs/hour").waitFor();
  await page.getByText(/has not confirmed the saved limits/).waitFor();
  assert.equal(await page.locator("form, input").count(), 0);
  assert.deepEqual(errors, []);
  const actor = await setup(browser, { ...fixture, actor: {} });
  assert.equal(await actor.page.locator("form, input").count(), 0);
  assert.equal(await actor.page.getByRole("link", { name: /Discovery|Trends|connection/ }).count(), 0);
  assert.deepEqual(actor.errors, []);
});
