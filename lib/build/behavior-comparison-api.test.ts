import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { behaviorComparisonFor, type BehaviorComparison } from "./behavior-comparison-api";

test("the browser accepts only scoped results, supported conclusions and public citations", () => {
  const schema = behaviorComparisonFor("substo", 3);
  const guidance = { kind: "sample-decision", decisionRevision: 2, feedbackRevision: 1 } as const;
  const evidence = { kind: "local-studio-postgres", sourceRevision: "031553fa9b5b", testRevision: "ee8323075378" } as const;
  const source = { preference: "separate", observed: "reuse", status: "conflict" } as const;
  const notes = { preference: "unspecified", observed: "retained", status: "unspecified" } as const;
  const sameKeyRetry = { preference: "unspecified", observed: "unchanged", status: "unspecified" } as const;
  const value: BehaviorComparison = {
    scenario: "library-video-import", edition: "substo", subjectRevision: 3, deployment: "unknown", liveBehavior: "unknown",
    guidance, test: evidence, newRequest: { source, notes }, sameKeyRetry, review: "advisory",
  };
  assert.deepEqual(schema.parse(value), value);
  assert.equal(behaviorComparisonFor("estio", 3).safeParse(value).success, false);
  assert.equal(behaviorComparisonFor("substo", 4).safeParse(value).success, false);
  for (const patch of [
    { edition: "both" }, { deployment: "active" }, { liveBehavior: "verified" }, { projectId: "estio-pilot" },
    { token: "private" }, { guidance: null }, { test: null }, { review: "none" }, { review: "start" },
    { guidance: { ...guidance, feedbackRevision: 2 } }, { guidance: { ...guidance, recordId: "private" } },
    { guidance: { ...guidance, feedback: "original text" } }, { test: { ...evidence, sourceRevision: "lib/studio" } },
    { test: { ...evidence, location: "east" } }, { test: { ...evidence, kind: "source-impact" } },
    { newRequest: { source, notes: { ...notes, observed: "My notes" } } },
    { newRequest: { source: { ...source, observed: "separate" }, notes } },
    { newRequest: { source: { ...source, observed: "unavailable" }, notes } },
    { newRequest: { source: { ...source, status: "agreement" }, notes } },
    { newRequest: { source: { ...source, preference: "reuse", status: "agreement" }, notes } },
    { sameKeyRetry: { ...sameKeyRetry, status: "conflict" } }, { sameKeyRetry: { ...sameKeyRetry, raw: {} } },
  ]) assert.equal(schema.safeParse({ ...value, ...patch }).success, false);
});

test("the browser contract bundles without the reader, database, test fixture or transport", async () => {
  const bundle = await build({ entryPoints: ["lib/build/behavior-comparison-api.ts"], platform: "browser",
    bundle: true, format: "esm", write: false, metafile: true });
  assert.doesNotMatch(Object.keys(bundle.metafile.inputs).join("\n"),
    /prisma|@clerk|server-only|subject-briefing|project-access|fixture|behavior-comparison\.ts/);
  for (const output of Object.values(bundle.metafile.outputs)) assert.deepEqual(output.imports, []);
});
