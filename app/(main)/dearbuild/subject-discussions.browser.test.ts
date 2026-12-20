import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Page } from "playwright";
import type { OwnerDiscussions } from "@/lib/build/subject-discussions-api";
import type { OwnerOverview } from "@/lib/build/product-overview-api";
import type { Job } from "./progress";
import type { Talk } from "./talk";
import { call, denied, open, pollingStopped, reply } from "./offline-browser";

const memory = "/api/build/product-memory";
const feature = { id: "feature-library", revision: 3, spec: {
  kind: "feature", name: "Import video", purpose: "Preserve notes", app: "both", product: "studio", primaryArea: "Studio",
} } as const;
const assigned = { ...feature, id: "op-a3666ce5-cd5d-4c64-bc59-5e1bd90745ca",
  spec: { ...feature.spec, name: "Refresh library", kind: "process", app: "estio" } } as const;
const target = { id: feature.id, revision: 3, app: "estio" } as const;
const updatedAt = "2026-12-19T13:02:43.000Z";
const item = { talkId: "older:jobless", updatedAt, subjectRevision: 3, review: false };
const list: OwnerDiscussions = { target, status: "verified", truncated: false, items: [item] };
const plan = { subject: target, at: updatedAt, items: [], runId: "", started: [] };
const proposal = { ...plan, historyMore: true, runId: "plan-a", items: [{
  title: "Keep notes", reason: "Avoid loss", outcome: "Restore the notes", scope: ["app/library.ts"], acceptance: ["Notes stay"],
}] };
const talk: Talk = {
  id: item.talkId, title: "Private first message", updatedAt, plan, threadId: null, profile: null,
  error: null, state: "idle", messages: [{ id: "one", role: "owner", text: "Private transcript" }],
};
const cached = { ...talk, title: "Cached title", messages: [{ ...talk.messages[0], text: "Cached transcript" }] };
const snapshot = (talks: Talk[] = []) => ({
  nodes: [feature, assigned], edges: [], jobs: [], talks, pastTalks: [],
  control: { revision: 1, paused: false, worker: { lastSeenAt: new Date().toISOString() },
    profiles: [{ id: "allowed", enabled: true, tools: ["code-write"], taskTypes: ["review"] }] },
});
const overview = (node: typeof feature | typeof assigned, app: "estio" | "substo"): OwnerOverview => ({
  subject: { id: node.id, revision: node.revision, app, name: node.spec.name, kind: node.spec.kind, scope: node.spec.app },
  status: "unknown", reason: "no-accepted-memory", scopes: [
    { app, accepted: [], omitted: 0 }, ...(node === feature ? [{ app: "both" as const, accepted: [], omitted: 0 }] : []),
  ], openWork: { status: "unknown", tasks: [], proposals: [] }, release: { status: "unknown" },
});
const panel = (p: Page) => p.getByRole("region", { name: "Product overview" });
const sheet = (p: Page) => p.getByRole("dialog");
const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const trigger = (p: Page) => button(p, "Open discussions");
const opener = (p: Page) => panel(p).getByRole("button", { name: /^Discussion 1/ });
const count = (p: Page) => p.evaluate(() => window.dearBuildFixture.calls.length);
const detail = (p: Page, index: number, id = item.talkId) => call(p, index, "/api/build?talk=" + encodeURIComponent(id));
async function start(t: TestContext, options: { width?: number; talks?: Talk[]; process?: boolean; jobs?: Job[] } = {}) {
  const { page } = await open(t, { width: options.width });
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await call(page, 0);
  await reply(page, 0, 200, { ...snapshot(options.talks), jobs: options.jobs ?? [] });
  const node = options.process ? assigned : feature;
  const row = page.locator(`[id="item-${node.id}"]`);
  await row.locator("button[aria-controls^=detail-]").press("Enter");
  await button(page, "Product overview").press("Enter");
  if (!options.process) {
    assert.equal(await count(page), 1);
    await panel(page).getByRole("button", { name: "Estio" }).press("Enter");
  }
  await call(page, 1, memory, { action: "overview", target: { ...target, id: node.id } });
  await reply(page, 1, 200, overview(node, "estio"));
  await trigger(page).waitFor();
  assert.equal(await count(page), 2);
  return page;
}

async function show(page: Page, value = list, index = 2) {
  await trigger(page).press("Enter");
  await call(page, index, memory, { action: "discussions", target: value.target });
  await reply(page, index, 200, value);
  await opener(page).waitFor();
  assert.equal(await count(page), index + 1);
}
async function close(page: Page) {
  await page.keyboard.press("Escape");
  await sheet(page).waitFor({ state: "detached" });
  await page.clock.runFor(50);
  assert.ok(await opener(page).evaluate(e => document.activeElement === e));}

test("phone and keyboard retain Product, edition, scroll and reply drafts for a jobless discussion", async t => {
  const page = await start(t, { width: 390 });
  await page.clock.fastForward(15000);
  await call(page, 2);
  await reply(page, 2, 200, snapshot());
  await show(page, { ...list, items: [item, { ...item, talkId: "second" }] }, 3);
  const links = panel(page).getByRole("button", { name: /^Discussion [12] · Updated .*2026.*\d+:\d+.*Product revision 3/ });
  assert.equal(await links.count(), 2);
  assert.doesNotMatch(await links.allTextContents().then(x => x.join()), /older:|jobless|second|Private/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await page.keyboard.press("Tab");
  assert.ok(await opener(page).evaluate(e => document.activeElement === e));
  const position = await page.evaluate(() => window.scrollY);
  await page.keyboard.press("Enter");
  await detail(page, 4);
  await sheet(page).getByText(/Checking discussion/).waitFor();
  assert.ok(await sheet(page).evaluate(e => document.activeElement === e));
  await reply(page, 4, 200, talk);
  await sheet(page).getByText("Private transcript").waitFor();
  assert.equal(await sheet(page).getByRole("button", { name: /Start/ }).count(), 0);
  for (const key of ["Shift+Tab", "Tab", "Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    assert.ok(await sheet(page).evaluate(e => e.contains(document.activeElement)));
  }
  await sheet(page).getByRole("textbox").fill("Private reply draft");
  assert.ok(await sheet(page).evaluate(e => e.scrollWidth <= e.clientWidth));
  await close(page);
  assert.equal(await page.evaluate(() => window.scrollY), position);
  await panel(page).getByText("Import video · Estio").waitFor();
  await opener(page).press("Enter");
  await detail(page, 5);
  assert.equal(await sheet(page).getByRole("textbox").count(), 0);
  assert.doesNotMatch(await sheet(page).innerText(), /Private/);
  await reply(page, 5, 200, talk);
  assert.equal(await sheet(page).getByRole("textbox").inputValue(), "Private reply draft");
  await button(page, "Back to discussions").press("Enter");
  await sheet(page).waitFor({ state: "detached" });
  assert.equal(await count(page), 6);
  assert.equal(await page.evaluate(() => location.hash), "");
});

test("cached title and transcript cannot replace detail or a newer reply, including a late poll", async t => {
  const page = await start(t, { talks: [cached] });
  await show(page);
  await opener(page).press("Enter");
  await detail(page, 3);
  assert.doesNotMatch(await sheet(page).innerText(), /Cached|Private/);
  assert.equal(await sheet(page).getByRole("textbox").count(), 0);
  await reply(page, 3, 200, talk);
  await sheet(page).getByText("Private transcript").waitFor();
  await page.clock.runFor(4000);
  await detail(page, 4);
  await sheet(page).getByRole("textbox").fill("Keep my notes");
  await button(page, "Send").press("Enter");
  await call(page, 5, "/api/build", { action: "talk", text: "Keep my notes", talkId: talk.id });
  await reply(page, 5, 200, { ...talk, state: "queued", updatedAt: "2026-12-19T13:03:00.000Z",
    messages: [{ id: "two", role: "owner", text: "Keep my notes" }] });
  await call(page, 6);
  await reply(page, 6, 200, snapshot([cached]));
  await reply(page, 4, 200, { ...talk, state: "archived" });
  await sheet(page).getByText("Keep my notes", { exact: true }).waitFor();
  assert.doesNotMatch(await sheet(page).innerText(), /Cached|Private transcript/);
  assert.equal(await sheet(page).getByRole("textbox").inputValue(), "");
  await close(page);
  assert.equal(await count(page), 7);
});

test("a process list reports unknown, incomplete and invalid results without accepting partial data", async t => {
  const page = await start(t, { process: true });
  const selected = { ...target, id: assigned.id };
  const input = { action: "discussions", target: selected };
  await trigger(page).press("Enter");
  await call(page, 2, memory, input);
  await reply(page, 2, 200, { target: selected, status: "unknown", truncated: false, items: [] });
  await panel(page).getByText(/No verified link was found/).waitFor();
  await trigger(page).press("Escape");
  await trigger(page).press("Enter");
  await call(page, 3, memory, input);
  await reply(page, 3, 200, { target: selected, status: "review", truncated: true, items: [] });
  await panel(page).getByText(/search reached its limit/).waitFor();
  await trigger(page).press("Enter");
  await trigger(page).press("Enter");
  const valid = { ...list, target: selected };
  const invalid = [
    { status: 201, value: valid }, { status: 200, value: list },
    { status: 200, value: { ...valid, target: { ...selected, app: "substo" } } },
    { status: 200, value: { ...valid, target: { ...selected, revision: 2 } } },
    { status: 200, value: { ...valid, items: [item, { ...item, talkId: "job:other" }] } },
    { status: 200, value: { ...valid, items: [{ ...item, title: "Private title" }] } },
    { status: 200, value: { ...valid, items: [item, item] } },
    { status: 200, value: { ...valid, truncated: true } },
    { status: 503, value: { error: "Product memory unavailable" } },
  ];
  for (const [offset, { status, value }] of invalid.entries()) {
    await call(page, offset + 4, memory, input);
    await reply(page, offset + 4, status, value);
    await panel(page).getByRole("alert").filter({ hasText: /Couldn’t load open/ }).waitFor();
    assert.equal(await opener(page).count(), 0);
    await button(page, "Retry discussions").press("Enter");
  }
  const i = invalid.length + 4;
  await call(page, i, memory, input);
  await page.evaluate(i => window.dearBuildFixture.disconnect(i), i);
  await button(page, "Retry discussions").press("Enter");
  await call(page, i + 1, memory, input);
  await reply(page, i + 1, 400, { error: "Invalid product memory request" });
  await panel(page).getByRole("alert").filter({ hasText: /rejected this request/ }).waitFor();
  await trigger(page).press("Enter");
  await trigger(page).press("Enter");
  assert.equal(await button(page, "Retry discussions").count(), 0);
  assert.equal(await count(page), i + 2);
});

test("a fresh selection is required after a list conflict, without taking a newer revision", async t => {
  const page = await start(t);
  await trigger(page).press("Enter");
  await call(page, 2, memory, { action: "discussions", target });
  await reply(page, 2, 409, { error: "Product memory conflict" });
  await call(page, 3);
  await reply(page, 3, 503, {});
  await button(page, "Refresh Product").press("Enter");
  await call(page, 4);
  await reply(page, 4, 200, snapshot());
  await panel(page).getByText(/select the current record again/).waitFor();
  await panel(page).getByText("Import video · Estio").waitFor();
  assert.equal(await trigger(page).count(), 0);
  assert.equal(await count(page), 5);
});

for (const reason of ["older revision", "list", "detail", "poll"] as const) {
  test(`${reason} review blocks replies, Start, history and archive across later detail`, async t => {
    const page = await start(t);
    const revision = reason === "older revision" ? 2 : 3;
    const review = reason === "list" || revision === 2;
    await show(page, { ...list, status: "review", truncated: true, items: [{ ...item, subjectRevision: revision, review }] });
    await panel(page).getByText(/search reached its limit/).waitFor();
    await opener(page).press("Enter");
    await detail(page, 3);
    const ready = { ...talk, threadId: "first-thread", plan: { ...proposal, subject: { ...target, revision } } };
    const flagged = { ...ready, plan: { ...ready.plan, subjectReview: true } };
    await reply(page, 3, 200, reason === "detail" ? flagged : ready);
    await sheet(page).getByText("Private transcript").waitFor();
    if (reason === "poll") {
      await sheet(page).getByRole("button", { name: "Start it" }).waitFor();
      await page.clock.runFor(4000);
      await detail(page, 4);
      await reply(page, 4, 200, flagged);
    }
    await sheet(page).getByText(/Review required/).waitFor();
    const index = reason === "poll" ? 5 : 4;
    await page.clock.runFor(4000);
    await detail(page, index);
    await reply(page, index, 200, { ...ready, messages: [{ id: "latest", role: "agent", text: "Still readable" }] });
    await sheet(page).getByText("Still readable").waitFor();
    await sheet(page).getByText(/Review required/).waitFor();
    assert.equal(await sheet(page).getByRole("textbox").count(), 0);
    assert.equal(await sheet(page).getByRole("button", { name: /Start|Send|Done with|Reopen|Load earlier/ }).count(), 0);
    assert.equal(await sheet(page).getByRole("link").count(), 0);
    await close(page);
    await panel(page).getByRole("button", { name: /Discussion 1.*Review required/ }).waitFor();
    assert.equal(await count(page), index + 1);
  });
}

test("all changed or unavailable destinations require a fresh selection and never dispatch a command", async t => {
  const page = await start(t, { talks: [cached] });
  const mismatches = [
    { id: "another" }, { plan: null }, { plan: { ...plan, subject: undefined } },
    ...[{ id: "other" }, { revision: 2 }, { app: "substo" }].map(patch => ({ plan: { ...plan, subject: { ...target, ...patch } } })),
    { state: "archived" }, { state: "execution" }, { state: "unrecognized" },
    { plan: { ...plan, archived: { at: updatedAt, reason: "Done", by: "owner" } } },
    { plan: { ...plan, executionJobId: "job" } }, { updatedAt: "2026-12-19T13:02:42.999Z" },
    { messages: [{}] }, { plan: { ...plan, subjectReview: false } },
  ];
  let i = 2;
  for (const { status, value } of [
    ...mismatches.map(patch => ({ status: 200, value: { ...talk, ...patch } })),
    { status: 201, value: talk }, { status: 409, value: { error: "Private failure" } },
  ]) {
    if (i > 2) {
      await button(page, "Close product overview").press("Enter");
      await button(page, "Product overview").press("Enter");
      await panel(page).getByRole("button", { name: "Estio" }).press("Enter");
      await call(page, i, memory, { action: "overview", target });
      await reply(page, i++, 200, overview(feature, "estio"));
    }
    await show(page, list, i++);
    await opener(page).press("Enter");
    await detail(page, i);
    await reply(page, i++, status, value);
    await call(page, i);
    await reply(page, i++, 200, snapshot([cached]));
    await sheet(page).waitFor({ state: "detached" });
    await panel(page).getByText(/select the current record again/).waitFor();
    assert.doesNotMatch(await panel(page).innerText(), /Private|Cached/);
    assert.equal(await count(page), i);
  }
});

test("late list successes cannot follow an edition change and a disabled list closes an open sheet", async t => {
  const page = await start(t);
  await trigger(page).press("Enter");
  await call(page, 2, memory, { action: "discussions", target });
  await trigger(page).press("Enter");
  await trigger(page).press("Enter");
  await call(page, 3, memory, { action: "discussions", target });
  const selected = { ...target, app: "substo" as const };
  await panel(page).getByRole("button", { name: "Substo" }).press("Enter");
  await call(page, 4, memory, { action: "overview", target: selected });
  await reply(page, 4, 200, overview(feature, "substo"));
  await reply(page, 2, 200, list);
  assert.equal(await opener(page).count(), 0);
  await show(page, { ...list, target: selected }, 5);
  await opener(page).press("Enter");
  await detail(page, 6);
  await reply(page, 6, 200, { ...talk, plan: { ...plan, subject: selected } });
  await sheet(page).getByRole("textbox").fill("Private draft");
  await page.clock.runFor(4000);
  await detail(page, 7);
  await reply(page, 3, 404, { error: "Product memory disabled" });
  await sheet(page).waitFor({ state: "detached" });
  await reply(page, 7, 200, talk);
  assert.equal(await button(page, "Product overview").count(), 0);
  assert.equal(await button(page, "Decisions and feedback").count(), 0);
  await page.clock.runFor(5000);
  assert.equal(await count(page), 8);
});

test("a rename during a detail read removes the sheet and cannot adopt a new revision", async t => {
  const page = await start(t);
  await show(page);
  await opener(page).press("Enter");
  await detail(page, 3);
  await page.clock.fastForward(15000);
  await call(page, 4);
  await reply(page, 4, 200, { ...snapshot(), nodes: [
    { ...feature, revision: 4, spec: { ...feature.spec, name: "Save video URL" } },
  ] });
  await sheet(page).waitFor({ state: "detached" });
  await reply(page, 3, 200, talk);
  assert.equal(await panel(page).count(), 0);
  assert.equal(await sheet(page).count(), 0);
  await page.getByRole("button", { name: /^Save video URL/ }).waitFor();
  assert.equal(await count(page), 5);
});

test("a previous open and a late poll cannot replace the last valid result or bypass a later conflict", async t => {
  const page = await start(t);
  await show(page);
  await opener(page).press("Enter");
  await detail(page, 3);
  await close(page);
  await opener(page).press("Enter");
  await detail(page, 4);
  await reply(page, 4, 200, talk);
  await reply(page, 3, 200, { ...cached, id: "another" });
  await sheet(page).getByText("Private transcript").waitFor();
  await page.clock.runFor(8000);
  await detail(page, 5);
  await detail(page, 6);
  await reply(page, 6, 200, { ...talk, state: "waiting", messages: [{ id: "new", role: "agent", text: "Which notes?" }] });
  await reply(page, 5, 200, cached);
  await sheet(page).getByText("Which notes?").waitFor();
  await page.clock.runFor(4000);
  await detail(page, 7);
  await reply(page, 7, 200, { ...talk, plan: { ...plan, subject: { ...target, app: "substo" } } });
  await call(page, 8);
  await reply(page, 8, 200, snapshot());
  await sheet(page).waitFor({ state: "detached" });
  assert.equal(await trigger(page).count(), 0);
  assert.equal(await count(page), 9);
});

test("only explicit Start sends the saved run and a conflicting write requires fresh selection", async t => {
  const page = await start(t);
  await show(page);
  await opener(page).press("Enter");
  await detail(page, 3);
  const ready = { ...talk, threadId: "first-thread", plan: proposal };
  await reply(page, 3, 200, ready);
  await button(page, "Start it").press("Enter");
  await call(page, 4, "/api/build", { action: "talk-start", id: talk.id, runId: proposal.runId });
  await page.clock.runFor(4000);
  assert.equal(await count(page), 5);
  await reply(page, 4, 200, { ...ready, threadId: "changed-thread" });
  await call(page, 5);
  await reply(page, 5, 200, snapshot());
  await sheet(page).waitFor({ state: "detached" });
  await panel(page).getByText(/select the current record again/).waitFor();
  assert.equal(await count(page), 6);
});

for (const status of [401, 403]) {
  test(`late ${status} after closing a ${status === 401 ? "list" : "detail"} removes the newer sheet`, async t => {
    const page = await start(t);
    if (status === 401) {
      await trigger(page).press("Enter");
      await call(page, 2, memory, { action: "discussions", target });
      await trigger(page).press("Enter");
      await show(page, list, 3);
    } else {
      await show(page);
      await opener(page).press("Enter");
      await detail(page, 3);
      await close(page);
    }
    await opener(page).press("Enter");
    await detail(page, 4);
    await reply(page, 4, 200, talk);
    await sheet(page).getByRole("textbox").fill("Private draft");
    await reply(page, status === 401 ? 2 : 3, status, { error: "Raw denial" });
    await denied(page);
    await pollingStopped(page, 5);
  });
}

test("a later workspace snapshot can block a changed destination but never supply its transcript", async t => {
  const page = await start(t, { talks: [cached] });
  await show(page);
  await opener(page).press("Enter");
  await detail(page, 3);
  await reply(page, 3, 200, talk);
  await sheet(page).getByRole("textbox").fill("Private draft");
  await page.clock.fastForward(15000);
  await call(page, 4);
  await detail(page, 5);
  await reply(page, 4, 200, snapshot([{ ...cached, plan: { ...plan, subject: { ...target, id: "another" } } }]));
  await call(page, 6);
  await reply(page, 5, 200, talk);
  await reply(page, 6, 200, snapshot());
  await sheet(page).waitFor({ state: "detached" });
  await panel(page).getByText(/couldn’t verify this discussion/).waitFor();
  assert.equal(await count(page), 7);
});

test("reopening during a write waits for a new detail and ignores a late command result", async t => {
  const page = await start(t);
  await show(page);
  await opener(page).press("Enter");
  await detail(page, 3);
  await reply(page, 3, 200, talk);
  await sheet(page).getByRole("textbox").fill("Original reply");
  await button(page, "Send").press("Enter");
  await call(page, 4, "/api/build", { action: "talk", text: "Original reply", talkId: talk.id });
  await close(page);
  await opener(page).press("Enter");
  await sheet(page).getByText(/Checking discussion/).waitFor();
  await page.clock.runFor(4000);
  assert.equal(await count(page), 5);
  await reply(page, 4, 200, cached);
  await detail(page, 5);
  assert.doesNotMatch(await sheet(page).innerText(), /Cached/);
  await reply(page, 5, 200, { ...talk, plan: { ...plan, subjectReview: true } });
  await sheet(page).getByText(/Review required/).waitFor();
  assert.equal(await sheet(page).getByRole("textbox").count(), 0);
  assert.equal(await count(page), 6);
});

test("list review withholds both individual approvals and stays in force in ordinary Talk", async t => {
  const job: Job = {
    id: "job-bound", key: "talk-older:jobless-abcdef01-0", state: "proposed", revision: 1,
    createdAt: updatedAt, updatedAt, checkpoint: { talkId: talk.id }, attempt: null,
    spec: { ...proposal.items[0], nodeIds: [feature.id], baseRevision: "a".repeat(40),
      endpoint: "review", taskType: "review", profileId: "allowed", quality: 2, tools: ["git-read"], owner: "estio-build" },
  };
  const page = await start(t, { talks: [{ ...talk, threadId: "planning", plan: proposal }], jobs: [job] });
  await page.locator("#item-feature-library").getByRole("button", { name: /^Keep notes/ }).press("Enter");
  assert.equal(await button(page, "Start").count(), 2);
  await show(page, { ...list, status: "review", items: [{ ...item, review: true }] });
  assert.equal(await button(page, "Start").count(), 0);
  await page.getByRole("region", { name: "Talk to DearBuild" }).getByRole("button", { name: /Private first message/ }).press("Enter");
  await sheet(page).getByText("Private transcript").waitFor();
  assert.equal(await sheet(page).getByRole("textbox").count(), 0);
  assert.equal(await sheet(page).getByRole("button", { name: /Start|Done with|Load earlier/ }).count(), 0);
  assert.equal(await count(page), 3);
});
