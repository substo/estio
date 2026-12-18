import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import type { MonitorBoard, MonitorOptions, MonitorRow } from "../../lib/studio/trends/monitor-service";
import type { MonitorCommand } from "../../lib/studio/trends/monitor-policy";

const origin = "https://trends-monitor.fixture.invalid";
const watched = "b0000000-0000-4000-8000-000000000001";
const timestamp = "2026-12-18T10:01:00Z";
const connectionId = (word: string, user: string) => `google_youtube:${word === "brand" ? "substo" : "estio"}:${user}`;
const row: MonitorRow = {
  id: watched, channelRecordId: watched, channelTitle: "Watched homes", externalAccountId: "UC" + "a".repeat(22),
  platform: "youtube", accountType: "youtube_channel", scope: "rival_public", status: "active", statusReason: null, issue: null,
  consentVersion: 1, connectionId: null, cadenceMinutes: 60, dailyCallBudget: 6, version: 1,
  fields: ["id", "viewCount"], topics: [], markets: [], languages: ["en"], callsToday: 2,
  nextRunAt: null, backoffUntil: null, lastSuccessAt: timestamp, lastErrorCode: null, lastErrorAt: null,
  coverage: { postsTracked: 4, observations: 9, lastObservedAt: timestamp }, legacyOverlap: true,
};

const assets = (async () => {
  const frames = {
    "next/link": 'import { createElement, forwardRef } from "react"; export default forwardRef(function Link({href,...props}, ref) { return createElement("a", {href,ref,...props}); });',
    "next/navigation": 'export function useRouter() { return { refresh() {} }; }',
  } as Record<string, string>;
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { TrendsMonitorCoverage, TrendsMonitorSchedules, WatchedChannelMonitoring } from "./app/(main)/studio/_components/trends-monitor";
      const { workspace, mode, error } = window.__cfg;
      createRoot(document.querySelector("#root")).render(<div className="fm-frame">
        <main className="fm-page">
          {mode === "coverage" ? <TrendsMonitorCoverage board={workspace.board} error={error} /> :
            mode === "schedules" ? <TrendsMonitorSchedules workspace={workspace} /> :
              <WatchedChannelMonitoring workspace={workspace} channelRecordId="${watched}" channelTitle="Watched homes" archived={false} />}
        </main>
      </div>);
    ` },
    outfile: "/virtual/monitor.js", bundle: true, write: false, jsx: "automatic", platform: "browser",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [{
      name: "fixture-modules",
      setup(plugin) {
        plugin.onResolve({ filter: /^(next\/link|next\/navigation)$/ }, ({ path }) => ({ path, namespace: "fixture" }));
        plugin.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: frames[path], resolveDir: process.cwd(), loader: "js" }));
      },
    }],
  });
  const globals = await postcss([tailwindcss]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
  return { js: bundle.outputFiles[0].text, css: (await readFile("components/form/tokens.css", "utf8")) + globals.css + (await readFile("components/form/form.css", "utf8")) };
})();

async function fixture(browser: Browser, tenantWord: "brand" | "location", width: number, mode: string, over: Partial<MonitorBoard> = {}, error = "", setupIssue: MonitorOptions["issue"] = null) {
  const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: "reduce" });
  const board: MonitorBoard = { enabled: true, canManage: true, preferences: { version: 1, languages: ["en"], markets: [], topics: [] }, monitors: [], ...over };
  let saved: MonitorRow | null = board.monitors[0] ?? null;
  let loadFailure = Boolean(error && mode !== "coverage");
  const calls: MonitorCommand[] = [];
  const { js, css } = await assets;
  await page.addInitScript({ content: `window.__cfg=${JSON.stringify({ workspace: { locationId: "fixture-tenant", locationName: "Fixture team", tenantWord, board }, mode, error })};` });
  const stray: string[] = [];
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) { stray.push(request.url()); return route.abort(); }
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>' });
    if (url.pathname === "/fixture.css") return route.fulfill({ contentType: "text/css", body: css });
    if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "application/javascript", body: js });
    if (url.pathname !== "/api/studio/trends/monitors") { stray.push(url.pathname); return route.abort(); }
    assert.equal(request.headers()["x-studio-tenant"], "fixture-tenant");
    if (request.method() === "GET") return route.fulfill({ json: { ...board, monitors: saved ? [saved] : [] } });
    const command: MonitorCommand = request.postDataJSON();
    calls.push(command);
    if (command.action === "options") {
      if (loadFailure) {
        loadFailure = false;
        return route.fulfill({ status: 503, json: { error: "Could not check the connection." } });
      }
      const own = command.scope === "own_account";
      const options: MonitorOptions = {
        identity: row, usesApiKey: !own, legacyOverlap: true, minimumBudget: 3, issue: setupIssue,
        connections: own ? [
          { id: connectionId(tenantWord, "teammate"), relation: "shared", ownerName: "Teammate", accountLabel: "Home tours", status: "active", sharedWithLocation: true },
          { id: connectionId(tenantWord, "me"), relation: "mine", ownerName: null, accountLabel: null, status: "active", sharedWithLocation: false },
        ] : [],
        fields: [{ operation: own ? "account.read_own_media" : "post.read_public_metadata", optional: false, names: ["id"] },
          { operation: "post.read_public_metrics", optional: false, names: ["viewCount"] }],
      };
      return route.fulfill({ json: options });
    }
    if (command.action === "preferences") return route.fulfill({ json: { version: 2, languages: command.languages, markets: command.markets, topics: command.topics } });
    if (command.action === "save") saved = { ...row, fields: command.fields, connectionId: command.connectionId, scope: command.scope, status: "draft", consentVersion: 0 };
    if (command.action === "start") saved = { ...(saved ?? row), status: "active", consentVersion: 1, version: 2 };
    if (command.action === "pause") saved = { ...(saved ?? row), status: "paused", version: 3 };
    if (command.action === "resume") saved = { ...(saved ?? row), status: "active", version: 4 };
    if (command.action === "revoke") saved = { ...(saved ?? row), status: "revoked", version: 5 };
    return route.fulfill({ json: { monitorId: watched, ...(command.action === "refresh" ? { outcome: "running" } : {}) } });
  });
  await page.goto(origin);
  return { page, calls, stray };
}

for (const [tenant, width] of [["location", 1280], ["location", 390], ["brand", 1280], ["brand", 390]] as const) {
  test(`${tenant} ${width}: first use, keyboard consent, refresh and pause/resume/revoke`, async () => {
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      const { page, calls, stray } = await fixture(browser, tenant, width, "watch");
      const button = page.getByRole("button", { name: "Set up monitoring for Watched homes" });
      await button.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      for (let step = 0; step < 5; step++) {
        await page.keyboard.press(step % 2 ? "Shift+Tab" : "Tab");
        assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)));
      }
      assert.equal(await dialog.getByText(`Save a draft, then confirm which fields Studio may collect for this ${tenant}.`).count(), 1);
      await dialog.getByLabel("Account access").selectOption("own_account");
      const team = dialog.getByLabel("Team connection");
      await team.selectOption(connectionId(tenant, "teammate"));
      assert.equal(await team.locator(`option[value="${connectionId(tenant, "me")}"]`).getAttribute("disabled"), "");
      await dialog.getByRole("checkbox", { name: "Id", exact: true }).check();
      await dialog.getByRole("checkbox", { name: "View count" }).check();
      await dialog.getByRole("button", { name: "Save draft" }).click();
      const start = dialog.getByRole("button", { name: "Start monitoring" });
      await start.waitFor();
      assert.equal(await start.isDisabled(), true);
      const consent = dialog.getByRole("checkbox", { name: /I authorize scheduled reads/ });
      await consent.focus();
      await page.keyboard.press("Space");
      await start.focus();
      await page.keyboard.press("Enter");
      await dialog.getByText("Monitoring started.", { exact: false }).waitFor();
      await dialog.getByRole("button", { name: "Request refresh" }).click();
      await dialog.getByText("A check is already queued or running.").waitFor();
      await dialog.getByRole("button", { name: "Pause monitor" }).click();
      await dialog.getByText("Monitor paused.").waitFor();
      await dialog.getByRole("button", { name: "Resume with existing consent" }).click();
      await dialog.getByText("Monitor resumed.").waitFor();
      await dialog.getByRole("button", { name: "Revoke consent" }).click();
      await page.getByRole("alertdialog", { name: "Revoke this monitor?" }).getByRole("button", { name: "Confirm revocation" }).click();
      await dialog.getByText("Monitor revoked.").waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      await page.waitForFunction(label => document.activeElement?.getAttribute("aria-label") === label,
        "Set up monitoring for Watched homes", { timeout: 3000 });
      assert.deepEqual(calls.filter(call => call.action !== "options").map(call => call.action), ["save", "start", "refresh", "pause", "resume", "revoke"]);
      assert.deepEqual(stray, []);
    } finally { await browser.close(); }
  });
}

test("coverage, disabled and member views, setup failure recovery and Brand defaults", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const covered = await fixture(browser, "brand", 390, "coverage", {
      enabled: false, canManage: false, monitors: [{ ...row, status: "paused", issue: { code: "permission_denied", message: "The provider denied access." } }],
    });
    await covered.page.getByText("Monitoring coverage", { exact: false }).click();
    await covered.page.getByText("Last observation", { exact: false }).waitFor();
    assert.equal(await covered.page.getByText("The provider denied access.").count(), 1);
    assert.equal(await covered.page.getByRole("button").count(), 0);
    const empty = await fixture(browser, "location", 1280, "coverage", { canManage: false });
    await empty.page.getByText("Monitoring coverage", { exact: true }).click();
    await empty.page.getByText("No monitors yet.", { exact: false }).waitFor();
    const error = await fixture(browser, "brand", 390, "coverage", {}, "Coverage unavailable.");
    await error.page.getByText("Monitoring coverage", { exact: true }).click();
    await error.page.getByRole("alert").getByText("Coverage unavailable.").waitFor();
    const disabled = await fixture(browser, "brand", 390, "schedules", { enabled: false, canManage: false, monitors: [row] });
    await disabled.page.getByText("Trends monitoring is off for this brand.").waitFor();
    assert.equal(await disabled.page.getByRole("button").count(), 0);
    const member = await fixture(browser, "location", 1280, "watch", { canManage: false });
    await member.page.getByText("Ask a location admin to set up monitoring.").waitFor();
    assert.equal(await member.page.getByRole("button").count(), 0);
    const setup = await fixture(browser, "brand", 390, "watch", {}, "fail once");
    await setup.page.getByRole("button", { name: /Set up monitoring/ }).click();
    await setup.page.getByText("Could not check the connection.").waitFor();
    await setup.page.getByRole("button", { name: "Retry setup" }).click();
    await setup.page.getByText("Uses the app's public YouTube credential.").waitFor();
    const blocked = await fixture(browser, "location", 1280, "watch", { monitors: [{ ...row, status: "draft", consentVersion: 0 }] },
      "", { code: "capability_unverified", message: "Scheduled reads are waiting for provider approval and verification." });
    await blocked.page.getByRole("button", { name: /Monitor settings/ }).click();
    const blockedDialog = blocked.page.getByRole("dialog");
    await blockedDialog.getByText("Scheduled reads are waiting for provider approval and verification.").waitFor();
    assert.equal(await blockedDialog.getByRole("button", { name: "Start monitoring" }).isDisabled(), true);
    const settings = await fixture(browser, "brand", 390, "schedules", { monitors: [row] });
    await settings.page.getByRole("button", { name: "Monitoring defaults" }).click();
    const dialog = settings.page.getByRole("dialog", { name: "Monitoring defaults for this brand" });
    await dialog.getByLabel("Topics (comma-separated)").fill("Homes, Tours");
    await dialog.getByRole("button", { name: "Save defaults" }).click();
    await settings.page.getByText("Monitoring defaults saved.").waitFor();
    assert.deepEqual(settings.calls.at(-1), { action: "preferences", expectedVersion: 1, languages: ["en"], markets: [], topics: ["Homes", "Tours"] });
  } finally { await browser.close(); }
});
