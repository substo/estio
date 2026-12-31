import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Page } from "playwright";
import { briefingLimits } from "@/lib/build/briefing-query";
import type { OwnerLookup } from "@/lib/build/owner-lookup-api";
import type { OwnerMemoryPage } from "@/lib/build/product-memory-api";
import { call, open, origin, reply } from "./offline-browser";

const link = "/api/build/product-link";
const memory = "/api/build/product-memory";
const product = { id: "library-import", revision: 2, name: "Import video", kind: "feature", app: "both", primaryArea: "Studio" } as const;
const substo = { ...product, id: "substo-import", name: "Import playlist", app: "substo" } as const;
const lookup = { mode: "lookup-only", products: [product, substo] } satisfies OwnerLookup;
const question = "  Improve how we add videos. 📝  ";
const normal = { nodes: [], edges: [], jobs: [], control: null };
type Product = OwnerLookup["products"][number];
type Edition = "estio" | "substo";
type Ref = OwnerMemoryPage["target"]["app"];
const rule = { estio: "Reuse the source and preserve human notes.", substo: "Keep repeated imports separate." };
const resolved = { kind: "subject", id: product.id, primaryArea: product.primaryArea };
const target = (app: Edition, item = product as Product) => ({ id: item.id, revision: item.revision, app });
const rowsTarget = (app: Ref, item = product as Product) => ({
  subjectId: item.id, nodeRevision: item.revision, kind: item.kind, app,
});
const overviewRequest = (app: Edition, item?: Product) => ({ action: "overview", target: target(app, item) });
const previewRequest = (app: Edition, selection: boolean | Product = true, text = question) => ({
  action: "preview", app, question: text, ...(selection && { selection: target(app, selection === true ? product : selection) }),
});
const noteRequest = (app: Ref, afterPosition?: number, item?: Product) => ({
  action: "read", target: rowsTarget(app, item), ...(afterPosition && { afterPosition }),
});
const subject = (app: Edition, item = product as Product) => ({
  ...target(app, item), name: item.name, kind: item.kind, scope: item.app,
});
const cite = (app: Ref, subjectId: string, recordId: string, revision: number) => ({ app, subjectId, recordId, revision });
const release = { status: "unknown" };

function guidance(app: Edition, item = product as Product, scope = app as Ref) {
  const accepted = [{
    kind: "decision", text: rule[app], reason: "Decision reason for " + app,
    citation: cite(scope, item.id, "video-decision", 2), feedbackCitation: cite(scope, item.id, "video-feedback", 1),
  }];
  const scopes = item.app === "both" ? [app, "both"] : [app];
  return {
    subject: subject(app, item), release,
    scopes: scopes.map(edition => ({ app: edition, accepted: scope === edition ? accepted : [], omitted: 0 })),
  };
}
const overview = (app: Edition, item?: Product, scope?: Ref) => ({
  ...guidance(app, item, scope), status: "found", openWork: { status: "unknown", proposals: [], tasks: [] },
});
const preview = (app: Edition, advisory = false, item?: Product, scope?: Ref) => ({
  ...guidance(app, item, scope), status: advisory ? "advisory" : "found", match: advisory ? "advisory" : "explicit", reason: null,
  limits: briefingLimits, incomplete: true, openWork: { status: "unknown", reason: null, items: [] },
});
const at = "2026-12-20T08:00:00.000Z";
function feedback(position: number, app: Ref, original = false): OwnerMemoryPage["items"][number] {
  const recordId = original ? "video-feedback" : `other-feedback-${position}`;
  return { position, recordId, revision: 1, eventId: `event-${position}`, at, kind: "feedback", action: "record",
    status: "recorded", text: original ? `Original direct words for ${app}.\nKeep this wording.` : `Feedback ${position}`,
    reason: "Original reason", feedback: null, head: true, current: false, activeRevision: null };
}
function history(app: Ref, after = 0, item?: Product): OwnerMemoryPage {
  const original = feedback(21, app, true);
  const draft: OwnerMemoryPage["items"][number] = {
    position: 22, recordId: "video-decision", revision: 1, eventId: "draft", at, kind: "decision", action: "draft",
    status: "draft", text: "Proposed guidance", reason: "Draft reason", feedback: { recordId: original.recordId, revision: 1 },
    head: false, current: false, activeRevision: 2,
  };
  return after ? {
    target: rowsTarget(app, item), items: [original, draft, { ...draft, position: 23, revision: 2, eventId: "accept",
      action: "accept", status: "accepted", reason: "Accepted reason", head: true, current: true }],
    related: [], nextPosition: null,
  } : {
    target: rowsTarget(app, item), items: Array.from({ length: 20 }, (_, index) => feedback(index + 1, app)),
    related: [], nextPosition: 20,
  };
}

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
const filter = (page: Page) => page.getByRole("combobox", { name: "Edition", exact: true });
const search = (page: Page) => page.getByRole("searchbox", { name: "Name, alias or subject link" });
const draft = (page: Page) => page.getByRole("textbox", { name: "Question", exact: true });
const count = (page: Page) => page.evaluate(() => window.dearBuildFixture.calls.length);
const noControls = async (page: Page, authorized = false) => {
  assert.equal(await page.getByRole("link").count(), authorized ? 1 : 0);
  if (authorized) assert.equal(await page.getByRole("link", { name: "Platform", exact: true }).getAttribute("href"), "/platform");
  assert.equal(await page.getByRole("button", { name: /Send|Start|Queue|Approve|Saved comments|Design|^Review$|Create|File|Edit/i }).count(), 0);
  assert.equal(await page.locator("[aria-keyshortcuts]").count(), 0);
};

async function start(t: TestContext, width = 1440, hash = "", data: OwnerLookup = lookup) {
  const { page } = await open(t, { width, hash, search: "?review-fixture&mode=normal&approved=1" });
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await call(page, 0);
  await reply(page, 0, 200, data);
  await page.getByRole("heading", { name: "Product", exact: true }).waitFor();
  await button(page, "Product").press("Enter");
  return page;
}

async function select(page: Page, app: Edition, next = 1) {
  await filter(page).selectOption(app);
  await button(page, /^Import video/).press("Enter");
  await call(page, next, memory, overviewRequest(app));
  await reply(page, next, 200, overview(app));
  await page.getByText(rule[app], { exact: true }).waitFor();
}

for (const width of [390, 1440]) test(`lookup opens a renamed product and previews both editions by keyboard at ${width}px`, async t => {
  const page = await start(t, width);
  const productRow = button(page, /^Import video/);
  await productRow.waitFor();
  assert.ok((await productRow.boundingBox())!.y < 844);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  if (width === 390) await filter(page).press("ArrowDown");
  else await filter(page).selectOption("estio");
  assert.equal(await filter(page).inputValue(), "estio");
  assert.equal(await button(page, /^Import playlist/).count(), 0);
  await search(page).fill("Add source");
  await search(page).press("Enter");
  await call(page, 1, link, { alias: "Add source", app: "estio" });
  await reply(page, 1, 200, resolved);
  await call(page, 2, memory, overviewRequest("estio"));
  const heading = page.getByRole("heading", { name: product.name, exact: true });
  assert.ok(await heading.evaluate(el => el === document.activeElement));
  await reply(page, 2, 200, { ...overview("estio"), openWork: { status:"verified",
    tasks:[{ jobId:"job-notes", revision:2, title:"Keep original notes", state:"working", stage:"in-progress" }],
    proposals:[{ jobId:"job-sources", revision:1, title:"Compare sources", state:"proposed", stage:"proposal" }],
  } });
  const selected = page.getByRole("region", {name:"Product overview"});
  for (const name of ["Current", "Next", "Ideas"]) await selected.getByRole("heading", { name, exact:true }).waitFor();
  await selected.getByText("Keep original notes").waitFor();
  await selected.getByText("Compare sources").waitFor();
  assert.equal(await selected.getByText("job-sources").isVisible(), false);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  await page.getByText(rule.estio, { exact: true }).waitFor();
  const reason = page.locator("summary").filter({ hasText: "Reason and citations" });
  await reason.press("Enter");
  await page.getByText("Decision reason for estio", { exact: true }).waitFor();
  await page.getByText("Accepted revision · Estio · revision 2", { exact: false }).waitFor();
  const citeButton = button(page, /^Open Original feedback · Estio · revision 1/);
  await citeButton.press("Enter");
  await call(page, 3, memory, noteRequest("estio"));
  await reply(page, 3, 200, history("estio"));
  await call(page, 4, memory, noteRequest("estio", 20));
  await reply(page, 4, 200, history("estio", 20));
  await page.getByText("Original direct words for estio.", { exact: false }).waitFor();
  const historyHeading = page.getByRole("heading", { name: "Estio decisions and feedback" });
  assert.ok(await historyHeading.evaluate(el => el === document.activeElement));
  await button(page, "Close history").press("Enter");
  assert.ok(await citeButton.evaluate(el => el === document.activeElement));

  await draft(page).fill(question);
  await draft(page).press("Control+Enter");
  await draft(page).press("Meta+Enter");
  assert.equal(await count(page), 5);
  // A modified Enter can add a native newline. The preview preserves what the owner entered.
  await draft(page).fill(question);
  await page.keyboard.press("Tab");
  assert.ok(await button(page, "Preview guidance").evaluate(el => el === document.activeElement));
  await page.keyboard.press("Enter");
  await call(page, 5, memory, previewRequest("estio"));
  await reply(page, 5, 200, preview("estio"));
  await page.getByText("Guidance preview · Estio", { exact: true }).waitFor();
  assert.equal(await draft(page).inputValue(), question);

  if (width === 390) await filter(page).press("ArrowDown");
  else await filter(page).selectOption("substo");
  assert.equal(await filter(page).inputValue(), "substo");
  await call(page, 6, memory, overviewRequest("substo"));
  assert.equal(await page.getByText(rule.estio, { exact: true }).count(), 0);
  await button(page, /^Import playlist/).waitFor();
  await reply(page, 6, 200, overview("substo"));
  await selected.getByText("Open work is unknown.").waitFor();
  assert.equal(await selected.getByText("Keep original notes").count(), 0);
  assert.equal(await selected.getByText("Compare sources").count(), 0);
  await page.getByText(rule.substo, { exact: true }).waitFor();
  await button(page, "Preview guidance").press("Enter");
  await call(page, 7, memory, previewRequest("substo"));
  await reply(page, 7, 200, preview("substo"));
  await page.getByText("Guidance preview · Substo", { exact: true }).waitFor();
  assert.equal(await draft(page).inputValue(), question);
  await noControls(page, true);
  await page.clock.fastForward(61_000);
  assert.equal(await count(page), 8);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  assert.deepEqual(await page.evaluate(() => window.dearBuildFixture.calls.map(({ url, method, mode, cache, redirect, headers }) =>
    ({ url, method, mode, cache, redirect, headers }))), [
    { url: "/api/build", method: "GET", mode: "same-origin", cache: "no-store", redirect: "error", headers: {} },
    // Only overview and preview request the optional Library observation.
    ...[link, memory, memory, memory, memory, memory, memory].map((url, index) => ({
      url, method: "POST", mode: "same-origin", cache: "no-store", redirect: "error",
      headers: { "content-type": "application/json", ...([1, 4, 5, 6].includes(index) ? { "x-dearbuild-library-read": "v1" } : {}) },
    })),
  ]);
});

for (const width of [390, 1440]) {
  test(`a current name stays a list choice when the alias needs review at ${width}px`, async t => {
    const page = await start(t, width, "", { ...lookup, products: [substo, product] });
    await filter(page).selectOption("substo");
    await draft(page).fill(question);
    await search(page).fill("  VIDEO  ");
    await page.getByText("1 current name match.", { exact: true }).waitFor();
    const list = page.getByRole("region", { name: "Confirmed products" });
    const row = list.getByRole("button", { name: /^Import video .*ID library-import$/ });
    assert.equal(await list.getByRole("button").first().textContent(), await row.textContent());
    assert.equal(await count(page), 1);

    await search(page).fill("Import video");
    await search(page).press("Enter");
    await call(page, 1, link, { alias: "Import video", app: "substo" });
    await reply(page, 1, 200, { kind: "review" });
    await page.getByText(/This link needs review/).waitFor();
    assert.equal(await row.getAttribute("aria-expanded"), "false");
    assert.equal(await count(page), 2);
    assert.ok(await search(page).evaluate(el => el === document.activeElement));
    assert.ok((await row.boundingBox())!.y < 844);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);

    await row.press("Enter");
    await call(page, 2, memory, overviewRequest("substo"));
    await reply(page, 2, 200, overview("substo"));
    await page.getByText(rule.substo, { exact: true }).waitFor();
    const heading = page.getByRole("heading", { name: product.name, exact: true });
    assert.ok(await heading.evaluate(el => el === document.activeElement));
    assert.equal(await draft(page).inputValue(), question);
    assert.ok(await page.getByText(/This link needs review/).isVisible());
    await button(page, "Close product").press("Enter");
    assert.ok(await row.evaluate(el => el === document.activeElement));

    await search(page).fill("video");
    await search(page).press("Enter");
    await call(page, 3, link, { alias: "video", app: "substo" });
    await reply(page, 3, 200, { kind: "unknown" });
    await page.getByText("No approved alias matches this entry.", { exact: true }).waitFor();
    assert.equal(await row.getAttribute("aria-expanded"), "false");
  });

  test(`duplicate current names show distinct IDs and follow the edition filter at ${width}px`, async t => {
    const duplicate = { ...product, id: "source-import" } as const;
    const otherEdition = { ...product, id: "estio-import", app: "estio" } as const;
    const page = await start(t, width, "", { ...lookup, products: [product, duplicate, otherEdition] });
    await search(page).fill(" IMPORT   VIDEO ");
    await page.getByText("3 current name matches.", { exact: true }).waitFor();
    const first = button(page, /^Import video .*ID library-import$/);
    const second = button(page, /^Import video .*ID source-import$/);
    const third = button(page, /^Import video .*ID estio-import$/);
    await first.waitFor();
    await second.waitFor();
    await third.waitFor();
    await search(page).press("Enter");
    await call(page, 1, link, { alias: "IMPORT   VIDEO" });
    await reply(page, 1, 200, { kind: "choose-app" });
    await button(page, "Find in Substo").press("Enter");
    await call(page, 2, link, { alias: "IMPORT   VIDEO", app: "substo" });
    await reply(page, 2, 200, { kind: "review" });
    await page.getByText(/This link needs review/).waitFor();
    await page.getByText("2 current name matches.", { exact: true }).waitFor();
    assert.ok(await search(page).evaluate(el => el === document.activeElement));
    assert.equal(await third.count(), 0);
    assert.equal(await first.getAttribute("aria-expanded"), "false");
    assert.equal(await second.getAttribute("aria-expanded"), "false");
    assert.equal(await count(page), 3);

    await second.press("Enter");
    await call(page, 3, memory, overviewRequest("substo", duplicate));
    await reply(page, 3, 200, overview("substo", duplicate));
    await page.getByText(rule.substo, { exact: true }).waitFor();
    await filter(page).focus();
    await filter(page).selectOption("estio");
    await page.getByText("3 current name matches.", { exact: true }).waitFor();
    await third.waitFor();
    assert.equal(await second.getAttribute("aria-expanded"), "true");
    await call(page, 4, memory, overviewRequest("estio", duplicate));
    await reply(page, 4, 200, overview("estio", duplicate));
    await page.getByText(rule.estio, { exact: true }).waitFor();
    assert.ok(await filter(page).evaluate(el => el === document.activeElement));
  });

  test(`clearing a pending search keeps the open product separate and preserves approved aliases at ${width}px`, async t => {
    const page = await start(t, width);
    await filter(page).selectOption("substo");
    await button(page, /^Import playlist/).press("Enter");
    await call(page, 1, memory, overviewRequest("substo", substo));
    await reply(page, 1, 200, overview("substo", substo));
    await draft(page).fill(question);

    await search(page).fill("Import video");
    await search(page).press("Enter");
    await call(page, 2, link, { alias: "Import video", app: "substo" });
    const openProduct = page.getByRole("region", { name: "Import playlist", exact: true });
    await openProduct.getByText("Open product", { exact: true }).waitFor();
    const row = button(page, /^Import video .*ID library-import$/);
    assert.equal(await row.getAttribute("aria-expanded"), "false");

    await search(page).fill("   ");
    await search(page).press("Enter");
    await page.getByRole("alert").getByText(/Enter a product name/).waitFor();
    await reply(page, 2, 200, resolved);
    assert.equal(await page.getByText("1 current name match.").count(), 0);
    assert.equal(await row.count(), 0);
    assert.ok(await openProduct.getByText("Open product", { exact: true }).isVisible());
    assert.equal(await count(page), 3);
    assert.ok(await search(page).evaluate(el => el === document.activeElement));

    await search(page).fill("Add source");
    await button(page, "Find product").click();
    await call(page, 3, link, { alias: "Add source", app: "substo" });
    await reply(page, 3, 200, resolved);
    await call(page, 4, memory, overviewRequest("substo"));
    await reply(page, 4, 200, overview("substo"));
    assert.equal(await openProduct.count(), 0);
    assert.equal(await draft(page).inputValue(), question);
    await page.clock.fastForward(61_000);
    assert.equal(await count(page), 5);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  });
}

for (const width of [390, 1440]) test(`advisory citations stay unselected until the owner selects the exact suggestion at ${width}px`, async t => {
  const suggested = { ...product, id: "suggested-import", revision: 5 };
  const page = await start(t, width, "", { ...lookup, products: [product, suggested] });
  const app = width === 390 ? "estio" : "substo";
  const scope = width === 390 ? app : "both";
  const scopeLabel = width === 390 ? "Estio" : "Shared";
  const confirmed = page.getByRole("region", { name: "Confirmed products" });
  const suggestion = page.getByText("Suggested subject · Import video", { exact: true });
  const selectSuggestion = button(page, "Select suggested product");
  await filter(page).selectOption(app);
  await search(page).fill(product.name);
  await draft(page).fill(question);
  await button(page, "Preview guidance").press("Enter");
  await call(page, 1, memory, previewRequest(app, false));
  await reply(page, 1, 200, preview(app, true, suggested, scope));
  await suggestion.waitFor();
  await page.locator("summary").filter({ hasText: "Reason and citations" }).press("Enter");
  for (const [label, revision, record, text] of [
    ["Accepted revision", 2, "video-decision", "Decision · accepted · revision 2"],
    ["Original feedback", 1, "video-feedback", "Original feedback · recorded · revision 1"],
  ] as const) {
    const opener = button(page, `Open ${label} · ${scopeLabel} · revision ${revision} · Subject ${suggested.id} · Record ${record}`);
    const index = await count(page);
    await opener.press("Enter");
    assert.equal(await confirmed.locator('[aria-expanded="true"]').count(), 0, "Opening evidence must leave all products unselected");
    assert.equal(await page.getByRole("region", { name: "Product overview" }).count(), 0);
    assert.ok(await suggestion.isVisible());
    await call(page, index, memory, noteRequest(scope, undefined, suggested));
    await reply(page, index, 200, history(scope, 0, suggested));
    await call(page, index + 1, memory, noteRequest(scope, 20, suggested));
    await reply(page, index + 1, 200, history(scope, 20, suggested));
    const entries = page.getByRole("region", { name: `${scopeLabel} decisions and feedback` });
    await entries.getByText(text, { exact: true }).waitFor();
    await entries.getByText(`Record ${record}`, { exact: true }).waitFor();
    assert.ok(await entries.getByRole("heading").first().evaluate(el => el === document.activeElement));
    await button(page, "Close history").press("Enter");
    assert.equal(await entries.count(), 0);
    assert.ok(await opener.evaluate(el => el === document.activeElement));
    assert.equal(await count(page), index + 2);
  }
  assert.equal(await draft(page).inputValue(), question);
  assert.equal(await filter(page).inputValue(), app);
  await button(page, "Preview guidance").press("Enter");
  await call(page, 6, memory, previewRequest(app, false));
  await reply(page, 6, 200, preview(app, true, suggested, scope));
  await selectSuggestion.press("Enter");
  await call(page, 7, memory, overviewRequest(app, suggested));
  await reply(page, 7, 200, overview(app, suggested));
  assert.equal(await button(page, /^Import video .*ID library-import$/).getAttribute("aria-expanded"), "false");
  assert.equal(await button(page, /^Import video .*ID suggested-import$/).getAttribute("aria-expanded"), "true");
  assert.ok(await page.getByRole("heading", { name: suggested.name, exact: true }).evaluate(el => el === document.activeElement));
  assert.equal(await suggestion.count(), 0);
  assert.equal(await draft(page).inputValue(), question);
  assert.equal(await filter(page).inputValue(), app);
  await page.clock.fastForward(61_000);
  assert.equal(await count(page), 8);
  await button(page, "Preview guidance").press("Enter");
  await call(page, 8, memory, previewRequest(app, suggested));
  await reply(page, 8, 200, preview(app, false, suggested));
  await page.getByText("Reviewed subject · Import video", { exact: true }).waitFor();
  await noControls(page, true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
});

async function openAdvisoryFeedback(page: Page) {
  await filter(page).selectOption("estio");
  await draft(page).fill(question);
  await button(page, "Preview guidance").press("Enter");
  await call(page, 1, memory, previewRequest("estio", false));
  await reply(page, 1, 200, preview("estio", true));
  await page.locator("summary").filter({ hasText: "Reason and citations" }).press("Enter");
  await button(page, /^Open Original feedback · Estio · revision 1/).press("Enter");
  await call(page, 2, memory, noteRequest("estio"));
}

for (const change of ["question", "edition"] as const) test(`an advisory citation clears when the ${change} changes`, async t => {
  const page = await start(t);
  await openAdvisoryFeedback(page);
  await button(page, "Close history").waitFor();
  const text = change === "question" ? question + "?" : question;
  const app = change === "edition" ? "substo" : "estio";
  if (change === "question") await draft(page).fill(text);
  else await filter(page).selectOption(app);
  assert.equal(await button(page, "Close history").count(), 0);
  assert.equal(await button(page, "Select suggested product").count(), 0);
  assert.equal(await page.getByText("Suggested subject · Import video").count(), 0);
  await reply(page, 2, 200, history("estio"));
  await button(page, "Preview guidance").press("Enter");
  await call(page, 3, memory, previewRequest(app, false, text));
  await reply(page, 3, 200, preview(app, true));
  await page.getByText(`Guidance preview · ${app === "estio" ? "Estio" : "Substo"}`).waitFor();
  assert.equal(await button(page, "Close history").count(), 0);
  assert.equal(await count(page), 4);
});

test("an advisory citation conflict clears the suggestion and rejects obsolete Product references after refresh", async t => {
  const page = await start(t);
  await openAdvisoryFeedback(page);
  await reply(page, 2, 409, { error: "Product memory conflict" });
  await call(page, 3);
  assert.equal(await button(page, "Close history").count(), 0);
  assert.equal(await page.getByText("Suggested subject · Import video").count(), 0);
  const current = { ...product, revision: 3 };
  await reply(page, 3, 200, { ...lookup, products: [current] });
  await page.getByText(/Product refreshed/).waitFor();
  assert.equal(await button(page, "Select suggested product").count(), 0);
  assert.equal(await draft(page).inputValue(), question);
  assert.equal(await filter(page).inputValue(), "estio");
  for (const [index, item] of [product, { ...current, id: "absent-import" }, { ...current, app: "estio" as const }].entries()) {
    await button(page, "Preview guidance").press("Enter");
    await call(page, index + 4, memory, previewRequest("estio", false));
    await reply(page, index + 4, 200, preview("estio", true, item));
    await page.getByRole("alert").getByText(/Couldn’t load the guidance preview/).waitFor();
    assert.equal(await button(page, "Select suggested product").count(), 0);
    assert.equal(await button(page, /^Open Original feedback/).count(), 0);
  }
  assert.equal(await count(page), 7);
});

test("a late advisory citation denial clears a replacement suggestion", async t => {
  const page = await start(t);
  await openAdvisoryFeedback(page);
  await draft(page).fill(question + "?");
  await button(page, "Preview guidance").press("Enter");
  await call(page, 3, memory, previewRequest("estio", false, question + "?"));
  await reply(page, 3, 200, preview("estio", true));
  await button(page, "Select suggested product").waitFor();
  await reply(page, 2, 403, { error: "Forbidden" });
  await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
  await page.waitForFunction(() => document.activeElement?.textContent === "Reload DearBuild");
  assert.equal(await draft(page).count(), 0);
  assert.equal(await button(page, "Close history").count(), 0);
  assert.equal(await button(page, "Select suggested product").count(), 0);
  assert.doesNotMatch(await page.locator("body").innerText(), /Import video|Direct words|Forbidden/);
  assert.equal(await count(page), 4);
});

test("a typed subject bookmark resolves; bad links stay local and ambiguous aliases ask for edition", async t => {
  const page = await start(t, 390, "#!subject/library-import");
  await call(page, 1, link, { hash: "#!subject/library-import" });
  await reply(page, 1, 200, resolved);
  await page.getByText("Choose an edition for this shared product.").waitFor();
  for (const invalid of ["#library-import", "#!job/library-import", "https://other.invalid/dearbuild#!subject/library-import"]) {
    await search(page).fill(invalid);
    await search(page).press("Enter");
    await page.getByRole("alert").getByText(/Enter a product name/).waitFor();
  }
  assert.equal(await count(page), 2);
  await search(page).fill("Add source");
  await search(page).press("Enter");
  await call(page, 2, link, { alias: "Add source" });
  await reply(page, 2, 200, { kind: "choose-app" });
  await button(page, "Find in Estio").press("Enter");
  await call(page, 3, link, { alias: "Add source", app: "estio" });
  await reply(page, 3, 200, { kind: "review" });
  await page.getByText(/This link needs review/).waitFor();
  await search(page).fill(`${origin}/dearbuild#!subject/missing`);
  await search(page).press("Enter");
  await call(page, 5, link, { hash: "#!subject/missing", app: "estio" });
  await reply(page, 5, 200, { kind: "unknown" });
  await page.getByText("No confirmed product matches this entry.").waitFor();
  await call(page, 4, memory, overviewRequest("estio"));
  await reply(page, 4, 200, overview("estio"));
});

test("shared citations use shared history and direct history pages never read the other edition", async t => {
  const page = await start(t);
  await filter(page).selectOption("substo");
  await button(page, /^Import video/).press("Enter");
  await call(page, 1, memory, overviewRequest("substo"));
  await reply(page, 1, 200, overview("substo", product, "both"));
  await page.locator("summary").filter({ hasText: "Reason and citations" }).press("Enter");
  await button(page, /^Open Accepted revision · Shared · revision 2/).press("Enter");
  await call(page, 2, memory, noteRequest("both"));
  await reply(page, 2, 200, history("both"));
  await call(page, 3, memory, noteRequest("both", 20));
  await reply(page, 3, 200, history("both", 20));
  await page.getByText("Decision · accepted · revision 2", { exact: true }).waitFor();
  assert.equal(await page.getByText("Decision · draft · revision 1", { exact: true }).count(), 0);
  await button(page, "Close history").press("Enter");
  await button(page, "Decisions and feedback").press("Enter");
  await call(page, 4, memory, noteRequest("substo"));
  await reply(page, 4, 200, history("substo"));
  await button(page, "Next history page").press("Enter");
  await call(page, 5, memory, noteRequest("substo", 20));
  await reply(page, 5, 200, history("substo", 20));
  await page.getByText("Original direct words for substo.", { exact: false }).waitFor();
  await page.getByText("Decision · draft · revision 1", { exact: true }).waitFor();
  await button(page, "Previous history page").press("Enter");
  await call(page, 6, memory, noteRequest("substo"));
  await reply(page, 6, 200, history("substo"));
  await page.getByText("History entries 1–20").waitFor();
  assert.equal(await page.getByText(/Original direct words for substo/).count(), 0);
});

test("draft edits, edition and selection changes discard obsolete results and deny cross-edition evidence", async t => {
  const page = await start(t);
  await filter(page).selectOption("estio");
  await draft(page).fill(question);
  await button(page, "Preview guidance").press("Enter");
  await call(page, 1, memory, previewRequest("estio", false));
  await draft(page).fill(question + "?");
  await reply(page, 1, 200, preview("estio", true));
  assert.equal(await page.getByText(rule.estio, { exact: true }).count(), 0);
  await button(page, "Preview guidance").press("Enter");
  await call(page, 2, memory, previewRequest("estio", false, question + "?"));
  await reply(page, 2, 200, preview("substo", true));
  await page.getByRole("alert").getByText(/Couldn’t load the guidance preview/).waitFor();
  await button(page, "Preview guidance").press("Enter");
  await call(page, 3, memory, previewRequest("estio", false, question + "?"));
  await filter(page).selectOption("substo");
  await reply(page, 3, 200, preview("estio", true));
  await button(page, /^Import playlist/).press("Enter");
  await call(page, 4, memory, overviewRequest("substo", substo));
  await reply(page, 4, 200, overview("estio"));
  await page.getByRole("alert").getByText(/Couldn’t load the product overview/).waitFor();
  assert.equal(await draft(page).inputValue(), question + "?");
  assert.equal(await page.getByText(rule.estio, { exact: true }).count(), 0);
  assert.equal(await page.getByText(rule.substo, { exact: true }).count(), 0);
});

test("a single-edition product can open its citation from the unfiltered list", async t => {
  const { page } = await open(t);
  const item = { ...product, app: "substo" } as const;
  await call(page, 0);
  await reply(page, 0, 200, { ...lookup, products: [item] });
  await button(page, /^Import video/).press("Enter");
  await call(page, 1, memory, overviewRequest("substo", item));
  await reply(page, 1, 200, overview("substo", item));
  await page.locator("summary").filter({ hasText: "Reason and citations" }).press("Enter");
  await button(page, /^Open Original feedback · Substo · revision 1/).press("Enter");
  await call(page, 2, memory, noteRequest("substo"));
  await reply(page, 2, 200, history("substo"));
  await call(page, 3, memory, noteRequest("substo", 20));
  await reply(page, 3, 200, history("substo", 20));
  await page.getByText("Original direct words for substo.", { exact: false }).waitFor();
});

for (const status of [401, 403]) test(`an obsolete ${status} removes the lookup and cancels pending requests`, async t => {
  const page = await start(t);
  await select(page, "estio");
  await draft(page).fill(question);
  await button(page, "Preview guidance").press("Enter");
  await call(page, 2, memory, previewRequest("estio"));
  await draft(page).fill(question + "?");
  await button(page, "Decisions and feedback").press("Enter");
  await call(page, 3, memory, noteRequest("estio"));
  await reply(page, 2, status, "Private denial", true);
  await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
  await page.waitForFunction(() => document.activeElement?.textContent === "Reload DearBuild");
  assert.ok(await page.evaluate(() => window.dearBuildFixture.calls[3].signal.aborted));
  await reply(page, 3, 200, history("estio"));
  await page.clock.fastForward(61_000);
  assert.equal(await count(page), 4);
  assert.equal(await draft(page).count(), 0);
  assert.doesNotMatch(await page.locator("body").innerText(), /Import video|Direct words|Private denial|Feedback \d/);
  await noControls(page);
});

test("409 discards the old revision, reloads only Product and preserves the draft", async t => {
  const page = await start(t);
  await select(page, "estio");
  await draft(page).fill(question);
  await button(page, "Preview guidance").press("Enter");
  await call(page, 2, memory, previewRequest("estio"));
  await reply(page, 2, 409, { error: "Product memory conflict" });
  await call(page, 3);
  assert.equal(await page.getByText(rule.estio, { exact: true }).count(), 0);
  const current = { ...product, revision: 3, name: "Import Library video" };
  await reply(page, 3, 200, { ...lookup, products: [current] });
  await button(page, /^Import Library video/).press("Enter");
  await call(page, 4, memory, overviewRequest("estio", current));
  assert.equal(await draft(page).inputValue(), question);
  await reply(page, 4, 200, overview("estio", current));
  await noControls(page, true);
});

test("a normal response to a lookup refresh closes the whole view", async t => {
  const page = await start(t);
  await select(page, "estio");
  await button(page, "Decisions and feedback").press("Enter");
  await call(page, 2, memory, noteRequest("estio"));
  await reply(page, 2, 409, { error: "Product memory conflict" });
  await call(page, 3);
  await reply(page, 3, 200, normal);
  await page.getByRole("alert").getByText("DearBuild response changed").waitFor();
  await page.clock.fastForward(61_000);
  assert.equal(await count(page), 4);
  await noControls(page);
});

test("a changed mode on a normal poll removes the workspace and cancels the normal controls", async t => {
  const { page } = await open(t);
  await call(page, 0);
  await reply(page, 0, 200, normal);
  await button(page, "Settings").waitFor();
  await page.clock.runFor(30_000);
  await call(page, 1);
  await call(page, 2);
  await reply(page, 2, 200, lookup);
  await page.getByRole("alert").getByText("DearBuild response changed").waitFor();
  await reply(page, 1, 403, { error: "Late denial" });
  await page.clock.fastForward(61_000);
  assert.equal(await count(page), 3);
  assert.equal(await button(page, /^Import video/).count(), 0);
  await noControls(page);
});

for (const value of [
  { ...normal, ...lookup }, { ...normal, mode: "new-mode" }, { ...lookup, products: [{ ...product, revision: 0 }] },
]) test(`rejects an invalid initial workspace response ${JSON.stringify(value).slice(0, 55)}`, async t => {
  const { page } = await open(t);
  await call(page, 0);
  await reply(page, 0, 200, value);
  await page.getByRole("alert").getByText("DearBuild response changed").waitFor();
  await page.clock.fastForward(61_000);
  assert.equal(await count(page), 1);
  await noControls(page);
});

test("an empty Product list has no creation actions, including with a forged URL selection", async t => {
  const page = await start(t, 390, "#raw-link", { ...lookup, products: [] });
  await page.getByText("No confirmed products yet.").waitFor();
  assert.equal(await button(page, "Find product").count(), 0);
  assert.equal(await draft(page).count(), 0);
  await noControls(page, true);
  await page.clock.fastForward(61_000);
  assert.equal(await count(page), 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
});

test("real Chrome sends the exact Origin for memory and link POSTs and rejects a redirect", async t => {
  const requests: string[] = [];
  const { page } = await open(t, { network: async route => {
    const request = route.request();
    requests.push(request.method() + " " + request.url());
    if (request.url() === origin + "/api/build") return route.fulfill({ json: lookup });
    assert.equal(await request.headerValue("origin"), origin);
    if (request.url() === origin + memory) {
      assert.deepEqual(request.postDataJSON(), previewRequest("estio", false));
      return route.fulfill({ json: preview("estio", true) });
    }
    if (request.url() === origin + link) {
      assert.deepEqual(request.postDataJSON(), { alias: "Add source", app: "estio" });
      return route.fulfill({ status: 307, headers: { location: origin + "/api/build/unavailable" } });
    }
    return route.abort();
  } });
  await button(page, "Product").press("Enter");
  await filter(page).selectOption("estio");
  await draft(page).fill(question);
  await button(page, "Preview guidance").press("Enter");
  await page.getByText("Suggested subject · Import video").waitFor();
  await page.getByText(rule.estio, { exact: true }).waitFor();
  await search(page).fill("Add source");
  await search(page).press("Enter");
  await page.getByRole("alert").getByText(/Couldn’t find a confirmed product/).waitFor();
  await page.clock.fastForward(61_000);
  assert.deepEqual(requests, [`GET ${origin}/api/build`, `POST ${origin}${memory}`, `POST ${origin}${link}`]);
});
