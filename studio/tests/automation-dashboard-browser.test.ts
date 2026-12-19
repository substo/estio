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
const current = {
  protocol: 2, configVersion: 5, youtube: {
    comments: null,
    background: { reason: "rate_limit", retryAt: now + 42_000 },
    media: null, running: null,
    recent: [{ event: "completed", at: now - 60_000, bucket: "media", workload: { rows: 44, requests: 9, operations: 2, durationMs: 1800 } }],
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
    comments: null, background: null, media: { reason: "verification" }, running: null, recent: [],
  } }),
] };

const modules: Record<string, string> = {
  "next/link": `import { forwardRef } from "react"; export default forwardRef(({ href, prefetch, scroll, replace, ...props }, ref) => <a href={href} ref={ref} {...props}/>);`,
  "next/image": `export default function Image({ src, alt, ...props }) { return <img src={src} alt={alt} {...props}/>; }`,
  "next/navigation": `const router = { refresh() { window.refreshes++; window.draw(); }, replace() {}, push() {} };
    export function useRouter() { return router; } export function notFound() { throw new Error("notFound"); }`,
  "next/cache": `export function revalidatePath() { window.draw(); }`,
  "@clerk/nextjs/server": `export async function auth() { return { actor: window.fixture.actor }; }`,
  "../_components/context": `export async function requireSettingsContext() {
    return { access: window.fixture.access, app: window.fixture.access.app, locationId: window.fixture.access.locationId, tenantHost: window.fixture.tenantHost };
  }`,
  "@/lib/auth/crm-action-guard": `export async function assertCrmActionAllowed() {}`,
  "@/lib/auth/active-location": `export async function resolveActiveLocation() { return { user: { id: "fixture-user" }, location: { id: window.fixture.access.locationId } }; }`,
  "@/lib/platform/profile": `export async function getPlatformProfile() { return window.fixture.actor ? null : { brand: window.fixture.access.app, userId: "fixture-user" }; }`,
  "@/lib/studio/devices": `export async function getStudioDevices() { return { canManage: window.fixture.access.role === "ADMIN", devices: window.fixture.devices, ownedDeviceIds: [] }; }`,
  "@/lib/studio/secrets": `export const hasStudioSecretsKey = () => true;`,
  "@/lib/studio/trends/inbox": `export async function getTrendsInboxAccess() { return { member: !window.fixture.actor, available: window.fixture.trends }; }`,
  "@/lib/studio/trends/connections/config": `export function providerAppSummary(_app, provider) { return { configured: window.fixture[provider] === true }; }`,
  "@/lib/studio/automation-settings": `
    import { SettingsVersionConflictError } from "@/lib/settings/errors";
    export async function readAutomationConfig() { return window.fixture.config; }
    export async function saveAutomationConfig(_location, _user, version, value) {
      window.saves.push({ version, value });
      await new Promise(resolve => { window.completeSave = resolve; });
      if (window.failSave) throw new SettingsVersionConflictError(version, version + 1);
      const old = window.fixture.config.value.youtube;
      if (value.youtube && old?.legacySharedMediaPerHour && old.mediaPerHour === value.youtube.mediaPerHour
        && old.backgroundPerHour === value.youtube.backgroundPerHour) {
        value = { ...value, youtube: { ...value.youtube, legacySharedMediaPerHour: old.legacySharedMediaPerHour } };
      }
      window.fixture.config = { version: version + 1, value };
    }`,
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
      import AutomationPage from "./app/(main)/settings/automation/page";
      import DevicesPage from "./app/(main)/settings/computer/page";
      const root = createRoot(document.querySelector("#root"));
      window.refreshes = 0;
      window.saves = [];
      window.draw = async () => {
        const render = location.pathname === "/settings/computer" ? DevicesPage : AutomationPage;
        const searchParams = Promise.resolve(Object.fromEntries(new URLSearchParams(location.search)));
        root.render(await render({ searchParams }));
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
    css: (await readFile("components/form/tokens.css", "utf8")) + globals.css + (await readFile("components/form/form.css", "utf8")),
  };
};

let resources: ReturnType<typeof assets> | undefined;
async function setup(browser: Browser, data: typeof fixture = fixture, path = "/settings/automation?from=studio", fakeClock = false) {
  const { js, css } = await (resources ??= assets());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: "America/New_York" });
  page.setDefaultTimeout(6000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  if (fakeClock) {
    await page.clock.install({ time: now });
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
  await page.screenshot({ path: `${evidence}/${name}.png`, fullPage: true });
}

async function assertFits(page: Page, width: number) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
}

test("Mac protection is responsive, localizes retry times and stops showing stale holds", async t => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const { page, errors } = await setup(browser, fixture, undefined, true);
  const macs = page.getByRole("region", { name: "Paired Mac protection" });
  assert.equal(await macs.getByText("Settings applied", { exact: true }).count(), 1);
  assert.equal(await macs.getByText(/Settings pending until/).count(), 1);
  assert.equal(await macs.getByText(/Earliest retry in 42 sec/).count(), 1);
  assert.equal(await macs.getByText(/15:00:42 EET/).count(), 1);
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

  await page.clock.runFor(2000);
  await macs.getByText(/Earliest retry in 40 sec/).waitFor();
  await page.clock.fastForward(41_000);
  await macs.getByText(/Earliest retry in/).waitFor({ state: "detached" });
  assert.equal(await macs.getByText(/asked for verification/).count(), 1);
  await page.clock.fastForward(47_000);
  assert.equal(await macs.getByText("Check-in expired").count(), 2);
  assert.equal(await macs.getByText(/asked for verification/).count(), 0);
  assert.equal(await macs.getByText("Settings applied at last report").count(), 1);
  assert.equal(await macs.getByText(/44 rows · 9 observed requests/).count(), 1);
  await macs.getByRole("button", { name: "Refresh status" }).click();
  assert.equal(await page.evaluate(() => Reflect.get(window, "refreshes")), 1);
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
  await page.getByRole("alert").filter({ hasText: "Someone changed these settings" }).waitFor();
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
    youtube: { commentsPerHour: 4, backgroundPerHour: 2, mediaPerHour: 2, minIntervalSeconds: 70, maxIntervalSeconds: 70 },
  } });
  await overrideSummary.click();
  await page.getByText(/legacy combined cap of 2/).waitFor();
  await page.getByRole("checkbox", { name: "Use separate limits for YouTube" }).uncheck();
  await page.getByRole("checkbox", { name: "Use separate limits for YouTube" }).check();
  assert.equal(await field("youtube.commentsPerHour").inputValue(), "4");
  const restore = page.getByRole("button", { name: "Restore recommended settings" });
  await restore.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("alertdialog", { name: "Restore recommended settings?" });
  await dialog.waitFor();
  await page.waitForFunction(() => document.activeElement?.textContent === "Cancel");
  await page.keyboard.press("Shift+Tab");
  await page.waitForFunction(() => document.activeElement?.textContent === "Restore settings");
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
