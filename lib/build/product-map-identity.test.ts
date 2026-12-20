import assert from "node:assert/strict";
import test from "node:test";
import { applyFilters, defaultFilters, matches, productMap, statuses, type App, type Area } from "./features";
import { removedObservation } from "./pages";
import { productDisplayKey } from "./product-links";
import type { WorkspaceNode } from "./workspace-view";

type Edition = Exclude<App, "unknown">;
const operation = "op-00000000-0000-4000-8000-000000000001";
const otherOperation = "op-00000000-0000-4000-8000-000000000002";
const subject = (id: string, name: string, primaryArea: Area, app: Edition): WorkspaceNode => {
  const base = { name, primaryArea, app, naming: "owner", product: "studio", purpose: "Preserve human notes." } as const;
  return { id, revision: 3, spec: id.startsWith("op-") ? { ...base, kind: "process" } :
    { ...base, kind: "feature", coverage: "confirmed", observed: "Drafted by review r1; confirmed by owner" } };
};
const page = (id: string, route: string, removed = false): WorkspaceNode => ({
  id, revision: 1, spec: { kind: "page", name: id, purpose: "Browse", product: "shared", app: "both",
    naming: "derived", route, sourceRefs: [`app/(main)${route}/page.tsx`], observed: removed ? removedObservation : "Tracked" },
});
const resource = (id: string, path: string, app: Edition): WorkspaceNode => ({
  id, revision: 1, spec: { name: id, kind: "resource", purpose: "Inventory", app, product: "shared", sourceRefs: [path] },
});
const link = (fromId: string, toId: string, kind = "contains") => ({ fromId, toId, kind });
const job = (id: string, nodeIds: string[], area = "", scope: string[] = [], state = "proposed", hour = 1) => {
  const updatedAt = new Date(Date.UTC(2026, 11, 19, hour)).toISOString();
  return { id, state, updatedAt, spec: { title: id, outcome: "Keep notes", nodeIds, scope },
    checkpoint: area ? { story: { area, concept: "Keep notes", updatedAt } } : null };
};
const library = page("file-library", "/studio/library");
const studio = subject("feature-studio", "Add source", "Studio", "both");
const crm = subject("feature-crm", "Add source", "CRM", "estio");
const substo = subject("feature-substo", "Add source", "CRM", "substo");
const refresh = subject(operation, "Refresh sources", "Studio", "estio");

const ordinary = (id: string, app: Edition, name = "Add source"): WorkspaceNode => ({
  id, revision: 1, spec: { name, purpose: "Save a URL.", kind: "feature", app, product: "studio" },
});

for (const sibling of [undefined, ordinary("B", "substo"), ordinary("B", "both")]) {
  test(`story history survives first confirmation and rename with ${sibling?.spec.app ?? "no"} sibling`, () => {
    const original = ordinary("A", "both");
    const confirmed = subject(original.id, "Add source", "Studio", "both");
    const renamed = subject(original.id, "Import video", "Studio", "both");
    const jobs = [job("history", [], "Add source", [], "done"), job("direct", ["A"], "Add source"),
      job("new-label", [], "Import video", ["app/(main)/admin/properties/page.tsx"], "approved")];
    const others = sibling ? [sibling] : [];
    const maps = [[original, ...others], [confirmed, ...others], [renamed, ...others],
      [renamed, ...others, ordinary("C", "estio"), ordinary("D", "substo", "Import-video")]]
      .map(nodes => productMap({ nodes, jobs, edges: [] }));
    assert.deepEqual(maps.map(m => m.byJob.get("history")), Array(4).fill("area:add-source"));
    for (const map of maps) {
      assert.deepEqual(map.byJob, maps[0].byJob);
      assert.equal(map.byJob.get("direct"), "A");
      assert.equal(map.byJob.get("new-label"), "area:import-video");
      const history = map.byId.get("area:add-source")!;
      assert.equal(history.nodeId, undefined);
      assert.equal(history.app, "unknown");
      assert.equal(history.status, "done");
      assert.deepEqual(history.jobIds, ["history"]);
      assert.ok(matches(history, { q: "Add source" }));
      for (const app of ["substo", "estio"] as const) assert.ok(!matches(history, { app }));
      assert.equal(map.byId.get("area:import-video")?.app, "estio");
      for (const record of map.features.filter(f => f.nodeId)) {
        assert.deepEqual(record.jobIds, record.id === "A" ? ["direct"] : []);
        assert.equal(record.status, "idea");
        if (record.id !== "A") assert.equal(record.summary, "Save a URL.");
      }
    }
  });
}

test("occupied story keys keep distinct entries and leave the raw link for review", () => {
  const key = "area:add-source";
  const nodes = [ordinary(key, "substo"), ordinary(key + ":1", "estio")];
  const jobs = [job("direct", [key]), job("old", [], "Add source", [], "done"), job("recent", [], "ADD-source", [], "approved", 2)];
  const map = productMap({ nodes, jobs, edges: [] });
  const group = map.byId.get(map.byJob.get("old")!)!;
  assert.equal(group.storyKey, key);
  assert.deepEqual(group.jobIds, ["recent", "old"]);
  assert.equal(group.app, "unknown");
  assert.equal(group.status, "doing");
  assert.equal(map.byJob.get("direct"), key);
  assert.deepEqual(map.byId.get(key)?.jobIds, ["direct"]);
  assert.equal(map.features.length, map.byId.size);
  assert.equal(productDisplayKey(map, key), "conflict");
  assert.deepEqual(productMap({ nodes: nodes.reverse(), jobs: jobs.reverse(), edges: [] }), map);
});

test("a feature name cannot displace inferred work or turn a story into file evidence", () => {
  const queue = resource("queue", "lib/queue/refresh-sources.ts", "estio");
  const google = resource("google", "lib/google/import.ts", "both");
  const jobs = [job("queue-work", [queue.id], "Refresh sources"), job("label", [], "Refresh sources", [], "done"),
    job("import", [], "Google", [...google.spec.sourceRefs!, "lib/other.ts"], "approved", 2),
    job("unrelated", [], "Google", ["lib/other.ts"], "done")];
  for (const extra of [[], [ordinary("sync", "substo", "Refresh sources"), ordinary("search", "estio", "Google")],
    [refresh, subject("search", "Google", "CRM", "estio")]]) {
    const map = productMap({ nodes: [queue, google, ...extra], jobs, edges: [] });
    assert.equal(map.byJob.get("queue-work"), "process:refresh-sources");
    assert.equal(map.byJob.get("label"), "area:refresh-sources");
    assert.equal(map.byJob.get("import"), "tech:google");
    assert.equal(map.byJob.get("unrelated"), "area:google");
    assert.equal(map.byId.get("area:refresh-sources")?.app, "unknown");
  }
});

test("Library rename retains explicit work, linked pages and scope without taking label-only history", () => {
  const listing = page("file-listings", "/admin/properties");
  const jobs = [
    job("external-t3:original", [studio.id, studio.id, listing.id], "Add source", ["app/(main)/admin/properties/"], "done"),
    job("follow-up", [studio.id], "Other", [], "approved", 3),
    job("label", [], "Add source"), job("future-label", [], "Import video"),
    job("dropped", [studio.id], "", [], "revoked"),
  ];
  const project = (feature: WorkspaceNode) => productMap({ nodes: [listing, library, feature], jobs,
    edges: [link(library.id, studio.id), link(library.id, studio.id), link(studio.id, listing.id)] });
  const before = project(studio);
  const after = project(subject(studio.id, "Import video", "Studio", "both"));
  assert.deepEqual(before.byJob, after.byJob);
  for (const map of [before, after]) {
    const record = map.byId.get(studio.id)!;
    assert.equal(record.nodeId, studio.id);
    assert.deepEqual(record.areas, ["Studio"]);
    assert.equal(record.app, "both");
    assert.equal(record.status, "doing");
    assert.deepEqual(record.jobIds, ["follow-up", "external-t3:original"]);
    assert.equal(map.byJob.get("external-t3:original"), studio.id);
    assert.equal(map.byJob.get("label"), "area:add-source");
    assert.equal(map.byJob.get("future-label"), "area:import-video");
    assert.ok(!map.byJob.has("dropped"));
    assert.deepEqual(record.pageIds, [library.id]);
    assert.deepEqual(record.workPageIds, [listing.id]);
    assert.deepEqual([...map.featuresOfPage], [[library.id, [studio.id]]]);
    assert.equal(map.features.length, map.byId.size);
  }
  assert.equal(after.byId.get(studio.id)?.name, "Import video");
  assert.ok(matches(after.byId.get(studio.id)!, { q: "import video library" }));
  assert.ok(!matches(after.byId.get(studio.id)!, { q: "Add source" }));
});

test("linked task stories stay on the task and cannot replace a confirmed purpose", () => {
  for (const node of [studio, refresh]) {
    const work = job("linked", [node.id], node.spec.name);
    const map = productMap({ nodes: [node], edges: [], jobs: [work] });
    const entry = map.byId.get(node.id)!;
    assert.equal(entry.summary, node.spec.purpose);
    assert.equal(entry.story, undefined);
    assert.deepEqual(entry.jobIds, [work.id]);
    assert.equal(work.checkpoint?.story.concept, "Keep notes");
  }
});

test("shared and concrete editions stay distinct across same-name areas, filters and related links", () => {
  const listing = page("file-listings", "/admin/properties");
  const nodes = [substo, library, crm, studio, listing];
  const edges = [crm, substo, studio].flatMap(n => [link(library.id, n.id), link(listing.id, n.id)]);
  const map = productMap({ nodes, edges, jobs: [] });
  assert.deepEqual(map.features.map(f => f.id), [crm.id, studio.id, substo.id]);
  assert.deepEqual(map.featuresOfPage.get(listing.id), [crm.id, studio.id]);
  assert.deepEqual(map.byId.get(crm.id)?.relatedIds, [studio.id]);
  assert.deepEqual(map.byId.get(substo.id)?.relatedIds, [studio.id]);
  assert.deepEqual(map.byId.get(studio.id)?.relatedIds, [crm.id, substo.id]);
  for (const app of ["estio", "substo"] as const) {
    const filters = { ...defaultFilters, app, q: "add source" };
    const { shown, counts } = applyFilters(map.features, filters);
    assert.deepEqual(counts, { idea: 2, doing: 0, done: 0 });
    assert.equal(shown.length, 2);
    assert.deepEqual(applyFilters(map.features, { ...filters, area: "Studio" }).shown.map(f => f.id), [studio.id]);
    assert.deepEqual(applyFilters(map.features, { ...filters, area: "CRM" }).shown.map(f => f.id),
      [app === "estio" ? crm.id : substo.id]);
  }
  assert.deepEqual(productMap({ nodes: nodes.reverse(), edges: edges.reverse(), jobs: [] }), map);
});

test("ambiguous, mixed and missing subject references keep one standalone job link", () => {
  const ordinary: WorkspaceNode = { id: "concept", revision: 1,
    spec: { name: "Ordinary", purpose: "Idea", kind: "feature", app: "both", product: "shared" } };
  const nodes = [studio, crm, ordinary, refresh, library];
  const jobs = [[crm.id, studio.id], [operation, studio.id], [ordinary.id, operation], ["missing", crm.id], ["missing"]]
    .map((ids, i) => job(`conflict-${i}`, [...ids, library.id], "Ordinary", [], "done"));
  const map = productMap({ nodes, edges: [], jobs });
  assert.deepEqual(map.features.flatMap(f => f.jobIds).sort(), jobs.map(j => j.id));
  for (const j of jobs) assert.equal(map.byJob.get(j.id), "job:" + j.id);
  for (const n of [studio, crm, ordinary, refresh]) assert.deepEqual(map.byId.get(n.id)?.jobIds, []);
  assert.deepEqual(productMap({ nodes, edges: [], jobs: jobs.reverse().map(j => ({
    ...j, spec: { ...j.spec, nodeIds: j.spec.nodeIds.reverse() },
  })) }), map);
});

test("assigned processes survive rename and file collisions without merging or claiming inventory work", () => {
  const queue = resource("queue", "lib/queue/refresh-sources.ts", "both");
  const cron = resource("cron", "app/api/cron/refresh-sources/route.ts", "both");
  const other = subject(otherOperation, "Refresh sources", "CRM", "both");
  const jobs = [job("older", [operation, queue.id], "Add source", [], "done"),
    job("current", [operation, operation], "", [], "approved", 2),
    job("legacy", [queue.id], "Refresh sources"), job("screen", [library.id])];
  const edges = [link(cron.id, queue.id, "uses"), link(operation, queue.id, "uses"), link(other.id, queue.id, "reads"),
    link(library.id, operation), link(library.id, studio.id), link(studio.id, operation, "uses")];
  const project = (process: WorkspaceNode) =>
    productMap({ nodes: [process, other, queue, cron, library, studio], edges, jobs });
  const before = project(refresh);
  const after = project(subject(operation, "Reload", "Studio", "estio"));
  assert.deepEqual(before.byJob, after.byJob);
  for (const map of [before, after]) {
    const assigned = map.byId.get(operation)!;
    assert.equal(assigned.nodeId, operation);
    assert.equal(assigned.status, "doing");
    assert.deepEqual(assigned.areas, ["Studio"]);
    assert.equal(assigned.app, "estio");
    assert.deepEqual(assigned.jobIds, ["current", "older"]);
    assert.equal(map.byJob.get("older"), operation);
    assert.equal(map.byJob.get("legacy"), "process:refresh-sources");
    assert.equal(map.byId.get(other.id)?.status, "idea");
    assert.deepEqual(map.byId.get(other.id)?.files, queue.spec.sourceRefs);
    assert.deepEqual(map.byId.get(other.id)?.jobIds, []);
    assert.deepEqual(assigned.pageIds, [library.id]);
    assert.deepEqual(assigned.relatedIds, [studio.id]);
    assert.deepEqual(map.featuresOfPage.get(library.id), [studio.id]);
    assert.deepEqual(map.byId.get(studio.id)?.processIds, [operation]);
    assert.deepEqual(map.byId.get("page:" + library.id)?.processIds, [operation]);
    assert.equal(map.features.filter(f => f.kind === "process").length, 3);
    assert.deepEqual(applyFilters(map.features, { statuses, kind: "process", app: "substo" }).shown.map(f => f.id),
      ["process:refresh-sources", other.id]);
  }
  assert.equal(after.byId.get(operation)?.name, "Reload");
  assert.ok(!after.byId.has("process:reload"));
});

test("unrelated inferred processes with colliding slugs retain distinct files and deterministic IDs", () => {
  const cron = resource("cron", "app/api/cron/refresh-sources/route.ts", "estio");
  const queue = resource("queue", "lib/queue/refresh_sources.ts", "substo");
  const nodes = [cron, queue, refresh];
  const jobs = [job("story", [], "Refresh sources")];
  const map = productMap({ nodes, edges: [], jobs });
  assert.deepEqual(map.byId.get("process:refresh-sources:cron")?.files, cron.spec.sourceRefs);
  assert.deepEqual(map.byId.get("process:refresh-sources:queue")?.files, queue.spec.sourceRefs);
  assert.equal(map.byJob.get("story"), "area:refresh-sources");
  assert.equal(map.byId.get(operation)?.status, "idea");
  assert.deepEqual(productMap({ nodes: nodes.reverse(), edges: [], jobs }), map);
});

test("a move keeps historical links separate from current containment and work", () => {
  const old = page("file-old", "/admin/platform/build", true), current = page("file-current", "/dearbuild");
  const nodes = [old, current, studio, refresh, crm];
  const edges = [link(old.id, studio.id), link(old.id, operation), link(old.id, studio.id),
    link(current.id, crm.id), link(current.id, operation, "uses"), link("missing", studio.id)];
  const jobs = [job("historical", [studio.id, old.id], "", old.spec.sourceRefs, "done"),
    job("legacy", [old.id]), job("current", [current.id])];
  const map = productMap({ nodes, edges, jobs });
  assert.deepEqual(map.history.get(current.id), { previousId: old.id, entryIds: [studio.id, operation, "job:legacy"] });
  assert.deepEqual(map.featuresOfPage.get(current.id), [crm.id]);
  assert.deepEqual(map.byId.get(studio.id)?.pageIds, []);
  assert.deepEqual(map.byId.get(studio.id)?.workPageIds, []);
  assert.deepEqual(map.byId.get(operation)?.pageIds, []);
  assert.deepEqual(map.byId.get(operation)?.relatedIds, []);
  assert.equal(map.byId.get(studio.id)?.status, "done");
  assert.equal(map.byJob.get("historical"), studio.id);
  assert.equal(map.byJob.get("current"), "page:" + current.id);
  assert.ok(matches(map.byId.get(operation)!, { q: "old dearbuild" }));
});

test("missing, reversed, retired and out-of-scope dependencies cannot identify or finish a process", () => {
  const unknown = resource("file-default", "lib/queue/refresh-sources.ts", "both");
  const retired = resource("file-retired", "lib/retired.ts", "estio");
  const foreign = resource("other-edition", "lib/other.ts", "substo");
  const shared = resource("shared", "lib/google/import.ts", "both");
  const nodes = [refresh, studio, library, foreign, shared,
    { ...unknown, spec: { ...unknown.spec, route: "/studio/library" } },
    { ...retired, spec: { ...retired.spec, observed: removedObservation } }];
  const edges = [link(operation, library.id, "reads"), link(unknown.id, operation, "uses"),
    ...["missing", unknown.id, retired.id, foreign.id, shared.id].map(id => link(operation, id, "writes")),
    link(operation, shared.id, "reads"), link(studio.id, shared.id, "uses")];
  const jobs = [job("file-only", [shared.id], "", shared.spec.sourceRefs, "done")];
  const map = productMap({ nodes, edges, jobs });
  const entry = map.byId.get(operation)!;
  assert.deepEqual(entry.files, shared.spec.sourceRefs);
  assert.deepEqual(entry.pageIds, []);
  assert.deepEqual(entry.jobIds, []);
  assert.equal(entry.status, "idea");
  assert.deepEqual(entry.tech, ["Google"]);
  assert.deepEqual(map.byId.get("tech:google")?.processIds, [operation]);
  assert.deepEqual(map.byId.get(studio.id)?.processIds, []);
  assert.equal(map.byJob.get("file-only"), "job:file-only");
  assert.ok(map.byId.has("process:refresh-sources"));
});
