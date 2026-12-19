import assert from "node:assert/strict";
import test from "node:test";
import { compareAtlasInventory, type AtlasPageMetadata } from "./atlas-inventory";
import { scanSources } from "./scanner";

const head = "a".repeat(40);
const identity = { projectId: "fixture", repositoryId: "fixture/repo" };
const analyzedAt = "2026-12-18T12:00:00.000Z";
const asOf = "2026-12-19T12:00:00Z";
const current = {
  revision: head,
  active: true,
  analyzedAt,
  sourceDigest: "fixture-digest",
  analyzedDigest: "fixture-digest",
};

function fixture(pages: AtlasPageMetadata[], paths: string[]) {
  return {
    atlas: { identity, pages },
    scan: { identity, ...scanSources(head, paths, () => 'export default () => import("./fixture")') },
    asOf,
  };
}

test("unchanged identity preserves the Atlas ID and source time across repeated and reordered input", () => {
  const contacts = "app/(main)/contacts/[id]/page.tsx";
  const landing = "app/page.tsx";
  const page = { ...current, id: "atlas-contacts", sourcePath: "./" + contacts, route: "/contacts/[contactId]/" };
  const home = { ...current, id: "atlas-home", sourcePath: landing, route: "/" };
  const input = fixture([home, page, { ...page }], [landing, contacts]);
  const result = compareAtlasInventory(input);
  assert.deepEqual(result, compareAtlasInventory(input));
  assert.deepEqual(result, compareAtlasInventory(fixture([page, home], [contacts, landing])));
  assert.deepEqual(result.additions, []);
  assert.deepEqual(result.observations.map(row => row.status), ["unchanged", "unchanged"]);
  const [record] = result.observations;
  assert.equal(record.sourceId, page.id);
  assert.equal(record.sourceKey, JSON.stringify(["atlas", identity.projectId, identity.repositoryId, page.id]));
  assert.deepEqual(record.evidence, [{
    sourcePath: contacts, route: "/contacts/[contactId]", revision: head, analyzedAt,
    ageMs: 86_400_000, active: true, freshness: "current", issues: [],
  }]);
  assert.deepEqual(record.candidates, [{
    fileId: input.scan.files[1].id, sourcePath: contacts, route: "/contacts/[id]", uncertainImports: true,
  }]);
});

test("route-only matches are possible moves, and unmatched pages are missing or added", () => {
  const moved = "app/(next)/reports/page.tsx";
  const added = "app/(next)/settings/page.tsx";
  const result = compareAtlasInventory(fixture([
    { ...current, id: "old-report", sourcePath: "app/(old)/reports/page.tsx", route: "/reports" },
    { ...current, id: "old-feed", sourcePath: "app/feed/page.tsx", route: "/feed" },
  ], [moved, "app/feed/layout.tsx", "app/feed/route.ts", added]));
  const [missing, move] = result.observations;
  assert.equal(missing.status, "missing");
  assert.deepEqual(missing.candidates, []);
  assert.equal(move.status, "possible-move");
  assert.deepEqual(move.candidates.map(page => page.sourcePath), [moved]);
  assert.deepEqual(result.additions.map(page => page.sourcePath), [added]);
});

test("route collisions, split path and route evidence, and shared candidates stay ambiguous", () => {
  const primary = "app/(main)/reports/page.tsx";
  const parallel = "app/(main)/reports/@sidebar/page.tsx";
  const other = "app/other/page.tsx";
  const result = compareAtlasInventory(fixture([
    { ...current, id: "exact", sourcePath: primary, route: "/reports" },
    { ...current, id: "conflict", sourcePath: other, route: "/reports" },
    { ...current, id: "other", sourcePath: other, route: "/other" },
  ], [parallel, other, primary]));
  assert.deepEqual(result.observations.map(row => [row.sourceId, row.status]), [
    ["conflict", "ambiguous"], ["exact", "ambiguous"], ["other", "ambiguous"],
  ]);
  assert.deepEqual(result.observations[0].candidates.map(page => page.sourcePath), [parallel, primary, other]);
  assert.deepEqual(result.observations[1].candidates.map(page => page.sourcePath), [parallel, primary]);
  assert.deepEqual(result.additions, []);
});

test("conflicting historical records with the same stable ID produce one review item", () => {
  const first = { ...current, id: "duplicate", sourcePath: "app/a/page.tsx", route: "/a" };
  const second = { ...current, id: "duplicate", sourcePath: "app/b/page.tsx", route: "/b" };
  const result = compareAtlasInventory(fixture([second, first, second], [second.sourcePath, first.sourcePath]));
  assert.equal(result.observations.length, 1);
  assert.equal(result.observations[0].status, "ambiguous");
  assert.deepEqual(result.observations[0].evidence.map(item => item.sourcePath), [first.sourcePath, second.sourcePath]);
  assert.deepEqual(result.additions, []);
});

test("a matching path with a conflicting historical route remains unknown", () => {
  const sourcePath = "app/new/page.tsx";
  const result = compareAtlasInventory(fixture([
    { ...current, id: "route-conflict", sourcePath, route: "/old" },
  ], [sourcePath]));
  const [record] = result.observations;
  assert.equal(record.status, "unknown");
  assert.equal(record.evidence[0].route, "/old");
  assert.equal(record.candidates[0].route, "/new");
  assert.deepEqual(result.additions, []);
});

test("stale analysis stays stale even when the page identity is unchanged", () => {
  const sourcePath = "app/contacts/page.tsx";
  const result = compareAtlasInventory(fixture([{
    ...current, id: "old", sourcePath, route: "/contacts",
    revision: "b".repeat(40), analyzedDigest: "superseded-digest", active: false,
  }], [sourcePath]));
  const [record] = result.observations;
  assert.equal(record.status, "unchanged");
  assert.equal(record.evidence[0].freshness, "stale");
  assert.deepEqual(record.evidence[0].issues, ["revision-changed", "analysis-digest-changed", "inactive"]);
  assert.equal(record.evidence[0].analyzedAt, analyzedAt);
});

test("unavailable identity and time stay explicit without leaking input fields", () => {
  const path = "app/reports/page.tsx";
  const secret = "PRIVATE-FIXTURE-CREDENTIAL";
  const page = {
    id: "incomplete", sourcePath: path, route: "/reports?token=" + secret,
    revision: secret, analyzedAt: secret, credentials: secret, jobQueue: [secret],
    brief: { body: secret }, grants: [secret], ownerDecision: secret, plan: secret,
  };
  const result = compareAtlasInventory(fixture([page], [path]));
  const [record] = result.observations;
  assert.equal(record.status, "unknown");
  assert.equal(record.candidates[0].sourcePath, path);
  assert.deepEqual(record.evidence, [{
    sourcePath: path, route: null, revision: null, analyzedAt: null, ageMs: null, active: null,
    freshness: "unknown", issues: ["revision-unknown", "source-time-unknown", "analysis-digest-unknown", "activity-unknown"],
  }]);
  assert.ok(!JSON.stringify(result).includes(secret));
  assert.deepEqual(result.additions, []);
});

test("route evidence remains case-sensitive and distinguishes required catch-all parameters", () => {
  const currentPaths = ["app/files/[...path]/page.tsx", "app/Files/[id]/page.tsx", "app/sign-in/[[...sign-in]]/page.tsx"];
  const result = compareAtlasInventory(fixture([
    { ...current, id: "case-and-shape", sourcePath: "app/(old)/files/[id]/page.tsx", route: "/files/[id]" },
    { ...current, id: "sign-in", sourcePath: currentPaths[2], route: "/sign-in/[[...slug]]" },
  ], currentPaths));
  assert.deepEqual(result.observations.map(record => record.status), ["missing", "unchanged"]);
  assert.deepEqual(result.additions.map(record => record.sourcePath), currentPaths.slice(0, 2).reverse());
});

test("future or invalid source time does not acquire a valid age", () => {
  const path = "app/page.tsx";
  for (const [value, issue, sourceTime] of [
    ["2026-12-20T12:00:00Z", "source-time-in-future", "2026-12-20T12:00:00Z"],
    ["2026-02-30T12:00:00Z", "source-time-unknown", null],
  ] as const) {
    const result = compareAtlasInventory(fixture([
      { ...current, id: "home", sourcePath: path, route: "/", analyzedAt: value },
    ], [path]));
    const [evidence] = result.observations[0].evidence;
    assert.equal(evidence.ageMs, null);
    assert.equal(evidence.analyzedAt, sourceTime);
    assert.equal(evidence.freshness, "unknown");
    assert.deepEqual(evidence.issues, [issue]);
  }
});

test("comparison requires matching project and repository bindings, a scan revision and stable source IDs", () => {
  const input = fixture([], []);
  for (const differentIdentity of [{ ...identity, projectId: "other" }, { ...identity, repositoryId: "other" }]) {
    assert.throws(() => compareAtlasInventory({ ...input, scan: { ...input.scan, identity: differentIdentity } }),
      /identities must match/);
  }
  assert.throws(() => compareAtlasInventory({ ...input, asOf: "yesterday" }), /comparison time/);
  assert.throws(() => compareAtlasInventory({ ...input, scan: { ...input.scan, head: "HEAD" } }), /scan revision/);
  assert.throws(() => compareAtlasInventory(fixture([{ id: "" }], [])), /stable source ID/);
  const pages = [{ ...current, id: "same-across-projects", sourcePath: "app/page.tsx", route: "/" }];
  const projectA = fixture(pages, []);
  const projectB = {
    ...projectA, atlas: { identity: { ...identity, projectId: "other" }, pages },
    scan: { ...projectA.scan, identity: { ...identity, projectId: "other" } },
  };
  assert.notEqual(compareAtlasInventory(projectA).observations[0].sourceKey,
    compareAtlasInventory(projectB).observations[0].sourceKey);
});
