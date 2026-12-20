import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Page } from "playwright";
import { ownerIdentityRequest } from "@/lib/build/product-identity-api";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import { call, denied, open, pollingStopped, reply } from "./offline-browser";

const url = "/api/build/product-identity";
const library: WorkspaceNode = {
  id: "file-1dc3c1c3a8fde3ad8e7516e7", revision: 3,
  spec: { name: "Library", section: "Studio", kind: "page", purpose: "Browse saved sources.", app: "both",
    product: "studio", route: "/studio/library", sourceRefs: ["app/(main)/studio/library/page.tsx"] },
};
const purpose = "Keep the original notes on duplicate URLs.";
const feature: WorkspaceNode = {
  id: "library-add-source", revision: 1,
  spec: { name: "Add source", purpose, kind: "feature", app: "both", product: "studio" },
};
const confirmed: WorkspaceNode = {
  ...feature, revision: 2, spec: { ...feature.spec, kind: "feature", primaryArea: "Studio", app: "estio" },
};
const empty = { nodes: [library], jobs: [], control: null, edges: [] };
const withFeature = (node: WorkspaceNode) => ({ ...empty, nodes: [library, node],
  edges: [{ fromId: library.id, kind: "contains", toId: node.id }] });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const row = (page: Page, id: string) => page.locator(`[id="item-${id}"]`);
const nameInput = (page: Page) => page.getByRole("textbox", { name: "Name", exact: true });
const count = (page: Page) => page.evaluate(() => window.dearBuildFixture.calls.length);
async function start(t: TestContext, data: unknown = empty, width = 1440) {
  const { page } = await open(t, { width });
  await call(page, 0);
  await reply(page, 0, 200, data);
  await page.getByRole("heading", { name: "Product" }).waitFor();
  return page;
}
async function showPage(page: Page) {
  const app = page.getByRole("region", { name: "The app" });
  await app.getByRole("button", { name: /^Studio/ }).press("Enter");
  await app.getByRole("button", { name: /^Library/ }).press("Enter");
}
async function describe(page: Page, name = "Add source", app = "estio") {
  await nameInput(page).fill(name);
  await page.getByLabel("Purpose", { exact: true }).fill(purpose);
  await choose(page, app);
}
async function choose(page: Page, app = "estio") {
  await page.getByLabel("Primary area").selectOption("Studio");
  await page.getByRole("combobox", { name: "Edition", exact: true }).selectOption(app);
  await button(page, "Review details").press("Enter");
}
async function commandAt(page: Page, i: number) {
  await page.waitForFunction(i => window.dearBuildFixture.calls.length > i, i);
  const input = await page.evaluate(i => window.dearBuildFixture.calls[i].input, i);
  const command = ownerIdentityRequest.parse(input);
  await call(page, i, url, command);
  return command;
}
async function create(page: Page) {
  await showPage(page);
  await button(page, "Describe missing feature").press("Enter");
  await describe(page);
  await button(page, "Create feature").click();
  const command = await commandAt(page, 1);
  assert.deepEqual(command, { action: "create-feature-from-page", id: command.id, pageId: library.id, pageRevision: 3,
    name: "Add source", purpose, app: "estio", primaryArea: "Studio" });
  return command;
}
async function refresh(page: Page, i: number, data: unknown) {
  await call(page, i);
  await reply(page, i, 200, data);
}
async function confirmedRow(page: Page, id: string) {
  const record = row(page, id);
  await record.getByText(/Confirmed .*You can record feedback/).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.id), "identity-confirmed");
  await record.getByRole("button", { name: "Decisions and feedback" }).waitFor();
}

test("Library first use on a phone requires explicit scope and opens the refreshed subject for Talk and feedback", async t => {
  const page = await start(t, empty, 390);
  await page.getByText(/Nothing here yet/).waitFor();
  await showPage(page);
  const opener = button(page, "Describe missing feature");
  assert.equal(await nameInput(page).count(), 0);
  await opener.press("Enter");
  assert.ok(await nameInput(page).evaluate(n => n === document.activeElement));
  await page.keyboard.press("Tab");
  assert.ok(await page.getByLabel("Purpose").evaluate(n => n === document.activeElement));
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Escape");
  assert.ok(await opener.evaluate(n => n === document.activeElement));
  await opener.press("Enter");
  assert.equal(await page.getByRole("combobox", { name: "Edition", exact: true }).inputValue(), "");
  assert.equal(await count(page), 1);
  await describe(page, "A".repeat(160));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await button(page, "Edit details").click();
  await nameInput(page).fill("Add source");
  await button(page, "Review details").press("Enter");
  await button(page, "Create feature").press("Enter");
  const { id } = await commandAt(page, 1);
  await reply(page, 1, 200, { id, revision: 1 });
  await call(page, 2);
  assert.equal(await row(page, id).count(), 0);
  await reply(page, 2, 200, withFeature({ ...confirmed, id, revision: 1 }));
  await confirmedRow(page, id);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await row(page, id).getByRole("button", { name: "Ask or change something" }).click();
  const subject = page.getByRole("group", { name: "Product subject" });
  assert.match(await subject.innerText(), new RegExp(id));
  assert.equal(await count(page), 3);
});

test("Library offers existing features first and confirms the stored row with its exact revision", async t => {
  const page = await start(t, withFeature(feature));
  await showPage(page);
  const app = page.getByRole("region", { name: "The app" });
  const text = await app.innerText();
  assert.ok(text.indexOf("Add source") >= 0 && text.indexOf("Add source") < text.indexOf("Describe missing feature"));
  await button(page, "Describe missing feature").click();
  await button(page, "Open Add source").waitFor();
  assert.equal(await nameInput(page).count(), 0);
  await button(page, "Open Add source").click();
  await call(page, 1, "/api/build/product-link", { hash: "#" + feature.id });
  await reply(page, 1, 200, { kind: "display", id: feature.id });
  await button(page, "Confirm feature").click();
  await choose(page);
  await button(page, "Confirm name").click();
  await call(page, 2, url, { action: "confirm-feature", id: feature.id, revision: 1, app: "estio", name: feature.spec.name,
    primaryArea: "Studio", aliases: [], priorKeys: [] });
  await reply(page, 2, 200, { id: feature.id, revision: 2 });
  await refresh(page, 3, withFeature(confirmed));
  await confirmedRow(page, feature.id);
  await button(page, "Describe missing feature").click();
  await button(page, "Describe a different purpose").click();
  await describe(page, "Other edition", "substo");
  await button(page, "Create feature").waitFor();
  assert.equal(await count(page), 4);
});

test("first confirmation keeps matching story work visibly separate on a phone", async t => {
  const at = "2026-12-19T13:00:00Z";
  const jobs = [{ id: "history", key: "history", state: "proposed", updatedAt: at, createdAt: at,
    spec: { title: "Check duplicate videos", outcome: "Keep notes", nodeIds: [], scope: [] },
    checkpoint: { story: { area: feature.spec.name, concept: "Earlier work.", updatedAt: at } } }];
  const page = await start(t, { ...withFeature(feature), jobs }, 390);
  const history = row(page, "area:add-source");
  await history.getByText(/Work by story/).waitFor();
  await row(page, feature.id).getByRole("button").first().press("Enter");
  await button(page, "Confirm feature").press("Enter");
  await choose(page);
  await page.getByText(/A matching story name does not link work/).waitFor();
  await page.getByText(/Recent work naming this record · None shown/).waitFor();
  await button(page, "Confirm name").press("Enter");
  await commandAt(page, 1);
  await reply(page, 1, 200, { id: feature.id, revision: 2 });
  await refresh(page, 2, { ...withFeature(confirmed), jobs });
  await confirmedRow(page, feature.id);
  assert.doesNotMatch(await row(page, feature.id).innerText(), /Earlier work|Check duplicate videos/);
  await history.getByRole("button").first().press("Enter");
  await history.getByText("Check duplicate videos", { exact: true }).waitFor();
  assert.equal(await history.locator("[data-identity-editor]").count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
});

test("rename shows affected work and Talk, retains only explicit additions and rechecks the discussion", async t => {
  const at = "2026-12-19T13:00:00Z";
  const talk = { id: "topic", title: "Keep human notes", state: "idle", updatedAt: at, messages: [],
    plan: { items: [], started: [], at, subject: { id: feature.id, app: "estio", revision: 2 } } };
  const job = { id: "task", key: "task", state: "proposed", updatedAt: at, createdAt: at,
    spec: { title: "Review duplicates", outcome: "Keep notes", nodeIds: [feature.id], scope: [] } };
  const data = { ...withFeature(confirmed), talks: [talk], jobs: [job] };
  const page = await start(t, data);
  await row(page, feature.id).getByRole("button").first().click();
  await button(page, "Edit name and aliases").click();
  await nameInput(page).fill("Import video");
  const keep = page.getByRole("checkbox", { name: /Keep “Add source”/ });
  assert.equal(await keep.isChecked(), false);
  assert.equal(await page.getByLabel(/Earlier keys/).isVisible(), false);
  await keep.check();
  await page.getByText("Technical details", { exact: true }).click();
  await page.getByLabel(/Earlier keys/).fill("area:old-library");
  await button(page, "Review details").click();
  await page.getByText(/Recent work naming this record · Review duplicates/).waitFor();
  await page.getByText(/Open Talk selections · Keep human notes/).waitFor();
  await button(page, "Confirm name").click();
  await call(page, 1, url, { action: "confirm-feature", id: feature.id, revision: 2, name: "Import video",
    primaryArea: "Studio", app: "estio", aliases: ["Add source"], priorKeys: ["area:old-library"] });
  await reply(page, 1, 200, { id: feature.id, revision: 3 });
  await refresh(page, 2, { ...data, nodes: [library, { ...confirmed, revision: 3, spec: { ...confirmed.spec, name: "Import video" } }] });
  await confirmedRow(page, feature.id);
  await page.getByText("review subject", { exact: true }).waitFor();
});

test("inferred entries stay separate from a new process, including a lost reply and an edit without an alias", async t => {
  const resource: WorkspaceNode = { id: "file-cron", revision: 1, spec: {
    name: "Refresh library", kind: "resource", product: "studio", app: "both",
    purpose: "Scheduled work", sourceRefs: ["app/api/cron/refresh-library/route.ts"],
  } };
  const data = { ...empty, nodes: [resource] };
  const page = await start(t, data);
  await page.getByRole("button", { name: /^Done/ }).first().click();
  const inferred = row(page, "process:refresh-library");
  await inferred.getByRole("button").first().click();
  assert.equal(await inferred.locator("[data-identity-editor]").count(), 0);
  await button(page, "Assign process").click();
  await describe(page, "Refresh library", "both");
  await button(page, "Confirm process").click();
  const command = await commandAt(page, 1);
  const { id } = command;
  assert.deepEqual(command, { action: "assign-process", id, revision: 0, name: "Refresh library", purpose,
    app: "both", primaryArea: "Studio", aliases: [], priorKeys: [] });
  await page.evaluate(() => window.dearBuildFixture.disconnect(1));
  await refresh(page, 2, data);
  await button(page, "Retry exact request").click();
  await call(page, 3, url, command);
  await reply(page, 3, 200, { id, revision: 1 });
  const record: WorkspaceNode = { id, revision: 1,
    spec: { name: "Refresh library", purpose, app: "both", primaryArea: "Studio", kind: "process", product: "studio" } };
  await refresh(page, 4, { ...data, nodes: [resource, record] });
  await confirmedRow(page, id);
  await inferred.waitFor();
  await button(page, "Edit name and aliases").click();
  await nameInput(page).fill("Sync sources");
  await button(page, "Review details").click();
  await button(page, "Confirm name").click();
  await call(page, 5, url, { action: "edit-process", id, revision: 1, name: "Sync sources", app: "both",
    primaryArea: "Studio", aliases: [], priorKeys: [] });
  await reply(page, 5, 400, { error: "Invalid product identity request" });
  await page.getByText(/Check the name, edition/).waitFor();
  await button(page, "Edit details").click();
  assert.equal(await nameInput(page).inputValue(), "Sync sources");
});

test("lost and malformed feature receipts retain one exact request across disclosure and polls", async t => {
  const page = await start(t);
  const command = await create(page);
  const { id } = command;
  for (const [index, response] of [
    [1, { id, revision: 1, extra: true }], [3, { id: feature.id, revision: 1 }], [5, { id, revision: 2 }],
    [7, { error: "Product identity unavailable" }],
  ] as const) {
    await reply(page, index, index === 7 ? 503 : 200, response);
    await refresh(page, index + 1, empty);
    await page.getByText(/save is uncertain/).waitFor();
    assert.equal(await count(page), index + 2);
    if (index < 7) {
      await button(page, "Retry exact request").click();
      await call(page, index + 2, url, command);
    }
  }
  await button(page, "Close").click();
  await page.clock.fastForward(15000);
  await refresh(page, 9, empty);
  await button(page, "Describe missing feature").click();
  await button(page, "Check Product").click();
  await refresh(page, 10, empty);
  await button(page, "Retry exact request").click();
  await call(page, 11, url, command);
  await reply(page, 11, 200, { id, revision: 1 });
  await refresh(page, 12, { ...empty, nodes: [library, { ...confirmed, id, revision: 1 }] });
  await page.getByText(/saved revision does not match/).waitFor();
  assert.equal(await button(page, "Edit name and aliases").count(), 0);
});

test("conflict refreshes the map and requires a new review, including a new overlap", async t => {
  const page = await start(t);
  await create(page);
  await reply(page, 1, 409, { error: "Product identity conflict" });
  await call(page, 2);
  assert.equal(await button(page, "Create feature").count(), 0);
  await reply(page, 2, 200, withFeature(feature));
  await page.getByText(/Review the refreshed records/).waitFor();
  await button(page, "Describe missing feature").click();
  await button(page, "Open Add source").waitFor();
  assert.equal(await count(page), 3);
});

test("a poll changes the reviewed page and invalidates the form and an older reply", async t => {
  const page = await start(t);
  const { id } = await create(page);
  await page.clock.fastForward(15000);
  await refresh(page, 2, { ...empty, nodes: [{ ...library, revision: 4 }] });
  await page.getByText(/record changed/).waitFor();
  await reply(page, 1, 200, { id, revision: 1 });
  await button(page, "Describe missing feature").click();
  await button(page, "Check Product").click();
  await refresh(page, 3, { ...empty, nodes: [{ ...library, revision: 4 }] });
  await button(page, "Retry exact request").waitFor();
  assert.ok(await button(page, "Retry exact request").isDisabled());
  assert.equal(await count(page), 4);
});

test("changed edition ignores a receipt and changed selection ignores its pending refresh", async t => {
  const page = await start(t);
  const { id } = await create(page);
  await page.getByRole("combobox", { name: "App", exact: true }).selectOption("substo");
  await reply(page, 1, 200, { id, revision: 1 });
  await button(page, "Assign process").click();
  await describe(page, "Sync", "substo");
  await button(page, "Confirm process").click();
  const process = await commandAt(page, 2);
  await reply(page, 2, 200, { id: process.id, revision: 1 });
  await call(page, 3);
  await page.getByRole("searchbox").fill("Other");
  await reply(page, 3, 200, withFeature(confirmed));
  await page.getByText(/Nothing here yet/).waitFor();
  assert.equal(await page.getByRole("searchbox").inputValue(), "Other");
  assert.equal(await count(page), 4);
});

test("an off response closes the whole naming surface without disabling Talk or feedback", async t => {
  const page = await start(t, withFeature(confirmed));
  await row(page, feature.id).getByRole("button").first().click();
  await button(page, "Edit name and aliases").click();
  await nameInput(page).fill("New name");
  await button(page, "Review details").click();
  await button(page, "Confirm name").click();
  await commandAt(page, 1);
  await reply(page, 1, 404, { error: "Product identity disabled" });
  await page.getByText("Product naming is unavailable.").waitFor();
  assert.equal(await page.locator("[data-identity-editor]").count(), 0);
  await button(page, "Decisions and feedback").waitFor();
  await button(page, "Ask or change something").waitFor();
  assert.equal(await count(page), 2);
});

for (const status of [401, 403]) test(`obsolete identity ${status} clears a newer private selection immediately`, async t => {
  const page = await start(t);
  await create(page);
  await button(page, "Assign process").click();
  await nameInput(page).fill("Private draft");
  await reply(page, 1, status, "Raw denial body", true);
  await denied(page);
  await pollingStopped(page, 2);
});

test("failed refresh keeps a validated receipt and repeats only the read", async t => {
  const page = await start(t);
  const { id } = await create(page);
  await reply(page, 1, 200, { id, revision: 1 });
  await call(page, 2);
  await reply(page, 2, 500, {});
  await page.getByText(/Receipt received/).waitFor();
  assert.equal(await button(page, "Retry exact request").count(), 0);
  await button(page, "Check Product").click();
  await refresh(page, 3, withFeature({ ...confirmed, id, revision: 1 }));
  await confirmedRow(page, id);
  assert.equal(await count(page), 4);
});

test("a revised record discards the old edit review and never upgrades the submitted revision", async t => {
  const page = await start(t, withFeature(confirmed));
  await row(page, feature.id).getByRole("button").first().click();
  await button(page, "Edit name and aliases").click();
  await nameInput(page).fill("An older name");
  await button(page, "Review details").click();
  await button(page, "Confirm name").click();
  const original = await commandAt(page, 1);
  assert.ok(original.action === "confirm-feature" && original.revision === 2);
  await reply(page, 1, 503, { error: "Product identity unavailable" });
  await refresh(page, 2, withFeature({ ...confirmed, revision: 3, spec: { ...confirmed.spec, name: "Current name" } }));
  await page.getByText(/record changed/).waitFor();
  await button(page, "Edit name and aliases").click();
  assert.equal(await nameInput(page).inputValue(), "Current name");
  assert.equal(await button(page, "Retry exact request").count(), 0);
  assert.equal(await count(page), 3);
});

test("a page revision change before approval closes review and a removed page offers no form", async t => {
  const page = await start(t);
  await showPage(page);
  await button(page, "Describe missing feature").click();
  await describe(page);
  await page.clock.fastForward(15000);
  await refresh(page, 1, { ...empty, nodes: [{ ...library, revision: 4 }] });
  await page.getByText(/record changed/).waitFor();
  assert.equal(await button(page, "Create feature").count(), 0);
  await button(page, "Describe missing feature").click();
  assert.equal(await nameInput(page).inputValue(), "");
  await page.clock.fastForward(15000);
  await refresh(page, 2, { ...empty, nodes: [{ ...library, revision: 5,
    spec: { ...library.spec, observed: "Removed from tracked inventory" } }] });
  await button(page, "Describe missing feature").waitFor({ state: "detached" });
  assert.equal(await count(page), 3);
});
