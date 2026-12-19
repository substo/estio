import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Page } from "playwright";
import { call, denied, open, origin, pollingStopped, reply } from "./offline-browser";
import { subjectConflict } from "@/lib/build/talk-subject";
import { workspaceNode, type WorkspaceNode } from "@/lib/build/workspace-view";
import type { OwnerMemoryPage, OwnerMemoryRequest, OwnerMemoryTarget } from "@/lib/build/product-memory-api";
import type { Job } from "./progress";
import type { Talk } from "./talk";

const transcript = "Private conversation transcript";
const mapEntry = "Private feature fixture";
const memory = "Private memory fixture";
const filePaths = ["src/one.ts", "src/two.ts"];
const docPaths = ["one.md", "two.md"];
const at = "2026-12-19T12:00:00.000Z";
const activeTalk: Talk = {
  id: "active", title: "Private active conversation", state: "thinking", threadId: null,
  profile: null, messages: [{ id: "message", role: "owner", text: transcript }],
  plan: null, error: null, updatedAt: at,
};
const archivedTalk: Talk = { ...activeTalk, id: "past", title: "Private archived conversation", state: "archived" };
const node: WorkspaceNode = {
  id: "fixture-feature", revision: 1,
  spec: { name: mapEntry, purpose: "Fixture purpose", kind: "feature", product: "studio", app: "both" },
};
const job: Job = {
  id: "job", key: "job", revision: 1, state: "review", createdAt: at, updatedAt: at, attempt: null,
  spec: {
    title: "Private job fixture", outcome: "Fixture result", reason: "Fixture reason",
    scope: filePaths, nodeIds: [node.id], acceptance: ["Review"], baseRevision: "a".repeat(40),
    endpoint: "review", taskType: "review", profileId: "fixture", quality: 2, tools: ["git-read"], owner: "estio-build",
  },
  checkpoint: {
    t3: { threadId: "fixture-thread" },
    review: filePaths.map(path => ({ path, change: "added", size: 20 })),
  },
};
const snapshot = {
  control: { paused: false, revision: 1, profiles: [], worker: {
    memory: [{ id: "note", kind: "note", text: memory, at }],
    docs: { files: docPaths.map(path => ({ path, size: 20 })) },
  } },
  nodes: [node], edges: [], jobs: [job], talks: [activeTalk], pastTalks: [archivedTalk],
};
const empty = { control: null, nodes: [], edges: [], jobs: [] };

async function populate(page: Page, data = snapshot) {
  await call(page, 0);
  await reply(page, 0, 200, data);
  await page.getByText(mapEntry, { exact: true }).waitFor();
}

test("an older snapshot denial clears private content, blocks a late success, and permits a fresh document", async t => {
  const { page, documents } = await open(t, { width: 390 });
  await populate(page);
  await page.getByText(`${job.spec.title} is ready`, { exact: true }).waitFor();
  await page.getByText("Playbook: how the agents work").click();
  await page.locator("summary").filter({ hasText: "Product memory · 1" }).click();
  await page.getByText(memory, { exact: true }).waitFor();
  const opener = page.getByRole("button", { name: activeTalk.title, exact: false });
  await opener.press("Enter");
  await page.getByRole("dialog").getByText(transcript, { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  assert.equal(await opener.evaluate(el => el === document.activeElement), true);
  await opener.press("Enter");
  await page.getByRole("dialog").getByText(transcript, { exact: true }).waitFor();
  await page.getByRole("textbox", { name: "Message" }).fill("private draft");

  for (let i = 1; i <= 3; i++) {
    await page.clock.runFor(3000);
    await call(page, i);
  }
  await reply(page, 3, 200, snapshot);
  await reply(page, 1, 403, "Raw denial body", true);
  await denied(page);
  await reply(page, 2, 200, snapshot);
  await pollingStopped(page, 4);
  await denied(page);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);

  const reload = page.getByRole("button", { name: "Reload DearBuild" });
  await Promise.all([page.waitForNavigation(), reload.press("Enter")]);
  assert.equal(documents(), 2);
  assert.equal(page.url(), origin + "/dearbuild");
  await call(page, 0);
  await reply(page, 0, 200, empty);
  await page.getByText("Nothing here yet.", { exact: false }).waitFor();
  assert.equal(await page.getByRole("alert").count(), 0);
  assert.equal(await page.getByRole("dialog").count(), 0);
});

test("snapshot 500 and transport failures retain the workspace and allow retry", async t => {
  const { page } = await open(t);
  await populate(page, { ...snapshot, talks: [] });
  await page.clock.runFor(15000);
  await call(page, 1);
  await reply(page, 1, 500, { error: "Fixture outage" });
  const warning = page.getByRole("status").filter({ hasText: "The workspace shows the last loaded data." });
  await warning.waitFor();
  await page.getByText(mapEntry, { exact: true }).waitFor();
  const retry = page.getByRole("button", { name: "Retry refresh" });
  await retry.click();
  await call(page, 2);
  await page.evaluate(() => window.dearBuildFixture.disconnect(2));
  await page.getByText(mapEntry, { exact: true }).waitFor();
  await warning.waitFor();
  await retry.click();
  await call(page, 3);
  await reply(page, 3, 200, empty);
  await warning.waitFor({ state: "detached" });
  await page.getByText("Nothing here yet.", { exact: false }).waitFor();
});

test("a queue command denial prevents the fallback refresh", async t => {
  const { page } = await open(t);
  await populate(page);
  await page.getByRole("button", { name: "Pause queue" }).click();
  await call(page, 1, "/api/build", { action: "pause", paused: true });
  await reply(page, 1, 403, { error: "Raw denial" });
  await denied(page);
  await pollingStopped(page, 2);
});

test("a transcript refresh retains an open archive during a 500 and discards it on a 401", async t => {
  const { page } = await open(t);
  await populate(page, { ...snapshot, talks: [] });
  await page.getByRole("button", { name: "Past conversations · 1" }).click();
  await page.getByRole("button", { name: archivedTalk.title, exact: false }).click();
  await call(page, 1, "/api/build?talk=past");
  await reply(page, 1, 200, archivedTalk);
  const dialog = page.getByRole("dialog", { name: archivedTalk.title });
  await dialog.getByText(transcript, { exact: true }).waitFor();
  await page.clock.runFor(4000);
  await call(page, 2, "/api/build?talk=past");
  await reply(page, 2, 500, { error: "Fixture outage" });
  await dialog.getByRole("alert").getByText("Fixture outage").waitFor();
  await dialog.getByText(transcript, { exact: true }).waitFor();
  await page.clock.runFor(4000);
  await call(page, 3, "/api/build?talk=past");
  await reply(page, 3, 401, "Raw denial", true);
  await denied(page);
  await pollingStopped(page, 4);
});

test("a denied Talk reply clears the transcript and draft", async t => {
  const { page } = await open(t);
  await populate(page);
  await page.getByRole("button", { name: activeTalk.title, exact: false }).click();
  await page.getByRole("dialog").getByText(transcript, { exact: true }).waitFor();
  await page.getByRole("textbox", { name: "Message" }).fill("private submitted reply");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await call(page, 1, "/api/build", { action: "talk", talkId: activeTalk.id, text: "private submitted reply" });
  await reply(page, 1, 403, { error: "Raw denial" });
  await denied(page);
  await pollingStopped(page, 2);
});

test("a late new Talk success cannot reopen the sheet or refresh the workspace after denial", async t => {
  const { page } = await open(t);
  await populate(page);
  await page.getByRole("button", { name: "Talk to DearBuild", exact: true }).click();
  await page.getByRole("textbox", { name: "Message" }).fill("private submitted topic");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await call(page, 1, "/api/build", { action: "talk", text: "private submitted topic" });
  await page.clock.runFor(3000);
  await call(page, 2);
  await reply(page, 2, 403, { error: "Raw denial" });
  await denied(page);
  await reply(page, 1, 200, { ...activeTalk, id: "late", title: "late response" });
  await pollingStopped(page, 3);
  await denied(page);
});

test("denial opening a task conversation clears the workspace", async t => {
  const { page } = await open(t);
  await populate(page);
  const needsYou = page.locator("section").filter({ has: page.getByRole("heading", { name: /^Needs you/ }) });
  await needsYou.getByRole("button", { name: "Open conversation" }).click();
  await call(page, 1, "/api/build", { action: "talk-job", id: job.id });
  await reply(page, 1, 401, "Raw denial", true);
  await denied(page);
});

test("denial opening a second Playbook document clears the first document and workspace", async t => {
  const { page } = await open(t);
  await populate(page);
  await page.getByText("Playbook: how the agents work").click();
  await page.getByRole("button", { name: docPaths[0], exact: true }).click();
  await call(page, 1, "/api/build?doc=one.md");
  await reply(page, 1, 200, { path: docPaths[0], text: "Private guidance body" });
  await page.getByText("Private guidance body", { exact: true }).waitFor();
  await page.getByRole("button", { name: docPaths[1], exact: true }).click();
  await call(page, 2, "/api/build?doc=two.md");
  await reply(page, 2, 403, { error: "Raw denial" });
  await denied(page);
});

test("denial opening a second review file clears task and file details", async t => {
  const { page } = await open(t);
  await populate(page);
  await page.getByRole("button", { name: /New src\/one.ts/ }).click();
  await call(page, 1, "/api/build?job=job&file=src%2Fone.ts");
  await reply(page, 1, 200, { text: "Private file body" });
  await page.getByText("Private file body", { exact: true }).waitFor();
  await page.getByRole("button", { name: /New src\/two.ts/ }).click();
  await call(page, 2, "/api/build?job=job&file=src%2Ftwo.ts");
  await reply(page, 2, 401, "Raw denial", true);
  await denied(page);
});

test("Design denial removes the record action and does not refresh the route", async t => {
  const { page } = await open(t, { design: true });
  const record = page.getByRole("button", { name: "Record Form for this project" });
  await record.click();
  await call(page, 0, "/api/build", { action: "design-system", id: "form" });
  await reply(page, 0, 403, "Raw denial", true);
  await denied(page);
  assert.equal(await record.count(), 0);
  assert.equal(await page.getByRole("link", { name: "Design", exact: true }).getAttribute("aria-current"), "page");
  assert.equal(await page.evaluate(() => window.dearBuildFixture.refreshes), 0);
});

const estioFeature = workspaceNode({
  id: "feature-original", revision: 3,
  spec: {
    name: "Import video", purpose: "Keep notes on duplicate URLs.", kind: "feature", app: "estio", product: "studio",
    naming: "owner", intent: "Keep notes", observed: "Fixture", journey: "Paste a URL",
    sourceRefs: [], sourceRevision: "r1", checks: [], coverage: "confirmed", freshness: "unknown",
    productIdentity: { version: 1, primaryArea: "Studio", confirmations: [{ revision: 3, at, actorId: "private-confirmer",
      previousName: "Private former name", aliases: ["Private alias"], priorKeys: ["area:private-key"] }] },
  },
});
const substoFeature: WorkspaceNode = {
  ...estioFeature, id: "feature-substo", revision: 9, spec: { ...estioFeature.spec, name: "Add source", app: "substo" },
};
const processNode: WorkspaceNode = {
  id: "op-a3666ce5-cd5d-4c64-bc59-5e1bd90745ca", revision: 6,
  spec: { name: "Refresh library", purpose: "Update saved sources on the schedule.", kind: "process", app: "both", product: "studio", primaryArea: "Studio" },
};
const inferredProcess: WorkspaceNode = {
  id: "file-cron-refresh", revision: 1,
  spec: { name: "Cron route", purpose: "Route from the inventory.", kind: "resource", app: "both", product: "studio", sourceRefs: ["app/api/cron/refresh-library/route.ts"] },
};
const unconfirmedFeature: WorkspaceNode = {
  id: "feature-legacy", revision: 4,
  spec: { name: "Legacy feature", purpose: "Old coverage mark.", kind: "feature", app: "estio", product: "studio", coverage: "confirmed" },
};
const binding = { id: estioFeature.id, revision: estioFeature.revision, app: "estio" } as const;
const emptyPlan = { runId: "", items: [], started: [], at, subject: binding };
const readyPlan = { ...emptyPlan, runId: "first-plan", items: [{
  title: "Keep duplicate notes", outcome: "Keep original notes", reason: "Preserve human input", scope: filePaths, acceptance: ["Notes stay"],
}] };
const readyTalk: Talk = { ...activeTalk, state: "idle", plan: readyPlan };
const proposed: Job = {
  ...job, id: "job-bound", key: "talk-active-abcdef01-0", state: "proposed", checkpoint: null,
  spec: { ...job.spec, title: "Bound task", nodeIds: [estioFeature.id] },
};
const genericJob = { ...proposed, id: "job-general", key: "free-job", spec: { ...proposed.spec, title: "General task", nodeIds: [] } };

function subjectSnapshot(changes: { nodes?: WorkspaceNode[]; jobs?: Job[]; talks?: Talk[]; pastTalks?: Talk[] } = {}) {
  return {
    ...snapshot,
    control: { ...snapshot.control, profiles: ["reviewer", "other"].map(id => ({
      id, model: id, enabled: true, taskTypes: ["review"], tools: ["git-read", "code-write"],
    })), worker: { ...snapshot.control.worker, lastSeenAt: new Date().toISOString() } },
    nodes: [estioFeature, substoFeature, processNode, inferredProcess, unconfirmedFeature], jobs: [], talks: [], pastTalks: [],
    ...changes,
  };
}

async function loadSubjects(page: Page, data = subjectSnapshot()) {
  await call(page, 0);
  await reply(page, 0, 200, data);
  await productRow(page, estioFeature.id).getByText(estioFeature.spec.name, { exact: true }).waitFor();
}

const productRow = (page: Page, id: string) => page.locator(`[id="item-${id}"]`);
const sheet = (page: Page) => page.getByRole("dialog");
const messageBox = (page: Page) => sheet(page).getByRole("textbox", { name: "Message" });
const sendButton = (page: Page) => sheet(page).getByRole("button", { name: "Send", exact: true });
const subjectBox = (page: Page) => sheet(page).getByRole("group", { name: "Product subject" });
const talkList = (page: Page) => page.getByRole("region", { name: "Talk to DearBuild" });

async function askProduct(page: Page, id: string, keyboard = false) {
  const row = productRow(page, id);
  const toggle = row.getByRole("button", { expanded: false }).first();
  if (await row.getByRole("button", { expanded: true }).count() === 0) {
    if (keyboard) await toggle.press("Enter");
    else await toggle.click();
  }
  const ask = row.getByRole("button", { name: "Ask or change something" });
  if (keyboard) await ask.press("Enter");
  else await ask.click();
}

async function startGeneralTalk(page: Page) {
  await page.getByRole("button", { name: "Talk to DearBuild", exact: true }).click();
  await sheet(page).waitFor();
}

async function closeTalk(page: Page) {
  await page.keyboard.press("Escape");
  await sheet(page).waitFor({ state: "detached" });
}

test("a confirmed feature uses the reviewed ID and revision through text edits, then replies without a subject", async t => {
  const { page } = await open(t);
  await loadSubjects(page, subjectSnapshot({ nodes: [estioFeature, substoFeature, {
    ...estioFeature, id: "feature-same-estio-name", revision: 20,
  }] }));
  await page.getByRole("combobox", { name: "App", exact: true }).selectOption("estio");
  assert.equal(await productRow(page, substoFeature.id).count(), 0);
  await askProduct(page, estioFeature.id);
  await subjectBox(page).getByText("Import video · Estio", { exact: true }).waitFor();
  await subjectBox(page).getByText("Record feature-original · Revision 3", { exact: true }).waitFor();
  assert.doesNotMatch(await sheet(page).textContent() ?? "", /private-confirmer|Private former name|Private alias|area:private-key/);
  const text = 'About "Add source": Keep the original notes.';
  await messageBox(page).fill(text);
  await sheet(page).getByRole("combobox", { name: "Model for this conversation" }).selectOption("reviewer");
  await messageBox(page).press("Control+Enter");
  await call(page, 1, "/api/build", { action: "talk", text, profileId: "reviewer", subject: binding });
  const created = { ...readyTalk, title: "New bound Talk", plan: emptyPlan };
  await reply(page, 1, 200, created);
  await call(page, 2);
  await reply(page, 2, 200, subjectSnapshot({ talks: [created] }));
  await sheet(page).getByText(transcript, { exact: true }).waitFor();
  assert.equal(await sheet(page).getByRole("button", { name: /^Start/ }).count(), 0);
  assert.equal(await sheet(page).getByText(/^Plan ·/).count(), 0);
  await messageBox(page).fill("Please keep the original revision.");
  await sendButton(page).click();
  await call(page, 3, "/api/build", { action: "talk", talkId: created.id, text: "Please keep the original revision." });
});

test("a shared process honors the edition filter and uses its assigned ID despite a matching inferred name", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await page.getByRole("combobox", { name: "App", exact: true }).selectOption("substo");
  await askProduct(page, processNode.id);
  await subjectBox(page).getByText("Refresh library · Substo", { exact: true }).waitFor();
  assert.equal(await subjectBox(page).getByRole("combobox", { name: "Edition" }).inputValue(), "substo");
  await messageBox(page).fill("Check the refresh schedule.");
  await sendButton(page).click();
  await call(page, 1, "/api/build", { action: "talk", text: "Check the refresh schedule.",
    subject: { id: processNode.id, revision: 6, app: "substo" } });
});

test("a shared subject requires a keyboard edition choice on a phone and can be removed explicitly", async t => {
  const { page } = await open(t, { width: 390 });
  const name = "Long name " + "X".repeat(150);
  await loadSubjects(page, subjectSnapshot({ nodes: [estioFeature, { ...processNode, spec: { ...processNode.spec, name } }] }));
  await askProduct(page, processNode.id, true);
  const edition = subjectBox(page).getByRole("combobox", { name: "Edition" });
  await edition.waitFor();
  await page.waitForFunction(() => document.activeElement?.tagName === "SELECT");
  assert.equal(await edition.inputValue(), "");
  assert.equal(await sendButton(page).isDisabled(), true);
  await messageBox(page).fill("Private draft for the shared process.");
  await messageBox(page).press("Control+Enter");
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 1);
  await edition.press("ArrowDown");
  assert.equal(await edition.inputValue(), "estio");
  await page.waitForFunction(() => document.querySelector("[role=dialog]")?.textContent?.includes("· Estio"));
  const bounds = await sheet(page).evaluate(el => ({ width: el.clientWidth, scroll: el.scrollWidth, viewport: innerWidth }));
  assert.deepEqual(bounds, { width: bounds.width, scroll: bounds.width, viewport: 390 });
  await page.getByRole("button", { name: "Close", exact: true }).focus();
  await page.keyboard.press("Tab");
  assert.equal(await subjectBox(page).getByRole("button", { name: "Remove subject" }).evaluate(el => el === document.activeElement), true);
  await page.keyboard.press("Shift+Tab");
  assert.equal(await page.getByRole("button", { name: "Close", exact: true }).evaluate(el => el === document.activeElement), true);
  await messageBox(page).press("Control+Enter");
  await call(page, 1, "/api/build", { action: "talk", text: "Private draft for the shared process.",
    subject: { id: processNode.id, revision: 6, app: "estio" } });
  await reply(page, 1, 503, { error: "Temporary outage" });
  await sheet(page).getByRole("alert").getByText("Temporary outage").waitFor();
  await closeTalk(page);
  const ask = productRow(page, processNode.id).getByRole("button", { name: "Ask or change something" });
  assert.equal(await ask.evaluate(el => el === document.activeElement), true);
  await ask.press("Enter");
  await messageBox(page).fill("Send the same text without a subject.");
  await subjectBox(page).getByRole("button", { name: "Remove subject" }).press("Enter");
  assert.equal(await subjectBox(page).count(), 0);
  assert.equal(await messageBox(page).inputValue(), "Send the same text without a subject.");
  assert.equal(await messageBox(page).evaluate(el => el === document.activeElement), true);
  await messageBox(page).press("Control+Enter");
  await call(page, 2, "/api/build", { action: "talk", text: "Send the same text without a subject." });
});

test("coverage, an inferred process and free text cannot attach a confirmed subject", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await page.getByRole("group", { name: "Status" }).getByRole("button", { name: /^Done/ }).click();
  for (const [i, id] of [unconfirmedFeature.id, "process:refresh-library", null].entries()) {
    if (id) await askProduct(page, id);
    else await startGeneralTalk(page);
    assert.equal(await subjectBox(page).count(), 0);
    const text = "About Import video and Refresh library.";
    await messageBox(page).fill(text);
    await sendButton(page).click();
    await call(page, i + 1, "/api/build", { action: "talk", text });
    await reply(page, i + 1, 500, { error: "Temporary outage" });
    await sheet(page).getByRole("alert").getByText("Temporary outage").waitFor();
    assert.equal(await messageBox(page).inputValue(), text);
    await closeTalk(page);
  }
});

test("a temporary failure keeps the draft and binding and a subject conflict requires review and explicit reselection", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await askProduct(page, estioFeature.id);
  const draft = "Keep this draft through review.";
  await messageBox(page).fill(draft);
  await sheet(page).getByRole("combobox", { name: "Model for this conversation" }).selectOption("reviewer");
  const input = { action: "talk", text: draft, profileId: "reviewer", subject: binding };
  await sendButton(page).click();
  await call(page, 1, "/api/build", input);
  await reply(page, 1, 503, { error: "Unavailable for now" });
  await sheet(page).getByRole("alert").getByText("Unavailable for now").waitFor();
  assert.equal(await messageBox(page).inputValue(), draft);
  await sendButton(page).click();
  await call(page, 2, "/api/build", input);
  await reply(page, 2, 409, { error: subjectConflict });
  await subjectBox(page).getByRole("alert").waitFor();
  assert.equal(await messageBox(page).inputValue(), draft);
  assert.equal(await sendButton(page).isDisabled(), true);
  await messageBox(page).press("Control+Enter");
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 3);
  await sheet(page).getByRole("button", { name: "Review in Product" }).click();
  await call(page, 3);
  const updated = { ...estioFeature, revision: 4, spec: { ...estioFeature.spec, name: "Import from a link" } };
  await reply(page, 3, 200, subjectSnapshot({ nodes: [updated, substoFeature, processNode] }));
  await page.getByRole("button", { name: "Return to draft" }).waitFor();
  await productRow(page, estioFeature.id).getByText(updated.spec.name, { exact: true }).waitFor();
  await call(page, 4, "/api/build/product-link", { hash: "#!subject/feature-original" });
  await reply(page, 4, 200, { kind: "subject", id: estioFeature.id, primaryArea: "Studio" });
  await productRow(page, estioFeature.id).getByRole("button", { expanded: true }).waitFor();
  await askProduct(page, estioFeature.id);
  await subjectBox(page).getByText("Import from a link · Estio", { exact: true }).waitFor();
  assert.equal(await messageBox(page).inputValue(), draft);
  await sendButton(page).click();
  await call(page, 5, "/api/build", { ...input, subject: { ...binding, revision: 4 } });
});

test("a newer snapshot shows a changed selection without updating the draft's name or revision", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await askProduct(page, estioFeature.id);
  await messageBox(page).fill("My original draft.");
  await page.clock.runFor(15000);
  await call(page, 1);
  await reply(page, 1, 200, subjectSnapshot({ nodes: [substoFeature] }));
  await subjectBox(page).getByRole("alert").waitFor();
  await subjectBox(page).getByText("Import video · Estio", { exact: true }).waitFor();
  await subjectBox(page).getByText("Record feature-original · Revision 3", { exact: true }).waitFor();
  assert.equal(await sendButton(page).isDisabled(), true);
  await sheet(page).getByRole("button", { name: "Review in Product" }).click();
  await call(page, 2);
  await reply(page, 2, 200, subjectSnapshot({ nodes: [substoFeature] }));
  await call(page, 3, "/api/build/product-link", { hash: "#!subject/feature-original" });
  await reply(page, 3, 200, { kind: "unknown" });
  await page.getByText("No matching Product record found.").waitFor();
  await page.getByRole("button", { name: "Return to draft" }).click();
  await subjectBox(page).getByRole("alert").waitFor();
  assert.equal(await messageBox(page).inputValue(), "My original draft.");
  assert.equal(await sendButton(page).isDisabled(), true);
});

test("old success and conflict responses leave the next selection alone, but an old denial clears it", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  for (const [index, status] of [200, 409, 403].entries()) {
    await askProduct(page, estioFeature.id);
    await messageBox(page).fill("Private earlier message.");
    await sendButton(page).click();
    await call(page, index + 1, "/api/build", { action: "talk", text: "Private earlier message.", subject: binding });
    await closeTalk(page);
    await askProduct(page, substoFeature.id);
    await messageBox(page).fill("Private later draft.");
    await reply(page, index + 1, status, status === 200 ? readyTalk : { error: subjectConflict });
    if (status === 403) {
      await denied(page);
      await pollingStopped(page, 4);
    } else {
      await subjectBox(page).getByText("Add source · Substo", { exact: true }).waitFor();
      assert.equal(await messageBox(page).inputValue(), "Private later draft.");
      assert.equal(await sheet(page).getByRole("alert").count(), 0);
      assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), index + 2);
      await closeTalk(page);
    }
  }
});

async function exposeBoundCard(page: Page) {
  const row = productRow(page, estioFeature.id);
  await row.getByRole("button", { name: /^Import video/ }).click();
  await row.getByRole("button", { name: /^Bound task/ }).click();
  return row;
}

test("a snapshot review flag hides plan Start and both bound card approvals while preserving ordinary controls", async t => {
  const { page } = await open(t);
  const regular = { ...readyTalk, id: "free", title: "General conversation", plan: { ...readyPlan, subject: undefined } };
  await loadSubjects(page, subjectSnapshot({ jobs: [proposed, genericJob], talks: [
    { ...readyTalk, plan: { ...readyPlan, subjectReview: true } }, regular,
  ] }));
  const row = await exposeBoundCard(page);
  assert.equal(await row.getByRole("button", { name: "Start", exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Start", exact: true }).count(), 1);
  await talkList(page).getByRole("button", { name: new RegExp(readyTalk.title) }).click();
  await sheet(page).getByText(transcript, { exact: true }).waitFor();
  await sheet(page).getByRole("status").filter({ hasText: /^Review the current Product record/ }).waitFor();
  assert.equal(await sheet(page).getByRole("button", { name: "Start it" }).count(), 0);
  await closeTalk(page);
  await page.getByRole("button", { name: /General conversation/ }).click();
  await sheet(page).getByRole("button", { name: "Start it" }).click();
  await call(page, 1, "/api/build", { action: "talk-start", id: regular.id, runId: readyPlan.runId });
});

test("a late plan conflict retains the transcript and hides approvals on both card surfaces", async t => {
  const { page } = await open(t);
  await loadSubjects(page, subjectSnapshot({ jobs: [proposed], talks: [readyTalk] }));
  await exposeBoundCard(page);
  assert.equal(await page.getByRole("button", { name: "Start", exact: true }).count(), 2);
  await talkList(page).getByRole("button", { name: new RegExp(readyTalk.title) }).click();
  await sheet(page).getByRole("button", { name: "Start it" }).click();
  await call(page, 1, "/api/build", { action: "talk-start", id: readyTalk.id, runId: readyPlan.runId });
  await reply(page, 1, 409, { error: subjectConflict });
  await sheet(page).getByRole("button", { name: "Review in Product" }).waitFor();
  await sheet(page).getByText(transcript, { exact: true }).waitFor();
  assert.equal(await sheet(page).getByRole("button", { name: "Start it" }).count(), 0);
  await closeTalk(page);
  assert.equal(await page.getByRole("button", { name: "Start", exact: true }).count(), 0);
});

test("a late individual approval conflict also hides plan Start", async t => {
  const { page } = await open(t);
  await loadSubjects(page, subjectSnapshot({ jobs: [proposed], talks: [readyTalk] }));
  const row = await exposeBoundCard(page);
  await row.getByRole("button", { name: "Start", exact: true }).click();
  await call(page, 1, "/api/build", { action: "approve", id: proposed.id, revision: proposed.revision });
  await reply(page, 1, 409, { error: subjectConflict });
  await page.getByRole("alert").getByText(subjectConflict).waitFor();
  assert.equal(await page.getByRole("button", { name: "Start", exact: true }).count(), 0);
  await talkList(page).getByRole("button", { name: new RegExp(readyTalk.title) }).click();
  await sheet(page).getByText(transcript, { exact: true }).waitFor();
  assert.equal(await sheet(page).getByRole("button", { name: "Start it" }).count(), 0);
});

test("a newer archived detail flags review without losing its transcript to an older response", async t => {
  const { page } = await open(t);
  const archive = { ...archivedTalk, id: readyTalk.id, plan: readyPlan };
  await loadSubjects(page, subjectSnapshot({ jobs: [proposed], pastTalks: [archive] }));
  await exposeBoundCard(page);
  await page.getByRole("button", { name: "Past conversations · 1" }).click();
  await sheet(page).getByRole("button", { name: archive.title, exact: false }).click();
  await call(page, 1, "/api/build?talk=active");
  await page.clock.runFor(4000);
  await call(page, 2, "/api/build?talk=active");
  await reply(page, 2, 200, { ...archive, plan: { ...readyPlan, subjectReview: true } });
  await sheet(page).getByRole("button", { name: "Review in Product" }).waitFor();
  await reply(page, 1, 200, { ...archive, messages: [{ id: "old", role: "owner", text: "Older transcript" }] });
  await sheet(page).getByText(transcript, { exact: true }).waitFor();
  assert.equal(await sheet(page).getByText("Older transcript").count(), 0);
  await closeTalk(page);
  assert.equal(await page.getByRole("button", { name: "Start", exact: true }).count(), 0);
});

const linkApi = "/api/build/product-link";
const subjectResult = { kind: "subject", id: estioFeature.id, primaryArea: "Studio" };
const collisionJob = { ...proposed, id: estioFeature.id, spec: { ...proposed.spec, nodeIds: [processNode.id] } };
const taskResult = { kind: "job", id: collisionJob.id, state: collisionJob.state, title: collisionJob.spec.title };
const collision = subjectSnapshot({ jobs: [collisionJob], talks: [{ ...readyTalk, plan: { ...readyPlan, subjectReview: true } }] });
const resultBox = (page: Page) => page.locator('[role="status"][data-product-destination]');
const search = (page: Page) => page.getByRole("searchbox");
const rowButton = (page: Page, id: string) => productRow(page, id).locator(":scope > button");
const expanded = (page: Page) => page.locator('[id^="item-"] > button[aria-expanded=true]');
async function fragment(page: Page, hash: string, index: number, app?: string) {
  await page.evaluate(h => { location.hash = h; }, hash);
  await call(page, index, linkApi, app ? { hash, app } : { hash });
}
async function focused(page: Page) {
  await page.waitForFunction(() => document.activeElement?.hasAttribute("data-product-destination"));
  return page.evaluate(() => document.activeElement?.textContent);
}

const outsideThread = "73b15758-ef2d-45c2-9055-69d72ce849f6";
const outsideId = "external-t3:" + outsideThread + ":library";
const outsideReport = { threadId: outsideThread, at, status: "working", note: "Outside progress", evidence: ["Fixture evidence"] };
const outsideJob: Job = {
  ...proposed, id: outsideId, key: outsideId, state: "external-working",
  spec: { ...proposed.spec, title: "Reported import" },
  checkpoint: { external: outsideReport, t3: { threadId: outsideThread }, talkId: activeTalk.id },
};

for (const width of [1440, 390]) test(`Product keeps reported work and its planning link without offering reported history at ${width}px`, async t => {
  const { page } = await open(t, { width });
  const inside = { ...job, spec: { ...proposed.spec, title: "Internal import" } };
  await loadSubjects(page, subjectSnapshot({ jobs: [outsideJob, inside], talks: [{ ...activeTalk, state: "idle" }] }));
  const row = productRow(page, estioFeature.id);
  const openHistory = row.getByRole("button", { name: "Open conversation" });
  await fragment(page, "#" + outsideId, 1);
  await reply(page, 1, 200, { kind: "job", id: outsideId, title: outsideJob.spec.title, state: outsideJob.state });
  assert.match(await focused(page) ?? "", /Reported import/);
  assert.equal(await openHistory.count(), 0);
  await row.getByText("Technical details", { exact: true }).press("Enter");
  await row.getByText(outsideReport.note, { exact: true }).waitFor();
  await row.getByText("Fixture evidence", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  const planning = row.getByRole("button", { name: activeTalk.title, exact: true });
  await planning.press("Enter");
  await sheet(page).getByText(transcript, { exact: true }).waitFor();
  await closeTalk(page);
  assert.equal(await planning.evaluate(el => el === document.activeElement), true);
  await search(page).fill("unmatched phrase");
  await page.getByText("Nothing matches these filters.").waitFor();
  await search(page).fill("Reported import");
  await rowButton(page, estioFeature.id).press("Enter");
  await row.getByRole("button", { name: /Reported import/ }).press("Enter");
  await planning.waitFor();
  assert.equal(await openHistory.count(), 0);
  await row.getByRole("button", { name: /Internal import/ }).press("Enter");
  await openHistory.press("Enter");
  await call(page, 2, "/api/build", { action: "talk-job", id: inside.id });
  const id = "execution-" + inside.id;
  const execution = { ...activeTalk, id, state: "execution", threadId: "fixture-thread",
    plan: { runId: "", items: [], started: [], at, executionJobId: inside.id } };
  await reply(page, 2, 200, execution);
  await call(page, 3, "/api/build?talk=" + id);
  await reply(page, 3, 200, execution);
  await sheet(page).getByText(transcript, { exact: true }).waitFor();
  await closeTalk(page);
});

for (const width of [1440, 390]) test(`Workflow actions stay on internal results in Product and Needs you at ${width}px`, async t => {
  const { page } = await open(t, { width });
  const result = { t3: { threadId: outsideThread, branch: "build/test" }, evidence: { ok: true, files: filePaths } };
  const failed = { ...result, merge: { state: "failed", at, reason: "Saved merge reason" } };
  const blocked = { ...result, merge: { state: "merged", at, sha: "a".repeat(40) }, releaseCandidate: "b".repeat(40),
    workflow: { state: "blocked", kind: "deploy", stopped: true, reason: "Saved action reason" } };
  const item = (id: string, checkpoint: object, key = id, state = "done"): Job => ({
    ...job, id, key, state, checkpoint, spec: { ...proposed.spec, title: "Work " + (id === outsideId ? "legacy" : id), taskType: "implementation" },
  });
  const jobs = [
    item("mixed", { ...failed, external: outsideReport }, "mixed", "review"),
    item("partial", { ...blocked, external: null }), item("reserved", blocked, outsideId),
    item(outsideId, failed, "ordinary"), item("reported", blocked, "reported", "external-working"),
    item("local", failed, "local", "review"), item("approved", blocked),
  ];
  await loadSubjects(page, subjectSnapshot({ jobs }));
  const needs = page.locator("section").filter({ has: page.getByRole("heading", { name: /^Needs you/ }) });
  await needs.getByText("Work mixed is ready").waitFor();
  for (const name of ["Accept and merge", "Try again", "Check conversation status", "Send and retry deploy", "Deploy current release"]) {
    assert.equal(await needs.getByRole("button", { name, exact: true }).count(), 1, name);
  }
  assert.equal(await needs.getByRole("textbox", { name: "Feedback for the blocked action" }).count(), 1);
  await needs.getByRole("button", { name: "Deploy current release" }).press("Enter");
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  const row = productRow(page, estioFeature.id);
  await rowButton(page, estioFeature.id).press("Enter");
  await row.locator("summary").filter({ hasText: /^Work/ }).press("Enter");
  for (const id of ["mixed", "partial", "reserved", "reported", "legacy"]) {
    const button = row.getByRole("button", { name: new RegExp("^Work " + id) });
    await button.press("Enter");
    assert.equal(await button.getAttribute("aria-expanded"), "true");
    assert.equal(await row.getByRole("button", { name: /Accept and merge|Check conversation status|Send and retry|Deploy current release/ }).count(), 0);
    await button.press("Enter");
  }
  await row.getByRole("button", { name: /^Work approved/ }).press("Enter");
  await row.getByRole("button", { name: "Check conversation status" }).press("Enter");
  await call(page, 1, "/api/build", { action: "check-workflow", id: "approved", revision: 1 });
});

test("Needs you offers execution history only for internal results and workflows", async t => {
  const { page } = await open(t);
  const t3 = { threadId: outsideThread };
  const workflow = { state: "blocked", kind: "merge" };
  const jobs = [
    { ...job, id: "legacy", checkpoint: { external: outsideReport } },
    { ...job, id: "mixed", state: "failed", checkpoint: { external: outsideReport, t3 } },
    { ...job, id: "conflict", checkpoint: { external: outsideReport, t3: { threadId: "other" } } },
    { ...job, id: "reserved", key: outsideId, state: "done", checkpoint: { workflow, t3 } },
    { ...job, id: outsideId, state: "failed" },
    { ...job, id: "missing", state: "done", checkpoint: { workflow } },
    job, { ...job, id: "flow", state: "done", checkpoint: { workflow, t3: { threadId: "inside" } } },
  ].map(j => ({ ...j, spec: { ...proposed.spec, title: "Result " + j.id } }));
  await loadSubjects(page, subjectSnapshot({ jobs }));
  const needs = page.locator("section").filter({ has: page.getByRole("heading", { name: /^Needs you/ }) });
  await needs.getByText("Result mixed: attempt stopped").waitFor();
  await needs.getByText("Result reserved", { exact: true }).waitFor();
  const buttons = needs.getByRole("button", { name: "Open conversation" });
  assert.equal(await buttons.count(), 2);
  await buttons.first().press("Enter");
  await call(page, 1, "/api/build", { action: "talk-job", id: job.id });
  await closeTalk(page);
  await buttons.last().press("Enter");
  await call(page, 2, "/api/build", { action: "talk-job", id: "flow" });
  await reply(page, 2, 403, "Raw denial", true);
  await denied(page);
  await reply(page, 1, 200, activeTalk);
  await denied(page);
});

test("Product links preserve encoded fragments on reload, select only the job owner, and handle Back", async t => {
  const hash = "#feature%2Doriginal";
  const { page, documents } = await open(t, { hash });
  for (let i = 0; i < 2; i++) {
    if (i) await page.reload();
    await loadSubjects(page, collision);
    await call(page, 1, linkApi, { hash });
    assert.equal(await expanded(page).count(), 0);
    await reply(page, 1, 200, taskResult);
    assert.match(await focused(page) ?? "", /Bound task/);
    const owner = productRow(page, processNode.id);
    await owner.getByText(collisionJob.spec.outcome, { exact: true }).waitFor();
    assert.equal(await owner.getByRole("button", { name: "Start" }).count(), 0);
    assert.equal(await rowButton(page, estioFeature.id).getAttribute("aria-expanded"), "false");
  }
  assert.equal(documents(), 2);
  await fragment(page, "#!subject/feature-original", 2);
  await reply(page, 2, 200, subjectResult);
  assert.match(await focused(page) ?? "", /Import video/);
  assert.equal(await rowButton(page, processNode.id).getAttribute("aria-expanded"), "false");
  await page.goBack();
  await call(page, 3, linkApi, { hash });
  await reply(page, 3, 200, taskResult);
  assert.match(await focused(page) ?? "", /Bound task/);
  await page.clock.fastForward(15000);
  await call(page, 4);
  await reply(page, 4, 200, collision);
  await page.clock.runFor(100);
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 5);
  assert.equal(await expanded(page).count(), 1);
});

test("Product links from Talk use distinct typed IDs for a job and a confirmed subject under review", async t => {
  const { page } = await open(t);
  await loadSubjects(page, collision);
  const talk = talkList(page).getByRole("button", { name: new RegExp(readyTalk.title) });
  await talk.press("Enter");
  await sheet(page).getByRole("button", { name: "Open in Product" }).press("Enter");
  await call(page, 1, linkApi, { hash: "#!job/feature-original" });
  await reply(page, 1, 200, taskResult);
  await sheet(page).waitFor({ state: "detached" });
  assert.match(await focused(page) ?? "", /Bound task/);
  await talk.press("Enter");
  await sheet(page).getByRole("button", { name: "Review in Product" }).press("Enter");
  await call(page, 2);
  await reply(page, 2, 200, collision);
  await call(page, 3, linkApi, { hash: "#!subject/feature-original" });
  await reply(page, 3, 200, subjectResult);
  await sheet(page).waitFor({ state: "detached" });
  assert.match(await focused(page) ?? "", /Import video/);
  assert.equal(await rowButton(page, processNode.id).getAttribute("aria-expanded"), "false");
  assert.equal(await page.evaluate(() => location.hash), "#!subject/feature-original");
});

test("Product links show an older job on a phone and recent dropped work only as inert plain text", async t => {
  const hash = "#feature-original";
  const { page } = await open(t, { width: 390, hash });
  await loadSubjects(page);
  await call(page, 1, linkApi, { hash });
  const title = "<button>Start</button> https://example.invalid/" + "x".repeat(900);
  await reply(page, 1, 200, { ...taskResult, title });
  assert.ok((await focused(page))?.includes(title));
  assert.match(await resultBox(page).innerText(), /feature-original · proposed · Read only/);
  assert.equal(await resultBox(page).locator("a,button").count(), 0);
  assert.equal(await expanded(page).count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await page.clock.fastForward(15000);
  await call(page, 2);
  await reply(page, 2, 200, subjectSnapshot({ jobs: [{ ...collisionJob, state: "revoked" }] }));
  await resultBox(page).getByText(/workspace changed/).waitFor();
  await fragment(page, "#!job/feature-original", 3);
  await reply(page, 3, 200, { ...taskResult, state: "revoked" });
  assert.match(await focused(page) ?? "", /Dropped · Read only/);
  assert.equal(await resultBox(page).locator("a,button").count(), 0);
  assert.equal(await expanded(page).count(), 0);
  await fragment(page, "#job:old", 4);
  await reply(page, 4, 200, { ...taskResult, id: "job:old", state: "revoked" });
  assert.match(await focused(page) ?? "", /job:old · Dropped/);
});

test("Product links submit a former name explicitly, require an edition and attach only the current subject to Talk", async t => {
  const { page } = await open(t, { width: 390 });
  await loadSubjects(page);
  const alias = "Add   source";
  await search(page).pressSequentially(alias);
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 1);
  await search(page).press("Enter");
  await call(page, 1, linkApi, { alias });
  await reply(page, 1, 200, { kind: "choose-app" });
  assert.match(await focused(page) ?? "", /Choose an app/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Estio");
  await page.keyboard.press("Enter");
  await call(page, 2, linkApi, { alias, app: "estio" });
  await reply(page, 2, 200, subjectResult);
  assert.match(await focused(page) ?? "", /Import video/);
  assert.equal(await search(page).inputValue(), "");
  assert.equal(await page.evaluate(() => location.hash), "#!subject/feature-original");
  assert.equal(await page.getByRole("combobox", { name: "App", exact: true }).inputValue(), "estio");
  await askProduct(page, estioFeature.id, true);
  await messageBox(page).fill("Keep my notes.");
  await messageBox(page).press("Control+Enter");
  await call(page, 3, "/api/build", { action: "talk", text: "Keep my notes.", subject: binding });
});

test("Product links stop for mismatched results, a split process, occupied prior keys and edition conflicts", async t => {
  const { page } = await open(t);
  const split: WorkspaceNode = { ...inferredProcess, id: "another-file",
    spec: { ...inferredProcess.spec, sourceRefs: ["lib/queue/refresh-library.ts"] } };
  const occupied = { ...genericJob, checkpoint: { story: { area: "Old", concept: "Story", updatedAt: at } } };
  await loadSubjects(page, subjectSnapshot({ nodes: [...subjectSnapshot().nodes, split], jobs: [collisionJob, occupied] }));
  const cases: [string, unknown][] = [
    ["#!job/feature-original", subjectResult],
    ["#!subject/feature-original", taskResult],
    ["#!subject/feature-substo", subjectResult],
    ["#feature-original", subjectResult],
    ["#!subject/feature-original", { ...subjectResult, primaryArea: "CRM" }],
    ["#area:old", subjectResult],
    ["#process:refresh-library", { ...subjectResult, id: processNode.id }],
    ["#!job/feature-original", { ...taskResult, id: "other" }],
    ["#feature-original", { ...taskResult, title: "Different" }],
    ["#!job/feature-original", { ...taskResult, state: "revoked" }],
    ["#!subject/feature-original", { kind: "display", id: estioFeature.id }],
    ["#feature-original", { kind: "display", id: unconfirmedFeature.id }],
    ["#area:missing", { kind: "review" }],
  ];
  let i = 0;
  for (const [hash, value] of cases) {
    await fragment(page, hash, ++i);
    await reply(page, i, 200, value);
    await resultBox(page).getByText(/needs review/).waitFor();
    assert.equal(await expanded(page).count(), 0, hash);
  }
  await page.getByRole("combobox", { name: "App", exact: true }).selectOption("substo");
  await fragment(page, "#!subject/feature-original", ++i, "substo");
  await reply(page, i, 200, subjectResult);
  await resultBox(page).getByText(/outside the current filters/).waitFor();
  assert.equal(await expanded(page).count(), 0);
  await fragment(page, "#feature-legacy", ++i, "substo");
  await reply(page, i, 200, { kind: "display", id: unconfirmedFeature.id });
  await resultBox(page).getByText(/outside the current filters/).waitFor();
  assert.equal(await expanded(page).count(), 0);
});

test("Product links handle malformed selectors, failed reads, explicit retry, and unknown typed jobs without local fallback", async t => {
  const { page } = await open(t, { hash: "#area%253Aold" });
  await loadSubjects(page);
  await call(page, 1, linkApi, { hash: "#area%253Aold" });
  await reply(page, 1, 400, { error: "Private invalid selector" });
  await resultBox(page).getByText(/Invalid Product link/).waitFor();
  await fragment(page, "#!job/feature-original", 2);
  await reply(page, 2, 200, { kind: "unknown" });
  await resultBox(page).getByText(/No matching Product/).waitFor();
  const hash = "#area%3Aold";
  await fragment(page, hash, 3);
  for (let i = 3; i <= 6; i++) {
    await call(page, i, linkApi, { hash });
    if (i === 3) await reply(page, i, 503, { error: "Private database error" });
    if (i === 4) await page.evaluate(() => window.dearBuildFixture.disconnect(4));
    if (i === 5) await reply(page, i, 200, "{", true);
    if (i === 6) await reply(page, i, 200, { ...subjectResult, private: "Extra field" });
    await resultBox(page).getByText(/temporarily unavailable/).waitFor();
    assert.equal(await expanded(page).count(), 0);
    assert.doesNotMatch(await resultBox(page).innerText(), /Private|Extra field/);
    await resultBox(page).getByRole("button", { name: "Retry link" }).press("Enter");
  }
  await call(page, 7, linkApi, { hash });
  await reply(page, 7, 200, subjectResult);
  assert.match(await focused(page) ?? "", /Import video/);
  await fragment(page, "#process:refresh-library", 8);
  await reply(page, 8, 200, { kind: "display", id: "process:refresh-library" });
  assert.match(await focused(page) ?? "", /Refresh library/);
  await askProduct(page, "process:refresh-library");
  await messageBox(page).waitFor();
  assert.equal(await subjectBox(page).count(), 0);
});

test("Product links cannot override a newer fragment, filter, search, manual selection or replacement snapshot", async t => {
  const { page } = await open(t);
  await loadSubjects(page, collision);
  await fragment(page, "#feature-original", 1);
  await fragment(page, "#!subject/feature-original", 2);
  await reply(page, 2, 200, subjectResult);
  await reply(page, 1, 200, taskResult);
  assert.match(await focused(page) ?? "", /Import video/);
  await fragment(page, "#!job/feature-original", 3);
  await page.getByRole("combobox", { name: "App", exact: true }).selectOption("substo");
  await reply(page, 3, 200, taskResult);
  await search(page).fill("Earlier name");
  await page.getByRole("button", { name: "Find former name" }).click();
  await call(page, 4, linkApi, { alias: "Earlier name", app: "substo" });
  await search(page).fill("Add source");
  await reply(page, 4, 200, { ...subjectResult, id: substoFeature.id });
  await page.clock.runFor(50);
  assert.equal(await search(page).inputValue(), "Add source");
  assert.equal(await expanded(page).count(), 0);
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await fragment(page, "#feature-original", 5);
  await rowButton(page, substoFeature.id).press("Enter");
  await reply(page, 5, 200, taskResult);
  await page.clock.runFor(50);
  assert.match(await expanded(page).innerText(), /Add source/);
  await rowButton(page, substoFeature.id).press("Enter");
  await fragment(page, "#!subject/feature-original", 6);
  await page.clock.fastForward(15000);
  await call(page, 7);
  await page.clock.fastForward(15000);
  await call(page, 8);
  await reply(page, 8, 200, subjectSnapshot({ nodes: [substoFeature] }));
  await resultBox(page).getByText(/workspace changed/).waitFor();
  await reply(page, 7, 200, collision);
  await reply(page, 6, 200, subjectResult);
  await page.clock.runFor(50);
  assert.equal(await productRow(page, estioFeature.id).count(), 0);
  assert.equal(await expanded(page).count(), 0);
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 9);
});

for (const status of [401, 403]) test(`Product links clear the whole workspace on an obsolete ${status} after a new selection`, async t => {
  const { page } = await open(t);
  await loadSubjects(page, collision);
  await fragment(page, "#feature-original", 1);
  await fragment(page, "#!job/feature-original", 2);
  await fragment(page, "#!subject/feature-original", 3);
  await reply(page, 3, 200, subjectResult);
  await focused(page);
  await askProduct(page, estioFeature.id);
  await messageBox(page).fill("private draft");
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls[1].signal.aborted), false);
  await reply(page, 1, status, "Raw denial", true);
  await denied(page);
  await reply(page, 2, 200, taskResult);
  await pollingStopped(page, 4);
  await denied(page);
});

test("Product links in an empty workspace still resolve older work and require a compatible current record", async t => {
  const { page } = await open(t, { width: 390, hash: "#feature-original" });
  await call(page, 0);
  await reply(page, 0, 200, empty);
  await call(page, 1, linkApi, { hash: "#feature-original" });
  await reply(page, 1, 200, taskResult);
  assert.match(await focused(page) ?? "", /Bound task/);
  await page.getByText(/^Nothing here yet/).waitFor();
  assert.equal(await page.getByRole("button", { name: "Start" }).count(), 0);
  await fragment(page, "#!subject/feature-original", 2);
  await reply(page, 2, 200, subjectResult);
  await resultBox(page).getByText(/needs review/).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
});

test("Product links from The app distinguish confirmed subjects from display entries and refuse job fallback", async t => {
  const { page } = await open(t);
  const library: WorkspaceNode = { id: "file-library", revision: 1, spec: {
    kind: "page", name: "Library", section: "Studio", route: "/studio/library", app: "both",
    product: "studio", purpose: "Browse sources", sourceRefs: ["app/(main)/studio/library/page.tsx"],
  } };
  const features = [estioFeature, unconfirmedFeature];
  await call(page, 0);
  await reply(page, 0, 200, { ...subjectSnapshot({ nodes: [library, ...features] }),
    edges: features.map(f => ({ kind: "contains", fromId: library.id, toId: f.id })) });
  const app = page.getByRole("region", { name: "The app" });
  await app.getByRole("button", { name: /^Studio/ }).press("Enter");
  await app.getByRole("button", { name: /^Library/ }).press("Enter");
  const display = app.getByRole("button", { name: /^Legacy feature/ });
  await display.press("Enter");
  await call(page, 1, linkApi, { hash: "#feature-legacy" });
  await reply(page, 1, 200, { ...taskResult, id: "feature-legacy" });
  await resultBox(page).getByText(/needs review/).waitFor();
  assert.equal(await expanded(page).count(), 0);
  await display.press("Enter");
  await call(page, 2, linkApi, { hash: "#feature-legacy" });
  await reply(page, 2, 200, { kind: "display", id: "feature-legacy" });
  assert.match(await focused(page) ?? "", /Legacy feature/);
  await app.getByRole("button", { name: /^Import video/ }).press("Enter");
  await call(page, 3, linkApi, { hash: "#!subject/feature-original" });
  await reply(page, 3, 200, subjectResult);
  assert.match(await focused(page) ?? "", /Import video/);
});

test("Product links stop on changed ownership, even if the task title and state still match", async t => {
  const { page } = await open(t, { hash: "#feature-original" });
  await loadSubjects(page, collision);
  await call(page, 1, linkApi, { hash: "#feature-original" });
  await reply(page, 1, 200, taskResult);
  assert.match(await focused(page) ?? "", /Bound task/);
  await page.clock.fastForward(15000);
  await call(page, 2);
  await reply(page, 2, 200, subjectSnapshot({ jobs: [{ ...proposed, id: estioFeature.id }] }));
  await resultBox(page).getByText(/workspace changed/).waitFor();
  assert.equal(await expanded(page).count(), 0);
  await page.clock.fastForward(15000);
  await call(page, 3);
  await reply(page, 3, 200, collision);
  await page.clock.runFor(50);
  assert.equal(await expanded(page).count(), 0);
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 4);
});

test("Product links from a task conversation use its execution ID even outside the snapshot", async t => {
  const { page } = await open(t);
  const execution = { ...activeTalk, state: "execution", plan: { ...emptyPlan, executionJobId: "job:old" } };
  await loadSubjects(page, subjectSnapshot({ talks: [execution] }));
  await talkList(page).getByRole("button", { name: new RegExp(activeTalk.title) }).click();
  await sheet(page).getByRole("button", { name: "Back to task" }).click();
  await call(page, 1, linkApi, { hash: "#!job/job:old" });
  await reply(page, 1, 200, { ...taskResult, id: "job:old" });
  await sheet(page).waitFor({ state: "detached" });
  assert.match(await focused(page) ?? "", /job:old · proposed · Read only/);
  assert.equal(await resultBox(page).locator("a,button").count(), 0);
});

test("Product links use the complete map before filters, including duplicate display keys and revoked task IDs", async t => {
  const { page } = await open(t);
  const duplicate: WorkspaceNode = {
    ...unconfirmedFeature, id: "process:refresh-library", spec: { ...unconfirmedFeature.spec, app: "substo" },
  };
  const dropped = { ...collisionJob, state: "revoked" };
  await loadSubjects(page, subjectSnapshot({ nodes: [estioFeature, inferredProcess, duplicate], jobs: [dropped] }));
  await page.getByRole("combobox", { name: "App", exact: true }).selectOption("estio");
  await fragment(page, "#process:refresh-library", 1, "estio");
  await reply(page, 1, 200, { kind: "display", id: duplicate.id });
  await resultBox(page).getByText(/needs review/).waitFor();
  await fragment(page, "#feature-original", 2, "estio");
  await reply(page, 2, 200, subjectResult);
  await resultBox(page).getByText(/needs review/).waitFor();
  assert.equal(await expanded(page).count(), 0);
  await fragment(page, "#!subject/feature-original", 3, "estio");
  await reply(page, 3, 200, subjectResult);
  assert.match(await focused(page) ?? "", /Import video/);
});

test("Product links resubmit the same encoded key for a chosen app and wait for an explicit filter reset", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await page.getByRole("group", { name: "Status" }).getByRole("button", { name: /^Ideas/ }).click();
  const hash = "#area%3Aold";
  await fragment(page, hash, 1);
  await reply(page, 1, 200, { kind: "choose-app" });
  await resultBox(page).getByText(/Choose an app/).waitFor();
  await page.getByRole("combobox", { name: "App", exact: true }).selectOption("estio");
  await call(page, 2, linkApi, { hash, app: "estio" });
  await reply(page, 2, 200, subjectResult);
  await resultBox(page).getByText(/outside the current filters/).waitFor();
  assert.equal(await expanded(page).count(), 0);
  await resultBox(page).getByRole("button", { name: "Clear filters and retry" }).press("Enter");
  await call(page, 3, linkApi, { hash });
  await reply(page, 3, 200, subjectResult);
  assert.match(await focused(page) ?? "", /Import video/);
  await page.goBack();
  await expanded(page).waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => location.hash), "");
});

const memoryApi = "/api/build/product-memory";
const memoryOff = { error: "Product memory disabled" };
const memoryConflict = { error: "Product memory conflict" };
const memoryUnavailable = { error: "Product memory unavailable" };
const featureHistory: OwnerMemoryTarget = {
  subjectId: estioFeature.id, kind: "feature", nodeRevision: estioFeature.revision, app: "estio",
};
const processHistory: OwnerMemoryTarget = {
  subjectId: processNode.id, kind: "process", nodeRevision: processNode.revision, app: "both",
};
const substoHistory: OwnerMemoryTarget = {
  subjectId: substoFeature.id, kind: "feature", nodeRevision: substoFeature.revision, app: "substo",
};
const historyRead = (target: OwnerMemoryTarget, afterPosition = 0): OwnerMemoryRequest => ({ action: "read", target, afterPosition });
const emptyHistory = (target: OwnerMemoryTarget): OwnerMemoryPage => ({ target, items: [], related: [], nextPosition: null });
const wordsField = (page: Page) => page.getByRole("textbox", { name: "Your exact words" });
const reasonField = (page: Page) => page.getByRole("textbox", { name: "Reason", exact: true });
const memoryTrigger = (page: Page, id: string) => productRow(page, id).getByRole("button", { name: "Decisions and feedback", exact: true });
type JournalRow = OwnerMemoryPage["items"][number];

function feedback(position: number, text = "Feedback number " + position): JournalRow {
  return { position, recordId: "note-" + position, eventId: "feedback-" + position, at, revision: 1,
    kind: "feedback", action: "record", status: "recorded", text, reason: "Original reason " + position,
    feedback: null, head: true, activeRevision: null, current: false };
}

async function expandRecord(page: Page, id: string) {
  const button = productRow(page, id).locator("button[aria-controls^=detail-]");
  if (await button.getAttribute("aria-expanded") === "false") await button.press("Enter");
}
async function openMemory(page: Page, id = estioFeature.id) {
  await expandRecord(page, id);
  await memoryTrigger(page, id).press("Enter");
}
async function showEmptyHistory(page: Page, index: number, target = featureHistory) {
  await call(page, index, memoryApi, historyRead(target));
  await reply(page, index, 200, emptyHistory(target));
  await page.getByText("No decisions or feedback recorded in this history.").waitFor();
}
async function sendFeedback(page: Page, index: number, target: OwnerMemoryTarget, text: string, reason: string) {
  await wordsField(page).fill(text);
  await reasonField(page).fill(reason);
  await page.getByRole("button", { name: "Record feedback", exact: true }).click();
  await page.waitForFunction(i => window.dearBuildFixture.calls.length > i, index);
  const input = await page.evaluate(i => window.dearBuildFixture.calls[i].input, index) as {
    command: { recordId: string; eventId: string; submissionId: string };
  };
  const { recordId, eventId, submissionId } = input.command;
  const ids = [recordId, eventId, submissionId];
  assert.equal(new Set(ids).size, 3);
  for (const id of ids) assert.match(id, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  const request = { action: "write", target, command: {
    action: "feedback", recordId, eventId, submissionId, expectedRevision: 0, text, reason,
  } };
  await call(page, index, memoryApi, request);
  return request;
}

test("memory makes no idle requests and a late disabled result closes and clears it for every record", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await page.getByRole("group", { name: "Status" }).getByRole("button", { name: /^Done/ }).click();
  for (const id of [unconfirmedFeature.id, "process:refresh-library"]) {
    await expandRecord(page, id);
    assert.equal(await memoryTrigger(page, id).count(), 0);
  }
  await expandRecord(page, estioFeature.id);
  await expandRecord(page, processNode.id);
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 1);
  await openMemory(page);
  await call(page, 1, memoryApi, historyRead(featureHistory));
  await openMemory(page, substoFeature.id);
  await showEmptyHistory(page, 2, substoHistory);
  await wordsField(page).fill("Private memory draft");
  await reply(page, 1, 404, memoryOff);
  await page.getByText("Decisions and feedback are unavailable.").waitFor();
  assert.equal(await page.getByRole("button", { name: "Decisions and feedback", exact: true }).count(), 0);
  assert.doesNotMatch(await page.locator("body").textContent() ?? "", /Private memory draft/);
  assert.equal(await wordsField(page).count(), 0);
  await page.waitForFunction(() => document.activeElement?.textContent?.startsWith("Add source"));
  await page.clock.runFor(15_000);
  await call(page, 3);
  await reply(page, 3, 200, subjectSnapshot());
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.filter(c => c.url === "/api/build/product-memory").length), 2);
});

test("Saved comments keeps the unsent Product feedback and returns focus to its opener", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await openMemory(page);
  await showEmptyHistory(page, 1);
  const text = "Keep this feedback.\nReview the current feature first. ";
  const reason = "The owner is still writing.";
  await wordsField(page).fill(text);
  await reasonField(page).fill(reason);
  const saved = page.getByRole("button", { name: "Saved comments", exact: true });
  await saved.press("Enter");
  await call(page, 2, memoryApi, { action: "recent-review-notes" });
  await reply(page, 2, 503, memoryUnavailable);
  await page.getByRole("dialog", { name: "Saved comments" }).getByRole("alert").waitFor();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement?.textContent === "Saved comments");
  assert.equal(await wordsField(page).inputValue(), text);
  assert.equal(await reasonField(page).inputValue(), reason);
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 3);
});

test("memory preserves each edition on a phone and returns focus to the disclosure", async t => {
  const { page } = await open(t, { width: 390 });
  await loadSubjects(page);
  await openMemory(page, processNode.id);
  await page.getByText("Choose an edition or open the shared history.").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), processNode.spec.name);
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Close decisions and feedback");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Shared history");
  await page.keyboard.press("Shift+Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Close decisions and feedback");
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 1);
  const editions = page.getByRole("group", { name: "Feedback and decisions edition" });
  await editions.getByRole("button", { name: "Shared history" }).press("Space");
  await showEmptyHistory(page, 1, processHistory);
  await wordsField(page).fill("Shared draft");
  await editions.getByRole("button", { name: "Estio" }).press("Enter");
  await showEmptyHistory(page, 2, { ...processHistory, app: "estio" });
  assert.equal(await wordsField(page).inputValue(), "");
  await editions.getByRole("button", { name: "Shared history" }).press("Enter");
  await showEmptyHistory(page, 3, processHistory);
  assert.equal(await wordsField(page).inputValue(), "Shared draft");
  await wordsField(page).press("Escape");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Decisions and feedback");
  await page.getByRole("combobox", { name: "App", exact: true }).selectOption("substo");
  await openMemory(page, processNode.id);
  const target = { ...processHistory, app: "substo" } as const;
  await call(page, 4, memoryApi, historyRead(target));
  const long = "<script>" + "averylongunbrokenplaintext".repeat(90) + "</script>";
  await reply(page, 4, 200, { ...emptyHistory(target), items: [feedback(1, long)] });
  await editions.waitFor({ state: "detached" });
  await page.getByText(/^Feedback ·/).press("Enter");
  await page.getByText(long, { exact: true }).waitFor();
  assert.equal(await page.locator("script").count(), 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  assert.equal(await wordsField(page).inputValue(), "");
});

test("memory uses page two's related acceptance and originals and reloads the previous page", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await openMemory(page);
  const first = feedback(1, "Private original for the current decision.");
  const second = feedback(2, "Private original for the proposed change.");
  const draft: JournalRow = {
    ...first, position: 3, recordId: "decision", eventId: "proposal", action: "draft", kind: "decision",
    status: "draft", text: "Reuse the source.", feedback: { recordId: first.recordId, revision: 1 },
    head: false, activeRevision: 2,
  };
  const active: JournalRow = {
    ...draft, position: 4, action: "accept", eventId: "acceptance", revision: 2, status: "accepted", current: true,
    reason: "Keep one copy.",
  };
  const edit: JournalRow = {
    ...draft, position: 21, action: "edit", eventId: "edit", revision: 3, head: true, text: "Ask before import.",
    feedback: { recordId: second.recordId, revision: 1 }, reason: "Keep the choice visible.",
  };
  const goal: JournalRow = {
    ...edit, position: 22, kind: "goal", recordId: "goal", eventId: "goal-draft", revision: 1, action: "draft",
    activeRevision: null, text: "Protect notes.",
  };
  const items = [first, second, draft, active, ...Array.from({ length: 16 }, (_, i) => feedback(i + 5))];
  await call(page, 1, memoryApi, historyRead(featureHistory));
  await reply(page, 1, 200, { ...emptyHistory(featureHistory), items, nextPosition: 20 });
  await page.getByRole("button", { name: "Next page" }).press("Enter");
  await call(page, 2, memoryApi, historyRead(featureHistory, 20));
  await reply(page, 2, 200, { ...emptyHistory(featureHistory), items: [edit, goal], related: [first, second, active] });
  await page.getByText("Page 2", { exact: true }).waitFor();
  await page.getByRole("heading", { name: "Pending changes" }).waitFor();
  assert.equal(await page.getByText("Reuse the source.", { exact: true }).count(), 1);
  const memory = page.getByRole("region", { name: "Import video", exact: true });
  await memory.getByText("Studio · Estio", { exact: true }).waitFor();
  assert.doesNotMatch(await memory.textContent() ?? "", /feature-original|private-confirmer|acceptance/);
  const current = page.getByRole("heading", { name: "Current decisions and goals" }).locator("..");
  await current.getByText("Reuse the source.", { exact: true }).waitFor();
  const pending = page.getByRole("heading", { name: "Pending changes" }).locator("..");
  await pending.getByText("Ask before import.").waitFor();
  await pending.getByText("Protect notes.").waitFor();
  await current.getByText("Reason", { exact: true }).press("Enter");
  await current.getByText("Keep one copy.").waitFor();
  await current.getByRole("button", { name: "Show original feedback" }).press("Enter");
  await page.getByText(first.text).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), "SUMMARY");
  await pending.getByRole("button", { name: "Show original feedback" }).first().press("Enter");
  await page.getByText(second.text).waitFor();
  assert.equal(await page.getByText(second.text).count(), 1);
  assert.equal(await page.getByText(/^This page shows part/).count(), 1);
  assert.equal(await page.getByRole("button", { name: "Next page" }).isDisabled(), true);
  await page.getByRole("button", { name: "Previous page" }).press("Enter");
  await call(page, 3, memoryApi, historyRead(featureHistory));
  const later: JournalRow = {
    ...edit, position: 23, revision: 4, action: "supersede", eventId: "replacement", status: "accepted",
    activeRevision: 4, current: true,
  };
  await reply(page, 3, 200, { ...emptyHistory(featureHistory), items: items.map(row => row.recordId === active.recordId
    ? { ...row, activeRevision: 4, current: false } : row), related: [later], nextPosition: 20 });
  await current.getByText("Ask before import.").waitFor();
  assert.equal(await current.getByText(active.text).count(), 0);
  assert.equal(await page.getByRole("heading", { name: "Pending changes" }).count(), 0);
  await page.getByText("Earlier revisions", { exact: true }).press("Enter");
  assert.equal(await page.getByText(active.text, { exact: true }).filter({ visible: true }).count(), 2);
});

test("memory holds exact original feedback through unavailable and malformed receipts", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await openMemory(page);
  await showEmptyHistory(page, 1);
  await wordsField(page).fill("x".repeat(4001));
  await reasonField(page).fill("Reason");
  assert.equal(await page.getByRole("button", { name: "Record feedback", exact: true }).isDisabled(), true);
  const words = "  Keep these notes.\n\n  And this emoji 🚀.  ";
  const reason = "  The original reason.\n ";
  const request = await sendFeedback(page, 2, featureHistory, words, reason);
  await reply(page, 2, 503, memoryUnavailable);
  const retry = page.getByRole("button", { name: "Retry same feedback" });
  await page.getByText(/couldn’t confirm whether/).waitFor();
  assert.equal(await wordsField(page).inputValue(), words);
  assert.equal(await reasonField(page).inputValue(), reason);
  assert.equal(await wordsField(page).getAttribute("readonly"), "");
  await retry.press("Enter");
  await call(page, 3, memoryApi, request);
  const { eventId, recordId } = request.command;
  await reply(page, 3, 200, { recordId, eventId: "different-event", revision: 1, duplicate: true, at });
  await page.getByText(/couldn’t confirm whether/).waitFor();
  assert.equal(await page.getByText("Feedback recorded.", { exact: true }).count(), 0);
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 4);
  await retry.press("Enter");
  await call(page, 4, memoryApi, request);
  await reply(page, 4, 200, { recordId, eventId, revision: 1, duplicate: true, at });
  await call(page, 5, memoryApi, historyRead(featureHistory));
  await reply(page, 5, 200, { ...emptyHistory(featureHistory), items: [{ ...feedback(1, words), recordId, eventId, reason }] });
  await page.getByText("Feedback recorded.", { exact: true }).waitFor();
  await page.getByText(/^Feedback ·/).press("Enter");
  assert.equal(await page.getByText("Keep these notes.", { exact: false }).textContent(), words);
  assert.equal(await wordsField(page).inputValue(), "");
  assert.equal(await page.getByRole("heading", { name: "Current decisions and goals" }).count(), 0);
});

test("a memory conflict refreshes Product and preserves unsent feedback for explicit reattachment", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await openMemory(page);
  await showEmptyHistory(page, 1);
  const request = await sendFeedback(page, 2, featureHistory, "Keep this draft", "After the rename.");
  await reply(page, 2, 409, memoryConflict);
  await call(page, 3);
  const renamed = { ...estioFeature, revision: 4, spec: { ...estioFeature.spec, name: "Import from link" } };
  await reply(page, 3, 200, subjectSnapshot({ nodes: [renamed] }));
  await productRow(page, renamed.id).getByText(renamed.spec.name, { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 4);
  assert.equal(await wordsField(page).count(), 0);
  await openMemory(page);
  await showEmptyHistory(page, 4, { ...featureHistory, nodeRevision: 4 });
  await page.getByRole("button", { name: "Restore draft here" }).press("Enter");
  await wordsField(page).waitFor();
  assert.equal(await wordsField(page).inputValue(), request.command.text);
  assert.equal(await reasonField(page).inputValue(), request.command.reason);
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 5);
});

test("a changed memory selection ignores late success but a late 401 clears the whole workspace", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await openMemory(page);
  await showEmptyHistory(page, 1);
  const request = await sendFeedback(page, 2, featureHistory, "Private first feedback", "First reason");
  await openMemory(page, substoFeature.id);
  await showEmptyHistory(page, 3, substoHistory);
  await wordsField(page).fill("Private second draft");
  const { recordId, eventId } = request.command;
  await reply(page, 2, 200, { recordId, eventId, duplicate: false, revision: 1, at });
  assert.equal(await page.getByText("Feedback recorded.", { exact: true }).count(), 0);
  assert.equal(await wordsField(page).inputValue(), "Private second draft");
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 4);

  await openMemory(page);
  await call(page, 4, memoryApi, historyRead(featureHistory));
  await openMemory(page, substoFeature.id);
  await showEmptyHistory(page, 5, substoHistory);
  assert.equal(await wordsField(page).inputValue(), "Private second draft");
  await reply(page, 4, 401, "Raw denial", true);
  await denied(page);
  await pollingStopped(page, 6);
});

test("memory refuses missing originals and wrong editions without showing partial guidance", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await openMemory(page);
  await call(page, 1, memoryApi, historyRead(featureHistory));
  const pending: JournalRow = { ...feedback(1), kind: "goal", status: "draft", action: "draft",
    feedback: { recordId: "missing-note", revision: 1 }, text: "Private unverified suggestion" };
  await reply(page, 1, 200, { ...emptyHistory(featureHistory), items: [pending] });
  const reload = page.getByRole("button", { name: "Reload history" });
  await reload.waitFor();
  assert.equal(await page.getByText(pending.text).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Record feedback", exact: true }).count(), 0);
  await reload.press("Enter");
  await call(page, 2, memoryApi, historyRead(featureHistory));
  await reply(page, 2, 200, emptyHistory(substoHistory));
  await reload.waitFor();
  assert.equal(await page.getByText("No decisions or feedback recorded in this history.").count(), 0);
  await reload.press("Enter");
  await showEmptyHistory(page, 3);
});

test("memory finds the exact original on a newer revision after a disconnected write", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await openMemory(page);
  await showEmptyHistory(page, 1);
  const request = await sendFeedback(page, 2, featureHistory, "Private original text", "Original reason.");
  await page.evaluate(() => window.dearBuildFixture.disconnect(2));
  await page.getByText(/couldn’t confirm whether/).waitFor();
  await page.clock.runFor(15_000);
  await call(page, 3);
  const changed = { ...estioFeature, revision: 4, spec: { ...estioFeature.spec, name: "Import from link" } };
  await reply(page, 3, 200, subjectSnapshot({ nodes: [changed] }));
  await productRow(page, changed.id).getByText(changed.spec.name, { exact: true }).waitFor();
  const next = { ...featureHistory, nodeRevision: 4 };
  await openMemory(page);
  await call(page, 4, memoryApi, historyRead(next));
  const first = Array.from({ length: 20 }, (_, i) => feedback(i + 1));
  await reply(page, 4, 200, { ...emptyHistory(next), items: first, nextPosition: 20 });
  await page.getByText(/This record has changed/).waitFor();
  assert.equal(await page.getByRole("button", { name: /Retry same feedback|Restore draft here/ }).count(), 0);
  await page.getByRole("button", { name: "Next page" }).click();
  await call(page, 5, memoryApi, historyRead(next, 20));
  const { recordId, eventId, text, reason } = request.command;
  await reply(page, 5, 200, { ...emptyHistory(next), items: [{ ...feedback(21, text), recordId, eventId, reason }] });
  await page.getByText("Feedback recorded.", { exact: true }).waitFor();
  assert.equal(await wordsField(page).inputValue(), "");
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 6);
});

test("memory preserves rejected input, requires a correction, and applies 403 to the workspace", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await openMemory(page);
  await showEmptyHistory(page, 1);
  const request = await sendFeedback(page, 2, featureHistory, "  Private words ", "Private reason");
  await reply(page, 2, 400, { error: "Invalid product memory request" });
  await page.getByText("Check your words and reason before sending again.").waitFor();
  assert.equal(await wordsField(page).inputValue(), request.command.text);
  assert.equal(await page.getByRole("button", { name: "Record feedback", exact: true }).isDisabled(), true);
  const corrected = await sendFeedback(page, 3, featureHistory, request.command.text, "Private corrected reason");
  assert.notEqual(request.command.eventId, corrected.command.eventId);
  await reply(page, 3, 403, { error: "Forbidden" });
  await denied(page);
  await pollingStopped(page, 4);
});

test("a memory conflict at the same revision refreshes the exact history before another submission", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await openMemory(page);
  await showEmptyHistory(page, 1);
  const request = await sendFeedback(page, 2, featureHistory, "Keep these notes", "Original reason.");
  await reply(page, 2, 409, memoryConflict);
  await call(page, 3);
  assert.equal(await page.getByRole("button", { name: "Record feedback", exact: true }).isDisabled(), true);
  await reply(page, 3, 503, { error: "Product temporarily unavailable" });
  await page.getByRole("button", { name: "Reload history" }).click();
  await call(page, 4);
  await reply(page, 4, 200, subjectSnapshot());
  await showEmptyHistory(page, 5);
  assert.equal(await wordsField(page).inputValue(), request.command.text);
  assert.equal(await reasonField(page).inputValue(), request.command.reason);
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 6);
  const next = await sendFeedback(page, 6, featureHistory, request.command.text, request.command.reason);
  assert.notEqual(next.command.submissionId, request.command.submissionId);
});

const changeButton = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const reviewReason = (page: Page) => page.getByRole("textbox", { name: "Review reason" });
const proposalReason = (page: Page) => page.getByRole("textbox", { name: "Proposal reason" });
const currentGuidance = (page: Page) => page.getByRole("heading", { name: "Current decisions and goals" }).locator("..");
const history = (items: JournalRow[], target: OwnerMemoryTarget = featureHistory): OwnerMemoryPage => ({ ...emptyHistory(target), items });
const original = feedback(1, "Private original. Keep notes on repeat imports.");
const other = feedback(2, "Private second original. Ask before import.");
const rule: JournalRow = { ...original, position: 3, recordId: "rule", eventId: "rule-draft", kind: "decision", action: "draft",
  status: "draft", text: "Reuse the source.", reason: "Prevent duplicates.", feedback: { recordId: original.recordId, revision: 1 } };
const accepted: JournalRow = { ...rule, position: 4, revision: 2, eventId: "rule-accepted", action: "accept",
  status: "accepted", current: true, activeRevision: 2, reason: "Keep one copy." };
const editRule: JournalRow = { ...rule, position: 5, revision: 3, eventId: "rule-edit", action: "edit", activeRevision: 2,
  text: "Ask before import.", reason: "  Avoid surprises.\n", feedback: { recordId: other.recordId, revision: 1 } };
const activeRows = [original, other, { ...rule, head: false, activeRevision: 2 }, accepted];
const editRows = [...activeRows.slice(0, 3), { ...accepted, head: false }, editRule];
const reviewText = "  Keep human notes.\nYes.  ";
const crossPage = { ...history([{ ...editRule, position: 21 }]), related: [original, other, { ...accepted, head: false }] };
const fullPage = { ...history([...editRows.slice(0, 4), ...Array.from({ length: 16 }, (_, i) => feedback(i + 5))]), nextPosition: 20 };

async function respondHistory(page: Page, index: number, data: OwnerMemoryPage, after = 0) {
  await call(page, index, memoryApi, historyRead(data.target, after));
  await reply(page, index, 200, data);
}
async function startHistory(t: TestContext, data: OwnerMemoryPage, width = 1440) {
  const { page } = await open(t, { width });
  await loadSubjects(page);
  await openMemory(page, data.target.subjectId);
  await respondHistory(page, 1, data);
  return page;
}
async function changeWrite(page: Page, index: number, expected: object, target = featureHistory) {
  await page.waitForFunction(i => window.dearBuildFixture.calls.length > i, index);
  const write = await page.evaluate(i => window.dearBuildFixture.calls[i].input, index) as Extract<OwnerMemoryRequest, { action: "write" }>;
  const { recordId, eventId, expectedRevision } = write.command;
  const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
  assert.match(eventId, uuid);
  if (!expectedRevision) assert.match(recordId, uuid);
  assert.notEqual(recordId, eventId);
  await call(page, index, memoryApi, { action: "write", target, command: { recordId, eventId, ...expected } });
  return { write, receipt: { recordId, eventId, revision: expectedRevision + 1, at, duplicate: false } };
}
async function reviewChange(page: Page, index: number, data: OwnerMemoryPage, after = 0) {
  await changeButton(page, "Review proposal").press("Enter");
  await call(page, index, memoryApi, historyRead(data.target, after));
  assert.equal(await reviewReason(page).count(), 0);
  await reply(page, index, 200, data);
  await reviewReason(page).waitFor();
}
const expectedReview = (action: "dismiss" | "accept" | "supersede", row = editRule) => ({
  action, reason: reviewText, draftEventId: row.eventId, recordId: row.recordId, expectedRevision: row.revision, activeRevision: row.activeRevision,
});

for (const kind of ["goal", "decision"] as const) {
  test("memory review proposes and explicitly accepts a first " + kind + " with exact reasons", async t => {
    const target = kind === "goal" ? substoHistory : featureHistory;
    const page = await startHistory(t, history([original], target), kind === "goal" ? 390 : 1440);
    await page.getByText(/^Feedback ·/).press("Enter");
    const propose = changeButton(page, "Propose " + kind);
    await propose.press("Space");
    const field = page.getByRole("textbox", { name: "Proposed " + kind });
    assert.ok(await field.evaluate(e => e === document.activeElement));
    const text = "  <strong>Keep notes</strong>\n" + "long".repeat(90) + "  ";
    await field.fill(text);
    await page.keyboard.press("Tab");
    assert.ok(await proposalReason(page).evaluate(e => e === document.activeElement));
    await proposalReason(page).fill("   ");
    const save = changeButton(page, "Save proposal");
    assert.ok(await save.isDisabled());
    await proposalReason(page).fill(rule.reason);
    await page.keyboard.press("Escape");
    assert.ok(await propose.evaluate(e => e === document.activeElement));
    await propose.press("Enter");
    assert.equal(await field.inputValue(), text);
    await save.evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
    const { receipt } = await changeWrite(page, 2, { action: "draft", expectedRevision: 0, text, kind, reason: rule.reason,
      feedbackRecordId: original.recordId, feedbackRevision: 1 }, target);
    assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 3);
    await reply(page, 2, 200, receipt);
    await call(page, 3, memoryApi, historyRead(target));
    assert.equal(await changeButton(page, "Review proposal").count(), 0);
    const draft = { ...rule, kind, position: 2, text, recordId: receipt.recordId, eventId: receipt.eventId };
    const data = history([original, draft], target);
    await reply(page, 3, 200, data);
    await reviewChange(page, 4, data);
    assert.equal(await currentGuidance(page).count(), 0);
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Review " + kind);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await page.keyboard.press("Tab");
    assert.ok(await reviewReason(page).evaluate(e => e === document.activeElement));
    await reviewReason(page).fill(reviewText);
    await page.keyboard.press("Escape");
    assert.ok(await changeButton(page, "Review proposal").evaluate(e => e === document.activeElement));
    await reviewChange(page, 5, data);
    assert.equal(await reviewReason(page).inputValue(), reviewText);
    const accept = changeButton(page, "Accept " + kind);
    await accept.evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
    const approval = await changeWrite(page, 6, expectedReview("accept", draft), target);
    assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 7);
    await reply(page, 6, 200, approval.receipt);
    await call(page, 7, memoryApi, historyRead(target));
    assert.equal(await currentGuidance(page).count(), 0);
    await reply(page, 7, 200, history([original, { ...draft, head: false, activeRevision: 2 },
      { ...accepted, position: 3, kind, text, reason: reviewText, recordId: draft.recordId, eventId: approval.receipt.eventId }], target));
    await currentGuidance(page).waitFor();
    assert.equal(await currentGuidance(page).getByText(/<strong>/).textContent(), text);
    assert.equal(await currentGuidance(page).locator("strong").count(), 0);
  });
}

test("memory review edits the latest decision with a different source and dismisses without changing active guidance", async t => {
  const page = await startHistory(t, history(activeRows), 390);
  await changeButton(page, "Propose edit").press("Enter");
  const field = page.getByRole("textbox", { name: "Proposed decision" });
  assert.equal(await field.inputValue(), accepted.text);
  await page.getByRole("combobox", { name: /Feedback to cite/ }).selectOption(other.recordId);
  await field.fill(editRule.text);
  await proposalReason(page).fill(editRule.reason);
  await changeButton(page, "Save proposal").press("Enter");
  const { receipt } = await changeWrite(page, 2, { action: "edit", expectedRevision: 2, recordId: accepted.recordId,
    feedbackRecordId: other.recordId, feedbackRevision: 1, text: editRule.text, reason: editRule.reason });
  await currentGuidance(page).getByText(accepted.text).waitFor();
  await reply(page, 2, 200, receipt);
  const edited = { ...editRule, eventId: receipt.eventId };
  const rows = [...editRows.slice(0, 4), edited];
  await respondHistory(page, 3, history(rows));
  await currentGuidance(page).getByText(accepted.text).waitFor();
  assert.equal(await currentGuidance(page).getByRole("button", { name: "Propose edit" }).count(), 0);
  await reviewChange(page, 4, history(rows));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await reviewReason(page).fill(reviewText);
  await changeButton(page, "Dismiss proposal").press("Enter");
  const result = await changeWrite(page, 5, expectedReview("dismiss", edited));
  await reply(page, 5, 200, result.receipt);
  const dismissed: JournalRow = { ...edited, action: "dismiss", status: "dismissed", eventId: result.receipt.eventId,
    position: 6, revision: 4, reason: reviewText };
  await respondHistory(page, 6, history([...rows.slice(0, 4), { ...edited, head: false }, dismissed]));
  await currentGuidance(page).getByText(accepted.text).waitFor();
  assert.equal(await changeButton(page, "Review proposal").count(), 0);
  await page.getByText("Earlier revisions", { exact: true }).press("Enter");
  await changeButton(page, "Propose edit").press("Enter");
  await field.fill("A new approach.");
  await proposalReason(page).fill("Try again.");
  await changeButton(page, "Save proposal").press("Enter");
  await changeWrite(page, 7, { action: "edit", expectedRevision: 4, recordId: accepted.recordId,
    feedbackRecordId: other.recordId, feedbackRevision: 1, text: "A new approach.", reason: "Try again." });
});

test("memory review refreshes page two, shows both originals and replaces only the reviewed version", async t => {
  const page = await startHistory(t, fullPage);
  await changeButton(page, "Next page").press("Enter");
  await respondHistory(page, 2, crossPage, 20);
  await reviewChange(page, 3, crossPage, 20);
  const review = page.getByRole("group", { name: "Review decision" });
  for (const [label, row, source] of [["Current", accepted, original], ["Proposed", editRule, other]] as const) {
    const section = review.getByRole("heading", { name: label + " · Version " + row.revision }).locator("..");
    for (const text of [row.text, row.reason, source.text, source.reason]) {
      assert.equal(await section.getByText(text, { exact: true }).textContent(), text);
    }
  }
  await reviewReason(page).fill(reviewText);
  await changeButton(page, "Replace current decision").press("Enter");
  const { write, receipt } = await changeWrite(page, 4, expectedReview("supersede"));
  await reply(page, 4, 200, { ...receipt, revision: 1 });
  const retry = changeButton(page, "Retry same review");
  await retry.waitFor();
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 5);
  assert.ok(await changeButton(page, "Review proposal").isDisabled());
  await retry.press("Enter");
  await call(page, 5, memoryApi, write);
  await page.evaluate(() => window.dearBuildFixture.disconnect(5));
  await retry.waitFor();
  await retry.press("Enter");
  await call(page, 6, memoryApi, write);
  await reply(page, 6, 200, { ...receipt, duplicate: true });
  await call(page, 7, memoryApi, historyRead(featureHistory, 20));
  await reply(page, 7, 503, memoryUnavailable);
  await page.getByText("Replacement recorded.").waitFor();
  assert.equal(await currentGuidance(page).count(), 0);
  assert.equal(await retry.count(), 0);
  await changeButton(page, "Reload history").press("Enter");
  const proposed = { ...crossPage.items[0], head: false, activeRevision: 4 };
  const replaced: JournalRow = { ...proposed, position: 22, current: true, head: true, eventId: receipt.eventId,
    revision: 4, action: "supersede", status: "accepted", reason: reviewText };
  await respondHistory(page, 8, { ...history([proposed, replaced]), related: [other] }, 20);
  await currentGuidance(page).getByText(editRule.text).waitFor();
  assert.equal(await currentGuidance(page).getByText(accepted.text).count(), 0);
});

test("memory review stops when fresh page two lacks an original or changes a citation or draft", async t => {
  const page = await startHistory(t, fullPage);
  await changeButton(page, "Next page").press("Enter");
  await respondHistory(page, 2, crossPage, 20);
  const review = changeButton(page, "Review proposal");
  await review.press("Enter");
  await respondHistory(page, 3, { ...crossPage, related: crossPage.related.slice(1) }, 20);
  await changeButton(page, "Reload history").press("Enter");
  assert.equal(await reviewReason(page).count(), 0);
  await respondHistory(page, 4, crossPage, 20);
  const changed = { ...crossPage, related: [{ ...original, reason: "Changed original." }, ...crossPage.related.slice(1)] };
  await review.press("Enter");
  await respondHistory(page, 5, changed, 20);
  await page.getByText(/The proposal or its guidance changed/).waitFor();
  assert.equal(await reviewReason(page).count(), 0);
  await review.press("Enter");
  const newActive = { ...changed, related: [...changed.related.slice(0, 2), { ...accepted, head: false, eventId: "another-acceptance" }] };
  await respondHistory(page, 6, newActive, 20);
  await page.getByText(/The proposal or its guidance changed/).waitFor();
  assert.equal(await reviewReason(page).count(), 0);
  await review.press("Enter");
  await respondHistory(page, 7, { ...newActive, items: [{ ...crossPage.items[0], eventId: "another-draft" }] }, 20);
  await page.getByText(/The proposal or its guidance changed/).waitFor();
  assert.equal(await reviewReason(page).count(), 0);
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 8);
});

test("memory review refuses a concurrent edit and keeps the reason separate from the new version", async t => {
  const data = history(editRows);
  const page = await startHistory(t, data);
  await reviewChange(page, 2, data);
  await reviewReason(page).fill(reviewText);
  await changeButton(page, "Replace current decision").press("Enter");
  await changeWrite(page, 3, expectedReview("supersede"));
  await reply(page, 3, 409, memoryConflict);
  await call(page, 4);
  await reply(page, 4, 200, subjectSnapshot());
  const concurrent = { ...editRule, position: 6, eventId: "newer", revision: 4, text: "Keep both." };
  const newer = history([...editRows.slice(0, 4), { ...editRule, head: false }, concurrent]);
  await respondHistory(page, 5, newer);
  await page.getByText(/^Unsent review/).press("Enter");
  assert.equal(await page.getByText(reviewText, { exact: true }).textContent(), reviewText);
  assert.equal(await reviewReason(page).count(), 0);
  await reviewChange(page, 6, newer);
  assert.equal(await reviewReason(page).inputValue(), "");
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 7);
  await reviewReason(page).fill(reviewText);
  await changeButton(page, "Dismiss proposal").press("Enter");
  await changeWrite(page, 7, expectedReview("dismiss", concurrent));
});

test("memory review keeps a rejected edit for correction and never attaches it to a renamed target", async t => {
  const page = await startHistory(t, history(activeRows));
  await changeButton(page, "Propose edit").press("Enter");
  const field = page.getByRole("textbox", { name: "Proposed decision" });
  await field.fill("Private unsent edit.");
  await proposalReason(page).fill(editRule.reason);
  const save = changeButton(page, "Save proposal");
  await save.press("Enter");
  const expected = { action: "edit", expectedRevision: 2, recordId: accepted.recordId,
    feedbackRecordId: original.recordId, feedbackRevision: 1, text: "Private unsent edit.", reason: editRule.reason };
  const first = await changeWrite(page, 2, expected);
  await reply(page, 2, 400, { error: "Invalid product memory request" });
  await field.waitFor();
  assert.equal(await field.inputValue(), expected.text);
  assert.ok(await save.isDisabled());
  await proposalReason(page).fill("New reason.");
  await save.press("Enter");
  const second = await changeWrite(page, 3, { ...expected, reason: "New reason." });
  assert.notEqual(first.receipt.eventId, second.receipt.eventId);
  await reply(page, 3, 409, memoryConflict);
  await call(page, 4);
  const renamed = { ...estioFeature, revision: 4, spec: { ...estioFeature.spec, name: "Renamed input" } };
  await reply(page, 4, 200, subjectSnapshot({ nodes: [renamed] }));
  await productRow(page, renamed.id).getByText(renamed.spec.name, { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 5);
  await openMemory(page);
  await respondHistory(page, 5, history(activeRows, { ...featureHistory, nodeRevision: 4 }));
  await page.getByText(/^Unsent proposal/).press("Enter");
  await page.getByText(expected.text, { exact: true }).waitFor();
  await changeButton(page, "Propose edit").press("Enter");
  assert.equal(await field.inputValue(), accepted.text);
  assert.equal(await proposalReason(page).inputValue(), "");
});

test("memory review reconciles only the exact uncertain proposal after a revision change", async t => {
  const page = await startHistory(t, history([original]));
  await page.getByText(/^Feedback ·/).press("Enter");
  await changeButton(page, "Propose goal").press("Enter");
  await page.getByRole("textbox", { name: "Proposed goal" }).fill(rule.text);
  await proposalReason(page).fill(rule.reason);
  await changeButton(page, "Save proposal").press("Enter");
  const { write, receipt } = await changeWrite(page, 2, { action: "draft", kind: "goal", expectedRevision: 0,
    feedbackRecordId: original.recordId, feedbackRevision: 1, text: rule.text, reason: rule.reason });
  await reply(page, 2, 200, { ...receipt, eventId: "wrong" });
  await changeButton(page, "Retry same proposal").press("Enter");
  await call(page, 3, memoryApi, write);
  await reply(page, 3, 409, memoryConflict);
  await call(page, 4);
  const renamed = { ...estioFeature, revision: 4, spec: { ...estioFeature.spec, name: "New feature name" } };
  await reply(page, 4, 200, subjectSnapshot({ nodes: [renamed] }));
  await productRow(page, renamed.id).getByText(renamed.spec.name, { exact: true }).waitFor();
  await openMemory(page);
  const target = { ...featureHistory, nodeRevision: 4 };
  const goal = { ...rule, kind: "goal" as const, position: 2, eventId: receipt.eventId, recordId: receipt.recordId };
  await respondHistory(page, 5, history([original, { ...goal, reason: "Wrong reason" }], target));
  await page.getByText(/couldn’t confirm your proposal/).waitFor();
  assert.equal(await changeButton(page, "Retry same proposal").count(), 0);
  assert.ok(await changeButton(page, "Review proposal").isDisabled());
  await changeButton(page, "Check history").press("Enter");
  await respondHistory(page, 6, history([original, goal], target));
  await page.getByText("Proposal recorded.").waitFor();
  assert.equal(await changeButton(page, "Review proposal").isDisabled(), false);
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 7);
});

test("memory review ignores a late review read on edition switch and clears an open review on late denial", async t => {
  const page = await startHistory(t, history(editRows));
  await changeButton(page, "Review proposal").press("Enter");
  await call(page, 2, memoryApi, historyRead(featureHistory));
  await openMemory(page, processNode.id);
  const editions = page.getByRole("group", { name: "Feedback and decisions edition" });
  await editions.getByRole("button", { name: "Estio" }).press("Enter");
  const estio = { ...processHistory, app: "estio" } as const;
  const substo = { ...processHistory, app: "substo" } as const;
  await respondHistory(page, 3, history([original, other, rule], estio));
  await changeButton(page, "Review proposal").press("Enter");
  await call(page, 4, memoryApi, historyRead(estio));
  await editions.getByRole("button", { name: "Substo" }).press("Enter");
  const data = history([original, other, { ...rule, text: "Substo rule." }], substo);
  await respondHistory(page, 5, data);
  await reply(page, 4, 200, history([original, other, rule], estio));
  await page.getByText("Substo rule.", { exact: true }).waitFor();
  assert.equal(await reviewReason(page).count(), 0);
  assert.equal(await page.getByText(rule.text, { exact: true }).count(), 0);
  await reviewChange(page, 6, data);
  await reviewReason(page).fill("Private review reason");
  await reply(page, 2, 403, { error: "Forbidden" });
  await denied(page);
  await pollingStopped(page, 7);
});

test("memory review ignores a late dismissal receipt and never retries on return", async t => {
  const data = history(editRows);
  const page = await startHistory(t, data);
  await reviewChange(page, 2, data);
  await reviewReason(page).fill(reviewText);
  await changeButton(page, "Dismiss proposal").press("Enter");
  const { receipt } = await changeWrite(page, 3, expectedReview("dismiss"));
  await openMemory(page, substoFeature.id);
  await showEmptyHistory(page, 4, substoHistory);
  await reply(page, 3, 200, receipt);
  assert.equal(await page.getByText("Dismissal recorded.").count(), 0);
  await openMemory(page);
  await respondHistory(page, 5, data);
  await changeButton(page, "Retry same review").waitFor();
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 6);
  await changeButton(page, "Check history").press("Enter");
  const dismissed: JournalRow = { ...editRule, action: "dismiss", status: "dismissed", eventId: receipt.eventId,
    position: 6, revision: 4, reason: reviewText };
  const previous = { ...editRule, head: false };
  await respondHistory(page, 6, history([...editRows.slice(0, 4), { ...previous, eventId: "unexpected" }, dismissed]));
  await changeButton(page, "Retry same review").waitFor();
  assert.equal(await page.getByText("Dismissal recorded.").count(), 0);
  await changeButton(page, "Check history").press("Enter");
  await respondHistory(page, 7, history([...editRows.slice(0, 4), previous, dismissed]));
  await page.getByText("Dismissal recorded.").waitFor();
  assert.equal(await changeButton(page, "Retry same review").count(), 0);
  await currentGuidance(page).getByText(accepted.text).waitFor();
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 8);
});

test("memory review stops on disablement and ignores a pending receipt after workspace denial", async t => {
  const data = history(editRows);
  const page = await startHistory(t, data);
  await reviewChange(page, 2, data);
  await reviewReason(page).fill(reviewText);
  await changeButton(page, "Replace current decision").press("Enter");
  const { receipt } = await changeWrite(page, 3, expectedReview("supersede"));
  await openMemory(page, substoFeature.id);
  await call(page, 4, memoryApi, historyRead(substoHistory));
  await reply(page, 4, 404, memoryOff);
  await page.getByText("Decisions and feedback are unavailable.").waitFor();
  assert.equal(await reviewReason(page).count(), 0);
  await page.clock.fastForward(15_000);
  await call(page, 5);
  await reply(page, 5, 401, {});
  await denied(page);
  await reply(page, 3, 200, receipt);
  await denied(page);
  await pollingStopped(page, 6);
});

const pendingLookup = { action: "pending-decisions" };
const pendingItem = (row: JournalRow, target = featureHistory) => ({
  target, kind: row.kind, recordId: row.recordId, eventId: row.eventId, revision: row.revision, position: row.position,
});
const pendingPanel = (page: Page) => page.getByRole("region", { name: "Review decisions" });
const pendingOpener = (page: Page) => changeButton(page, "Review decision for Import video · Estio");
const pendingPage = { ...history([editRule]), related: [original, other, { ...accepted, head: false }] };

async function pendingList(page: Page, index: number, items = [pendingItem(editRule)]) {
  await changeButton(page, index === 1 ? "Review decisions" : "Refresh decisions").press("Enter");
  await call(page, index, memoryApi, pendingLookup);
  await reply(page, index, 200, { status: "complete", items });
  await call(page, index + 1);
}

for (const width of [390, 1440]) test(`Needs you and Product keep one exact review draft without polling at ${width}px`, async t => {
  const { page } = await open(t, { width });
  await loadSubjects(page);
  const needs = page.locator("section").filter({ has: page.getByRole("heading", { name: /^Needs you/ }) });
  await needs.getByText("No tasks or conversations need attention.").waitFor();
  assert.doesNotMatch(await needs.innerText(), /Nothing is waiting|No decisions/);
  const data = subjectSnapshot({ jobs: [proposed] });
  await pendingList(page, 1);
  await reply(page, 2, 200, data);
  await needs.getByRole("button", { name: "Start", exact: true }).waitFor();
  await pendingOpener(page).press("Enter");
  await respondHistory(page, 3, pendingPage, 4);
  await reviewReason(page).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Review decision");
  await page.keyboard.press("Tab");
  assert.ok(await reviewReason(page).evaluate(el => el === document.activeElement));
  await reviewReason(page).fill(reviewText);
  await page.clock.runFor(15_000);
  await call(page, 4);
  await reply(page, 4, 200, data);
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 5);
  assert.equal(await reviewReason(page).inputValue(), reviewText);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  await openMemory(page);
  await respondHistory(page, 5, history(editRows));
  assert.equal(await pendingPanel(page).getByRole("textbox").count(), 0);
  await reviewChange(page, 6, history(editRows));
  assert.equal(await reviewReason(page).inputValue(), reviewText);
  await reviewReason(page).fill("From Product");
  await pendingOpener(page).press("Enter");
  await respondHistory(page, 7, pendingPage, 4);
  assert.equal(await reviewReason(page).inputValue(), "From Product");
  await changeButton(page, "Close review").press("Enter");
  assert.ok(await pendingOpener(page).evaluate(el => el === document.activeElement));
  await pendingOpener(page).press("Enter");
  await respondHistory(page, 8, pendingPage, 4);
  await changeButton(page, "Dismiss proposal").press("Enter");
  const { receipt } = await changeWrite(page, 9, { ...expectedReview("dismiss"), reason: "From Product" });
  await reply(page, 9, 200, receipt);
  await call(page, 10, memoryApi, historyRead(featureHistory, 4));
  await reply(page, 10, 503, memoryUnavailable);
  await pendingPanel(page).getByText("Dismissal recorded.").waitFor();
  await pendingPanel(page).getByText(/Couldn’t load decisions/).waitFor();
  assert.equal(await reviewReason(page).count(), 0);
  await changeButton(page, "Refresh decisions").press("Enter");
  await call(page, 11, memoryApi, pendingLookup);
  await reply(page, 11, 200, { status: "complete", items: [] });
  await pendingPanel(page).getByText("No decisions or goals need review.").waitFor();
  await page.keyboard.press("Escape");
  assert.ok(await changeButton(page, "Review decisions").evaluate(el => el === document.activeElement));
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), 12);
});

test("Needs you requires a successful Product refresh and invalidates a selected name on rename", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await pendingList(page, 1);
  await reply(page, 2, 503, {});
  await pendingPanel(page).getByText(/Couldn’t verify these proposals/).waitFor();
  assert.equal(await pendingOpener(page).count(), 0);
  await pendingList(page, 3);
  await reply(page, 4, 200, subjectSnapshot());
  await pendingOpener(page).press("Enter");
  await respondHistory(page, 5, pendingPage, 4);
  await reviewReason(page).fill("Private earlier reason");
  await page.clock.runFor(15_000);
  await call(page, 6);
  const renamed = { ...estioFeature, revision: 4, spec: { ...estioFeature.spec, name: "Save a video" } };
  const target = { ...featureHistory, nodeRevision: 4 };
  const data = subjectSnapshot({ nodes: [renamed] });
  await reply(page, 6, 200, data);
  await pendingPanel(page).getByText(/Product changed/).waitFor();
  assert.ok(await changeButton(page, "Refresh decisions").evaluate(el => el === document.activeElement));
  assert.equal(await reviewReason(page).count(), 0);
  await pendingList(page, 7, [pendingItem(editRule, target)]);
  await reply(page, 8, 200, data);
  await changeButton(page, "Review decision for Save a video · Estio").press("Enter");
  await respondHistory(page, 9, { ...pendingPage, target }, 4);
  assert.equal(await reviewReason(page).inputValue(), "");
  await pendingPanel(page).getByText("Unsent review · #5").press("Enter");
  await pendingPanel(page).getByText("Private earlier reason").waitFor();
});

test("a late pending write denial clears Product feedback and stops all workspace requests", async t => {
  const { page } = await open(t);
  await loadSubjects(page);
  await pendingList(page, 1);
  await reply(page, 2, 200, subjectSnapshot());
  await pendingOpener(page).press("Enter");
  await respondHistory(page, 3, pendingPage, 4);
  await reviewReason(page).fill(reviewText);
  await changeButton(page, "Replace current decision").press("Enter");
  await changeWrite(page, 4, expectedReview("supersede"));
  await openMemory(page, substoFeature.id);
  await showEmptyHistory(page, 5, substoHistory);
  await wordsField(page).fill("Private unsent feedback");
  await reply(page, 4, 403, { error: "Forbidden" });
  await denied(page);
  await pollingStopped(page, 6);
});
