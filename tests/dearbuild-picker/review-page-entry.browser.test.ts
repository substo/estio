import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import loadConfig from "tailwindcss/loadConfig";
import type {} from "./review-page-entry.test.fixture";

const origin = "https://estio.co";
const workspace = origin + "/dearbuild", library = origin + "/studio/library";
const mock: Record<string, string> = {
  "@clerk/nextjs": "export const useAuth = () => window.auth, useClerk = () => window.clerk;",
  "next/link": `import { createElement, forwardRef } from "react";
    export default forwardRef(({ href, prefetch, ...props }, ref) => createElement("a", { ...props, href, ref }));`,
  "next/navigation": "export const useRouter = () => ({});",
  "../(tenant)/library/item-actions": `const deny = () => { throw new Error("Unexpected item action"); };
    export { deny as archiveLibraryItemAction, deny as deleteLibraryItemAction, deny as previewLibraryDeleteAction };`,
  "./video-destination-actions": "export function findVideoDestinations() { throw new Error('Unexpected lookup'); }",
  "./knowledge-erasure-control": "export function KnowledgeErasureControl() { return null; }",
};
let browser: Browser, css: string;
const files = new Map<string, string>();
before(async () => {
  const bundle = await build({
    entryPoints: { main: "tests/dearbuild-picker/review-page-entry.test.fixture.tsx" },
    format: "esm", splitting: true, outdir: "out", bundle: true, write: false, platform: "browser", jsx: "automatic",
    define: { "process.env": "{}", "process.env.NODE_ENV": '"development"' },
    plugins: [{
      name: "offline",
      setup(plugin) {
        plugin.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(mock, path) ? { path, namespace: "offline" } : undefined);
        plugin.onLoad({ filter: /.*/, namespace: "offline" }, ({ path }) => ({ contents: mock[path], resolveDir: process.cwd() }));
      },
    }],
  });
  for (const file of bundle.outputFiles) files.set(origin + "/" + basename(file.path), file.text);
  const config = loadConfig(resolve("tailwind.config.ts"));
  config.content = ["app/(main)/{_review,dearbuild}/*.tsx", "app/(main)/studio/_components/library-*.tsx", "components/form/*.tsx"];
  const globals = await postcss([tailwindcss(config)]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
  css = globals.css + await readFile("components/form/tokens.css", "utf8") + await readFile("components/form/form.css", "utf8");
  browser = await chromium.launch({ channel: "chrome", args: [
    "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND", "--no-proxy-server",
  ] });
});
after(async () => browser?.close());

async function fixture(t: TestContext, scenario = "", start = workspace, width = 1280) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width === 390,
    offline: true, serviceWorkers: "block", reducedMotion: "reduce" });
  context.setDefaultTimeout(5500);
  const actions: string[] = [], failures: string[] = [], modules: string[] = [];
  let reads = 0;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  context.on("page", page => page.on("pageerror", e => failures.push(e.message)));
  await context.route("**/*", async route => {
    const req = route.request(), url = req.url();
    if (files.has(url)) {
      modules.push(files.get(url)!);
      return route.fulfill({ contentType: "text/javascript", body: files.get(url)! });
    }
    if (req.isNavigationRequest() && [workspace, library].includes(url)) {
      const setup = scenario === "redirect" && url === library
        ? "Object.defineProperty(performance.getEntriesByType('navigation')[0],'redirectCount',{value:1});" :
        scenario === "blocked" ? "window.open = () => null;" :
        scenario === "unsupported" ? "Object.defineProperty(navigator,'locks',{value:null});" : "";
      return route.fulfill({ contentType: "text/html", body: `<!doctype html><meta name="viewport" content="width=device-width">
        <style>${css}</style><div id="root"></div><script>window.scenario=${JSON.stringify(scenario)};${setup}</script>
        <script type="module" src="/main.js"></script>` });
    }
    if (url === origin + "/api/build/product-link") return route.fulfill({ status: 404, json: { error: "Unknown link" } });
    if (url === origin + "/api/build") return route.fulfill({ json: { jobs: [], nodes: [], edges: [], control: null } });
    if (url === origin + "/api/studio/tenant-context") {
      reads++;
      return route.fulfill({ headers: { "cache-control": "private, no-store" },
        json: { locationId: "private-location", studioUnavailable: false } });
    }
    if (url === origin + "/api/build/review") {
      const action = (await req.allHeaders())["x-dearbuild-review-action"];
      actions.push(action);
      if (scenario === "held" && action === "check") await held;
      return route.fulfill({ status: scenario === action ? 403 : 204,
        headers: action === "issue" ? { "x-dearbuild-review-launch": "a".repeat(32) } : {} });
    }
    if (!url.endsWith("/favicon.ico")) failures.push(new URL(url).pathname);
    return route.abort();
  });
  t.after(async () => {
    try {
      assert.deepEqual(failures, []);
      for (const page of context.pages()) assert.ok(await page.evaluate(() =>
        !window.name && !document.cookie && !localStorage.length && !sessionStorage.length &&
        !/private-(user|session|location)|Review active/.test(document.body.innerText)));
    } finally { await context.close(); }
  });
  const page = await context.newPage();
  await page.goto(start);
  return { page, actions, release, reads: () => reads, loaded: (pattern: RegExp) => modules.some(text => pattern.test(text)) };
}
const launchButton = (page: Page) => page.getByRole("button", { name: "Review Library" });
const exitButton = (page: Page) => page.getByRole("button", { name: "Exit Review" });
async function open(page: Page) {
  const launch = launchButton(page);
  await page.getByText(/Keep both tabs here/).waitFor();
  await launch.focus();
  const [tab] = await Promise.all([page.waitForEvent("popup"), launch.press("Enter")]);
  await tab.waitForLoadState();
  assert.equal(tab.url(), library);
  return tab;
}

for (const [scenario, width] of [["empty", 1280], ["populated", 390], ["end", 1280]] as const) {
  test("trusted keyboard launch, checked session and local exit with " + scenario, async t => {
    const { page, actions } = await fixture(t, scenario, workspace, width);
    const tab = await open(page);
    const exit = exitButton(tab);
    await exit.waitFor();
    assert.deepEqual(actions, ["issue", "exchange", "check"]);
    await tab.getByText(scenario === "populated" ? "Example source" : "Start your research collection", { exact: true }).first().waitFor();
    for (const doc of [page, tab]) assert.ok(await doc.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(await exit.evaluate(button => button === document.activeElement));
    await exit.press("Enter");
    await tab.getByText("Review closed in this tab.").waitFor();
    assert.ok(await tab.evaluate(() => document.activeElement?.textContent === "Review closed in this tab."));
    await tab.waitForFunction(() => !document.body.innerText.includes("Exit Review"));
    assert.deepEqual(actions, ["issue", "exchange", "check", "end"]);
    await tab.getByRole("button", { name: "Add source", exact: true }).click();
    await tab.getByRole("dialog").waitFor();
    await tab.keyboard.press("Escape");
  });
}

for (const scenario of ["blocked", "unsupported"]) {
  test("synthetic clicks do nothing and " + scenario + " cannot start", async t => {
    const { page, actions } = await fixture(t, scenario);
    await page.getByText(/Keep both tabs here/).waitFor();
    await launchButton(page).evaluate(button => (button as HTMLButtonElement).click());
    assert.equal(await page.getByText(/Could not start/).count(), 0);
    await launchButton(page).click();
    await page.getByText(/Could not start/).waitFor();
    assert.deepEqual(actions, []);
    assert.equal(page.context().pages().length, 1);
  });
}

for (const action of ["issue", "exchange", "check"]) {
  test(action + " denial keeps the normal Library", async t => {
    const { page, actions } = await fixture(t, action);
    const tab = await open(page);
    await tab.getByText(/Review unavailable/).waitFor();
    assert.equal(actions.at(-1), action);
    assert.equal(await exitButton(tab).count(), 0);
    assert.ok(await tab.getByRole("heading", { name: "Research library" }).isVisible());
  });
}

for (const reason of ["logout", "navigation", "expiry", "closed"]) {
  test("stop on " + reason, async t => {
    const { page, actions } = await fixture(t);
    const tab = await open(page);
    await exitButton(tab).waitFor();
    if (reason === "logout") await tab.evaluate(() => window.signOut());
    if (reason === "navigation") await page.evaluate(() => { location.hash = "product"; });
    if (reason === "closed") await page.close();
    if (reason === "expiry") await tab.evaluate(() => {
      const expired = Date.now() + 601000;
      Date.now = () => expired;
    });
    await tab.getByText(/Review stopped/).waitFor();
    assert.equal(await exitButton(tab).count(), 0);
    assert.deepEqual(actions, ["issue", "exchange", "check"]);
  });
}

test("Library navigation during Check discards a late success", async t => {
  const { page, actions, release } = await fixture(t, "held");
  const check = page.context().waitForEvent("request", req => req.headers()["x-dearbuild-review-action"] === "check");
  const tab = await open(page);
  await check;
  assert.equal(await exitButton(tab).count(), 0);
  await tab.evaluate(() => history.pushState(null, "", "?q=changed"));
  release();
  await tab.getByText(/Review unavailable/).waitFor();
  assert.equal(await exitButton(tab).count(), 0);
  assert.deepEqual(actions, ["issue", "exchange", "check"]);
});

test("a Product fragment stays intact and offers a separate plain workspace", async t => {
  const { page, reads } = await fixture(t, "", workspace + "#product");
  await page.getByRole("link", { name: /Open plain DearBuild/ }).waitFor();
  assert.ok(await launchButton(page).isDisabled());
  assert.equal(page.url(), workspace + "#product");
  assert.equal(reads(), 0);
});

test("ordinary workspace has no bootstrap or Review reads", async t => {
  const { page, loaded, reads } = await fixture(t, "ordinary");
  await page.getByRole("heading", { name: "DearBuild", exact: true }).waitFor();
  await page.waitForLoadState("networkidle");
  assert.ok(!loaded(/Review could not load|dearbuild\.library\.v1|api\/studio\/tenant-context/));
  assert.equal(reads(), 0);
  assert.equal(await launchButton(page).count(), 0);
});

for (const scenario of ["ordinary", "copied"]) {
  test(scenario + " Library receives no handshake or tenant read", async t => {
    const { page, loaded, reads, actions } = await fixture(t, scenario, library);
    await page.getByRole("heading", { name: "Research library" }).waitFor();
    await page.waitForLoadState("networkidle");
    assert.ok(!loaded(/dearbuild\.library\.v1/));
    assert.ok(!loaded(/api\/studio\/tenant-context/));
    if (scenario === "ordinary") assert.ok(!loaded(/Review could not load/));
    assert.equal(reads(), 0);
    assert.deepEqual(actions, []);
  });
}

test("a simulated redirect on a real popup fails before the Library tenant read", async t => {
  const { page, reads, actions } = await fixture(t, "redirect");
  const tab = await open(page);
  await tab.getByRole("heading", { name: "Research library" }).waitFor();
  await tab.waitForLoadState("networkidle");
  assert.equal(reads(), 1);
  assert.deepEqual(actions, []);
});
