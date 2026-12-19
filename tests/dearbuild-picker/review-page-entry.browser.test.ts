import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type Page, type Route } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import loadConfig from "tailwindcss/loadConfig";
import type {} from "./review-page-entry.test.fixture";
import type {} from "./review-page-picker.test.fixture";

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
const pickerCode = /Select a highlighted control|Could not prepare the comment|function createLibraryReviewTransport/;
let plain: Map<string, string>, authorized: Map<string, string>;
async function bundleFiles(withSource: boolean) {
  const files = new Map<string, string>();
  const bundle = await build({
    entryPoints: { main: "tests/dearbuild-picker/review-page-entry.test.fixture.tsx" },
    format: "esm", splitting: true, outdir: "out", bundle: true, write: false, platform: "browser", jsx: "automatic",
    define: { "process.env": "{}", "process.env.NODE_ENV": '"development"' },
    plugins: [{
      name: "offline",
      setup(plugin) {
        if (withSource) plugin.onResolve({ filter: /^\.\/library-evidence$/ }, () =>
          ({ path: resolve("tests/dearbuild-picker/review-page-picker.test.fixture.ts") }));
        plugin.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(mock, path) ? { path, namespace: "offline" } : undefined);
        plugin.onLoad({ filter: /.*/, namespace: "offline" }, ({ path }) => ({ contents: mock[path], resolveDir: process.cwd() }));
      },
    }],
  });
  for (const file of bundle.outputFiles) files.set(origin + "/" + basename(file.path), file.text);
  return files;
}
before(async () => {
  plain = await bundleFiles(false);
  authorized = await bundleFiles(true);
  const config = loadConfig(resolve("tailwind.config.ts"));
  config.content = ["app/(main)/{_review,dearbuild}/*.tsx", "app/(main)/studio/_components/library-*.tsx", "components/form/*.tsx", "components/dearbuild/*.tsx"];
  const globals = await postcss([tailwindcss(config)]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
  css = globals.css + await readFile("components/form/tokens.css", "utf8") + await readFile("components/form/form.css", "utf8");
  browser = await chromium.launch({ channel: "chrome", args: [
    "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND", "--no-proxy-server",
  ] });
});
after(async () => browser?.close());

async function fixture(t: TestContext, scenario = "", start = workspace, width = 1280, withSource = false) {
  const files = withSource ? authorized : plain;
  const notes: Buffer[] = [];
  let commitment: string | undefined;
  const chunk = Promise.withResolvers<void>();
  const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width === 390, hasTouch: width === 390,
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
      if (scenario === "held-picker" && files.get(url)!.includes("Select a highlighted control")) {
        chunk.resolve();
        await held;
      }
      return route.fulfill({ contentType: "text/javascript", body: files.get(url)! });
    }
    if (req.isNavigationRequest() && [workspace, library].includes(url)) {
      const setup = scenario === "redirect" && url === library
        ? "Object.defineProperty(performance.getEntriesByType('navigation')[0],'redirectCount',{value:1});" :
        scenario === "blocked" ? "window.open = () => null;" :
        scenario === "unsupported" ? "Object.defineProperty(navigator,'locks',{value:null});" : "";
      return route.fulfill({ contentType: "text/html", headers: { "cache-control": "private, no-store" }, body: `<!doctype html><meta name="viewport" content="width=device-width">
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
      const h = await req.allHeaders(), action = h["x-dearbuild-review-action"];
      const proof = h["x-dearbuild-review-proof"], reference = h["x-dearbuild-review-document"];
      if (action === "issue") commitment = proof;
      if (withSource && action === "exchange") {
        assert.match(reference, /^[a-f0-9]{64}$/);
        assert.equal(commitment, createHash("sha256").update("dearbuild.review.document.v1:" + reference + ":" + proof).digest("hex"));
      } else assert.equal(reference, undefined);
      actions.push(action);
      if (scenario === "held" && action === "check") await held;
      const headers = { "cache-control": "private, no-store" };
      if (action === "note") {
        notes.push(req.postDataBuffer()!);
        if (scenario === "retry" && notes.length === 1) return route.abort();
        if (scenario === "held-note") await held;
        return route.fulfill({ headers, json: { eventId: req.postDataJSON().eventId, recordedAt: "2026-12-19T13:00:00.001Z" } });
      }
      return route.fulfill({ status: scenario === action ? 403 : 204,
        headers: action === "issue" ? { ...headers, "x-dearbuild-review-launch": "a".repeat(32) } : headers });
    }
    if (!url.endsWith("/favicon.ico")) failures.push(new URL(url).pathname);
    return route.abort();
  });
  t.after(async () => {
    try {
      assert.deepEqual(failures, []);
      if (!withSource) assert.ok(!modules.some(text => pickerCode.test(text)));
      for (const page of context.pages()) assert.ok(await page.evaluate(() =>
        !window.name && !document.cookie && !localStorage.length && !sessionStorage.length &&
        !/private-(user|session|location)|[0-9a-f]{64}|Review active/.test(document.documentElement.outerHTML)));
    } finally { await context.close(); }
  });
  const page = await context.newPage();
  await page.goto(start);
  return { page, actions, release, notes, chunk: chunk.promise, reads: () => reads, loaded: (pattern: RegExp) => modules.some(text => pattern.test(text)) };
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

const picker = (tab: Page) => tab.getByRole("dialog", { name: "Review Library" });
const header = (tab: Page) => tab.getByRole("button", { name: "Add source in the Library header" });
const comment = (tab: Page) => tab.getByRole("textbox", { name: "Comment" });
const goal = (tab: Page) => tab.getByRole("textbox", { name: "Goal (optional)" });
const save = (tab: Page) => tab.getByRole("button", { name: "Save comment" });
const retry = (tab: Page) => tab.getByRole("button", { name: "Try again" });
const startup = ["issue", "exchange", "check", "check", "check"];
const text = " Keep Café 📝\nSecond line ";

async function pause(tab: Page) {
  const held = Promise.withResolvers<Route>();
  await tab.route(origin + "/api/studio/tenant-context", route => held.resolve(route), { times: 1 });
  await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
  const request = await held.promise;
  return () => request.fulfill({ headers: { "cache-control": "private, no-store" },
    json: { locationId: "private-location", studioUnavailable: false } });
}

async function edit(tab: Page, touch = false) {
  await picker(tab).waitFor();
  await tab.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Add source in the Library header");
  assert.ok(await tab.evaluate(() => document.querySelector<HTMLElement>("[data-app-shell]")!.inert));
  if (touch) await header(tab).tap();
  else await tab.keyboard.press("Enter");
  await tab.locator("textarea:focus").waitFor();
  await comment(tab).fill(text);
  await goal(tab).fill("Keep this goal");
  assert.ok(await tab.evaluate(() => !window.ordinaryActions && document.documentElement.scrollWidth <= innerWidth));
}

async function restored(tab: Page) {
  await tab.getByRole("dialog").waitFor({ state: "detached" });
  await tab.waitForFunction(() => document.activeElement?.getAttribute("role") === "status");
  assert.ok(await tab.evaluate(() => {
    const shell = document.querySelector<HTMLElement>("[data-app-shell]")!;
    return window.sample.disposed && !window.ordinaryActions && !shell.inert && !shell.hasAttribute("aria-live") &&
      !document.querySelector("textarea, [data-review-marker]");
  }));
  await tab.getByRole("button", { name: "Add source", exact: true }).press("Enter");
  await tab.getByRole("dialog").waitFor();
  await tab.keyboard.press("Escape");
}

for (const scenario of ["missing", "malformed", "channels", "issue", "exchange", "check", "stale"]) {
  test("private page excludes " + scenario + " without loading the picker or falling back", async t => {
    const { page, actions, loaded } = await fixture(t, scenario, workspace, 1280, true);
    const tab = await open(page);
    await tab.getByText(/Review unavailable|Review stopped/).waitFor();
    assert.ok(!loaded(pickerCode));
    assert.deepEqual(actions, scenario === "stale" ? startup.slice(0, 3) : startup.slice(0, startup.indexOf(scenario) + 1));
    assert.equal(await exitButton(tab).count(), 0);
    await tab.getByRole("button", { name: "Add source", exact: true }).click();
    await tab.getByRole("dialog").waitFor();
  });
}

test("Strict Mode uses one document and retries only the identical note after overlapping host checks", async t => {
  const { page, actions, notes, loaded } = await fixture(t, "retry", workspace, 1280, true);
  const tab = await open(page);
  await edit(tab);
  assert.ok(loaded(pickerCode));
  assert.deepEqual(actions, startup);
  assert.deepEqual(await tab.evaluate(() => [window.sample.takes, window.sample.checks]), [1, 2]);
  await save(tab).click();
  await retry(tab).waitFor();
  const first = await pause(page), second = await pause(tab);
  await tab.getByText("Checking review access…").waitFor();
  await tab.evaluate(() => window.sample.hold());
  await first();
  await second();
  await tab.waitForFunction(() => window.sample.checks === 3);
  await comment(tab).evaluate(field => (field as HTMLTextAreaElement).form!.requestSubmit());
  assert.equal(await comment(tab).inputValue(), text);
  assert.equal(await goal(tab).inputValue(), "Keep this goal");
  await tab.evaluate(() => window.sample.release(true));
  await retry(tab).waitFor();
  assert.equal(notes.length, 1);
  await retry(tab).press("Enter");
  await tab.getByText("Comment saved.").waitFor();
  assert.equal(notes.length, 2);
  assert.ok(notes[0].equals(notes[1]));
  const note = JSON.parse(notes[0].toString());
  assert.equal(note.selection.placement.key, "studio.library.add-source");
  assert.equal(note.comment, text);
  assert.equal(note.goal, "Keep this goal");
  await tab.getByRole("button", { name: "Done" }).press("Enter");
  await restored(tab);
  assert.deepEqual(actions, [...startup, "check", "note", "check", "check", "note", "end"]);
});

test("mobile populated Library keeps an unsent draft and permits Exit during a second pause", async t => {
  const { page, actions } = await fixture(t, "populated", workspace, 390, true);
  const tab = await open(page);
  await edit(tab, true);
  const resume = await pause(page);
  await tab.getByText("Checking review access…").waitFor();
  await resume();
  await save(tab).waitFor();
  assert.equal(await comment(tab).inputValue(), text);
  assert.equal(await goal(tab).inputValue(), "Keep this goal");
  assert.ok(await comment(tab).evaluate(field => field === document.activeElement));
  const release = await pause(tab);
  await tab.getByText("Checking review access…").waitFor();
  await tab.getByRole("button", { name: "Cancel" }).tap();
  await tab.getByText("Review closed in this tab.").waitFor();
  await release();
  await restored(tab);
  assert.deepEqual(actions, [...startup, "check"]);
});

for (const reason of ["publication", "logout", "view", "exit", "pause"]) {
  test("discard a pending picker load on " + reason, { timeout: 15_000 }, async t => {
    const { page, actions, release, chunk } = await fixture(t, "held-picker", workspace, 1280, true);
    const tab = await open(page);
    await chunk;
    assert.deepEqual(actions, startup.slice(0, 4));
    assert.equal(await picker(tab).count(), 0);
    if (reason === "publication") await tab.evaluate(() => window.sample.replace());
    if (reason === "logout") await page.evaluate(() => window.signOut());
    if (reason === "view") await tab.evaluate(() => window.changeView());
    if (reason === "exit") await exitButton(tab).press("Enter");
    const resume = reason === "pause" ? await pause(page) : null;
    release();
    await tab.waitForLoadState("networkidle");
    assert.equal(await picker(tab).count(), 0);
    if (resume) {
      await resume();
      await picker(tab).waitFor();
      assert.deepEqual(actions, [...startup, "check"]);
      await tab.keyboard.press("Escape");
    }
    await tab.getByText(resume || reason === "exit" ? /Review closed/ : /Review stopped/).waitFor();
    assert.equal(await picker(tab).count(), 0);
    assert.ok(await tab.evaluate(() => window.sample.disposed && window.sample.takes === 1));
  });
}

test("a superseded document result cannot restore the picker or close a newer verification", async t => {
  const { page, actions, loaded } = await fixture(t, "held-document", workspace, 1280, true);
  const tab = await open(page);
  await tab.waitForFunction(() => window.sample?.checks === 1);
  assert.ok(!loaded(pickerCode));
  const resume = await pause(tab);
  await resume();
  await tab.waitForFunction(() => window.sample.checks === 2);
  await tab.evaluate(() => window.sample.release(true));
  await picker(tab).waitFor();
  assert.equal(await tab.evaluate(() => window.sample.checks), 3);
  assert.deepEqual(actions, startup);
  await tab.keyboard.press("Shift+Tab");
  assert.ok(await tab.getByRole("button", { name: "Cancel review" }).evaluate(button => button === document.activeElement));
  await tab.keyboard.press("Escape");
  await restored(tab);
});

for (const reason of ["publication", "changed view", "lost opener", "revoke", "navigation"]) {
  test("withdraw an outstanding editor on " + reason + " and ignore a late receipt", async t => {
    const { page, actions, notes, release } = await fixture(t, "held-note", workspace, 1280, true);
    const tab = await open(page);
    await edit(tab);
    const sent = tab.waitForRequest(req => req.headers()["x-dearbuild-review-action"] === "note");
    await save(tab).click();
    await sent;
    if (reason === "publication") {
      await tab.evaluate(() => window.sample.replace());
      release();
    }
    if (reason === "changed view") await tab.evaluate(() => window.changeView());
    if (reason === "lost opener") await page.close();
    if (reason === "revoke") await tab.evaluate(() => window.sample.revoke());
    if (reason === "navigation") await tab.evaluate(() => history.pushState(null, "", "?q=changed"));
    await tab.getByText(/Review stopped/).waitFor();
    release();
    await restored(tab);
    assert.deepEqual(actions, [...startup, "check", "note"]);
    assert.equal(notes.length, 1);
    assert.equal(await tab.getByText("Comment saved.").count(), 0);
  });
}

test("an unresponsive publication reader cannot hold a paused draft indefinitely", async t => {
  const { page, actions } = await fixture(t, "timeout", workspace, 1280, true);
  const tab = await open(page);
  await edit(tab);
  const resume = await pause(page);
  await tab.evaluate(() => window.sample.hold());
  await resume();
  await tab.waitForFunction(() => window.sample.checks === 3);
  await tab.getByText(/Review stopped/).waitFor({ timeout: 12_000 });
  await tab.evaluate(() => window.sample.release(true));
  await restored(tab);
  assert.deepEqual(actions, [...startup, "check"]);
});
