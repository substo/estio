import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type LaunchOptions, type Page, type Route } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

export const origin = "https://dearbuild.fixture.invalid";
type Call = { url: string; method: string; input: unknown; signal: AbortSignal;
  body?: string; headers: Record<string, string>; mode?: RequestMode; cache?: RequestCache; redirect?: RequestRedirect };
declare global {
  interface Window {
    dearBuildFixture: {
      calls: Call[];
      reply: (index: number, status: number, value: unknown, plain?: boolean) => void;
      disconnect: (index: number) => void;
      refreshes: number;
    };
  }
}

// Start the scripted fixture on its first visit. The standalone trial shares
// the bundler and Chrome launch without installing the request history.
let scripted: ReturnType<typeof prepareWorkspace> | undefined;
after(async () => { await (await scripted)?.browser.close(); });

export async function prepareWorkspace(standalone?: { contents: string; launch: LaunchOptions }) {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: standalone?.contents ?? `
      import { useEffect } from "react";
      import { createRoot } from "react-dom/client";
      import Workspace from "./app/(main)/dearbuild/workspace";
      import Design from "./app/(main)/dearbuild/design/design-page";
      import { LocateSavedCommentFixture } from "./app/(main)/dearbuild/locate-saved-comment.test.fixture";
      import { RoutingClarificationFixture } from "./app/(main)/dearbuild/routing-clarification.test.fixture";
      const pending = [];
      const fixture = window.dearBuildFixture = {
        calls: [], refreshes: 0,
        reply(index, status, value, plain) {
          pending[index].resolve(new Response(plain ? value : JSON.stringify(value), { status }));
        },
        disconnect(index) { pending[index].reject(new TypeError("Mock network failure")); },
      };
      // The fixture can finish a response after abort to exercise the client response guard.
      const fetchFromBrowser = window.fetch.bind(window);
      window.fetch = (url, options) => {
        if (!url.startsWith("/api/build")) throw new Error("Unexpected fetch " + url);
        // Keep legacy request traces independent of the dashboard services.
        if (!window.ownerDashboardFixtures && ["/api/build/owner-chat", "/api/build/owner-panels"].includes(url.split("?")[0])) {
          return Promise.resolve(new Response(null, { status: 404 }));
        }
        fixture.calls.push({ url, method: options.method ?? "GET",
          body: options.body, headers: Object.fromEntries(new Headers(options.headers)),
          input: options.body ? JSON.parse(options.body) : null, signal: options.signal,
          mode: options.mode, cache: options.cache, redirect: options.redirect });
        return window.useBrowserBuildRequests
          ? fetchFromBrowser(url, options)
          : new Promise((resolve, reject) => pending.push({ resolve, reject }));
      };
      function ReviewFixture() {
        useEffect(() => { void fetch("/api/build?review-fixture", {}); }, []);
        return <button>Review</button>;
      }
      createRoot(document.querySelector("#root")).render(location.pathname.endsWith("/design")
        ? <Design recorded={null} /> : location.search === "?locate-fixture" ? <LocateSavedCommentFixture />
        : location.search === "?routing-fixture" ? <RoutingClarificationFixture />
        : <Workspace libraryFeedback={new URLSearchParams(location.search).has("feedback-fixture")} pageFeatures={new URLSearchParams(location.search).has("page-features-fixture")} atlas={new URLSearchParams(location.search).has("atlas-fixture")} libraryLinks={new URLSearchParams(location.search).has("links-fixture")} pilotSetup={new URLSearchParams(location.search).has("pilot-setup-fixture")} productRules={new URLSearchParams(location.search).has("rules-fixture")} guidance={location.search === "?guidance-fixture" ? { authority: "owner" } : undefined}>
            {new URLSearchParams(location.search).has("review-fixture") && <ReviewFixture />}
          </Workspace>);
    ` },
    bundle: true, write: false, jsx: "automatic", platform: "browser", format: "esm",
    // Match the App Router runtime. The top-level React package can expose newer hooks.
    alias: { react: "next/dist/compiled/react", "react-dom": "next/dist/compiled/react-dom",
      scheduler: "next/dist/compiled/scheduler" },
    define: { "process.env": "{}", "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [{
      name: "stub-design-router",
      setup(plugin) {
        // Standalone Studio forms have no Next server action compiler.
        if (standalone) {
          plugin.onResolve({filter:/^\.\/library-item-menu$/}, ({path})=>({path,namespace:"item-actions"}));
          plugin.onLoad({filter:/.*/,namespace:"item-actions"},()=>({
            contents:'export function LibraryItemActions(){ return null; }',
          }));
          plugin.onResolve({filter:/^\.\/video-destination-actions$/}, ({path})=>({path,namespace:"unused-action"}));
          plugin.onLoad({filter:/.*/,namespace:"unused-action"},()=>({
            contents:'export function findVideoDestinations(){ throw Error("Unexpected Knowledge request"); }',
          }));
        }
        plugin.onResolve({ filter: /^next\/navigation$/ }, ({ path }) => ({ path, namespace: "fixture" }));
        plugin.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
          contents: "export const useRouter = () => ({ refresh() { window.dearBuildFixture.refreshes++; } });",
        }));
      },
    }],
  });
  const js = bundle.outputFiles[0].text;
  const globals = await postcss([tailwindcss]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
  const css = [
    globals.css,
    ...await Promise.all(["components/form/tokens.css", "components/form/form.css", "app/(main)/dearbuild/design/design-page.css"]
      .map(path => readFile(path, "utf8"))),
  ].join("\n");
  const browser = await chromium.launch(standalone?.launch ?? { channel: "chrome", args: ["--disable-background-networking"] });
  return { browser, js, css };
}

export async function open(t: TestContext, {
  width = 1440, design = false, hash = "", locate = false, guidance = false, search = "",
  network, ownerDashboard = false, hasTouch = false,
}: {
  width?: number; design?: boolean; hash?: string; locate?: boolean; guidance?: boolean; search?: string;
  network?: (route: Route) => Promise<void>;
  ownerDashboard?: boolean; hasTouch?: boolean;
} = {}) {
  const { browser, js, css } = await (scripted ??= prepareWorkspace());
  const context = await browser.newContext({ hasTouch, viewport: { width, height: 844 }, isMobile: width === 390, serviceWorkers: "block" });
  const errors: string[] = [];
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  const page = await context.newPage();
  if (network) await page.addInitScript("window.useBrowserBuildRequests = true");
  if (ownerDashboard) await page.addInitScript("window.ownerDashboardFixtures = true");
  page.setDefaultTimeout(5000);
  page.on("pageerror", error => errors.push(error.message));
  let documents = 0;
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) {
      if (network && url.pathname.startsWith("/api/build")) return network(route);
      if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: js });
      if (url.pathname === "/fixture.css") return route.fulfill({ contentType: "text/css", body: css });
      if (["/dearbuild", "/dearbuild/design"].includes(url.pathname)) {
        documents++;
        return route.fulfill({ contentType: "text/html", body: `
          <!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
          <link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>
        ` });
      }
    }
    errors.push("Unexpected request " + url.href);
    return route.abort();
  });
  await page.clock.install();
  const query = locate ? "?locate-fixture" : guidance ? "?guidance-fixture" : search;
  await page.goto(origin + (design ? "/dearbuild/design" : "/dearbuild") + query + hash);
  assert.deepEqual(errors, []);
  return { page, documents: () => documents };
}

export async function call(page: Page, index: number, url = "/api/build", input: unknown = null) {
  await page.waitForFunction(i => window.dearBuildFixture?.calls.length > i, index);
  const actual = await page.evaluate(i => {
    const { url, method, input } = window.dearBuildFixture.calls[i];
    return { url, method, input };
  }, index);
  assert.deepEqual(actual, { url, method: input ? "POST" : "GET", input });
}

export function reply(page: Page, index: number, status: number, value: unknown, plain = false) {
  return page.evaluate(({ index, status, value, plain }) => window.dearBuildFixture.reply(index, status, value, plain),
    { index, status, value, plain });
}

export async function denied(page: Page) {
  const alert = page.getByRole("alert").filter({ hasText: "DearBuild access denied" });
  await alert.waitFor();
  assert.match(await alert.innerText(), /authorized Estio account/);
  await page.waitForFunction(() => document.activeElement?.textContent === "Reload DearBuild");
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.equal(await page.getByRole("button", { name: "Settings", exact: true }).count(), 0);
  assert.equal(await page.getByRole("heading", { name: "Product", exact: true }).count(), 0);
  assert.doesNotMatch(await page.locator("body").textContent() ?? "", /Private |private submitted|private draft|late response|Raw denial/);
  assert.equal(await page.getByRole("navigation", { name: "DearBuild" }).getByRole("link").count(), 3);
}

export async function pollingStopped(page: Page, count: number) {
  await page.clock.fastForward(46_000);
  assert.deepEqual(await page.evaluate(() => window.dearBuildFixture.calls.map(c => c.signal.aborted)), Array(count).fill(true));
}
