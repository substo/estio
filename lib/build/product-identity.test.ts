import assert from "node:assert/strict";
import test from "node:test";
import { productMap } from "./features";
import { removedObservation } from "./pages";
import { resolveProductIdentity, type ProductSubject } from "./product-identity";

const scope = { projectId: "pilot", app: "estio" } as const;
const library = {
  ...scope, app: "both", id: "file-library", relation: "contains",
  spec: { kind: "page", route: "/studio/library", observed: "Tracked source", freshness: "verified",
    sourceRevision: "r1", evidenceRevision: "r1", checks: ["Add the same URL twice and preserve human notes"] },
  evidence: { source: "Owner confirmed draft", coverage: "confirmed", revision: "r1" },
} satisfies NonNullable<ProductSubject["links"]>[number];
const add = {
  ...scope, app: "both", kind: "feature", nodeId: "feature-a1", coverage: "confirmed",
  name: "Add source", primaryArea: "Studio", links: [library],
} satisfies ProductSubject;
const renamed = { ...add, name: "Import video", confirmedAliases: ["Add source", "Add videos"] };
const crm = { ...add, nodeId: "feature-c1", primaryArea: "CRM", links: [] } satisfies ProductSubject;
const process = {
  ...scope, kind: "process", assignedId: "op-47", name: "Refresh sources", primaryArea: "Studio",
  displayKey: "process:refresh-sources", confirmedKeys: ["process:sync-sources", "process:update-sources"],
} satisfies ProductSubject;
const unknown = { status: "unknown", reason: "no-match" };
const resolve = (subjects: readonly ProductSubject[], query: Parameters<typeof resolveProductIdentity>[2]) =>
  resolveProductIdentity(scope, subjects, query);

test("Studio Library → Add source keeps the approved node through a rename", () => {
  const match = { status: "matched", reason: "id", id: add.nodeId, kind: "feature", primaryArea: "Studio",
    links: [{ id: library.id, kind: "page", relation: "contains", state: "verified" }] };
  assert.deepEqual(resolve([add], { id: add.nodeId }), match);
  assert.deepEqual(resolve([renamed], { id: add.nodeId }), match);
  for (const name of [" Add   SOURCE ", "add videos"]) {
    assert.deepEqual(resolve([crm, renamed], { primaryArea: "Studio", name }), { ...match, reason: "confirmed-alias" });
  }
  assert.deepEqual(resolve([renamed], { name: "add-videos" }), unknown);
  assert.deepEqual(resolve([{ ...renamed, coverage: "inferred" }], { id: add.nodeId }), unknown);
});

test("duplicate labels and alias collisions need review even with one matching page", () => {
  const ambiguous = { status: "review", reason: "ambiguous", candidateIds: [add.nodeId, crm.nodeId] };
  assert.deepEqual(resolve([add, crm], { name: add.name }), ambiguous);
  assert.deepEqual(resolve([renamed, crm], { name: add.name }), ambiguous);
  const also = { ...crm, confirmedAliases: ["Add videos"] };
  assert.deepEqual(resolve([renamed, also], { name: "Add videos", route: library.spec.route }), ambiguous);
  for (const query of [{ name: add.name }, { route: library.spec.route }, { name: add.name, route: library.spec.route }]) {
    assert.deepEqual(resolve([add], query), { status: "review", reason: "evidence-only", candidateIds: [add.nodeId] });
  }
});

test("Product can group a job by its story without giving that group durable identity", () => {
  const updatedAt = "2026-12-19T00:00:00Z";
  const story = { area: "Studio Library", concept: "Keep notes", achieved: [], howItWorks: [], next: [], updatedAt };
  const map = productMap({ nodes: [], edges: [], jobs: [{
    id: "job-1", state: "done", updatedAt, checkpoint: { story },
    spec: { title: "Add source", outcome: "Keep notes", scope: ["lib/studio/"], nodeIds: [] },
  }] });
  const key = map.byJob.get("job-1");
  assert.equal(key, "area:studio-library");
  assert.deepEqual(resolve([add], { key, name: story.area }), unknown);
  assert.deepEqual(resolve([{ ...add, displayKey: key }], { key }),
    { status: "review", reason: "evidence-only", candidateIds: [add.nodeId] });
});

test("a process needs an assigned ID and explicit key history across renames", () => {
  const match = { status: "matched", reason: "confirmed-key", id: process.assignedId, kind: "process",
    primaryArea: "Studio", links: [] };
  for (const key of process.confirmedKeys) assert.deepEqual(resolve([process], { key }), match);
  const next = { ...process, name: "Reload", displayKey: "process:reload", confirmedKeys: [...process.confirmedKeys, process.displayKey] };
  assert.deepEqual(resolve([next], { key: process.displayKey }), match);
  assert.deepEqual(resolve([next], { id: process.assignedId }), { ...match, reason: "id" });
  assert.deepEqual(resolve([process], { key: process.displayKey }),
    { status: "review", reason: "evidence-only", candidateIds: [process.assignedId] });
  for (const assignedId of ["", "  ", process.displayKey, "area:studio-library", "file-queue", "not an ID"]) {
    assert.deepEqual(resolve([{ ...process, assignedId }], { key: process.confirmedKeys[0] }), unknown);
  }
  const collision = { ...process, assignedId: "op-48", name: "Refresh_sources", confirmedKeys: [process.displayKey] };
  for (const rows of [[process, collision], [next, collision]]) {
    assert.deepEqual(resolve(rows, { key: process.displayKey }),
      { status: "review", reason: "ambiguous", candidateIds: ["op-47", "op-48"] });
  }
  assert.equal(resolve([process, collision], { key: process.displayKey, name: collision.name }).reason, "ambiguous");
});

test("scope filters subjects and links before any match, collision or suggestion", () => {
  const hidden = [
    { ...renamed, projectId: "other" }, { ...renamed, app: "substo" }, { ...renamed, app: "unknown" },
  ] satisfies ProductSubject[];
  const hiddenOnly = hidden.map(row => ({ ...row, nodeId: "private" }));
  const mixed = { ...add, links: [library, ...hidden.map(({ projectId, app }) =>
    ({ ...library, projectId, app, id: "private-page", spec: { ...library.spec, route: "/private" } }))] };
  const rows = [...hidden, ...hiddenOnly, mixed];
  for (const query of [{ id: "private" }, { name: "Add videos" }, { route: "/private" }]) {
    assert.deepEqual(resolve(rows, query), unknown);
  }
  for (const query of [{ id: add.nodeId }, { name: add.name }, { route: library.spec.route }]) {
    assert.deepEqual(resolve(rows, query), resolve([add], query));
  }
  const substo = { ...scope, app: "substo" } as const;
  assert.deepEqual(resolveProductIdentity(substo, [process], { id: process.assignedId }), unknown);
  assert.deepEqual(resolveProductIdentity(substo, [add], { id: add.nodeId }), resolve([add], { id: add.nodeId }));
  assert.deepEqual(resolveProductIdentity({ ...scope, projectId: "" }, [add], { id: add.nodeId }),
    { status: "unknown", reason: "invalid-scope" });
});

test("removed, moved and stale evidence cannot establish current ownership", () => {
  const old = { ...library, id: "file-old", spec: { ...library.spec, route: "/admin/platform/build", observed: removedObservation } };
  const stale = { ...library, id: "file-stale", spec: { ...library.spec, freshness: "stale" } } as const;
  const rule = { ...library, id: "rule-1", relation: "governed-by", spec: { ...library.spec, kind: "rule", route: undefined },
    evidence: { ...library.evidence, revision: "r0" } } as const;
  const operation = { ...library, id: "file-op", relation: "writes", spec: { ...library.spec, kind: "resource", route: undefined } } as const;
  const subject = { ...add, links: [rule, old, stale, operation] };
  assert.deepEqual(resolve([subject], { id: add.nodeId }), {
    status: "matched", reason: "id", id: add.nodeId, kind: "feature", primaryArea: "Studio", links: [
      { id: old.id, kind: "page", relation: "contains", state: "historical" }, { id: operation.id, kind: "resource", relation: "writes", state: "verified" },
      { id: stale.id, kind: "page", relation: "contains", state: "evidence" }, { id: rule.id, kind: "rule", relation: "governed-by", state: "evidence" },
    ],
  });
  assert.deepEqual(resolve([subject], { route: "/dearbuild" }), unknown);
  for (const route of [old.spec.route, stale.spec.route]) assert.equal(resolve([subject], { route }).reason, "evidence-only");
  assert.equal(resolve([subject], { id: add.nodeId, route: "/dearbuild" }).reason, "conflict");
});

test("page ownership requires a confirmed contains edge and current checks", () => {
  for (const link of [
    { ...library, relation: "uses" as const },
    { ...library, evidence: { ...library.evidence, coverage: "inferred" as const } },
    { ...library, spec: { ...library.spec, evidenceRevision: "r0" } },
    { ...library, spec: { ...library.spec, checks: [] } },
  ]) {
    const result = resolve([{ ...add, links: [link] }], { id: add.nodeId });
    assert.equal(result.status, "matched");
    assert.equal(result.links[0].state, "evidence");
  }
});

test("contradictory claims and overlapping IDs never choose a first record", () => {
  for (const query of [
    { id: crm.nodeId, name: "Add videos" }, { id: crm.nodeId, name: "Add source" },
    { key: process.confirmedKeys[0], id: crm.nodeId }, { id: "missing", name: "Add videos" },
    { id: add.nodeId, primaryArea: "CRM" }, { id: crm.nodeId, route: library.spec.route },
  ] as const) assert.equal(resolve([renamed, crm, process], query).reason, "conflict");
  assert.deepEqual(resolve([renamed, { ...process, assignedId: add.nodeId }], { name: "Add videos" }),
    { status: "review", reason: "duplicate-id", candidateIds: [add.nodeId] });
  assert.equal(resolve([renamed, { ...process, confirmedKeys: [add.nodeId] }], { key: add.nodeId }).reason, "ambiguous");
});

test("repeated reads and input permutations give identical results without mutating evidence", () => {
  const subject = { ...renamed, links: [library, { ...library, id: "file-a" }, { ...library, relation: "uses" as const }] };
  const rows = [subject, crm, process];
  const before = structuredClone(rows);
  const permuted = [{ ...subject, links: [...subject.links].reverse(), confirmedAliases: [...subject.confirmedAliases].reverse() },
    process, crm].reverse();
  for (const query of [{ name: "Add videos" }, { name: add.name }, { id: crm.nodeId, name: "Add videos" }, {}]) {
    const expected = resolve(rows, query);
    assert.deepEqual(resolve(rows, query), expected);
    assert.deepEqual(resolve(permuted, query), expected);
  }
  assert.deepEqual(rows, before);
});
