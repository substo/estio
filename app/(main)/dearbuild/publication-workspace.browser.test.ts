import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { test, type TestContext } from "node:test";
import type { Page, Route } from "playwright";
import type { PublicationEdition, PublicationSummary } from "@/lib/build/publication-summary-api";
import { call, denied, open, origin } from "./offline-browser";

const endpoint = "/api/build/product-memory";
const heading = "Compare source changes";
const snapshot = { control: null, nodes: [], edges: [], jobs: [] };
const granted = { ...snapshot, publicationComparison: true };
const scope = {
  deployment: "unknown", behavior: "unknown", linksAtPublication: "unknown", ownerIntent: "unassessed",
} as const;
const summary = (edition: PublicationEdition, name: string): PublicationSummary => ({
  ...scope, edition, status: "possible-impact",
  earlier: { observedAt: "2026-12-20T01:02:03.123456Z", gaps: [] },
  later: { observedAt: "2026-12-20T01:02:03.123457Z", gaps: [] },
  features: [{ earlier: { name, revision: 1, evidence: [{ source: "page", link: "verified-link" }] }, later: null }],
});

const trigger = (page: Page) => page.locator("[data-publication-summary]");
const dialog = (page: Page) => page.getByRole("dialog", { name: heading });
const product = (page: Page) => page.getByRole("heading", { name: "Product", exact: true });

async function openWorkspace(t: TestContext, width = 1440) {
  const pending: Route[] = [];
  const events = new EventEmitter();
  const { page } = await open(t, { width, network: async route => {
    pending.push(route);
    events.emit("request");
  } });
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  let index = 0;
  async function next(path = "/api/build", input?: { action: "publication-summary"; edition: PublicationEdition }) {
    const position = index++;
    await call(page, position, path, input ?? null);
    if (!pending[position]) await once(events, "request", { signal: AbortSignal.timeout(5_000) });
    const route = pending[position];
    const request = route.request();
    assert.equal(request.url(), origin + path);
    assert.equal(request.method(), input ? "POST" : "GET");
    assert.equal(request.postData(), input ? JSON.stringify(input) : null);
    if (input) {
      const requestOptions = await page.evaluate(i => {
        const { mode, cache, redirect } = window.dearBuildFixture.calls[i];
        return { mode, cache, redirect };
      }, position);
      assert.deepEqual(requestOptions, { mode: "same-origin", cache: "no-store", redirect: "error" });
      assert.equal(request.headers()["content-type"], "application/json");
      assert.equal(request.headers().origin, origin);
    }
    return route;
  }
  async function poll() {
    await page.clock.runFor(15_000);
    return next();
  }
  async function begin(edition: PublicationEdition) {
    await dialog(page).getByRole("combobox", { name: "Edition" }).selectOption(edition);
    await noMoreCalls();
    await dialog(page).getByRole("button", { name: /^(Read|Refresh) comparison$/ }).press("Enter");
    return next(endpoint, { action: "publication-summary", edition });
  }
  async function enter() {
    await trigger(page).press("Enter");
    await dialog(page).getByRole("combobox", { name: "Edition" }).waitFor();
  }
  async function settle(route: Route, value: unknown, status = 200) {
    const response = page.waitForResponse(item => item.request() === route.request());
    await route.fulfill({ status, json: value });
    await (await response).finished();
    await page.clock.runFor(50);
  }
  async function noMoreCalls() {
    await page.clock.runFor(50);
    assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), index);
    assert.equal(pending.length, index);
  }
  return { page, next, poll, enter, begin, settle, noMoreCalls };
}

for (const width of [390, 1440]) test(`Workspace grants a comparison only through the snapshot and keeps it through polls at ${width}px`, async t => {
  const { page, next, poll, enter, begin, settle, noMoreCalls } = await openWorkspace(t, width);
  await settle(await next(), snapshot);
  await product(page).waitFor();
  assert.equal(await trigger(page).count(), 0);
  for (const invalid of [false, "true", 1, null, { available: true }]) {
    await settle(await poll(), { ...snapshot, publicationComparison: invalid });
    assert.equal(await trigger(page).count(), 0);
  }
  await noMoreCalls();
  const filter = page.getByRole("searchbox", { name: "Search features, pages and technologies" });
  await filter.fill("Keep this filter");
  await settle(await poll(), granted);
  await enter();
  await page.waitForFunction(() => document.activeElement?.tagName === "SELECT");
  assert.equal(await dialog(page).locator("time").count(), 0);
  await noMoreCalls();
  const pending = await begin("estio");
  await settle(await poll(), granted);
  await dialog(page).getByText("Reading comparison…").waitFor();
  await settle(pending, summary("estio", "Saved Estio feature"));
  await dialog(page).getByText("Saved Estio feature").waitFor();
  await settle(await poll(), granted);
  assert.equal(await dialog(page).getByText("Saved Estio feature").count(), 1);
  assert.equal(await dialog(page).evaluate(node => node.scrollWidth <= node.clientWidth), true);
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  await page.clock.runFor(50);
  assert.equal(await trigger(page).evaluate(node => node === document.activeElement), true);
  assert.equal(await filter.inputValue(), "Keep this filter");
  await noMoreCalls();
});

test("Workspace removes results on withdrawal and ignores delayed successes after regrant", async t => {
  const { page, next, poll, enter, begin, settle, noMoreCalls } = await openWorkspace(t);
  await settle(await next(), granted);
  await page.getByRole("button", { name: "Assign process", exact: true }).press("Enter");
  const draft = page.getByRole("textbox", { name: "Name", exact: true });
  await draft.fill("Unsent process draft");
  await enter();
  await settle(await begin("estio"), summary("estio", "Earlier result"));
  await dialog(page).getByText("Earlier result").waitFor();
  await settle(await poll(), snapshot);
  await trigger(page).waitFor({ state: "detached" });
  await dialog(page).waitFor({ state: "detached" });
  assert.equal(await page.getByText("Earlier result", { exact: true }).count(), 0);
  assert.equal(await draft.inputValue(), "Unsent process draft");

  await settle(await poll(), granted);
  await enter();
  const obsolete = await begin("estio");
  await settle(await poll(), { ...snapshot, publicationComparison: "true" });
  await trigger(page).waitFor({ state: "detached" });
  await dialog(page).waitFor({ state: "detached" });
  await settle(await poll(), granted);
  await enter();
  await settle(await begin("substo"), summary("substo", "Later result"));
  await dialog(page).getByText("Later result").waitFor();
  await settle(obsolete, summary("estio", "Obsolete result"));
  assert.equal(await dialog(page).getByText("Later result").count(), 1);
  assert.equal(await page.getByText("Obsolete result", { exact: true }).count(), 0);
  await noMoreCalls();
});

test("a failed refresh withdraws the comparison while the Workspace retains its last snapshot", async t => {
  const { page, next, poll, enter, begin, settle, noMoreCalls } = await openWorkspace(t);
  await settle(await next(), granted);
  await enter();
  await settle(await begin("estio"), summary("estio", "Saved result"));
  await dialog(page).getByText("Saved result").waitFor();
  await settle(await poll(), granted, 503);
  await page.getByText(/workspace shows the last loaded data/).waitFor();
  await product(page).waitFor();
  await trigger(page).waitFor({ state: "detached" });
  await dialog(page).waitFor({ state: "detached" });
  assert.equal(await page.getByText("Saved result", { exact: true }).count(), 0);
  await page.getByRole("button", { name: "Retry refresh" }).press("Enter");
  await settle(await next(), granted);
  await enter();
  assert.equal(await dialog(page).locator("time").count(), 0);
  await noMoreCalls();
});

test("lookup requires an explicit comparison grant and rejects malformed snapshots", async t => {
  const lookup = await openWorkspace(t);
  await lookup.settle(await lookup.next(), { mode: "lookup-only", products: [] });
  await product(lookup.page).waitFor();
  assert.equal(await trigger(lookup.page).count(), 0);
  await lookup.page.clock.runFor(31_000);
  await lookup.noMoreCalls();

  const allowed = await openWorkspace(t);
  await allowed.settle(await allowed.next(), { mode: "lookup-only", products: [], publicationComparison: true });
  await allowed.page.getByRole("button", { name: "Product", exact: true }).click();
  await allowed.enter();
  await allowed.noMoreCalls();

  for (const value of [
    { mode: "lookup-only", products: [], publicationComparison: "true" },
    { mode: "lookup-only", products: [], publicationComparison: true, jobs: [] },
    { ...granted, nodes: null },
  ]) {
    const malformed = await openWorkspace(t);
    await malformed.settle(await malformed.next(), value);
    await malformed.page.getByRole("alert").getByText("DearBuild response changed").waitFor();
    assert.equal(await trigger(malformed.page).count(), 0);
    await malformed.noMoreCalls();
  }
});

test("Workspace rejects wrong-edition and malformed replies, transport failures and redirects", async t => {
  const { page, next, enter, begin, settle, noMoreCalls } = await openWorkspace(t);
  await settle(await next(), granted);
  await enter();
  const alert = dialog(page).getByRole("alert");
  const unavailable = () => alert.getByText("We could not read the comparison. Try again.").waitFor();
  async function restore() {
    await settle(await begin("estio"), summary("estio", "Saved result"));
    await dialog(page).getByText("Saved result").waitFor();
    const route = await begin("estio");
    assert.equal(await dialog(page).locator("time").count(), 0);
    return route;
  }
  for (const value of [summary("substo", "Wrong edition"), { ...summary("estio", "Unvalidated"), unexpected: true }]) {
    await settle(await restore(), value);
    await unavailable();
    assert.equal(await dialog(page).locator("time").count(), 0);
  }
  for (const status of [201, 400, 404, 503]) {
    await settle(await restore(), { error: "Private error text" }, status);
    await unavailable();
  }
  await (await restore()).abort("failed");
  await unavailable();
  await (await restore()).fulfill({ status: 307, headers: { location: origin + "/api/build?redirected" } });
  await unavailable();
  await settle(await restore(), { ...scope, status: "missing-comparison", edition: "estio" });
  await dialog(page).getByText("We could not compare these observations.").waitFor();
  assert.equal(await dialog(page).locator("time, details, [role=alert]").count(), 0);
  await noMoreCalls();
});

test("changing editions and closing the dialog discard late successes", async t => {
  const { page, next, enter, begin, settle, noMoreCalls } = await openWorkspace(t);
  await settle(await next(), granted);
  await enter();
  const estio = await begin("estio");
  await settle(await begin("substo"), summary("substo", "Substo result"));
  await dialog(page).getByText("Substo result").waitFor();
  await settle(estio, summary("estio", "Prior edition"));
  assert.equal(await dialog(page).getByText("Substo result").count(), 1);
  assert.equal(await page.getByText("Prior edition", { exact: true }).count(), 0);
  const pending = await begin("substo");
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  await enter();
  await settle(pending, summary("substo", "Closed result"));
  assert.equal(await dialog(page).locator("time").count(), 0);
  await noMoreCalls();
});

for (const status of [401, 403]) test(`a late ${status} closes the Workspace after the comparison closes`, async t => {
  const { page, next, poll, enter, begin, settle, noMoreCalls } = await openWorkspace(t);
  await settle(await next(), granted);
  await enter();
  const pending = await begin("estio");
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  if (status === 403) {
    await settle(await poll(), snapshot);
    await trigger(page).waitFor({ state: "detached" });
    await settle(await poll(), granted);
    await enter();
    await settle(await begin("substo"), summary("substo", "Private current result"));
    await dialog(page).getByText("Private current result").waitFor();
  }
  await pending.fulfill({ status, json: { error: "Private denial" } });
  await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
  await page.clock.runFor(50);
  await denied(page);
  assert.equal(await trigger(page).count(), 0);
  await page.clock.runFor(31_000);
  await noMoreCalls();
});
