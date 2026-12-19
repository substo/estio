import assert from "node:assert/strict";
import test from "node:test";
import type { Page } from "playwright";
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
async function load(page: Page, jobs: Job[], release: ReturnType<typeof published> | null, index = 0) {
  if (index) await page.clock.runFor(15_000);
  await call(page, index);
  await reply(page, index, 200, { control: { paused: false, revision: 1, profiles: [], worker: {} },
    jobs, release, nodes: [node], edges: [] });
}
const needs = (page: Page) => page.locator("section").filter({ has: page.getByRole("heading", { name: /^Needs you/ }) });
const product = (page: Page) => page.locator("#item-feature-import");
const deploy = { name: "Deploy current release", exact: true };
const methods = (page: Page) => page.evaluate(() => window.dearBuildFixture.calls.map(c => c.method));

for (const width of [1440, 390]) test(`Release changes keep deployment history separate from manual approval at ${width}px`, async t => {
  const { page } = await open(t, { width });
  const done = { kind: "deploy", state: "done", sha: feature };
  const jobs = [task("Recorded", { workflow: done, nextStep: "Deployed and verified" }), task("Manual")];
  await load(page, jobs, published(feature));
  await needs(page).getByText("Nothing is waiting for you.").waitFor();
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
    await needs(page).getByText("Nothing is waiting for you.").waitFor();
  }
  await history.press("Enter");
  await row.getByRole("button", { name: /^Manual/ }).press("Enter");
  await row.getByText("Merged. Deployment needs your separate approval.").waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  const approve = row.getByRole("button", deploy);
  await approve.press("Enter");
  const dialog = page.getByRole("dialog");
  await dialog.getByText(/Release ffffffff/).waitFor();
  assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)));
  for (const key of ["Shift+Tab", "Tab"]) {
    await page.keyboard.press(key);
    assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)));
  }
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(await methods(page), ["GET", "GET", "GET", "GET"]);
  // The shared confirmation dialog does not restore its external opener after Escape.
  await approve.focus();
  await approve.press("Enter");
  await dialog.getByRole("button", { name: "Deploy", exact: true }).press("Enter");
  await call(page, 4, "/api/build", { action: "deploy", id: "Manual", revision: 3, sha: feature });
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
