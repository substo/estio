import assert from "node:assert/strict";
import test from "node:test";
import type { Locator, Page } from "playwright";
import { call, open, reply } from "./offline-browser";
import type { Job } from "./progress";

const at = "2026-12-19T13:00:00.000Z";
const feature = "f".repeat(40), base = "b".repeat(40), hotfix = "c".repeat(40);
const merge = { state: "merged", sha: feature, at };
const published = (revision: string) => ({ revision, at: "2026-12-19T13:30:00.000Z" });
const node = { id: "feature-import", revision: 1, spec: {
  kind: "feature", name: "Library import", purpose: "Import sources", product: "studio", app: "both",
} };
function task(id: string, checkpoint: object = {}): Job {
  return {
    id, key: id, revision: 3, state: "done", attempt: null, createdAt: at, updatedAt: at,
    spec: { title: id, reason: "Test", outcome: "Saved import", scope: ["lib/import.ts"], nodeIds: [node.id],
      acceptance: ["Review"], baseRevision: base, endpoint: "review", taskType: "implementation",
      profileId: "fixture", quality: 2, tools: ["code-write"], owner: "estio-build" },
    checkpoint: { t3: { threadId: "fixture-thread", branch: "build/import" }, merge, releaseCandidate: feature, ...checkpoint },
  };
}
type Release = ReturnType<typeof published> | null;

function replySnapshot(page: Page, index: number, jobs: Job[], release: Release) {
  return reply(page, index, 200, { control: { paused: false, revision: 1, profiles: [], worker: {} },
    jobs, release, nodes: [node], edges: [] });
}

async function load(page: Page, jobs: Job[], release: Release, index = 0) {
  if (index) await page.clock.runFor(15_000);
  await call(page, index);
  await replySnapshot(page, index, jobs, release);
}
const needs = (page: Page) => page.locator("section").filter({ has: page.getByRole("heading", { name: /^Needs you/ }) });
const product = (page: Page) => page.locator("#item-feature-import");
const deploy = { name: "Deploy current release", exact: true };
const methods = (page: Page) => page.evaluate(() => window.dearBuildFixture.calls.map(c => c.method));
const activeElement = (page: Page) => page.evaluate(() => document.activeElement?.tagName);

async function assertFocused(target: Locator) {
  assert.equal(await target.evaluate(el => document.activeElement === el ? "target" : document.activeElement?.tagName), "target");
}

function activateWithoutFocus(button: Locator) {
  return button.evaluate<void, HTMLButtonElement>(el => el.click());
}

async function openApproval(page: Page) {
  await page.getByRole("group", { name: "Status" }).getByRole("button", { name: /^Done/ }).press("Enter");
  const row = product(page);
  await row.locator(":scope > button").press("Enter");
  await row.getByRole("button", { name: /^Manual/ }).press("Enter");
  const approve = row.getByRole("button", deploy);
  await approve.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Deploy the current release?" });
  await dialog.waitFor();
  return { approve, dialog };
}

for (const width of [1440, 390]) test(`Release changes keep deployment history separate from manual approval at ${width}px`, async t => {
  const { page } = await open(t, { width });
  const done = { kind: "deploy", state: "done", sha: feature };
  const jobs = [task("Recorded", { workflow: done, nextStep: "Deployed and verified" }), task("Manual")];
  await load(page, jobs, published(feature));
  await needs(page).getByText("No tasks or conversations need attention.").waitFor();
  await page.getByRole("group", { name: "Status" }).getByRole("button", { name: /^Done/ }).press("Enter");
  const row = product(page);
  await row.locator(":scope > button").press("Enter");
  const history = row.getByRole("button", { name: /^Recorded/ });
  await history.press("Enter");
  assert.match(await history.innerText(), /Deploy action completed · Merged\. Commit matches the recorded release/);
  await row.getByText("Deploy action completed for ffffffff", { exact: true }).waitFor();
  await row.getByText("Technical details", { exact: true }).press("Enter");
  await row.getByText("The deployment passed verification when the action ran.").waitFor();

  // An independent hotfix, rollback and lost manifest do not undo a past action or request a new one.
  for (const [i, release] of [published(hotfix), published(base), null].entries()) {
    const manual = { ...jobs[1], spec: { ...jobs[1].spec, title: `Manual ${i}` } };
    await load(page, [jobs[0], manual], release, i + 1);
    await row.getByRole("button", { name: new RegExp("^Manual " + i) }).waitFor();
    await row.getByText("Merged. Release inclusion unknown.", { exact: true }).waitFor();
    assert.match(await history.innerText(), /Deploy action completed · Merged\. Release inclusion unknown/);
    assert.doesNotMatch(await row.innerText(), /\bdeployed\b|\bshipped\b/i);
    assert.equal(await row.getByRole("button", deploy).count(), 0);
    assert.equal(await needs(page).getByRole("button", deploy).count(), 0);
    await needs(page).getByText("No tasks or conversations need attention.").waitFor();
  }
  await history.press("Enter");
  await row.getByRole("button", { name: /^Manual/ }).press("Enter");
  await row.getByText("Merged. Deployment needs your separate approval.").waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  const approve = row.getByRole("button", deploy);
  await approve.press("Enter");
  const dialog = page.getByRole("dialog");
  await dialog.getByText(/Release ffffffff/).waitFor();
  const close = dialog.getByRole("button", { name: "Close", exact: true });
  const confirm = dialog.getByRole("button", { name: "Deploy", exact: true });
  await assertFocused(close);
  await page.keyboard.press("Shift+Tab");
  await assertFocused(confirm);
  await page.keyboard.press("Tab");
  await assertFocused(close);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page.clock.runFor(100);
  await assertFocused(approve);
  await page.keyboard.press("Enter");
  await dialog.waitFor();
  await page.keyboard.press("Tab");
  await assertFocused(dialog.getByRole("button", { name: "Cancel", exact: true }));
  await page.keyboard.press("Enter");
  await dialog.waitFor({ state: "detached" });
  await page.clock.runFor(100);
  await assertFocused(approve);
  assert.deepEqual(await methods(page), ["GET", "GET", "GET", "GET"]);
  await page.keyboard.press("Enter");
  await confirm.press("Enter");
  await dialog.waitFor({ state: "detached" });
  await call(page, 4, "/api/build", { action: "deploy", id: "Manual", revision: 3, sha: feature });
  assert.deepEqual(await methods(page), ["GET", "GET", "GET", "GET", "POST"]);
});

test("a refresh can remove the closed confirmation's trigger", async t => {
  const { page } = await open(t);
  const manual = task("Manual");
  await load(page, [manual], published(feature));
  const { approve, dialog } = await openApproval(page);
  // Hold Radix's close-autofocus timer until the pending snapshot is applied.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  await page.clock.runFor(15_000);
  await call(page, 1);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  const completed = task("Manual", { workflow: { kind: "deploy", state: "done", sha: feature } });
  await replySnapshot(page, 1, [completed], published(feature));
  await approve.waitFor({ state: "detached" });
  await page.clock.runFor(100);
  assert.equal(await activeElement(page), "BODY");

  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await settings.focus();
  await load(page, [manual], published(feature), 2);
  await approve.waitFor();
  await assertFocused(settings);
  assert.equal(await dialog.count(), 0);
  assert.deepEqual(await methods(page), ["GET", "GET", "GET"]);
});

test("dismissal leaves a disabled trigger alone during a command refresh", async t => {
  const { page } = await open(t);
  const jobs = [task("Manual"), task("Pending check", { workflow: { kind: "deploy", state: "blocked" } })];
  await load(page, jobs, published(feature));
  const { approve, dialog } = await openApproval(page);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await activateWithoutFocus(needs(page).getByRole("button", { name: "Check conversation status" }));
  await call(page, 1, "/api/build", { action: "check-workflow", id: "Pending check", revision: 3 });
  await reply(page, 1, 200, {});
  await call(page, 2);
  assert.ok(await approve.isDisabled());
  await page.clock.runFor(100);
  assert.equal(await activeElement(page), "BODY");
  await replySnapshot(page, 2, jobs, published(feature));
  await approve.and(page.locator(":enabled")).waitFor();
  await page.clock.runFor(100);
  assert.equal(await activeElement(page), "BODY");
  assert.equal(await dialog.count(), 0);
  assert.deepEqual(await methods(page), ["GET", "POST", "GET"]);
});

test("closing approval preserves focus in the next dialog and through later refreshes", async t => {
  const { page } = await open(t);
  const jobs = [task("Manual")];
  await load(page, jobs, published(feature));
  const { dialog } = await openApproval(page);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await activateWithoutFocus(page.getByRole("button", { name: "Talk to DearBuild", exact: true }));
  const message = page.getByRole("dialog", { name: "New conversation" }).getByRole("textbox", { name: "Message" });
  await message.waitFor();
  await assertFocused(message);
  await page.clock.runFor(100);
  await assertFocused(message);
  await load(page, jobs, published(hotfix), 1);
  await product(page).getByText("Merged. Release inclusion unknown.", { exact: true }).waitFor({ state: "attached" });
  await assertFocused(message);
  assert.equal(await dialog.count(), 0);
  assert.deepEqual(await methods(page), ["GET", "GET"]);
});

test("Needs you keeps explicit blockers, stopped-writer checks and missing worker contact", async t => {
  const { page } = await open(t);
  const action = (state: string) => ({ kind: "deploy", state });
  const jobs = [
    task("Uncertain writer", { workflow: { ...action("blocked"), reason: "Check writer" } }),
    task("Active", { workflow: action("running") }), task("Waiting", { workflow: action("queued") }),
    task("Earlier", { workflow: { ...action("done"), sha: base } }),
  ];
  await load(page, jobs, published(feature));
  const inbox = needs(page);
  await inbox.getByText("Pending work has no recent Mac worker contact").waitFor();
  await inbox.getByText(/Deploy: needs attention · Check writer/).waitFor();
  assert.equal(await inbox.getByRole("button", { name: "Check conversation status" }).count(), 1);
  assert.equal(await inbox.getByRole("button", { name: /Send and retry|Deploy current release/ }).count(), 0);
  await load(page, jobs, null, 1);
  const row = product(page);
  await row.locator(":scope > button").press("Enter");
  for (const name of [/^Uncertain writer/, /^Active/, /^Waiting/]) {
    const button = row.getByRole("button", { name });
    await button.press("Enter");
    assert.match(await button.innerText(), /Release inclusion unknown/);
    assert.equal(await row.getByRole("button", deploy).count(), 0);
    await button.press("Enter");
  }
  await row.getByRole("button", { name: /^Earlier/ }).press("Enter");
  await row.getByText("Deploy action completed for bbbbbbbb").waitFor();
  assert.equal(await row.getByRole("button", deploy).count(), 1);
  assert.equal(await inbox.getByRole("button", deploy).count(), 0);
  await inbox.getByText(/Check writer/).waitFor();
  assert.deepEqual(await methods(page), ["GET", "GET"]);
});
