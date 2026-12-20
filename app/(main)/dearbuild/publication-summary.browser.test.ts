import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import type { ObservedFeature, PublicationEdition, PublicationSummary } from "@/lib/build/publication-summary-api";
import type { PublicationSummaryReader } from "./publication-summary";
import type {} from "./publication-summary.test.fixture";

const origin = "https://publication-summary.fixture.invalid";
const heading = "Compare source changes";
const earlier = { observedAt: "2026-12-20T01:02:03.123456Z", gaps: [] };
const later = { observedAt: "2026-12-20T01:02:03.123457Z", gaps: [] };
const scope = {
  deployment: "unknown", behavior: "unknown", linksAtPublication: "unknown", ownerIntent: "unassessed",
} as const;
const feature = (name: string, revision: number, evidence: ObservedFeature["evidence"] = [{ source: "page", link: "verified-link" }]) =>
  ({ name, revision, evidence });
const result = (edition: PublicationEdition, ...features: Exclude<PublicationSummary, { status: "missing-comparison" }>["features"]): PublicationSummary =>
  ({ ...scope, edition, status: features.length ? "possible-impact" : "no-source-change", earlier, later, features });
const compare = result("estio",
  { earlier: feature("Add source", 1, [{ source: "page", link: "owner-described" }]),
    later: feature("Import video", 2, [{ source: "dependency", link: "verified-link" }]) },
  { earlier: feature("Search sources", 3), later: feature("Search sources", 4) },
  { earlier: feature("Search sources", 5), later: null },
  { earlier: null, later: feature("<em>Saved sources</em>", 6) },
);
const substo = result("substo", { earlier: feature("Open saved video", 1), later: null });

let browser: Browser, js: string, css: string;
before(async () => {
  const bundle = await build({
    entryPoints: ["app/(main)/dearbuild/publication-summary.test.fixture.tsx"],
    bundle: true, write: false, metafile: true, jsx: "automatic", platform: "browser", format: "esm",
    define: { "process.env": "{}", "process.env.NODE_ENV": JSON.stringify("production") },
  });
  assert.doesNotMatch(Object.keys(bundle.metafile.inputs).join("\n"),
    /@prisma|@clerk|server-only|publication-map|release-impact|project-access|store\.ts/);
  js = bundle.outputFiles[0].text;
  const globals = await postcss([tailwindcss]).process(await readFile("app/globals.css", "utf8"), {
    from: "app/globals.css",
  });
  css = [
    globals.css,
    ...await Promise.all(["components/form/tokens.css", "components/form/form.css"].map(file => readFile(file, "utf8"))),
  ].join("\n");
  browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
});
after(async () => { await browser?.close(); });

async function open(t: TestContext, width: number, capability = true) {
  const context = await browser.newContext({
    viewport: { width, height: 844 }, isMobile: width === 390, reducedMotion: "reduce", serviceWorkers: "block",
  });
  const errors: string[] = [];
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on("pageerror", error => errors.push(error.message));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) {
      switch (url.pathname) {
        case "/dearbuild": return route.fulfill({ contentType: "text/html", body:
          '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
          '<link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>',
        });
        case "/fixture.js": return route.fulfill({ contentType: "text/javascript", body: js });
        case "/fixture.css": return route.fulfill({ contentType: "text/css", body: css });
      }
    }
    errors.push("Unexpected request " + url.href);
    return route.abort();
  });
  await page.goto(origin + "/dearbuild" + (capability ? "?reader" : ""));
  await page.getByRole("button", { name: /Library search/ }).waitFor();
  return page;
}

const trigger = (page: Page) => page.getByRole("button", { name: heading, exact: true });
const dialog = (page: Page) => page.getByRole("dialog", { name: heading });
const editionField = (page: Page) => dialog(page).getByRole("combobox", { name: "Edition" });
const action = (page: Page) => dialog(page).getByRole("button", { name: /^(Read|Refresh) comparison$/ });
const list = (page: Page) => dialog(page).getByRole("list", { name: "Features with possible impact" });
const requestEditions = (page: Page) => page.evaluate(() => window.publicationFixture.editions);
async function focus(page: Page, selector: string, label?: string) {
  await page.waitForFunction(({ selector, label }) => {
    const element = document.activeElement;
    return element?.matches(selector) && (!label || element.textContent?.trim() === label);
  }, { selector, label });
}

async function settle(page: Page, index: number, reply: Awaited<ReturnType<PublicationSummaryReader>> | "error") {
  await page.evaluate(async ({ index, reply }) => {
    window.publicationFixture.settle(index, reply);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, { index, reply });
}
const deliver = (page: Page, index: number, value: unknown) => settle(page, index, { kind: "summary", value });

async function read(page: Page, edition: PublicationEdition) {
  await editionField(page).selectOption(edition);
  await action(page).press("Enter");
}

for (const width of [390, 1440]) test(`Product comparison is read-only and keyboard accessible at ${width}px`, async t => {
  const page = await open(t, width);
  assert.deepEqual(await requestEditions(page), []);
  await trigger(page).press("Enter");
  await focus(page, "select");
  assert.deepEqual(await requestEditions(page), []);
  await page.keyboard.press("Tab");
  await focus(page, "button[aria-label=Close]");
  await page.keyboard.press("Shift+Tab");
  await focus(page, "select");
  await read(page, "estio");
  await dialog(page).getByRole("status").filter({ hasText: "Reading comparison" }).waitFor();
  assert.deepEqual(await requestEditions(page), ["estio"]);
  await page.keyboard.press("Enter");
  assert.deepEqual(await requestEditions(page), ["estio"]);
  await deliver(page, 0, compare);
  await dialog(page).getByText("A source change could affect these features.", { exact: true }).waitFor();
  assert.deepEqual(await dialog(page).locator("time").allTextContents(), ["2026-12-20 01:02:03.123456 UTC", "2026-12-20 01:02:03.123457 UTC"]);
  assert.deepEqual(await dialog(page).locator("time").evaluateAll(times => times.map(time => time.getAttribute("datetime"))),
    [earlier.observedAt, later.observedAt]);
  const rows = list(page).getByRole("listitem");
  assert.equal(await rows.count(), 4);
  assert.equal(await rows.nth(1).getByText("Search sources", { exact: true }).count(), 2);
  assert.equal(await rows.nth(2).getByText("Search sources", { exact: true }).count(), 1);
  assert.equal(await rows.getByText("The same feature had different names in these observations.").count(), 1);
  assert.equal(await rows.nth(2).getByText("No supported feature link", { exact: true }).filter({ visible: true }).count(), 1);
  assert.equal(await rows.nth(3).getByText("No supported feature link", { exact: true }).filter({ visible: true }).count(), 1);
  await rows.nth(3).getByText("<em>Saved sources</em>", { exact: true }).waitFor();
  assert.equal(await rows.nth(3).locator("em").count(), 0);
  assert.equal(await list(page).getByRole("link").count(), 0);
  assert.equal(await rows.nth(0).getByText("Product revision 1").isVisible(), false);
  await page.keyboard.press("Tab");
  await focus(page, "summary", "Page links and revisions");
  assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle), "solid");
  await page.keyboard.press("Enter");
  await rows.nth(0).getByText("Product revision 1").waitFor();
  await rows.nth(0).getByText("Product revision 2").waitFor();
  await rows.nth(0).getByText("The page’s own source changed. An owner described the page link.").waitFor();
  await rows.nth(0).getByText("The page uses changed code, directly or through other code. The page link was checked.").waitFor();
  await dialog(page).getByText("Deployment, app behavior, and links at publication are unknown.", { exact: false }).waitFor();
  assert.equal(await dialog(page).evaluate(element => element.scrollWidth <= element.clientWidth), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  await focus(page, "button", heading);
  await page.keyboard.press("Enter");
  await focus(page, "select");
  assert.equal(await list(page).count(), 0);
  assert.deepEqual(await requestEditions(page), ["estio"]);
});

test("Product omits the comparison controls without a reader", async t => {
  const page = await open(t, 1440, false);
  assert.equal(await trigger(page).count(), 0);
  assert.equal(await dialog(page).count(), 0);
  assert.deepEqual(await requestEditions(page), []);
});

test("edition changes and closing discard obsolete reads", async t => {
  const page = await open(t, 390);
  await trigger(page).press("Enter");
  await read(page, "estio");
  await read(page, "substo");
  await deliver(page, 1, substo);
  await list(page).getByText("Open saved video", { exact: true }).waitFor();
  await deliver(page, 0, compare);
  assert.equal(await list(page).getByText("Import video", { exact: true }).count(), 0);
  await editionField(page).selectOption("estio");
  assert.equal(await list(page).count(), 0);
  await action(page).press("Enter");
  await page.keyboard.press("Escape");
  await trigger(page).press("Enter");
  await deliver(page, 2, compare);
  assert.equal(await list(page).count(), 0);
  assert.deepEqual(await requestEditions(page), ["estio", "substo", "estio"]);
});

test("a stale denial clears a newer result and blocks outstanding reads", async t => {
  const page = await open(t, 1440);
  await trigger(page).press("Enter");
  await read(page, "estio");
  await read(page, "substo");
  await read(page, "estio");
  await deliver(page, 2, compare);
  await list(page).getByText("Import video", { exact: true }).waitFor();
  await settle(page, 0, { kind: "denied" });
  await dialog(page).getByRole("alert").filter({ hasText: "Access to this comparison was denied." }).waitFor();
  await focus(page, "p[role=alert]");
  assert.equal(await list(page).count(), 0);
  assert.equal(await editionField(page).count(), 0);
  assert.equal(await action(page).count(), 0);
  await deliver(page, 1, substo);
  assert.equal(await list(page).count(), 0);
  await page.keyboard.press("Escape");
  await focus(page, "button", heading);
  await page.keyboard.press("Enter");
  await focus(page, "p[role=alert]");
  assert.deepEqual(await requestEditions(page), ["estio", "substo", "estio"]);
});

test("refresh clears prior details before a failure, invalid result or missing comparison", async t => {
  const page = await open(t, 1440);
  await trigger(page).press("Enter");
  await read(page, "estio");
  await deliver(page, 0, compare);
  await list(page).waitFor();
  await action(page).press("Enter");
  assert.equal(await list(page).count(), 0);
  assert.equal(await dialog(page).locator("time").count(), 0);
  await settle(page, 1, "error");
  await dialog(page).getByRole("alert").filter({ hasText: "We could not read the comparison." }).waitFor();
  const invalid = [
    substo,
    { ...compare, earlier: { ...earlier, handle: "Private observation handle" } },
    { ...compare, behavior: "verified" },
    null,
  ];
  for (const [index, value] of invalid.entries()) {
    await action(page).press("Enter");
    await deliver(page, index + 2, value);
    await dialog(page).getByRole("alert").filter({ hasText: "The comparison returned an invalid result." }).waitFor();
    assert.equal(await list(page).count(), 0);
    assert.equal(await dialog(page).locator("time").count(), 0);
    assert.doesNotMatch(await dialog(page).innerText(), /Private observation handle/);
  }
  await action(page).press("Enter");
  await deliver(page, 6, { ...scope, edition: "estio", status: "missing-comparison" });
  await dialog(page).getByText("We could not compare these observations.", { exact: true }).waitFor();
  assert.equal(await dialog(page).locator("time").count(), 0);
  assert.equal(await list(page).count(), 0);

  await editionField(page).evaluate(select => select.append(new Option("Unsupported edition", "both")));
  await editionField(page).selectOption("both");
  await action(page).press("Enter");
  await dialog(page).getByRole("alert").filter({ hasText: "Choose Estio or Substo." }).waitFor();
  assert.deepEqual(await requestEditions(page), Array(7).fill("estio"));
});

test("incomplete coverage stays separate from no detected source change", async t => {
  const page = await open(t, 390);
  await trigger(page).press("Enter");
  await read(page, "estio");
  const incomplete = {
    ...scope, edition: "estio", status: "incomplete",
    earlier: { ...earlier, gaps: ["ambiguous", "link-unknown", "page-unknown", "no-page-path", "link-limit"] },
    later: { ...later, gaps: ["no-edition-link", "trace-limit", "uncertain-imports", "stylesheet"] },
  };
  await deliver(page, 0, { ...incomplete, features: [{ earlier: feature("Add source", 1), later: null }] });
  await list(page).getByText("Add source", { exact: true }).waitFor();
  const gaps = dialog(page).getByRole("heading", { name: "Coverage gaps" }).locator("..").locator("dl > div");
  await gaps.nth(0).getByText("Earlier observation", { exact: true }).waitFor();
  await gaps.nth(0).getByText("Several features could match a page.", { exact: true }).waitFor();
  await gaps.nth(1).getByText("Later observation", { exact: true }).waitFor();
  await gaps.nth(1).getByText("Some pages that use changed styles may be missing.", { exact: true }).waitFor();
  assert.equal(await gaps.getByRole("listitem").count(), 9);
  await action(page).press("Enter");
  await deliver(page, 1, { ...incomplete, earlier, features: [] });
  await dialog(page).getByText(/We found no supported feature links in this comparison/).waitFor();
  await gaps.nth(0).getByText("No gaps reported.", { exact: true }).waitFor();
  assert.equal(await list(page).count(), 0);
  assert.equal(await dialog(page).getByText(/We detected no change/).count(), 0);
  await action(page).press("Enter");
  await deliver(page, 2, result("estio"));
  await dialog(page).getByText("We detected no change in the scanned sources.", { exact: true }).waitFor();
  assert.equal(await gaps.count(), 0);
  assert.equal(await list(page).count(), 0);
  assert.equal(await dialog(page).locator("time").count(), 2);
});
