import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { AtlasPreviewError, previewAtlasInventory } from "./atlas-preview";

const identity = { projectId: "estio-pilot", repositoryId: "estio-repository" };
const head = "a".repeat(40);
const hash = "b".repeat(64);
const otherHash = "c".repeat(64);
const sourcePath = "app/(main)/samples/[id]/page.tsx";
const current = {
  id: "sample",
  sourcePath,
  route: "/samples/[sampleId]",
  revision: head,
  analyzedAt: "2026-12-18T12:00:00Z",
  sourceDigest: hash,
  analyzedDigest: hash,
  active: true,
};

function file(path: string, id = "file-sample", uncertain = false) {
  return { path, id, hash, uncertain, imports: [] as string[] };
}

function fixture() {
  return {
    asOf: "2026-12-19T12:00:00Z",
    expectedRevision: head,
    atlas: { identity: { ...identity }, pages: [{ ...current }] },
    scan: { identity: { ...identity }, snapshot: { head, files: [file(sourcePath)] } },
    selectedSourceIds: [current.id],
  };
}

function assertError(input: unknown, code: string) {
  assert.throws(() => previewAtlasInventory(input), error =>
    error instanceof AtlasPreviewError && error.code === code && error.message === code);
}

test("previews an exact match as pending with a stable key, source date, age, and corroborating digest", () => {
  const result = previewAtlasInventory(fixture());
  const [row] = result.observations;
  assert.equal(result.mode, "dry-run");
  assert.equal(result.scanRevision, head);
  assert.equal(result.asOf, "2026-12-19T12:00:00.000Z");
  assert.equal(row.sourceKey, JSON.stringify(["atlas", identity.projectId, identity.repositoryId, current.id]));
  assert.equal(row.status, "unchanged");
  assert.equal(row.evidence[0].analyzedAt, "2026-12-18T12:00:00.000Z");
  assert.equal(row.evidence[0].ageMs, 86_400_000);
  assert.equal(row.scanDigest, "match");
  assert.equal(row.confidence, "high");
  assert.equal(row.reviewStatus, "pending");
  assert.deepEqual(row.pendingReviewReasons, ["manual-review-required"]);
  assert.ok(!JSON.stringify(result).includes(hash));
});

test("reordering scan, Atlas, and selection input gives identical JSON and repeats do not add counts", () => {
  const input = fixture();
  input.atlas.pages.push({ ...current, id: "moved", sourcePath: "app/(old)/moved/page.tsx", route: "/moved" });
  input.scan.snapshot.files.push(file("app/(new)/moved/page.tsx", "file-moved", true), file("app/new/page.tsx", "file-new"));
  input.selectedSourceIds.push("moved");
  const original = JSON.stringify(input);
  const report = previewAtlasInventory(input);
  assert.equal(JSON.stringify(input), original);

  input.atlas.pages.reverse().push({ ...current, analyzedAt: "2026-12-18T12:00:00.0Z" });
  input.scan.snapshot.files.reverse();
  input.selectedSourceIds.reverse().push("moved", current.id);
  assert.equal(JSON.stringify(previewAtlasInventory(input)), JSON.stringify(report));
  assert.deepEqual(report.counts, {
    suppliedAtlasSources: 2,
    selected: 2,
    byStatus: { unchanged: 1, "possible-move": 1, ambiguous: 0, missing: 0, unknown: 0 },
    unmatchedScanPages: 1,
    selectedWithUncertainImports: 1,
  });
  const [moved] = report.observations;
  assert.equal(moved.candidates[0].uncertainImports, true);
  assert.equal(moved.confidence, "medium");
  assert.deepEqual(moved.pendingReviewReasons, ["manual-review-required", "possible-move", "uncertain-imports"]);
});

test("unselected collisions remain visible, and digest-only disagreements stay ambiguous", () => {
  const input = fixture();
  input.atlas.pages.push({ ...current, id: "omitted" });
  let [row] = previewAtlasInventory(input).observations;
  assert.equal(row.status, "ambiguous");
  assert.equal(row.confidence, "low");
  assert.equal(row.reviewStatus, "pending");
  assert.ok(row.pendingReviewReasons.includes("shared-scan-match"));

  input.atlas.pages[1] = { ...current, sourceDigest: otherHash, analyzedDigest: otherHash };
  const report = previewAtlasInventory(input);
  input.atlas.pages.reverse();
  assert.equal(JSON.stringify(previewAtlasInventory(input)), JSON.stringify(report));
  [row] = report.observations;
  assert.equal(row.status, "ambiguous");
  assert.equal(row.evidence.length, 1);
  assert.ok(row.pendingReviewReasons.includes("conflicting-source-digests"));
});

test("absent, incomplete, future, stale, and mismatched evidence stays low confidence", () => {
  const input = fixture();
  const cases = [
    [{ sourcePath: "app/absent/page.tsx", route: "/absent" }, "missing", "missing"],
    [{ route: null }, "unknown", "unknown"],
    [{ route: "/old-route" }, "unknown", "unknown"],
    [{ active: null }, "unchanged", "activity-unknown"],
    [{ analyzedAt: "2026-12-20T12:00:00Z" }, "unchanged", "source-time-in-future"],
    [{ revision: "f".repeat(40) }, "unchanged", "revision-changed"],
    [{ analyzedDigest: otherHash }, "unchanged", "analysis-digest-changed"],
    [{ active: false }, "unchanged", "inactive"],
    [{ sourceDigest: otherHash, analyzedDigest: otherHash }, "unchanged", "scan-digest-mismatch"],
  ] as const;
  for (const [changes, status, reason] of cases) {
    const [row] = previewAtlasInventory({
      ...input,
      atlas: { ...input.atlas, pages: [{ ...current, ...changes }] },
    }).observations;
    assert.equal(row.status, status);
    assert.equal(row.confidence, "low");
    assert.equal(row.reviewStatus, "pending");
    assert.ok(row.pendingReviewReasons.includes(reason));
  }
  const [unknown] = previewAtlasInventory({
    ...input, atlas: { ...input.atlas, pages: [{ id: current.id }] },
  }).observations;
  assert.equal(unknown.evidence[0].ageMs, null);
  assert.equal(unknown.evidence[0].freshness, "unknown");
  assert.ok(unknown.pendingReviewReasons.includes("analysis-digest-unknown"));
});

test("fails closed on scope, revision, or selection mismatch", () => {
  const input = fixture();
  for (const binding of [{ ...identity, projectId: "other" }, { ...identity, repositoryId: "other" }]) {
    assertError({ ...input, atlas: { ...input.atlas, identity: binding } }, "scope-mismatch");
    assertError({ ...input, scan: { ...input.scan, identity: binding } }, "scope-mismatch");
    assertError({ ...input, atlas: { ...input.atlas, identity: binding }, scan: { ...input.scan, identity: binding } }, "scope-mismatch");
  }
  assertError({ ...input, expectedRevision: "f".repeat(40) }, "revision-mismatch");
  assertError({ ...input, selectedSourceIds: [current.id, "missing-id"] }, "selection-not-found");
});

test("rejects malformed or oversized metadata and unrecognized fields at every payload level", () => {
  const input = fixture();
  const body = "SYNTHETIC-PRIVATE-CONTENT";
  for (const invalid of [
    { ...input, apply: true },
    { ...input, atlas: { ...input.atlas, reviewGrant: body } },
    { ...input, atlas: { ...input.atlas, identity: { ...identity, verified: true } } },
    { ...input, scan: { ...input.scan, credentials: body } },
    { ...input, atlas: { ...input.atlas, pages: [{ ...current, approval: body }] } },
    { ...input, atlas: { ...input.atlas, pages: Array(501).fill(current) } },
    { ...input, asOf: "2026-02-30T12:00:00Z" },
    { ...input, asOf: "2026-12-19T12:00:00+00:00" },
    { ...input, expectedRevision: "HEAD" },
    { ...input, selectedSourceIds: [] },
    { ...input, selectedSourceIds: Array(101).fill(current.id) },
    ...["//", "/samples?private=value", "/../samples"].map(route => ({
      ...input, atlas: { ...input.atlas, pages: [{ ...current, route }] },
    })),
    ...[{ analyzedAt: "yesterday" }, { id: " invalid" }, { active: "true" }, { sourceDigest: body },
      { sourcePath: "app/../page.tsx" }].map(fields => ({
      ...input, atlas: { ...input.atlas, pages: [{ ...current, ...fields }] },
    })),
    ...[{ writes: true }, { files: [{ ...file(sourcePath), role: body }] },
      { files: [file(sourcePath), file("app/duplicate/page.tsx")] },
      { files: [{ ...file(sourcePath), imports: ["missing-import"] }] },
      { files: [file("app/a?b/page.tsx")] }].map(fields => ({
      ...input, scan: { ...input.scan, snapshot: { ...input.scan.snapshot, ...fields } },
    })),
  ]) assertError(invalid, "invalid-metadata");
});

test("rejects a selected result that exceeds the match limit", () => {
  const input = fixture();
  input.atlas.pages = Array.from({ length: 100 }, (_, i) => ({ ...current, id: `row-${i}` }));
  input.selectedSourceIds = input.atlas.pages.map(page => page.id);
  input.scan.snapshot.files = Array.from({ length: 101 }, (_, i) =>
    file(`app/(fixture-${i})/samples/[id]/page.tsx`, `file-${i}`));
  assertError(input, "too-many-matches");
});

test("command returns a single JSON result and sanitized JSON errors", () => {
  function run(stdin: string | Buffer, args: string[] = []) {
    const result = spawnSync(process.execPath, ["--require", "tsx/cjs", "scripts/atlas-preview.ts", ...args], {
      input: stdin, encoding: "utf8", timeout: 10_000,
    });
    assert.ifError(result.error);
    assert.equal(result.stderr, "");
    return { status: result.status, json: JSON.parse(result.stdout) };
  }
  const input = fixture();
  assert.deepEqual(run(JSON.stringify(input)), { status: 0, json: previewAtlasInventory(input) });
  assert.deepEqual(run("{SYNTHETIC-PRIVATE-BODY"), { status: 1, json: { error: "invalid-json" } });
  assert.deepEqual(run(Buffer.from([0xff])), { status: 1, json: { error: "invalid-json" } });
  assert.deepEqual(run(JSON.stringify({ ...input, approvedBy: "SYNTHETIC-PRIVATE-ID" })),
    { status: 1, json: { error: "invalid-metadata" } });
  assert.deepEqual(run(JSON.stringify(input), ["--apply"]), { status: 1, json: { error: "unexpected-arguments" } });
  assert.deepEqual(run(" ".repeat(8 * 1024 * 1024 + 1)), { status: 1, json: { error: "input-too-large" } });
});
