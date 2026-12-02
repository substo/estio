// Read-only local run of the Phase 13 collector on a real checkout. Saves stats and one sample code-map entry, never file contents.
import { mkdirSync, writeFileSync } from "node:fs";
import { buildCodeMap } from "../lib/studio/companion/knowledge-code-map";
import { codeWorkflowNames, collectCodeBatch, createCodeGit, readCodeSnapshot, readCodeCommits } from "../lib/studio/companion/knowledge-code";
import { featureKey } from "../lib/studio/knowledge-code-policy";

const root = process.argv[2] ?? "/Users/martingreen/Projects/Estio-release";
const ref = process.argv[3] ?? "release/studio-go-live";
const out = process.argv[4] ?? "coverage/kb-living-code";
const sampleRoute = process.argv[5] ?? "/studio/knowledge";

async function main() {
  const started = Date.now();
  const git = createCodeGit(root);
  const snapshot = await readCodeSnapshot(root, ref, git);
  const capabilities = snapshot.files.find(file => file.path === "lib/ai/workflow-capabilities.ts")?.text ?? "";
  const map = buildCodeMap(snapshot.files, { workflows: codeWorkflowNames(capabilities) });
  const all = await readCodeCommits(git, snapshot.commit, { backfill: "all" });
  const first = { cursor: null, quickTest: false, positions: {} as Record<string, string> };
  let changeOffset = 0;
  let redactions = 0, bytes = 0, batches = 0, documented = 0, sample: unknown = null;
  const processed: string[] = [];
  const positions: Record<string, string> = {};
  // Walk the whole backfill the way the server does: one bounded batch per check.
  for (;;) {
    const batch = await collectCodeBatch({ target: { repoPath: root, ref, backfill: "all" }, positions, processed, changeOffset, cursor: first.cursor, quickTest: false }, { git, snapshot, map, commits: all.commits });
    batches++; redactions += batch.stats.redactions; bytes += batch.stats.bytes; documented += batch.features.length;
    changeOffset = batch.changeOffset;
    Object.assign(positions, batch.positions);
    processed.push(...Object.keys(batch.positions));
    const hit = batch.features.find(feature => feature.key === featureKey("page", sampleRoute));
    if (hit && !sample) sample = {
      route: hit.route,
      files: hit.files.map(file => file.path),
      functions: hit.functions.map(fn => ({ name: fn.name, path: fn.path })),
      actions: hit.actions, apis: hit.apis, tables: hit.tables, sqlFunctions: hit.sqlFunctions,
      jobs: hit.jobs, handlers: hit.handlers, workflows: hit.ai, environmentKeys: hit.env, settingKeys: hit.settings,
      calls: hit.operations?.map(call => ({ name: call.name, path: call.path })),
    };
    if (!batch.more) break;
  }
  mkdirSync(out, { recursive: true });
  const stats = {
    checkout: "Estio-release", ref, commit: snapshot.commit.slice(0, 8), generatedAt: new Date().toISOString().slice(0, 10),
    pagesFound: map.stats.pages, apiRoutes: map.stats.apiRoutes, features: map.features.size, sourceFiles: map.stats.files, functions: map.stats.functions,
    sqlDefinitions: map.sql.size, commitsRead: all.commits.length, featuresDocumented: documented, batches, evidenceBytes: bytes, redactions, seconds: Math.round((Date.now() - started) / 1000),
  };
  if (changeOffset !== all.commits.length || !sample) throw new Error("The scan did not finish its commit stream and sample.");
  writeFileSync(`${out}/stats.json`, JSON.stringify({ ...stats, sample }, null, 2) + "\n");
  console.log(stats);
}
main().catch(error => { console.error(error); process.exit(1); });
