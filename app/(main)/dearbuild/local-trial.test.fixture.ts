// Test entry only. The launcher supplies a private source copy, sandbox and allowlisted environment.
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import test from "node:test";
import type { Page, Route } from "playwright";
import { ownerLookup } from "@/lib/build/owner-lookup-api";
import { origin, prepareWorkspace } from "./offline-browser";
import type { ownerSession } from "./offline-owner.test.fixture";

const root = process.cwd();
const mode = process.argv[2];
assert.ok(process.env.NODE_ENV === "test" && process.env.DEARBUILD_TRIAL_ROOT === root &&
  /^\/private\/tmp\/dearbuild-trial\.[\w-]+$/.test(root) && realpathSync("node_modules/.prisma/client") === root + "/node_modules/.prisma/client");
export function trialMode(check: string, visit: string) {
  assert.ok(mode === check || mode === visit);
  return mode === visit;
}

const documentUrl = origin + "/dearbuild";
type Dispatch = Awaited<ReturnType<typeof ownerSession>>["dispatch"];
type TrialCall = { key: string; method: string; url: string; body?: string; headers: Record<string, string> };
type Reply = { text: string; status: number };
export type TrialHandler = (call: TrialCall, page: Page) => Promise<Reply | undefined>;

export function lookupOnly(dispatch: Dispatch): TrialHandler {
  return async call => {
    const { key, body } = call;
    if (process.env.DEARBUILD_OWNER_LOOKUP_ONLY !== "1" ||
        (key !== "GET /api/build" && key !== "POST /api/build/product-link" && key !== "POST /api/build/product-memory"))
      return;
    if (key === "POST /api/build/product-memory" && !["read", "overview", "preview"].includes(JSON.parse(body!).action))
      return;
    const result = await dispatch(key, call, 200);
    if (key === "GET /api/build") ownerLookup.parse(result.output);
    return result;
  };
}

type Visit = {
  interactive: boolean;
  contents: string;
  html: () => string;
  handle: TrialHandler;
  ready: (page: Page) => Promise<void>;
  verify: (page: Page) => Promise<void>;
};

async function serve(route: Route, page: Page, { html, handle }: Visit, assets: Awaited<ReturnType<typeof prepareWorkspace>>) {
  const req = route.request();
  const address = req.url();
  const method = req.method();
  const headers = { "cache-control": "no-store" };
  if (req.frame() !== page.mainFrame()) return route.abort();
  if (method === "GET") {
    if (address === documentUrl && req.isNavigationRequest()) return route.fulfill({
      contentType: "text/html", body: html(), headers: { ...headers, "content-security-policy":
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src data:; form-action 'none'; base-uri 'none'" },
    });
    if (address === origin + "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: assets.js, headers });
    if (address === origin + "/fixture.css") return route.fulfill({ contentType: "text/css", body: assets.css, headers });
  }
  if (req.resourceType() !== "fetch" || page.url().split("#")[0] !== documentUrl ||
      !address.startsWith(origin + "/")) return route.abort();
  const url = address.slice(origin.length);
  const body = req.postData() ?? undefined;
  if (method === "POST") {
    if (req.headers().origin !== origin || req.headers()["content-type"] !== "application/json" ||
        !body || Buffer.byteLength(body) > 65536) return route.abort();
    try {
      if (!JSON.parse(body)) return route.abort();
    } catch { return route.abort(); }
  } else if (method !== "GET" || body !== undefined) return route.abort();
  const result = await handle({ key: method + " " + url, method, url, body,
    headers: body ? { "content-type": "application/json" } : {} }, page);
  if (!result) return route.abort();
  await route.fulfill({ contentType: "application/json", headers, body: result.text, status: result.status });
}

const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stop.abort());

export async function runTrial(t: test.TestContext, visit: Visit) {
  const { interactive, contents } = visit;
  const assets = await prepareWorkspace({ contents, launch: {
    channel: "chrome", headless: !interactive, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
    env: { HOME: root, TMPDIR: root, PATH: process.env.PATH! },
    args: ["--disable-background-networking", "--disable-component-update", "--disable-sync", "--disable-gpu",
      "--disable-breakpad", "--disable-spell-checking", "--host-resolver-rules=MAP * ~NOTFOUND", "--no-proxy-server"],
  } });
  t.after(() => assets.browser.close());
  const context = await assets.browser.newContext({
    viewport: interactive ? null : { width: 390, height: 844 }, offline: true,
    serviceWorkers: "block", acceptDownloads: false,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  context.on("page", extra => void extra.close().catch(() => {}));
  page.once("close", () => stop.abort());
  const timer = setTimeout(() => stop.abort(), 20 * 60_000);
  // Serialize handler entry for the fixture's per-request middleware assertions.
  let pending = Promise.resolve();
  let failed = false;
  try {
    page.on("pageerror", () => { failed = true; });
    await context.routeWebSocket("**/*", socket => socket.close());
    await context.route("**/*", route => {
      pending = pending.then(() => serve(route, page, visit, assets)).catch(async () => {
        if (!stop.signal.aborted) failed = true;
        await route.abort().catch(() => {});
      });
      return pending;
    });
    await page.goto(documentUrl);
    await visit.ready(page);
    process.stdout.write("TRIAL_READY\n");
    if (!interactive) {
      await visit.verify(page);
      await page.close();
      assert.equal(stop.signal.aborted, true);
    }
    if (!stop.signal.aborted) await new Promise<void>(resolve => stop.signal.addEventListener("abort", () => resolve(), { once: true }));
  } finally {
    clearTimeout(timer);
    await context.close();
    await pending;
  }
  assert.equal(failed, false);
}
