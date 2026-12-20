import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import type { BehaviorComparison } from "@/lib/build/behavior-comparison-api";
import type {} from "./behavior-comparison.test.fixture";

const origin = "https://import-comparison.fixture.invalid";
const title = "Compare import behavior";
const estio: BehaviorComparison = {
  scenario: "library-video-import", edition: "estio", subjectRevision: 3, deployment: "unknown", liveBehavior: "unknown",
  guidance: { kind: "sample-decision", decisionRevision: 4, feedbackRevision: 1 },
  test: { kind: "local-studio-postgres", sourceRevision: "031553fa9b5b", testRevision: "ee8323075378" },
  newRequest: {
    source: { preference: "reuse", observed: "reuse", status: "agreement" },
    notes: { preference: "retained", observed: "retained", status: "agreement" },
  },
  sameKeyRetry: { preference: "unspecified", observed: "unchanged", status: "unspecified" }, review: "none",
};
const substo: BehaviorComparison = {
  ...estio, edition: "substo", guidance: { kind: "sample-decision", decisionRevision: 2, feedbackRevision: 1 },
  newRequest: {
    source: { preference: "separate", observed: "reuse", status: "conflict" },
    notes: { preference: "unspecified", observed: "retained", status: "unspecified" },
  }, review: "advisory",
};

let browser: Browser, js: string, css: string;
before(async () => {
  const bundle = await build({
    entryPoints: ["app/(main)/dearbuild/behavior-comparison.test.fixture.tsx"],
    bundle: true, write: false, metafile: true, platform: "browser", format: "esm", jsx: "automatic",
    define: { "process.env": "{}", "process.env.NODE_ENV": JSON.stringify("production") },
  });
  assert.doesNotMatch(Object.keys(bundle.metafile.inputs).join("\n"),
    /@prisma|@clerk|server-only|lib\/build\/(?:behavior-comparison\.ts|owner-lookup\.ts|store\.ts|subject-briefing\.ts|library-import-observation)/);
  js = bundle.outputFiles[0].text;
  const globals = await postcss([tailwindcss]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
  css = [
    globals.css,
    ...await Promise.all(["components/form/tokens.css", "components/form/form.css"].map(file => readFile(file, "utf8"))),
  ].join("\n");
  browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
});
after(async () => { await browser?.close(); });

async function open(t: TestContext, width = 1440, mode = "", product?: Window["measuredProduct"]) {
  const context = await browser.newContext({
    viewport: { width, height: 844 }, isMobile: width === 390, reducedMotion: "reduce", serviceWorkers: "block",
  });
  const errors: string[] = [];
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  if (product) await context.addInitScript(value => { window.measuredProduct = value; }, product);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on("pageerror", error => errors.push(error.message));
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && route.request().method() === "GET") {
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
  await page.goto(origin + "/dearbuild?" + mode);
  if (mode === "unconfirmed") await page.getByRole("button", { name: /Show done/ }).click();
  const target = product ? page.locator("#item-" + product.node.id) : feature(page);
  await target.getByRole("button", { name: /Import video/ }).click();
  return page;
}

const feature = (page: Page) => page.locator("#item-feature-import-video");
const trigger = (page: Page) => feature(page).getByRole("button", { name: title, exact: true });
const dialog = (page: Page) => page.getByRole("dialog", { name: title });
const field = (page: Page) => dialog(page).getByLabel("Edition");
const read = (page: Page) => dialog(page).getByRole("button", { name: /^(Read|Refresh) comparison$/ });
const review = (page: Page) => dialog(page).getByText("Review difference", { exact: true });
const comparison = (page: Page) => dialog(page).getByRole("list", { name: "Import behavior comparison" });
const countReads = (page: Page) => page.evaluate(() => window.importComparisonFixture.calls.length);

async function request(page: Page, index: number, edition: "estio" | "substo", revision = 3) {
  await read(page).click();
  await page.waitForFunction(i => window.importComparisonFixture.calls.length > i, index);
  const call = await page.evaluate(i => {
    const { edition, revision } = window.importComparisonFixture.calls[i];
    return { edition, revision };
  }, index);
  assert.deepEqual(call, { edition, revision });
  return call;
}

function settle(page: Page, index: number, reply: Parameters<Window["importComparisonFixture"]["settle"]>[1]) {
  return page.evaluate(({ index, reply }) => window.importComparisonFixture.settle(index, reply), { index, reply });
}

function respond(page: Page, index: number, value: unknown) {
  return settle(page, index, { kind: "comparison", value });
}

async function focused(locator: Locator) {
  await locator.and(locator.page().locator(":focus")).waitFor();
}

async function fits(page: Page, width: number) {
  const dimensions = await dialog(page).evaluate(node => ({
    viewport: innerWidth, document: document.documentElement.scrollWidth,
    width: node.clientWidth, scrollWidth: node.scrollWidth, height: node.clientHeight, viewportHeight: innerHeight,
  }));
  assert.equal(dimensions.viewport, width);
  assert.equal(dimensions.document, width);
  assert.equal(dimensions.width, dimensions.scrollWidth);
  assert.ok(dimensions.height < dimensions.viewportHeight);
  const [approved, observed] = await comparison(page).getByRole("listitem").first().locator("dl > div")
    .evaluateAll(cells => cells.map(cell => ({ left: cell.getBoundingClientRect().left, top: cell.getBoundingClientRect().top })));
  if (width === 390) {
    assert.equal(approved.left, observed.left);
    assert.ok(approved.top < observed.top);
  } else {
    assert.equal(approved.top, observed.top);
    assert.ok(approved.left < observed.left);
  }
}

test("the optional reader opens only on the confirmed record with the bound identity", async t => {
  for (const mode of ["absent", "unconfirmed"]) {
    const page = await open(t, 1440, mode);
    assert.equal(await trigger(page).count(), 0);
    assert.equal(await countReads(page), 0);
  }
  const page = await open(t);
  const decoy = page.locator("#item-feature-decoy");
  await decoy.getByRole("button", { name: /Import video/ }).click();
  assert.equal(await decoy.getByRole("button", { name: title }).count(), 0);
  assert.equal(await trigger(page).count(), 1);
  assert.equal(await countReads(page), 0);
});

test("desktop Estio shows agreement and citations and preserves an open identity draft", async t => {
  const page = await open(t);
  await feature(page).getByRole("button", { name: "Edit name and aliases" }).click();
  const draft = feature(page).getByRole("textbox", { name: "Name", exact: true });
  await draft.fill("Unsaved video name");
  await trigger(page).click();
  assert.equal(await countReads(page), 0);
  await field(page).selectOption("estio");
  await request(page, 0, "estio");
  await respond(page, 0, estio);
  await comparison(page).waitFor();
  const result = await dialog(page).innerText();
  assert.match(result, /Estio · Import video · Product revision 3/);
  assert.match(result, /Decision revision 4 · Original feedback revision 1/);
  assert.match(result, /PostgreSQL test · Importer 031553fa9b5b · Test ee8323075378/);
  assert.match(result, /live app behaves are unknown/);
  assert.match(result, /Studio kept the exact notes/);
  assert.match(result, /returned the same record and left the checked fields unchanged/);
  assert.equal(await comparison(page).getByText("Matches the sample").count(), 2);
  assert.equal(await review(page).count(), 0);
  await fits(page, 1440);
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "hidden" });
  await focused(trigger(page));
  assert.equal(await draft.inputValue(), "Unsaved video name");
  await trigger(page).click();
  assert.equal(await comparison(page).count(), 0);
  assert.equal(await countReads(page), 1);
});

test("mobile Substo offers an inline keyboard review only for the supported difference", async t => {
  const page = await open(t, 390);
  await trigger(page).focus();
  await page.keyboard.press("Enter");
  await focused(field(page));
  await field(page).selectOption("substo");
  await page.keyboard.press("Tab");
  await focused(read(page));
  await page.keyboard.press("Tab");
  await focused(dialog(page).getByRole("button", { name: "Close", exact: true }));
  await page.keyboard.press("Shift+Tab");
  await focused(read(page));
  await page.keyboard.press("Enter");
  await respond(page, 0, substo);
  await comparison(page).waitFor();
  assert.match(await dialog(page).innerText(), /Decision revision 2 · Original feedback revision 1/);
  assert.equal(await comparison(page).getByText("The sample gives no preference.").count(), 2);
  assert.equal(await comparison(page).getByText("Differs from the sample").count(), 1);
  assert.match(await comparison(page).innerText(), /Create a separate source for each import/);
  assert.match(await comparison(page).innerText(), /Studio reused the original source/);
  await page.keyboard.press("Tab");
  await focused(review(page));
  assert.equal(await review(page).evaluate(node => getComputedStyle(node).outlineStyle), "solid");
  await page.keyboard.press("Enter");
  await dialog(page).getByText("The approved sample decision stays as recorded.", { exact: false }).waitFor();
  await comparison(page).waitFor();
  assert.equal(await dialog(page).getByRole("button").count(), 2);
  assert.equal(await countReads(page), 1);
  await fits(page, 390);
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "hidden" });
  await focused(trigger(page));
});

test("partial and missing evidence keep available sides and withhold advisory review", async t => {
  const page = await open(t, 1440, "fixed");
  await trigger(page).click();
  await focused(read(page));
  assert.equal(await field(page).count(), 0);
  await request(page, 0, "estio");
  await respond(page, 0, {
    ...estio, newRequest: { ...estio.newRequest, source: { preference: "reuse", observed: "unavailable", status: "unavailable" } },
  });
  const first = comparison(page).getByRole("listitem").first();
  await first.getByText("Evidence incomplete").waitFor();
  assert.match(await first.innerText(), /Reuse the existing source/);
  assert.match(await first.innerText(), /No local result is available/);
  assert.equal(await comparison(page).getByText("Matches the sample").count(), 1);
  await request(page, 1, "estio");
  await respond(page, 1, {
    ...estio, guidance: null, newRequest: {
      source: { preference: "unavailable", observed: "reuse", status: "unavailable" },
      notes: { preference: "unavailable", observed: "retained", status: "unavailable" },
    }, sameKeyRetry: { preference: "unavailable", observed: "unchanged", status: "unavailable" },
  });
  await dialog(page).getByText("No approved sample citation is available.").waitFor();
  assert.match(await first.innerText(), /Studio reused the original source/);
  assert.equal(await review(page).count(), 0);
  await request(page, 2, "estio");
  await respond(page, 2, {
    ...estio, guidance: null, test: null, newRequest: {
      source: { preference: "unavailable", observed: "unavailable", status: "unavailable" },
      notes: { preference: "unavailable", observed: "unavailable", status: "unavailable" },
    }, sameKeyRetry: { preference: "unavailable", observed: "unavailable", status: "unavailable" },
  });
  await dialog(page).getByText("No local test citation is available.").waitFor();
  assert.equal(await comparison(page).getByText("Approved sample evidence is unavailable.").count(), 3);
  assert.equal(await comparison(page).getByText("The sample gives no preference.").count(), 0);
  assert.equal(await review(page).count(), 0);
  await request(page, 3, "estio");
  await respond(page, 3, null);
  await dialog(page).getByRole("status").filter({ hasText: "There is no comparison evidence" }).waitFor();
  assert.equal(await comparison(page).count(), 0);
});

test("wrong edition, old revision, private fields, forged review and transport errors clear the comparison", async t => {
  const page = await open(t, 1440, "fixed");
  await trigger(page).click();
  await request(page, 0, "estio");
  await respond(page, 0, estio);
  await comparison(page).waitFor();
  const invalid = [substo, { ...estio, subjectRevision: 2 }, { ...estio, subjectId: "private-decoy" }, { ...estio, review: "advisory" }];
  for (const [index, value] of invalid.entries()) {
    await request(page, index + 1, "estio");
    await respond(page, index + 1, value);
    await dialog(page).getByRole("alert").filter({ hasText: "invalid result" }).waitFor();
    assert.equal(await review(page).count(), 0);
    assert.equal(await comparison(page).count(), 0);
    assert.doesNotMatch(await dialog(page).innerText(), /private-decoy/);
  }
  await request(page, 5, "estio");
  await settle(page, 5, "transport-error");
  await dialog(page).getByRole("alert").filter({ hasText: "Couldn’t read" }).waitFor();
  await request(page, 6, "estio");
  await respond(page, 6, estio);
  await comparison(page).waitFor();
});

test("changing the edition and Product revision discards old reads and a late denial clears the current result", async t => {
  const page = await open(t);
  await trigger(page).click();
  await field(page).selectOption("estio");
  await request(page, 0, "estio");
  await field(page).selectOption("substo");
  await request(page, 1, "substo");
  await respond(page, 1, substo);
  await review(page).waitFor();
  await respond(page, 0, estio);
  assert.match(await dialog(page).innerText(), /Substo · Import video/);
  await request(page, 2, "substo");
  await page.evaluate(() => window.importComparisonFixture.revise(4));
  await page.waitForFunction(() => document.querySelector<HTMLSelectElement>('[role="dialog"] select')?.value === "");
  await field(page).selectOption("estio");
  await request(page, 3, "estio", 4);
  await respond(page, 3, { ...estio, subjectRevision: 4 });
  await dialog(page).getByText("Estio · Import video · Product revision 4").waitFor();
  await settle(page, 2, { kind: "denied" });
  const denied = dialog(page).getByRole("alert").filter({ hasText: "Access to this import comparison was denied" });
  await denied.waitFor();
  await focused(denied);
  assert.equal(await comparison(page).count(), 0);
  assert.equal(await read(page).count(), 0);
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "hidden" });
  await trigger(page).click();
  await denied.waitFor();
  assert.equal(await countReads(page), 4);
});

test("the selected Product edition limits a shared record to that edition", async t => {
  const page = await open(t);
  await page.getByLabel("App", { exact: true }).selectOption("substo");
  await trigger(page).click();
  await focused(read(page));
  assert.equal(await field(page).count(), 0);
  await request(page, 0, "substo");
  await respond(page, 0, substo);
  await review(page).waitFor();
  assert.match(await dialog(page).innerText(), /Substo · Import video/);
});

test("current snapshot, closed dialog and replaced reader each fence delayed results", async t => {
  const page = await open(t, 1440, "fixed");
  await trigger(page).click();
  await request(page, 0, "estio");
  await page.evaluate(() => window.importComparisonFixture.revise(4, false));
  await respond(page, 0, estio);
  await dialog(page).getByRole("status").filter({ hasText: "The Product record changed" }).waitFor();
  await page.evaluate(() => window.importComparisonFixture.revise(4));
  await request(page, 1, "estio", 4);
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "hidden" });
  await trigger(page).click();
  await request(page, 2, "estio", 4);
  await respond(page, 1, { ...estio, subjectRevision: 4 });
  await dialog(page).getByText("Reading import comparison…").waitFor();
  await page.evaluate(() => window.importComparisonFixture.replaceReader(true));
  await page.waitForFunction(() => window.importComparisonFixture.calls[2].signal.aborted);
  await request(page, 3, "estio", 4);
  await settle(page, 2, { kind: "denied" });
  await respond(page, 3, { ...estio, subjectRevision: 4 });
  await comparison(page).waitFor();
  await page.evaluate(() => window.importComparisonFixture.replaceReader(false));
  await dialog(page).waitFor({ state: "hidden" });
  assert.equal(await trigger(page).count(), 0);
  await focused(feature(page).getByRole("button", { name: /Import video/ }));
});

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Product compares measured Studio imports with the current accepted sample", { skip: !bin, timeout: 90_000 }, async t => {
  const { importJourney } = await import("@/lib/build/behavior-comparison-journey.test.fixture");
  const journey = await importJourney(t, bin!);
  const page = await open(t, 390, "", journey.product);
  const decoy = page.locator("#item-feature-decoy");
  await decoy.getByRole("button", { name: /Import video/ }).click();
  assert.equal(await decoy.getByRole("button", { name: title }).count(), 0);
  const opener = page.locator("#item-synthetic-import-video").getByRole("button", { name: title });
  await opener.press("Enter");
  const results = comparison(page);
  const source = results.getByRole("listitem").first();
  const details = dialog(page).locator("details");
  const noReview = async () => {
    assert.equal(await review(page).count(), 0);
    assert.equal(await details.count(), 0);
    assert.equal(await results.getByText("Differs from the sample").count(), 0);
  };

  let index = 0;
  async function start(edition: BehaviorComparison["edition"], mode?: Parameters<typeof journey.compare>[2]) {
    const i = index++;
    if (await field(page).inputValue() !== edition) await field(page).selectOption(edition);
    const call = await request(page, i, edition);
    await dialog(page).getByText("Reading import comparison…").waitFor();
    assert.equal(await results.count(), 0);
    await noReview();
    const value = await journey.compare(call.edition, call.revision, mode);
    return { i, value };
  }

  async function deliver({ i, value }: Awaited<ReturnType<typeof start>>) {
    await respond(page, i, value);
    // Flush the old promise and a render before testing that a late response had no effect.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }

  async function show(edition: BehaviorComparison["edition"], mode?: Parameters<typeof journey.compare>[2]) {
    const reply = await start(edition, mode);
    await deliver(reply);
    await results.waitFor();
    const text = await dialog(page).innerText();
    const citation = reply.value.test;
    assert.ok(citation);
    assert.ok(text.includes((edition === "estio" ? "Estio" : "Substo") + " · Import video · Product revision 3"));
    assert.ok(text.includes(`PostgreSQL test · Importer ${citation.sourceRevision} · Test ${citation.testRevision}`));
    assert.match(text, /What’s deployed and how the live app behaves are unknown/);
    assert.match(text, /Studio kept the exact notes/);
    assert.match(text, /returned the same record and left the checked fields unchanged/);
    assert.doesNotMatch(text, /private-|My notes for|substo-reconsidered|synthetic-import-video/);
  }

  await show("estio");
  assert.match(await dialog(page).innerText(), /Decision revision 4 · Original feedback revision 1/);
  assert.equal(await results.getByText("Matches the sample").count(), 2);
  await noReview();

  await show("substo");
  assert.match(await dialog(page).innerText(), /Decision revision 2 · Original feedback revision 1/);
  assert.match(await source.innerText(), /Create a separate source for each import/);
  assert.match(await source.innerText(), /Studio reused the original source/);
  assert.equal(await results.getByText("The sample gives no preference.").count(), 2);
  await review(page).press("Enter");
  await details.getByText(/This review is read-only/).waitFor();
  assert.deepEqual(await details.getByRole("listitem").allTextContents(), ["Add the same video again"]);
  assert.equal(await details.locator("a, button, input, form").count(), 0);
  await journey.unchanged();

  const lateEdition = await start("substo");
  assert.equal(lateEdition.value.review, "advisory");
  await show("estio");
  await deliver(lateEdition);
  assert.match(await dialog(page).innerText(), /Estio · Import video/);
  await noReview();

  await show("substo", "omit-count");
  assert.match(await source.innerText(), /Create a separate source for each import/);
  assert.match(await source.innerText(), /No local result is available/);
  assert.equal(await results.getByText("Evidence incomplete").count(), 1);
  assert.equal(await results.getByText("No preference to compare").count(), 2);
  await noReview();

  // Keep the old conflict in flight. Reopen the same feature and edition at the same Product revision.
  const lateRule = await start("substo");
  assert.equal(lateRule.value.review, "advisory");
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "hidden" });
  await opener.press("Enter");
  await show("substo");
  await review(page).waitFor();
  await journey.replaceRule();
  // There is no push channel. Record the idle boundary without requiring a future client to stay stale.
  if (await review(page).isVisible()) {
    t.diagnostic("An idle dialog still offers the previous read-only review until refresh.");
    await review(page).press("Enter");
    await details.getByText(/This review is read-only/).waitFor();
    assert.match(await dialog(page).innerText(), /Decision revision 2 · Original feedback revision 1/);
    assert.equal(await details.locator("a, button, input, form").count(), 0);
    await journey.unchanged();
  }
  await show("substo");
  await dialog(page).getByText("No approved sample citation is available.").waitFor();
  assert.equal(await results.getByText("Evidence incomplete").count(), 3);
  assert.match(await source.innerText(), /Studio reused the original source/);
  await noReview();

  await show("substo", "replacement");
  await deliver(lateRule);
  const current = await dialog(page).innerText();
  assert.match(current, /Substo · Import video · Product revision 3/);
  assert.match(current, /Decision revision 4 · Original feedback revision 1/);
  assert.doesNotMatch(current, /Decision revision 2|Create a separate source|Evidence incomplete/);
  assert.match(await source.innerText(), /Reuse the existing source/);
  assert.match(await source.innerText(), /Matches the sample/);
  await noReview();
  await page.keyboard.press("Escape");
  await focused(opener);
  assert.equal(await countReads(page), index);
  await journey.unchanged();
});
