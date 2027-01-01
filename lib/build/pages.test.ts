import assert from "node:assert/strict";
import test from "node:test";
import { activePage, previousPages, removedObservation } from "./pages";
import { productMap, matches } from "./features";

const page = (id: string, route: string, removed = false) => ({
  id: "file-" + id,
  spec: { name: id, purpose: "test", kind: "page", route, sourceRefs: [`app/(main)${route}/page.tsx`],
    observed: removed ? removedObservation : "Tracked source", freshness: "stale" },
});
const before = page("old", "/admin/platform/build", true), after = page("new", "/dearbuild");
const job = (id: string, nodeIds: string[], scope: string[]) => ({
  id, state: "done", updatedAt: "2026-12-19", checkpoint: null, spec: { title: id, outcome: "test", nodeIds, scope },
});

test("only removed scanner pages leave the active page list, even before another scan", () => {
  const curated = { ...before, id: "curated" };
  assert.deepEqual([before, after, curated, { ...after, spec: { ...after.spec, kind: "feature" } }].filter(activePage), [after, curated]);
  assert.deepEqual([...previousPages([before, after])], [[after.id, before]]);
});

test("no navigation guess for missing, restored, ambiguous, unrelated or inconsistent pages", () => {
  const restored = page("old", before.spec.route);
  for (const nodes of [
    [before], [before, page("new", after.spec.route, true)], [restored, after],
    [before, restored, after], [before, after, page("other", after.spec.route)],
    [before, page("other", before.spec.route, true), after],
    [page("old", "/admin/platform/build/other", true), page("new", "/dearbuild/other")],
    [before, { ...after, id: "manual" }], [before, { ...after, spec: { ...after.spec, sourceRefs: before.spec.sourceRefs } }],
    [before, { ...after, spec: { ...after.spec, sourceRefs: [...after.spec.sourceRefs, "misc"] } }],
  ]) assert.equal(previousPages(nodes).size, 0);
});

test("previous work and features have separate links, no extra pages, status or current evidence", () => {
  const feature = { id: "feature-1", spec: { name: "Original", purpose: "Old feature", kind: "feature" } };
  const missing = page("gone", "/somewhere", true);
  const jobs = [
    job("legacy", [before.id], before.spec.sourceRefs), job("scoped", [], before.spec.sourceRefs),
    job("feature", [feature.id, before.id], before.spec.sourceRefs), job("current", [after.id], after.spec.sourceRefs),
    job("unknown", [missing.id], missing.spec.sourceRefs),
  ];
  const map = productMap({ nodes: [before, after, feature, missing], jobs, edges: [
    { fromId: before.id, toId: feature.id, kind: "contains" },
    { fromId: after.id, toId: missing.id, kind: "uses" },
  ] });
  assert.deepEqual(map.features.filter(f => f.kind === "page").map(f => f.nodeId), [after.id]);
  assert.deepEqual(map.features.flatMap(f => f.jobIds).sort(), jobs.map(j => j.id).sort());
  assert.deepEqual(map.history.get(after.id), { previousId: before.id, entryIds: [feature.id, "job:legacy", "job:scoped"] });
  assert.equal(map.history.size, 1);
  assert.equal(map.featuresOfPage.size, 0);
  assert.deepEqual(map.features.flatMap(f => f.workPageIds), [after.id]);
  assert.deepEqual(map.byId.get("page:" + after.id)?.jobIds, ["current"]);
  assert.ok(matches(map.byId.get(feature.id)!, { q: "old dearbuild" }));
});

test("Platform retains one historical link per moved screen only after the scanner retires it", () => {
  for (const suffix of ["", "/access", "/access/settings", "/notifications", "/health", "/backups"]) {
    const retired = page("old", "/admin/platform" + suffix, true);
    const current = page("new", "/platform" + suffix);
    assert.deepEqual([...previousPages([retired, current])], [[current.id, retired]]);
    assert.equal(previousPages([page("live", retired.spec.route), current]).size, 0);
    assert.equal(previousPages([retired, current, page("duplicate", current.spec.route)]).size, 0);
  }
  assert.equal(previousPages([page("old", "/admin/platform/other", true), page("new", "/platform/other")]).size, 0);
});
