// Test entry only. The launcher supplies a private source copy, sandbox and allowlisted environment.
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import test from "node:test";
import type { Page, Route } from "playwright";
import { ownerLookup } from "@/lib/build/owner-lookup-api";
import { seedLibraryDecisions } from "@/lib/build/new-conversation.test.fixture";
import { libraryFeedback, libraryRules } from "@/lib/build/test-fixtures/library-history.test.data";
import { buildTestAdmin, buildTestDatabase } from "@/lib/build/test-postgres";
import { origin, prepareWorkspace } from "./offline-browser";
import { ownerSession } from "./offline-owner.test.fixture";
import { ownerRecords, question } from "./owner-lookup-journey.test.fixture";

const root = process.cwd();
const mode = process.argv[2];
assert.ok(process.env.NODE_ENV === "test" && process.env.DEARBUILD_TRIAL_ROOT === root &&
  /^\/private\/tmp\/dearbuild-trial\.[\w-]+$/.test(root) && realpathSync("node_modules/.prisma/client") === root + "/node_modules/.prisma/client");
assert.ok(mode === "--check" || mode === "--interactive");
const interactive = mode === "--interactive";
const launch = () => prepareWorkspace({ contents: `
  import { createRoot } from "react-dom/client";
  import Workspace from "./app/(main)/dearbuild/workspace";
  createRoot(document.querySelector("#root")).render(<Workspace />);
`, launch: {
  channel: "chrome", headless: !interactive, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
  env: { HOME: root, TMPDIR: root, PATH: process.env.PATH! },
  args: ["--disable-background-networking", "--disable-component-update", "--disable-sync", "--disable-gpu",
    "--disable-breakpad", "--disable-spell-checking", "--host-resolver-rules=MAP * ~NOTFOUND", "--no-proxy-server"],
} });
const documentUrl = origin + "/dearbuild";
const html = `<!doctype html><html lang="en"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>DearBuild · Offline · Sample data</title><link rel="stylesheet" href="/fixture.css">
  <body spellcheck="false"><header style="background:#111;color:white;padding:10px 16px;font:14px/1.5 system-ui">
    <strong>Offline · Sample data · Read only</strong> &nbsp; Choose an edition. Ask a Library question.
    Close this window to discard your draft.
  </header><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>`;

async function sample(t: test.TestContext) {
  const database = await buildTestDatabase(t, process.env.DEARBUILD_TEST_PG_BIN!);
  const { db, sql } = database;
  const owner = await buildTestAdmin(t, database, "private-owner");
  await seedLibraryDecisions(db);
  await db.buildProjectMember.create({ data: { projectId: "estio-pilot", userId: owner.admin.internalUserId, role: "OWNER" } });
  delete process.env.DEARBUILD_OWNER_IDENTITY_ENABLED;
  delete process.env.DEARBUILD_OWNER_MEMORY_ENABLED;
  process.env.DEARBUILD_OWNER_LOOKUP_ONLY = "1";
  return { ...owner, db, records: () => ownerRecords(sql) };
}

type Dispatch = Awaited<ReturnType<typeof ownerSession>>["dispatch"];
async function serve(route: Route, page: Page, dispatch: Dispatch, assets: Awaited<ReturnType<typeof launch>>) {
  const req = route.request();
  const address = req.url();
  const method = req.method();
  const headers = { "cache-control": "no-store" };
  if (req.frame() !== page.mainFrame()) return route.abort();
  if (method === "GET") {
    if (address === documentUrl && req.isNavigationRequest()) return route.fulfill({
      contentType: "text/html", body: html, headers: { ...headers, "content-security-policy":
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src data:; form-action 'none'; base-uri 'none'" },
    });
    if (address === origin + "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: assets.js, headers });
    if (address === origin + "/fixture.css") return route.fulfill({ contentType: "text/css", body: assets.css, headers });
  }
  if (req.resourceType() !== "fetch" || page.url().split("#")[0] !== documentUrl ||
      !address.startsWith(origin + "/") || process.env.DEARBUILD_OWNER_LOOKUP_ONLY !== "1") return route.abort();
  const url = address.slice(origin.length);
  const key = method + " " + url;
  if (key !== "GET /api/build" && key !== "POST /api/build/product-link" && key !== "POST /api/build/product-memory")
    return route.abort();
  const body = req.postData() ?? undefined;
  if (method === "POST" && (req.headers().origin !== origin || req.headers()["content-type"] !== "application/json" ||
      !body || body.length > 65536)) return route.abort();
  if (key === "POST /api/build/product-memory" && !["read", "overview", "preview"].includes(JSON.parse(body!).action))
    return route.abort();
  const result = await dispatch(key, { method, url, body, headers: body ? { "content-type": "application/json" } : {} }, 200);
  if (key === "GET /api/build") ownerLookup.parse(result.output);
  await route.fulfill({ contentType: "application/json", headers, body: result.text });
}

async function verify(page: Page) {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const draft = page.getByRole("textbox", { name: "Question", exact: true });
  const preview = page.getByRole("region", { name: "Ask a question" });
  const edition = page.getByRole("combobox", { name: "Edition" });
  await page.getByText("Offline · Sample data · Read only").waitFor();
  assert.equal(await page.evaluate(() => "dearBuildFixture" in window || navigator.onLine), false);
  await edition.selectOption("estio");
  await draft.fill("What happens if I delete the same video URL twice?");
  await button("Preview guidance").press("Enter");
  await preview.getByText(/The match was weak/).waitFor();
  await draft.fill(question);
  for (const app of ["Estio", "Substo"]) {
    const estio = app === "Estio";
    const rule = estio ? libraryRules.current : libraryRules.substo;
    if (!estio) await edition.selectOption("substo");
    assert.equal(await draft.inputValue(), question);
    await button("Preview guidance").press("Enter");
    await preview.getByText(rule, { exact: true }).waitFor();
    await preview.locator("summary").filter({ hasText: "Reason and citations" }).press("Enter");
    for (const [label, revision, text] of [
      ["Accepted revision", estio ? 4 : 2, rule],
      ["Original feedback", 1, estio ? libraryFeedback.text : "Keep repeated imports separate."],
    ] as const) {
      await preview.getByRole("button", { name: `Open ${label} · ${app} · revision ${revision} ·` }).press("Enter");
      const history = page.getByRole("region", { name: app + " decisions and feedback" });
      await history.getByText("Cited revision").waitFor();
      assert.equal(await history.getByText(text, { exact: true }).textContent(), text);
      await button("Close history").press("Enter");
    }
  }
  await button("Select suggested product").press("Enter");
  const overview = page.getByRole("region", { name: "Product overview" });
  await overview.getByText(libraryRules.substo).waitFor();
  await button("Close product").press("Enter");
  await edition.selectOption("estio");
  const alias = page.getByRole("searchbox");
  await alias.fill("Add source");
  await alias.press("Enter");
  await overview.getByText(libraryRules.current).waitFor();
  await button("Preview guidance").press("Enter");
  await preview.getByText("Reviewed subject · Import video").waitFor();
  assert.equal(await draft.inputValue(), question);
  assert.equal(await page.evaluate(async () => {
    try {
      await fetch("/api/build/product-memory", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "write" }) });
      return false;
    } catch { return true; }
  }), true);
}

const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stop.abort());

test("local owner trial", async t => {
  const { dispatch, fixture } = await ownerSession(t, () => sample(t));
  const before = fixture.records();
  const assets = await launch();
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
      pending = pending.then(() => serve(route, page, dispatch, assets)).catch(async () => {
        if (!stop.signal.aborted) failed = true;
        await route.abort().catch(() => {});
      });
      return pending;
    });
    await page.goto(documentUrl);
    await page.getByRole("textbox", { name: "Question", exact: true }).waitFor();
    process.stdout.write("TRIAL_READY\n");
    if (!interactive) {
      await verify(page);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
      await page.setViewportSize({ width: 1440, height: 844 });
      await page.reload();
      assert.equal(await page.getByRole("textbox", { name: "Question", exact: true }).inputValue(), "");
      await verify(page);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 1440);
      await page.close();
      assert.equal(stop.signal.aborted, true);
    }
    if (!stop.signal.aborted) await new Promise<void>(resolve => stop.signal.addEventListener("abort", () => resolve(), { once: true }));
  } finally {
    clearTimeout(timer);
    await context.close();
    await pending;
    assert.deepEqual(fixture.records(), before);
  }
  assert.equal(failed, false);
});
