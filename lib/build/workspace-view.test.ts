import assert from "node:assert/strict";
import test from "node:test";
import { nodeSpec } from "./contract";
import { removedObservation } from "./pages";
import { workspaceEdge, workspaceNode } from "./workspace-view";

const page = nodeSpec.parse({
  kind: "page", name: "Library", app: "both", product: "studio", purpose: "Browse", naming: "owner",
  section: "Studio", route: "/studio/library", sourceRefs: ["app/(main)/studio/library/page.tsx"],
  journey: "Choose a source", observed: removedObservation, intent: "private intent", area: "unreviewed area",
  coverage: "confirmed", freshness: "stale", sourceRevision: "private revision", checks: ["private check"],
});
const row = { id: "file-library", revision: 3, projectId: "private project", updatedAt: new Date() };
const wire = (value: unknown) => JSON.parse(JSON.stringify(value));

test("page history and draft controls use only the displayed fields", () => {
  const draft = { purpose: "Proposed description", journey: "private draft journey", from: "private author",
    at: "private time", features: [{ name: "Import", purpose: "private purpose", journey: "private journey" }] };
  const view = workspaceNode({ ...row, spec: { ...page, draft } });
  assert.deepEqual(wire(view), { id: row.id, revision: row.revision, spec: {
    kind: "page", name: "Library", app: "both", product: "studio", purpose: "Browse", naming: "owner",
    section: "Studio", route: page.route, sourceRefs: page.sourceRefs, journey: page.journey, observed: removedObservation,
    draft: { purpose: draft.purpose, features: [{ name: "Import" }] },
  } });
  assert.equal(nodeSpec.safeParse(view.spec).success, false);
});

test("watch notifications keep the comparison and omit polling details", () => {
  const watch = { status: "watching", url: "https://example.test/", latest: "new", seen: "old",
    checkable: true, checkedAt: "private time", queued: "private marker" };
  const spec = { ...page, kind: "reference", observed: "New release", intent: "Compare", watch };
  const view = workspaceNode({ ...row, id: "reference", spec });
  assert.deepEqual(view.spec.watch, { status: "watching", url: watch.url, latest: "new", seen: "old" });
  assert.equal(view.spec.intent, "Compare");
  assert.equal(view.spec.observed, "New release");
  assert.doesNotMatch(JSON.stringify(view), /private|unreviewed/);
});

test("a current feature does not disclose its identity history or unrelated node fields", () => {
  const confirmation = { actorId: "private", at: new Date().toISOString(), revision: 3,
    previousName: "Original", aliases: ["Old"], priorKeys: ["area:old"] };
  const productIdentity = { version: 1, primaryArea: "Studio", confirmations: [confirmation] };
  const spec = { ...page, kind: "feature", observed: "From review", productIdentity };
  const feature = { ...row, id: "feature-library", spec };
  assert.deepEqual(wire(workspaceNode(feature).spec), { kind: "feature", name: "Library", app: "both",
    product: "studio", purpose: "Browse", naming: "owner", section: "Studio", route: page.route,
    sourceRefs: page.sourceRefs, observed: "From review", coverage: "confirmed", primaryArea: "Studio" });
  for (const invalid of [
    { ...feature, revision: 2 }, { ...feature, id: "file-library" },
    { ...feature, spec: { ...spec, kind: "process", productIdentity: { ...productIdentity,
      confirmations: [{ ...confirmation, priorKeys: [] }] } } },
    { ...feature, spec: { ...spec, productIdentity: { ...productIdentity, privateKey: "secret" } } },
    { ...feature, spec: { ...spec, naming: "derived" } },
  ]) assert.throws(() => workspaceNode(invalid), { message: "Invalid workspace node" });
});

test("edges keep map links and reject malformed evidence before projection", () => {
  const link = { id: "edge", fromId: row.id, toId: "feature-library", kind: "contains" };
  const evidence = { source: "private", revision: "a", coverage: "confirmed" };
  assert.deepEqual(workspaceEdge({ ...link, evidence }), link);
  assert.throws(() => workspaceEdge({ ...link, evidence: { ...evidence, actorId: "private" } }),
    { message: "Invalid workspace edge" });
});
