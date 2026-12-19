import assert from "node:assert/strict";
import test from "node:test";
import { edgeSpec, nodeSpec } from "./contract";
import { pageRoute } from "./experience";
import { inventoryEvidence, inventoryRepository } from "./inventory-evidence";
import { removedObservation } from "./pages";
import { projectForDatabaseOperator } from "./project-access";
import { previewReleaseImpact, type ReleaseImpactInput } from "./release-impact-preview";
import type { Publication } from "./release-publication";
import { reverseAffected, scanSources, sourceFileId as file } from "./scanner";

const project = projectForDatabaseOperator();
const { projectId } = project;
const repository = { projectId, ...inventoryRepository };
const blue: Publication = { revision: "a".repeat(40), buildId: "old", fingerprint: "1".repeat(64),
  slot: "blue", at: "2026-12-19T13:00:00+00:00" };
const green: Publication = { revision: "b".repeat(40), buildId: "new", fingerprint: "2".repeat(64),
  slot: "green", at: "2026-12-19T13:00:00.000001+00:00" };
const library = "app/(main)/studio/(tenant)/library/page.tsx", libraryId = file(library);
const shared = "lib/studio/private-helper.ts", helperId = file(shared);
const base = { [library]: 'import "@/lib/studio/private-helper"', [shared]: "export const version = 1" };
const changed = { ...base, [shared]: "export const version = 2" };
const add = "feature-add", search = "feature-search";
type Sources = Record<string, string>;
type Spec = ReturnType<typeof nodeSpec.parse>;
type Row = { projectId: string; id: string; revision: number; spec: Spec };
type Link = ReturnType<typeof edgeSpec.parse> & { projectId: string; id: string };

function snapshot(publication: Publication, sources: Sources) {
  const scan = scanSources(publication.revision, Object.keys(sources), path => sources[path]);
  const nodes: Row[] = [], edges: Link[] = [];
  for (const source of scan.files) {
    const route = pageRoute(source.path);
    if (!route) continue;
    const sourceRevision = scan.head + ":" + source.hash;
    nodes.push({ projectId, id: source.id, revision: 3, spec: nodeSpec.parse({
      name: "Library", kind: "page", purpose: "Browse", product: "studio", app: "both",
      intent: "Private owner intent", observed: "Tracked source; synthetic", journey: "Private journey",
      sourceRevision, sourceRefs: [source.path], route, checks: [], freshness: "stale", coverage: "inferred",
    }) });
  }
  return { publication: { ...publication }, scan, evidence: inventoryEvidence(projectId, scan),
    product: { publication: { ...publication }, nodes, edges } };
}

function attach(side: ReturnType<typeof snapshot>, id = add, app: Spec["app"] = "both", pageId = libraryId) {
  const { nodes, edges } = side.product;
  const page = nodes.find(row => row.id === pageId)!;
  const feature: Row = { projectId, id, revision: 4, spec: nodeSpec.parse({
    name: id === add ? "Add source" : "Search Library", purpose: "Private purpose", kind: "feature",
    app, product: "studio", coverage: "confirmed", naming: "owner", intent: "Keep private notes",
    observed: "Private description", journey: "Private journey", sourceRevision: "unobserved",
    sourceRefs: [], checks: [], freshness: "unknown", productIdentity: { version: 1, primaryArea: "Studio",
      confirmations: [{ at: "2026-12-19T12:00:00.000Z", actorId: "private-actor", aliases: [], priorKeys: [], revision: 4 }] },
  }) };
  const edge: Link = { projectId, id: "edge-" + id, ...edgeSpec.parse({
    fromId: pageId, toId: id, kind: "contains", evidence: { source: "Owner described feature", coverage: "confirmed",
      revision: `${page.id}:${page.revision}:${page.spec.sourceRevision}` },
  }) };
  edges.push(edge);
  nodes.push(feature);
  return { page, feature, edge };
}

function pair(before: Sources = base, after: Sources = changed, old = blue, next = green) {
  return { project, repository: { ...repository }, release: { status: "local-match", environment: "production",
    previous: { ...old }, current: { ...next } }, previous: snapshot(old, before), current: snapshot(next, after) } satisfies ReleaseImpactInput;
}

function compare(input: ReleaseImpactInput) {
  const result = previewReleaseImpact(input);
  assert.equal(result.status, "source-comparison");
  assert.equal(result.deployment, "unknown");
  assert.equal(result.behavior, "unknown");
  assert.equal(result.ownerIntent, "unassessed");
  return result;
}

test("a change without a Build job reaches each independently confirmed edition and exposes only citations", () => {
  const input = pair();
  attach(input.previous);
  attach(input.current, add, "estio").feature.spec.name = "Import video";
  attach(input.current, search, "substo");
  const original = JSON.stringify(input);
  const result = compare(input);
  assert.equal(result.partial, false);
  assert.deepEqual(result.changes, [{ fileId: helperId, kind: "modified", removedImports: [], addedImports: [], importsTruncated: false }]);
  assert.deepEqual(result.previous.pagePaths, [[helperId, libraryId]]);
  assert.deepEqual(result.current.pagePaths, result.previous.pagePaths);
  assert.deepEqual(result.previous.findings.map(f => f.subjects[0].id), [add, add]);
  assert.deepEqual(result.current.findings, ["estio", "substo"].map((app, index) => {
    const id = index ? search : add;
    return { pageId: libraryId, app, state: "linked", subjects: [{ id, revision: 4, edgeId: "edge-" + id, basis: "owner-described" }] };
  }));
  assert.doesNotMatch(JSON.stringify(result), /private|Keep|Import video|Add source|actor|journey|dearbuild-v1|\.tsx|version =/i);
  assert.equal(JSON.stringify(input), original);
  assert.deepEqual(compare(input), result);
  input.current.product.edges.reverse();
  input.current.product.nodes.reverse();
  input.current.scan.files.reverse();
  assert.equal(JSON.stringify(compare(input)), JSON.stringify(result));
  input.current.publication.buildId = "changed";
  assert.deepEqual(result.current.publication, green);
});

test("old and new importers have separate paths, including a removed edge to an unchanged file", () => {
  const old = "lib/studio/old.ts", next = "lib/studio/new.ts", keep = "lib/studio/keep.ts";
  const common = { [keep]: "", [old]: 'import "./private-helper"; import "./keep"', [next]: "" };
  const input = pair({ ...base, ...common, [library]: 'import "@/lib/studio/old"' },
    { ...changed, ...common, [library]: 'import "@/lib/studio/new"', [old]: "", [next]: 'import "./private-helper"' });
  for (const side of [input.previous, input.current]) attach(side);
  const result = compare(input);
  assert.deepEqual(result.changes.find(c => c.fileId === file(old))?.removedImports, [helperId, file(keep)].sort());
  assert.deepEqual(result.changes.find(c => c.fileId === file(next))?.addedImports, [helperId]);
  assert.deepEqual(result.previous.pagePaths.filter(p => p[0] === helperId), [[helperId, file(old), libraryId]]);
  assert.deepEqual(result.current.pagePaths.filter(p => p[0] === helperId), [[helperId, file(next), libraryId]]);
  assert.ok(result.previous.pagePaths.some(p => p[0] === file(old)));
  assert.ok(!result.current.pagePaths.some(p => p[0] === file(old)));
  assert.ok(result.current.gaps.includes("no-page-path"));
  input.previous.scan.files.forEach(f => f.imports.reverse());
  assert.deepEqual(compare(input), result);
});

test("removal, resolution-only changes and a moved page never transfer containment", () => {
  const moved = "app/(main)/studio/(other)/library/page.tsx", fallback = "lib/studio/private-helper/index.ts";
  const input = pair({ ...base, [fallback]: "" }, { [moved]: base[library], [fallback]: "" });
  attach(input.previous);
  const result = compare(input);
  assert.deepEqual(result.previous.pagePaths.find(p => p[0] === helperId), [helperId, libraryId]);
  assert.equal(result.changes.find(c => c.fileId === libraryId)?.kind, "removed");
  assert.equal(result.changes.find(c => c.fileId === file(moved))?.kind, "added");
  assert.deepEqual(result.current.findings.map(f => f.state), ["unknown", "unknown"]);
  attach(input.current, search, "both", file(moved));
  assert.deepEqual(compare(input).current.findings.map(f => f.subjects[0].id), [search, search]);

  const resolution = compare(pair({ ...base, [fallback]: "" }, { [library]: base[library], [fallback]: "" }));
  assert.deepEqual(resolution.changes.find(c => c.fileId === libraryId), { fileId: libraryId, kind: "resolution",
    removedImports: [helperId], addedImports: [file(fallback)], importsTruncated: false });
});

test("a cycle and diamond retain one deterministic shortest path per consumer, without joining generations", () => {
  const a = "lib/studio/a.ts", b = "lib/studio/b.ts";
  const graph = { [library]: 'import "@/lib/studio/a"; import "@/lib/studio/b"',
    [a]: 'import "./private-helper"; import "./b"', [b]: 'import "./a"; import "./private-helper"' };
  const input = pair({ ...base, ...graph }, { ...changed, ...graph });
  const result = compare(input);
  const expected = [file(a), file(b)].sort();
  assert.deepEqual(result.current.pagePaths, [[helperId, expected[0], libraryId]]);
  assert.deepEqual(result.current.consumerPaths, expected.map(id => [helperId, id]));
  const edges = input.current.scan.files.flatMap(f => f.imports.map(toId => ({ fromId: f.id, toId })));
  assert.deepEqual(reverseAffected([helperId], edges), new Set([helperId, ...expected, libraryId]));
  const split = pair({ ...base, [a]: graph[a].split(";")[0], [library]: "" },
    { ...changed, [a]: "", [library]: 'import "@/lib/studio/a"' });
  const separate = compare(split);
  for (const side of [separate.previous, separate.current]) assert.ok(!side.pagePaths.some(p => p[0] === helperId));
});

test("rollback and a later revert compare bytes in publication order, even with no net difference", () => {
  const later = { ...blue, at: "2026-12-19T13:00:00.000002+00:00" };
  const reverted = { ...later, revision: "c".repeat(40), buildId: "revert" };
  for (const next of [later, reverted]) {
    const input = pair(changed, base, green, next);
    attach(input.previous);
    const result = compare(input);
    assert.deepEqual(result.current.publication, next);
    assert.deepEqual(result.previous.publication, green);
    assert.equal(result.changes[0].kind, "modified");
    assert.ok(result.current.findings.every(f => !f.subjects.length));
  }
  for (const next of [reverted, { ...later, revision: green.revision, buildId: green.buildId, fingerprint: green.fingerprint }]) {
    const result = compare(pair(base, base, green, next));
    assert.equal(result.total, 0);
    assert.deepEqual(result.current.findings, []);
    assert.deepEqual(result.current.publication, next);
  }
});

test("unknown scope, mixed publication identities and non-increasing instants fail without identifiers", () => {
  const unknown = (input: ReleaseImpactInput) => assert.deepEqual(previewReleaseImpact(input), { status: "unknown" });
  const input = pair();
  unknown({ ...input, project: { ...project } });
  unknown({ ...input, release: { status: "unknown" } });
  unknown({ ...input, release: { ...input.release, environment: "preview" as "production" } });
  for (const key of ["projectId", "id", "identity"]) unknown({ ...input, repository: { ...repository, [key]: "other" } });
  for (const side of ["current", "previous"] as const) {
    for (const key of Object.keys(blue) as (keyof Publication)[]) {
      const bad = pair();
      Object.assign(bad[side].publication, { [key]: (side === "current" ? blue : green)[key] });
      unknown(bad);
    }
    const raw = pair();
    Object.assign(raw.release[side], { token: "private-token" });
    unknown(raw);
  }
  for (const at of ["2026-12-19T13:00:00.000000+00:00", "2026-12-19T12:59:59.999999+00:00",
    "2026-02-29T13:00:00+00:00", "2026-12-19T13:00:01.000Z"]) {
    unknown(pair(base, changed, blue, { ...green, at }));
  }
  unknown(pair(base, changed, blue, { ...green, slot: "blue" }));
  unknown(pair(base, changed, blue, { ...green, revision: blue.revision }));
});

test("both inventories must match independent pins and real scanner identities", () => {
  for (const side of ["previous", "current"] as const) {
    for (const mutate of [
      (s: ReturnType<typeof snapshot>) => { s.evidence = inventoryEvidence("other", s.scan); },
      (s: ReturnType<typeof snapshot>) => { s.evidence = ""; },
      (s: ReturnType<typeof snapshot>) => { s.scan.files[1].hash = "0".repeat(64); },
      (s: ReturnType<typeof snapshot>) => { s.scan.files[0].imports = []; },
      (s: ReturnType<typeof snapshot>) => { s.scan.files[0].uncertain = true; },
      (s: ReturnType<typeof snapshot>) => { s.scan.files[0].id = "file-forged"; s.evidence = inventoryEvidence(projectId, s.scan); },
      (s: ReturnType<typeof snapshot>) => { s.scan.files[0].imports.push(helperId); s.evidence = inventoryEvidence(projectId, s.scan); },
      (s: ReturnType<typeof snapshot>) => { s.scan.files.pop(); s.evidence = inventoryEvidence(projectId, s.scan); },
      (s: ReturnType<typeof snapshot>) => { s.scan.head = "f".repeat(40); s.evidence = inventoryEvidence(projectId, s.scan); },
    ]) {
      const input = pair();
      mutate(input[side]);
      assert.deepEqual(previewReleaseImpact(input), { status: "unknown" });
    }
  }
  const invalidSources: Sources[] = [{}, { [shared]: "" }, { ...base, "lib/fake.test.ts": "" }];
  for (const sources of invalidSources) {
    assert.deepEqual(previewReleaseImpact(pair(sources)), { status: "unknown" });
  }
});

test("a verified link, retained source revision and distinct-purpose description stay separate from behavior", () => {
  const input = pair();
  const prior = attach(input.previous);
  prior.page.spec.freshness = "verified";
  prior.page.spec.evidenceRevision = prior.page.spec.sourceRevision;
  prior.page.spec.checks = ["private-check"];
  prior.edge.evidence = { source: "Owner confirmed draft", coverage: "confirmed", revision: prior.page.spec.sourceRevision };
  const now = attach(input.current);
  now.page.spec.sourceRevision = prior.page.spec.sourceRevision;
  now.edge.id = "contains-" + add;
  now.edge.evidence.revision = `${libraryId}:3:${now.page.spec.sourceRevision}:distinct-v1:${"f".repeat(64)}`;
  const result = compare(input);
  assert.equal(result.previous.findings[0].subjects[0].basis, "verified-link");
  assert.equal(result.current.findings[0].subjects[0].basis, "owner-described");
  assert.doesNotMatch(JSON.stringify(result), /private-check|distinct-v1/);
  prior.page.spec.checks = [];
  now.edge.id = "other";
  const invalid = compare(input);
  assert.ok(invalid.previous.findings.every(f => f.state === "unknown"));
  assert.ok(invalid.current.findings.every(f => f.state === "unknown"));
});

test("multiple features are candidates within one edition only, with no first match on bad evidence", () => {
  const input = pair();
  attach(input.current, search, "estio");
  attach(input.current);
  const result = compare(input);
  assert.equal(result.partial, true);
  assert.deepEqual(result.current.gaps, ["ambiguous"]);
  assert.deepEqual(result.current.findings.map(f => [f.app, f.state, f.subjects.map(s => s.id)]),
    [["estio", "ambiguous", [add, search]], ["substo", "linked", [add]]]);
  input.current.product.edges.reverse();
  input.current.product.nodes.reverse();
  assert.deepEqual(compare(input), result);
  input.current.product.edges.find(e => e.toId === search)!.evidence.coverage = "inferred";
  assert.deepEqual(compare(input).current.findings.map(f => f.state), ["unknown", "linked"]);
});

test("missing, stale, reversed or ambiguous evidence cannot establish a subject", () => {
  type Example = ReturnType<typeof attach>;
  const changes: ((example: Example) => void)[] = [
    ({ page }) => page.spec.observed = removedObservation,
    ({ page }) => page.spec.route = "/studio",
    ({ page }) => page.spec.sourceRefs = [shared],
    ({ page }) => page.spec.sourceRevision = green.revision + ":" + "f".repeat(64),
    ({ page }) => page.revision++,
    ({ feature }) => feature.revision--,
    ({ feature }) => feature.spec.productIdentity = undefined,
    ({ feature }) => feature.spec.productIdentity!.confirmations[0].at = "2026-12-19T13:00:00.000002Z",
    ({ edge }) => edge.evidence.revision += ":distinct-v1:invalid",
    ({ edge }) => edge.evidence.coverage = "stale",
    ({ edge }) => edge.evidence.source = "Owner confirmed draft",
    ({ edge }) => edge.kind = "uses",
    ({ edge }) => { [edge.fromId, edge.toId] = [edge.toId, edge.fromId]; },
    ({ page }) => page.projectId = "other",
    ({ feature }) => feature.projectId = "other",
    ({ edge }) => edge.projectId = "other",
  ];
  for (const mutate of changes) {
    const input = pair();
    mutate(attach(input.current));
    const result = compare(input);
    assert.deepEqual(result.current.gaps, ["association-unknown"]);
    assert.ok(result.current.findings.every(f => f.state === "unknown" && !f.subjects.length));
  }
  const input = pair();
  attach(input.previous);
  input.current.product = input.previous.product;
  assert.deepEqual(compare(input).current.gaps, ["association-unknown"]);
  assert.deepEqual(compare({ ...input, current: { ...input.current, product: null } }).current.gaps, ["association-unknown"]);
});

test("same-ID records from other projects have no effect, local duplicate IDs block assignment", () => {
  const input = pair();
  const { page, feature, edge } = attach(input.current);
  const original = compare(input);
  const { nodes, edges } = input.current.product;
  nodes.push({ ...feature, projectId: "other" }, { ...page, projectId: "other" });
  edges.push({ ...edge, projectId: "other" }, { ...edge, projectId: "other", toId: "private-foreign-id" });
  assert.deepEqual(compare(input), original);
  nodes.push(feature);
  assert.ok(compare(input).current.findings.every(f => f.state === "unknown"));
  nodes.pop();
  edges.push(edge);
  assert.ok(compare(input).current.findings.every(f => f.state === "unknown"));
});

test("route ambiguity, unknown scope and an Estio-only page do not create shared ownership", () => {
  const other = "app/(other)/studio/library/page.tsx", admin = "app/(main)/admin/platform/page.tsx";
  const extra = { [other]: "", [admin]: base[library], "app/unknown/page.tsx": base[library] };
  const input = pair({ ...base, ...extra }, { ...changed, ...extra });
  attach(input.current);
  attach(input.current, search, "both", file(admin));
  const result = compare(input).current;
  assert.deepEqual(result.unknownPages, [libraryId, file("app/unknown/page.tsx")].sort());
  assert.deepEqual(result.findings.map(f => [f.pageId, f.app]), [[file(admin), "estio"]]);
  assert.ok(result.gaps.includes("page-unknown"));
});

test("dynamic imports and styles give explicit gaps without invented paths", () => {
  const css = "app/global.css", dynamic = { [library]: 'import("@/lib/studio/private-helper")' };
  const input = pair({ ...base, ...dynamic, [css]: "a{}" }, { ...changed, ...dynamic, [css]: "b{}" });
  attach(input.current);
  const result = compare(input);
  assert.deepEqual(result.current.gaps, ["no-page-path", "stylesheet", "uncertain-imports"]);
  assert.deepEqual(result.current.pagePaths, []);
  assert.deepEqual(result.current.findings, []);
});

test("depth, path, change, import and association caps report omissions deterministically", () => {
  const chain: Sources = { [library]: 'import "@/lib/13"' };
  for (let i = 13; i > 0; i--) chain[`lib/${i}.ts`] = i === 1 ? base[library] : `import "./${i - 1}"`;
  const deep = compare(pair({ ...base, ...chain }, { ...changed, ...chain })).current;
  assert.ok(deep.gaps.includes("depth-limit"));
  assert.equal(deep.consumerPaths.at(-1)?.length, 13);
  assert.deepEqual(deep.pagePaths, []);

  const wide: Sources = {};
  for (let i = 0; i < 75; i++) wide[`app/studio/page-${i}/page.tsx`] = base[library];
  const fanout = pair({ ...base, ...wide }, { ...changed, ...wide });
  const first = compare(fanout);
  assert.equal(first.current.pagePaths.length, 64);
  assert.ok(first.current.gaps.includes("path-limit"));
  fanout.current.scan.files.reverse();
  assert.deepEqual(compare(fanout), first);
  const many = compare(pair(base, { ...base, ...wide }));
  assert.equal(many.total, 75);
  assert.equal(many.changes.length, 64);
  assert.ok(many.current.gaps.includes("change-limit"));

  const imports = Object.keys(wide).map(path => `import "@/${path}"`).join("; ");
  const links = compare(pair({ ...wide, [library]: imports, [shared]: "" }, { ...wide, [library]: "", [shared]: "" }));
  assert.equal(links.changes[0].removedImports.length, 16);
  assert.ok(links.previous.gaps.includes("import-limit"));

  const crowded = pair();
  for (let i = 0; i < 13; i++) attach(crowded.current, "feature-" + i);
  assert.deepEqual(compare(crowded).current.gaps, ["association-limit"]);
  assert.ok(compare(crowded).current.findings.every(f => !f.subjects.length));
});

test("the traversal budget counts revisits in a dense cycle and never invents unreachable pages", () => {
  const paths = Array.from({ length: 50 }, (_, index) => `lib/studio/node-${index}.ts`);
  const imports = paths.map(path => `import "@/${path}"`).join("; ");
  const sources = (value: string) => ({
    [library]: "",
    ...Object.fromEntries(paths.map(path => [path, imports + "; " + value])),
  });
  const input = pair(sources("1"), sources("2"));
  const result = compare(input);
  for (const side of [result.previous, result.current]) {
    assert.ok(side.gaps.includes("work-limit"));
    assert.deepEqual(side.pagePaths, []);
    assert.deepEqual(side.findings, []);
    assert.ok(side.consumerPaths.every(path => new Set(path).size === path.length));
  }
});
