import assert from "node:assert/strict";
import test from "node:test";
import { ownerPanel, panelRequest, parseOwnerPanel } from "./owner-panels-api";
import { playbookDefaults, playbookNames } from "./playbook";

const empty = { more: false, items: [] };
const home = { mode: "lookup-only", view: "home", app: "estio", attention: empty, blockers: empty };
const time = "2026-12-20T08:30:00.000Z";
const instructions = playbookNames.map(name => ({ name, source: "default", text: playbookDefaults[name].text }));

test("Home differences are private, bounded and scoped to the requested edition", () => {
  const hint = { feature: "pilot-20261220-studio-source-import", revision: 1, edition: "estio", checkedAt: time };
  const other = { ...hint, edition: "substo" };
  assert.ok(ownerPanel.safeParse({ ...home, libraryDifferences: [hint] }).success);
  assert.ok(ownerPanel.safeParse({ ...home, app: null, libraryDifferences: [hint, other] }).success);
  for (const entries of [[other], [hint, hint], [], [{ ...hint, feature: "other" }],
    [{ ...hint, feedback: "private" }], [{ ...hint, revision: 0 }]]) {
    assert.equal(ownerPanel.safeParse({ ...home, libraryDifferences: entries }).success, false);
  }
});

test("panel contract binds the returned view, mode and edition to the request", () => {
  assert.deepEqual(parseOwnerPanel(home, { view: "home", app: "estio" }), home);
  assert.throws(() => parseOwnerPanel(home, { view: "home", app: "substo" }));
  assert.throws(() => parseOwnerPanel(home, { view: "home" }));
  assert.throws(() => parseOwnerPanel(home, { view: "work", app: "estio" }));
  assert.equal(panelRequest.safeParse({ view: "home", app: "both" }).success, false);
  assert.equal(panelRequest.safeParse({ view: "home", projectId: "other" }).success, false);
  assert.equal(ownerPanel.safeParse({ ...home, mode: "operator" }).success, false);
  assert.equal(ownerPanel.safeParse({ ...home, talks: [] }).success, false);
});

test("work permits only the lane's statuses and rejects private fields at every depth", () => {
  const item = { status: "review", title: "Verify Library", outcome: "Keep notes", acceptance: ["Notes stay"], updatedAt: time };
  const page = (row: unknown) => ({ ...home, attention: { more: false, items: [row] } });
  assert.equal(ownerPanel.safeParse(page(item)).success, true);
  assert.equal(ownerPanel.safeParse(page({ ...item, status: "done" })).success, false);
  for (const extra of [{ leaseToken: "private" }, { checkpoint: {} }, { threadId: "private" }, { feedback: "private" }]) {
    assert.equal(ownerPanel.safeParse(page({ ...item, ...extra })).success, false);
  }
  assert.equal(ownerPanel.safeParse(page({ ...item, updatedAt: "2026-02-29T08:30:00.000Z" })).success, false);
  assert.equal(ownerPanel.safeParse(page({ ...item, story: {
    concept: "Keep notes", achieved: [], howItWorks: [], next: [], by: "private",
  } })).success, false);
});

test("approved guidance allows shared records and refuses drafts, originals and the other edition", () => {
  const item = { name: "Library", app: "both", kind: "decision", text: "Keep notes.", acceptedAt: time };
  const page = (row: unknown) => ({
    mode: "lookup-only", view: "playbook", app: "estio", instructions, repositoryGuidance: ["AGENTS.md"],
    approved: { status: "complete", items: [row] },
  });
  assert.equal(ownerPanel.safeParse(page(item)).success, true);
  assert.equal(ownerPanel.safeParse(page({ ...item, app: "substo" })).success, false);
  assert.equal(ownerPanel.safeParse(page({ ...item, originalFeedback: "private" })).success, false);
  assert.equal(ownerPanel.safeParse(page({ ...item, status: "draft" })).success, false);
  assert.equal(ownerPanel.safeParse({ ...page(item), instructions: instructions.slice().reverse() }).success, false);
  assert.equal(ownerPanel.safeParse({ ...page(item), repositoryGuidance: [".agents/skills/../SKILL.md"] }).success, false);
});
