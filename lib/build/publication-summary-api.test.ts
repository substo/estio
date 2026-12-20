import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { publicationSummaryFor } from "./publication-summary-api";

test("the browser contract rejects private fields, unsupported claims and inconsistent evidence", () => {
  const schema = publicationSummaryFor("estio");
  const scope = { edition: "estio", deployment: "unknown", behavior: "unknown",
    ownerIntent: "unassessed", linksAtPublication: "unknown" };
  const earlier = { observedAt: "2026-12-20T01:02:03.123456Z", gaps: [] };
  const later = { observedAt: "2026-12-20T01:02:03.123457Z", gaps: [] };
  const evidence = { source: "page", link: "verified-link" };
  const feature = { name: "Import video", revision: 3, evidence: [evidence] };
  const row = { earlier: null, later: feature };
  const value = { ...scope, status: "possible-impact", earlier, later, features: [row] };
  const missing = { ...scope, status: "missing-comparison" };
  assert.deepEqual(schema.parse(value), value);
  assert.deepEqual(schema.parse(missing), missing);
  assert.equal(schema.safeParse({ ...missing, earlier }).success, false);
  assert.equal(publicationSummaryFor("substo").safeParse(value).success, false);
  const reject = (patch: object) => assert.equal(schema.safeParse({ ...value, ...patch }).success, false);
  for (const patch of [
    { edition: "both" }, { deployment: "active" }, { behavior: "verified" }, { ownerIntent: "approved" },
    { linksAtPublication: "verified" }, { status: "no-source-change" }, { status: "incomplete" },
    { status: "missing-comparison" }, { features: [] }, { features: Array(129).fill(row) },
    { features: [{ ...row, later: null }] }, { features: [{ ...row, renamed: true }] },
    { earlier: later }, { later: earlier }, { earlier: { ...earlier, observedAt: "2026-12-20T01:02:03Z" } },
    { later: { ...later, gaps: ["ambiguous"] } }, { earlier: { ...earlier, observationId: "private" } },
    { publication: {} }, { projectId: "estio-pilot" }, { decision: "review" }, { token: "secret" },
  ]) reject(patch);
  for (const patch of [
    { revision: 0 }, { revision: 1.1 }, { revision: 2147483648 }, { name: " " }, { name: "lib/studio/helper.ts" },
    { name: "file-" + "a".repeat(24) }, { name: "a".repeat(161) }, { id: "feature-private" }, { alias: "old" },
    { evidence: [] }, { evidence: [evidence, evidence] }, { evidence: [{ ...evidence, path: "private" }] },
    { evidence: [{ ...evidence, link: "unverified" }] },
  ]) reject({ features: [{ ...row, later: { ...feature, ...patch } }] });
});

test("the browser entry has no server reader, transport or unresolved imports", async () => {
  const bundle = await build({ entryPoints: ["lib/build/publication-summary-api.ts"], platform: "browser",
    bundle: true, format: "esm", write: false, metafile: true });
  assert.doesNotMatch(Object.keys(bundle.metafile.inputs).join("\n"),
    /prisma|@clerk|server-only|publication-map|release-impact|project-access|store\.ts/);
  for (const output of Object.values(bundle.metafile.outputs)) assert.deepEqual(output.imports, []);
});
