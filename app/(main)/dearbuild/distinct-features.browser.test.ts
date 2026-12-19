import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Page } from "playwright";
import { pageFeatureReviewRequest, type PageFeatureReview } from "@/lib/build/product-identity-api";
import { productHash } from "@/lib/build/product-links";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import { call, denied, open, pollingStopped, reply } from "./offline-browser";

const endpoint = "/api/build/product-identity";
const library: WorkspaceNode = {
  id: "file-1dc3c1c3a8fde3ad8e7516e7", revision: 3,
  spec: { name: "Library", kind: "page", section: "Studio", purpose: "Browse saved sources.", app: "both",
    product: "studio", route: "/studio/library" },
};
const importVideo = {
  id: "library-import", revision: 2, edgeId: "library-import-edge", name: "Import video",
  purpose: "Open the Add source dialog and save a video.", primaryArea: "Studio", app: "estio",
} as const;
const manageNotes = {
  id: "library-notes", revision: 4, edgeId: "library-notes-edge", name: "Manage notes",
  purpose: "Edit notes on a saved source.", primaryArea: "Studio", app: "substo",
} as const;
const search = { name: "Search saved sources", purpose: "Find saved sources by title.", primaryArea: "Studio" } as const;
type Feature = PageFeatureReview["features"][number];
const snapshot = (features: Feature[] = [importVideo, manageNotes], currentPage = library) => ({
  jobs: [], control: null, nodes: [currentPage, ...features.map(({ id, revision, edgeId, ...spec }) => ({
    id, revision, spec: { ...spec, kind: "feature", product: "studio" },
  }))],
  edges: features.map(f => ({ id: f.edgeId, kind: "contains", fromId: currentPage.id, toId: f.id })),
});
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const textbox = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });
const opener = (page: Page) => button(page, "Describe missing feature");
const confirm = (page: Page) => page.getByRole("checkbox", { name: /different purpose from every feature/ });
const create = (page: Page) => button(page, "Create feature");
const count = (page: Page) => page.evaluate(() => window.dearBuildFixture.calls.length);
const originalBody = (page: Page, i: number) => page.evaluate(i => window.dearBuildFixture.calls[i].body, i);
const same = { ...search, name: "Add source", purpose: importVideo.purpose };

async function start(t: TestContext, width = 1440) {
  const { page } = await open(t, { width });
  await call(page, 0);
  await reply(page, 0, 200, snapshot());
  const app = page.getByRole("region", { name: "The app" });
  await app.getByRole("button", { name: /^Studio/ }).press("Enter");
  await app.getByRole("button", { name: /^Library/ }).press("Enter");
  await opener(page).press("Enter");
  return page;
}

async function describe(page: Page) {
  await button(page, "Describe a different purpose").press("Enter");
  assert.ok(await textbox(page, "Name").evaluate(el => el === document.activeElement));
}

async function compare(page: Page, requestIndex: number, app = "estio", proposal: typeof search | typeof same = search) {
  await textbox(page, "Name").fill("  " + proposal.name + "  ");
  await textbox(page, "Purpose").fill("  " + proposal.purpose + "  ");
  await page.getByLabel("Primary area").selectOption("Studio");
  await page.getByRole("combobox", { name: "Edition", exact: true }).selectOption(app);
  await button(page, "Review details").press("Enter");
  await page.waitForFunction(i => window.dearBuildFixture.calls.length > i, requestIndex);
  const { action, id, ...fields } = pageFeatureReviewRequest.parse(
    await page.evaluate(i => window.dearBuildFixture.calls[i].input, requestIndex));
  assert.deepEqual(fields, { pageId: library.id, pageRevision: library.revision, app, ...proposal });
  await call(page, requestIndex, endpoint, { action, id, ...fields });
  return { proposal: { id, ...fields }, features: app === "both" ? [importVideo, manageNotes] : [importVideo],
    fingerprint: "a".repeat(64) } satisfies PageFeatureReview;
}

const write = (review: PageFeatureReview) => ({
  action: "create-feature-from-page", ...review.proposal, distinctPurpose: { confirmation: "different-purpose", review },
});
const saved = (review: PageFeatureReview) => ({
  ...search, app: review.proposal.app, id: review.proposal.id, revision: 1, edgeId: "contains-" + review.proposal.id,
});
async function refresh(page: Page, index: number, data = snapshot()) {
  await call(page, index);
  await reply(page, index, 200, data);
}

test("same action can be cancelled or opened by permanent ID without a write", async t => {
  const page = await start(t);
  const editor = page.locator("[data-identity-editor]").filter({ has: opener(page) });
  assert.match(await editor.innerText(), /Existing features[\s\S]+Import video[\s\S]+Describe a different purpose/);
  assert.equal(await textbox(page, "Name").count(), 0);
  assert.equal(await count(page), 1);
  await describe(page);
  const first = await compare(page, 1, "estio", same);
  await reply(page, 1, 200, first);
  await confirm(page).waitFor();
  assert.ok(await create(page).isDisabled());
  await page.keyboard.press("Escape");
  assert.ok(await opener(page).evaluate(el => el === document.activeElement));
  assert.equal(await count(page), 2);

  await opener(page).press("Enter");
  await describe(page);
  const second = await compare(page, 2, "estio", same);
  await reply(page, 2, 200, second);
  await button(page, "Open Import video").press("Enter");
  const hash = productHash({ kind: "subject", id: importVideo.id });
  await call(page, 3, "/api/build/product-link", { hash });
  await reply(page, 3, 200, { kind: "subject", id: importVideo.id, primaryArea: "Studio" });
  await page.locator(`[id="item-${importVideo.id}"]`).getByRole("button", { name: "Product overview" }).waitFor();
  await page.waitForFunction(() => document.activeElement?.hasAttribute("data-product-destination"));
  assert.equal(new URL(page.url()).hash, hash);
  assert.equal(await confirm(page).count(), 0);
  assert.equal(await count(page), 4);
});

test("phone review covers both editions in server order and requires an explicit confirmation", async t => {
  const page = await start(t, 390);
  await page.getByRole("combobox", { name: "App", exact: true }).selectOption("estio");
  await opener(page).press("Enter");
  await describe(page);
  const review = await compare(page, 1, "both");
  await reply(page, 1, 200, review);
  const existing = page.getByRole("region", { name: "Existing features", exact: true });
  const proposed = page.getByRole("region", { name: "Proposed feature", exact: true });
  assert.match(await existing.innerText(), /Import video[\s\S]+Estio[\s\S]+Manage notes[\s\S]+Substo/);
  assert.match(await proposed.innerText(), /Search saved sources[\s\S]+Find saved sources by title/);
  assert.doesNotMatch(await existing.innerText(), /library-import|library-notes/);
  assert.equal(await page.getByText(review.fingerprint, { exact: true }).count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  assert.equal(await confirm(page).isChecked(), false);
  assert.ok(await create(page).isDisabled());
  assert.equal(await count(page), 2);

  await confirm(page).press("Space");
  assert.ok(await confirm(page).isChecked());
  await page.keyboard.press("Tab");
  assert.ok(await create(page).evaluate(el => el === document.activeElement));
  await page.keyboard.press("Enter");
  await call(page, 2, endpoint, write(review));
  await reply(page, 2, 200, { id: review.proposal.id, revision: 1 });
  await refresh(page, 3, snapshot([importVideo, manageNotes, saved(review)]));
  const row = page.locator(`[id="item-${review.proposal.id}"]`);
  await row.getByText(/Confirmed Search saved sources/).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.id), "identity-confirmed");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  assert.equal(await count(page), 4);
});

test("editing removes approval and an older reply cannot approve the new purpose", async t => {
  const page = await start(t);
  await describe(page);
  const first = await compare(page, 1);
  await reply(page, 1, 200, first);
  await confirm(page).check();
  await button(page, "Edit details").press("Enter");
  const next = await compare(page, 2, "both");
  await button(page, "Edit details").press("Enter");
  const last = await compare(page, 3);
  assert.notEqual(last.proposal.id, first.proposal.id);
  assert.notEqual(last.proposal.id, next.proposal.id);
  await reply(page, 2, 200, next);
  assert.equal(await confirm(page).count(), 0);
  await reply(page, 3, 200, last);
  await confirm(page).waitFor();
  assert.equal(await confirm(page).isChecked(), false);
  assert.ok(await create(page).isDisabled());
  assert.equal(await count(page), 4);
});

test("mismatched and incomplete comparisons cannot be confirmed", async t => {
  const page = await start(t);
  await describe(page);
  const review = await compare(page, 1, "both");
  await reply(page, 1, 200, { ...review, proposal: { ...review.proposal, purpose: "Changed after review" } });
  const retry = button(page, "Retry comparison");
  await retry.press("Enter");
  await call(page, 2, endpoint, { action: "review-page-features", ...review.proposal });
  await reply(page, 2, 200, { ...review, features: [importVideo, { ...manageNotes, purpose: "" }] });
  await retry.press("Enter");
  await call(page, 3, endpoint, { action: "review-page-features", ...review.proposal });
  await reply(page, 3, 200, { ...review, features: [importVideo] });
  await refresh(page, 4);
  await page.getByRole("alert").filter({ hasText: /Product changed or the page links need review/ }).waitFor();
  assert.equal(await confirm(page).count(), 0);
  assert.equal(await create(page).count(), 0);
  assert.equal(await count(page), 5);
});

test("polling invalidates an approved comparison after an edge changes at the same revision", async t => {
  const page = await start(t);
  await describe(page);
  const review = await compare(page, 1);
  await reply(page, 1, 200, review);
  await confirm(page).check();
  await page.clock.fastForward(15000);
  await refresh(page, 2, snapshot([{ ...importVideo, edgeId: "replacement-edge" }, manageNotes]));
  await page.getByRole("alert").filter({ hasText: /Product changed or the page links need review/ }).waitFor();
  assert.equal(await confirm(page).count(), 0);
  assert.equal(await create(page).count(), 0);
  assert.equal(await count(page), 3);
});

test("a page revision change closes a pending comparison and discards its reply", async t => {
  const page = await start(t);
  await describe(page);
  const review = await compare(page, 1);
  await page.clock.fastForward(15000);
  const currentPage = { ...library, revision: library.revision + 1 };
  await refresh(page, 2, snapshot(undefined, currentPage));
  await page.getByText(/The record changed/).waitFor();
  await reply(page, 1, 200, review);
  assert.ok(await opener(page).evaluate(el => el === document.activeElement));
  assert.equal(await confirm(page).count(), 0);
  assert.equal(await create(page).count(), 0);
  assert.equal(await count(page), 3);
});

test("a comparison conflict refreshes Product without issuing a new comparison", async t => {
  const page = await start(t);
  await describe(page);
  await compare(page, 1);
  await reply(page, 1, 409, { error: "Product identity conflict" });
  await refresh(page, 2);
  await page.getByRole("alert").filter({ hasText: /Product changed or the page links need review/ }).waitFor();
  assert.equal(await confirm(page).count(), 0);
  assert.equal(await create(page).count(), 0);
  assert.equal(await count(page), 3);
});

test("a server conflict refreshes Product and a fresh comparison starts unchecked", async t => {
  const page = await start(t);
  await describe(page);
  const review = await compare(page, 1);
  await reply(page, 1, 200, review);
  await confirm(page).check();
  await create(page).click();
  await call(page, 2, endpoint, write(review));
  await reply(page, 2, 409, { error: "Product identity conflict" });
  await refresh(page, 3);
  await page.getByText(/Review the refreshed records/).waitFor();
  await opener(page).click();
  await describe(page);
  const fresh = await compare(page, 4);
  assert.notEqual(fresh.proposal.id, review.proposal.id);
  await reply(page, 4, 200, fresh);
  await confirm(page).waitFor();
  assert.equal(await confirm(page).isChecked(), false);
  assert.ok(await create(page).isDisabled());
  assert.equal(await count(page), 5);
});

test("an uncertain reviewed save waits for one explicit, byte-for-byte retry", async t => {
  const page = await start(t);
  await describe(page);
  const review = await compare(page, 1);
  await reply(page, 1, 200, review);
  await confirm(page).check();
  await create(page).evaluate((el: HTMLButtonElement) => { el.click(); el.click(); });
  await call(page, 2, endpoint, write(review));
  const original = await originalBody(page, 2);
  await opener(page).press("Enter");
  await opener(page).press("Enter");
  assert.equal(await button(page, "Retry exact request").count(), 0);
  assert.equal(await count(page), 3);
  await page.evaluate(() => window.dearBuildFixture.disconnect(2));
  await button(page, "Check Product").click();
  await refresh(page, 3, snapshot([importVideo, manageNotes, saved(review)]));
  await button(page, "Retry exact request").waitFor();
  assert.equal(await count(page), 4);
  await button(page, "Retry exact request").press("Enter");
  await call(page, 4, endpoint, write(review));
  assert.equal(await originalBody(page, 4), original);
  await reply(page, 4, 200, { id: review.proposal.id, revision: 1 });
  await refresh(page, 5, snapshot([importVideo, manageNotes, saved(review)]));
  await page.getByText(/Confirmed Search saved sources/).waitFor();
  assert.equal(await count(page), 6);
});

test("a changed comparison blocks retry after an uncertain write", async t => {
  const page = await start(t);
  await describe(page);
  const review = await compare(page, 1);
  await reply(page, 1, 200, review);
  await confirm(page).check();
  await create(page).click();
  await call(page, 2, endpoint, write(review));
  await reply(page, 2, 503, { error: "Product identity unavailable" });
  await refresh(page, 3, snapshot([{ ...importVideo, revision: 3 }, manageNotes]));
  await page.getByText(/Reconcile this request/).waitFor();
  assert.ok(await button(page, "Retry exact request").isDisabled());
  assert.equal(await button(page, "Edit details").count(), 0);
  assert.equal(await count(page), 4);
});

test("a new Product selection ignores late success but a late denial clears the session", async t => {
  const page = await start(t);
  await describe(page);
  const review = await compare(page, 1);
  const filter = page.getByRole("combobox", { name: "App", exact: true });
  await filter.selectOption("estio");
  await reply(page, 1, 200, review);
  await opener(page).press("Enter");
  await describe(page);
  await compare(page, 2);
  assert.equal(await confirm(page).count(), 0);
  await filter.selectOption("substo");
  await reply(page, 2, 403, { error: "Forbidden" });
  await denied(page);
  await pollingStopped(page, 3);
});

test("a disabled comparison closes owner controls for this document", async t => {
  const page = await start(t);
  await describe(page);
  await compare(page, 1);
  await reply(page, 1, 404, { error: "Product identity disabled" });
  await page.getByText("Product naming is unavailable.").waitFor();
  assert.equal(await opener(page).count(), 0);
  assert.equal(await confirm(page).count(), 0);
  assert.equal(await count(page), 2);
});
