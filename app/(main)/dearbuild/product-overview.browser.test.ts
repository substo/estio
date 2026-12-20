import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Page } from "playwright";
import { ownerOverview, type OwnerOverview, type OwnerOverviewRequest } from "@/lib/build/product-overview-api";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import { call, denied, open, pollingStopped, reply } from "./offline-browser";

const url = "/api/build/product-memory";
const feature = {
  id: "feature-import-video", revision: 3,
  spec: { name: "Import video", purpose: "Keep notes on duplicate URLs.", kind: "feature", app: "both",
    primaryArea: "Studio", naming: "owner", product: "studio", observed: "The source record links the URL field.",
    sourceRefs: ["app/library/source.tsx"] },
} satisfies WorkspaceNode;
const processNode = {
  id: "op-a3666ce5-cd5d-4c64-bc59-5e1bd90745ca", revision: 6,
  spec: { name: "Refresh library", purpose: "Update saved sources.", kind: "process", app: "estio",
    primaryArea: "Studio", naming: "owner", product: "studio" },
} satisfies WorkspaceNode;
const unconfirmed = {
  ...feature, id: "feature-unconfirmed", spec: { ...feature.spec, name: "Unconfirmed feature", primaryArea: undefined },
} satisfies WorkspaceNode;
const snapshot = (nodes: WorkspaceNode[] = [feature, processNode, unconfirmed]) => ({ nodes, edges: [], jobs: [], control: null });

type Subject = OwnerOverview["subject"];
type Edition = Subject["app"];
const subject = (node: Pick<WorkspaceNode, "id" | "revision"> & {
  spec: { kind: Subject["kind"]; name: string; app: Subject["scope"] };
}, app: Edition): Subject => ({
  id: node.id, revision: node.revision, app, name: node.spec.name, kind: node.spec.kind, scope: node.spec.app,
});
const command = ({ id, revision, app }: Subject): OwnerOverviewRequest => ({ action: "overview", target: { id, revision, app } });
const empty = (subject: Subject): OwnerOverview => ({
  subject, status: "unknown", reason: "no-accepted-memory",
  scopes: [{ app: subject.app, accepted: [], omitted: 0 }, ...(subject.scope === "both" ? [{ app: "both" as const, accepted: [], omitted: 0 }] : [])],
  openWork: { status: "unknown", proposals: [], tasks: [] }, release: { status: "unknown" },
});
const estio = subject(feature, "estio");
const substo = subject(feature, "substo");
const assigned = subject(processNode, "estio");
const longText = "<b>Exact decision</b>\n\n" + "W".repeat(3950);
const idea = "<i>Try an idea</i>" + "W".repeat(140);
const decision = (subject: Subject, app: OwnerOverview["scopes"][number]["app"], text: string) => ({
  kind: "decision" as const, text, reason: "Keep the exact notes.",
  citation: { subjectId: subject.id, app, recordId: "decision-1", revision: 4 },
  feedbackCitation: { subjectId: subject.id, app, recordId: "feedback-1", revision: 1 as const },
});
const older = { jobId: "job-from-before-the-window", revision: 4, title: "Check saved imports", state: "approved", stage: "queued" } as const;

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const row = (page: Page, id: string) => page.locator(`[id="item-${id}"]`);
const trigger = (page: Page, id = feature.id) => row(page, id).getByRole("button", { name: "Product overview", exact: true });
const panel = (page: Page) => page.getByRole("region", { name: "Product overview" });
const count = (page: Page) => page.evaluate(() => window.dearBuildFixture.calls.length);

async function start(t: TestContext, width = 1440) {
  const { page } = await open(t, { width });
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await call(page, 0);
  await reply(page, 0, 200, snapshot());
  await page.getByRole("heading", { name: "Product", exact: true }).waitFor();
  return page;
}

async function expand(page: Page, id = feature.id) {
  await row(page, id).locator("button[aria-controls^=detail-]").press("Enter");
}

async function choose(page: Page, name: "Estio" | "Substo", index: number, target: Subject) {
  await panel(page).getByRole("button", { name, exact: true }).press("Enter");
  await call(page, index, url, command(target));
}

test("overview opens on demand, wraps exact prose, groups verified work and opens an older job", async t => {
  const page = await start(t, 390);
  assert.equal(await trigger(page).count(), 0);
  await page.getByRole("group", { name: "Status" }).getByRole("button", { name: /^Done/ }).press("Enter");
  await expand(page, unconfirmed.id);
  assert.equal(await trigger(page, unconfirmed.id).count(), 0);
  await expand(page);
  assert.equal(await count(page), 1);
  await trigger(page).press("Enter");
  const heading = panel(page).getByRole("heading", { name: "Product overview", exact: true });
  assert.ok(await heading.evaluate(h => h === document.activeElement));
  await panel(page).getByText("Choose an edition for this shared record.").waitFor();
  assert.equal(await count(page), 1);
  await page.keyboard.press("Tab");
  assert.ok(await button(page, "Close product overview").evaluate(b => b === document.activeElement));
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await call(page, 1, url, command(estio));
  await panel(page).getByRole("status").filter({ hasText: "Loading product overview" }).waitFor();
  const result = ownerOverview.parse({
    ...empty(estio), status: "review", reason: "shared-overlap",
    scopes: [{ app: "estio", accepted: [decision(estio, "estio", longText)], omitted: 1 },
      { app: "both", accepted: [{ ...decision(estio, "both", "Reuse inputs across editions."), kind: "goal" }], omitted: 2 }],
    openWork: { status: "review", reason: "links", proposals: [
      { jobId: "unapproved", revision: 1, title: idea, state: "proposed", stage: "proposal" },
    ], tasks: [older,
      { jobId: "working", revision: 2, title: "Collect samples", state: "working", stage: "in-progress" },
      { jobId: "stopping", revision: 2, title: "Stop sample run", state: "stopping", stage: "stopping" },
      { jobId: "blocked", revision: 6, title: "Check approvals", state: "blocked-stale-approval", stage: "blocked" },
      { jobId: "review", revision: 5, title: "Read a change", state: "review", stage: "awaiting-review" },
    ] },
  });
  await reply(page, 1, 200, result);
  await panel(page).getByText("1 accepted item is omitted from this overview.", { exact: true }).waitFor();
  await panel(page).getByText("2 accepted items are omitted from this overview.", { exact: true }).waitFor();
  await panel(page).getByText(/Shared and edition guidance can conflict/).waitFor();
  await panel(page).getByText("Some work links need review. Only verified links appear here.").waitFor();
  const current = panel(page).getByRole("heading", { name: "Current", exact: true }).locator("..");
  assert.equal(await current.locator("p").filter({ hasText: "<b>Exact decision</b>" }).textContent(), longText);
  assert.equal(await current.locator("b").count(), 0);
  await current.getByText("Estio scope", { exact: true }).waitFor();
  await current.getByText("Shared scope", { exact: true }).waitFor();
  await current.getByText("Release status is unknown.", { exact: false }).waitFor();
  const evidence = current.getByText("Recorded observations and sources", { exact: true });
  await evidence.press("Enter");
  assert.equal(await current.getByText("app/library/source.tsx", { exact: true }).isVisible(), true);
  const details = current.locator("details").filter({ hasText: "Reason and citations" }).first();
  assert.equal(await details.getByText("Keep the exact notes.").isVisible(), false);
  await details.locator("summary").press("Enter");
  await details.getByText("Keep the exact notes.").waitFor();
  await details.getByText("Subject feature-import-video · Record decision-1").waitFor();
  const next = panel(page).getByRole("heading", { name: "Next", exact: true }).locator("..");
  for (const [label, title] of [
    ["Queued", older.title], ["In progress", "Collect samples"], ["Stopping", "Stop sample run"],
    ["Blocked", "Check approvals"], ["Awaiting review", "Read a change"],
  ]) await next.getByRole("heading", { name: label, exact: true }).locator("..").getByRole("button", { name: title }).waitFor();
  const ideas = panel(page).getByRole("heading", { name: "Ideas", exact: true }).locator("..");
  await ideas.getByRole("button", { name: idea, exact: true }).waitFor();
  assert.equal(await next.getByText(older.jobId, { exact: true }).isVisible(), false);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  assert.equal(await panel(page).getByRole("button", { name: /Approve|Revoke|Record feedback/ }).count(), 0);
  await next.getByRole("button", { name: older.title }).press("Enter");
  await call(page, 2, "/api/build/product-link", { hash: "#!job/" + older.jobId });
  await reply(page, 2, 200, { kind: "job", id: older.jobId, title: older.title, state: older.state });
  await page.getByText("This task is outside the current list.").waitFor();
  assert.equal(await panel(page).count(), 0);
});

test("overview discards late results when editions change and reopens with a fresh read", async t => {
  const page = await start(t);
  await expand(page);
  await trigger(page).press("Enter");
  await choose(page, "Estio", 1, estio);
  await choose(page, "Substo", 2, substo);
  await reply(page, 2, 200, empty(substo));
  await panel(page).getByText("Open work is unknown.", { exact: true }).waitFor();
  await panel(page).getByText("Job proposals are unknown.", { exact: true }).waitFor();
  const obsolete = { ...empty(estio), status: "found", reason: undefined, scopes: [
    { app: "estio", accepted: [decision(estio, "estio", "Private expired guidance")], omitted: 0 }, empty(estio).scopes[1],
  ] };
  await reply(page, 1, 200, obsolete);
  assert.doesNotMatch(await panel(page).textContent() ?? "", /expired guidance/);
  await page.keyboard.press("Escape");
  assert.equal(await panel(page).count(), 0);
  assert.ok(await trigger(page).evaluate(n => n === document.activeElement));
  await page.getByRole("combobox", { name: "App", exact: true }).selectOption("estio");
  await trigger(page).press("Enter");
  await call(page, 3, url, command(estio));
  const result = { ...empty(estio), openWork: { status: "review", reason: "limit", tasks: [], proposals: [] } };
  await reply(page, 3, 200, result);
  await panel(page).getByText("The work lookup reached its limit. The results can be incomplete.").waitFor();
  await page.clock.fastForward(15_000);
  await call(page, 4);
  await reply(page, 4, 200, snapshot());
  assert.equal(await count(page), 5);
  await panel(page).getByText("The work lookup reached its limit. The results can be incomplete.").waitFor();
});

test("a workspace refresh closes the prior revision and never reads the new overview on its own", async t => {
  const page = await start(t);
  await expand(page);
  await trigger(page).press("Enter");
  await choose(page, "Estio", 1, estio);
  await page.clock.fastForward(15_000);
  await call(page, 2);
  const newer = { ...feature, revision: feature.revision + 1, spec: { ...feature.spec, name: "Import from URL" } };
  await reply(page, 2, 200, snapshot([newer, processNode]));
  await row(page, feature.id).getByRole("button", { name: /^Import from URL/ }).waitFor();
  await panel(page).waitFor({ state: "detached" });
  await trigger(page).press("Enter");
  await reply(page, 1, 200, empty(estio));
  assert.equal(await panel(page).getByRole("heading", { name: "Current", exact: true }).count(), 0);
  assert.equal(await count(page), 3);
  const updated = subject(newer, "estio");
  await choose(page, "Estio", 3, updated);
  await reply(page, 3, 200, { ...empty(updated), openWork: { status: "verified", tasks: [older], proposals: [] } });
  await panel(page).getByText("These links passed verification. More work can exist.").waitFor();
  await panel(page).getByRole("button", { name: older.title }).waitFor();
  await panel(page).getByText("No verified proposal appears in this result.").waitFor();
});

test("overview rejects invalid HTTP responses and all six subject mismatches, with explicit recovery", async t => {
  const page = await start(t);
  await expand(page, processNode.id);
  const opener = trigger(page, processNode.id);
  await opener.press("Enter");
  const received = [
    { status: 201, value: empty(assigned) }, { status: 200, value: "invalid json", plain: true },
    { status: 200, value: { ...empty(assigned), internal: "Private internal" } },
    ...([
      { id: "op-43ed6c53-862a-4742-aa4d-99331f35e773" }, { revision: 1 }, { app: "substo", scope: "substo" },
      { id: feature.id, kind: "feature" }, { name: "Stale name" }, { scope: "both" },
    ] satisfies Partial<Subject>[]).map(change => ({ status: 200, value: ownerOverview.parse(empty({ ...assigned, ...change })) })),
    { status: 503, value: { error: "Product memory unavailable" } },
  ];
  for (const [i, response] of received.entries()) {
    await call(page, i + 1, url, command(assigned));
    await reply(page, i + 1, response.status, response.value, "plain" in response && response.plain);
    await panel(page).getByRole("alert").filter({ hasText: "Couldn’t load the product overview." }).waitFor();
    assert.equal(await panel(page).getByRole("heading", { name: "Current", exact: true }).count(), 0);
    assert.equal(await count(page), i + 2);
    await button(page, "Retry overview").press("Enter");
  }
  const i = received.length + 1;
  await call(page, i, url, command(assigned));
  await page.evaluate(i => window.dearBuildFixture.disconnect(i), i);
  await button(page, "Retry overview").press("Enter");
  await call(page, i + 1, url, command(assigned));
  await reply(page, i + 1, 400, { error: "Invalid product memory request" });
  await panel(page).getByRole("alert").filter({ hasText: /rejected this request/ }).waitFor();
  assert.equal(await button(page, "Retry overview").count(), 0);
  await button(page, "Close product overview").press("Enter");
  await opener.press("Enter");
  await panel(page).getByRole("alert").filter({ hasText: /rejected this request/ }).waitFor();
  assert.equal(await count(page), i + 2);
  const updated = { ...processNode, revision: processNode.revision + 1, spec: { ...processNode.spec, name: "Refresh saved sources" } };
  await page.clock.fastForward(15_000);
  await call(page, i + 2);
  await reply(page, i + 2, 200, snapshot([updated]));
  await row(page, updated.id).getByRole("button", { name: /^Refresh saved sources/ }).waitFor();
  await panel(page).waitFor({ state: "detached" });
  await opener.press("Enter");
  await call(page, i + 3, url, command(subject(updated, "estio")));
  await reply(page, i + 3, 200, empty(subject(updated, "estio")));
  await panel(page).getByText("Open work is unknown.").waitFor();
});

test("overview requires selection after a stale response and reevaluates the edition after rename", async t => {
  const page = await start(t);
  await expand(page);
  await trigger(page).press("Enter");
  await choose(page, "Estio", 1, estio);
  await reply(page, 1, 409, { error: "Product memory conflict" });
  await call(page, 2);
  await reply(page, 2, 503, {});
  await panel(page).getByText(/Refresh Product before selecting/).waitFor();
  await button(page, "Close product overview").press("Enter");
  await trigger(page).press("Enter");
  assert.equal(await count(page), 3);
  assert.equal(await panel(page).getByRole("button", { name: "Estio", exact: true }).count(), 0);
  await button(page, "Refresh Product").press("Enter");
  await call(page, 3);
  const renamed = { ...feature, revision: 4, spec: { ...feature.spec, name: "Save video URL", app: "substo" as const } };
  await reply(page, 3, 200, snapshot([renamed, processNode]));
  await row(page, feature.id).getByRole("button", { name: /^Save video URL/ }).waitFor();
  assert.equal(await panel(page).count(), 0);
  assert.equal(await count(page), 4);
  assert.equal(await page.evaluate(() => location.hash), "");
  await trigger(page).press("Enter");
  const updated = subject(renamed, "substo");
  await call(page, 4, url, command(updated));
  await reply(page, 4, 200, empty(updated));
  await panel(page).getByText("Save video URL · Substo", { exact: true }).waitFor();
  await panel(page).getByText("Open work is unknown.").waitFor();
});

test("even a late disabled response closes both overview and memory history", async t => {
  const page = await start(t);
  await expand(page);
  await trigger(page).press("Enter");
  await choose(page, "Estio", 1, estio);
  await button(page, "Decisions and feedback").press("Enter");
  assert.equal(await panel(page).count(), 0);
  await button(page, "Estio").press("Enter");
  const target = { subjectId: feature.id, nodeRevision: feature.revision, kind: "feature", app: "estio" };
  await call(page, 2, url, { action: "read", target, afterPosition: 0 });
  await reply(page, 2, 200, { target, items: [], related: [], nextPosition: null });
  await page.getByRole("textbox", { name: "Your exact words" }).fill("Private memory draft");
  await reply(page, 1, 404, { error: "Product memory disabled" });
  await page.getByText("Decisions and feedback are unavailable.", { exact: true }).waitFor();
  assert.equal(await trigger(page).count(), 0);
  assert.equal(await button(page, "Decisions and feedback").count(), 0);
  assert.doesNotMatch(await page.locator("body").textContent() ?? "", /Private memory draft/);
  await expand(page, processNode.id);
  assert.equal(await trigger(page, processNode.id).count(), 0);
  assert.equal(await count(page), 3);
});

for (const status of [401, 403]) {
  test(`late overview ${status} clears the workspace after another overview opens`, async t => {
    const page = await start(t);
    await expand(page);
    await trigger(page).press("Enter");
    await choose(page, "Estio", 1, estio);
    await choose(page, "Substo", 2, substo);
    await reply(page, 2, 200, empty(substo));
    await panel(page).getByText("Open work is unknown.").waitFor();
    await reply(page, 1, status, { error: "Raw denial" });
    await denied(page);
    await pollingStopped(page, 3);
  });
}
