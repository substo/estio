import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import * as fs from "node:fs/promises";
import { join } from "node:path";
import type { TestContext } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import type { Publication } from "./release-publication";

// Run the unmodified reader against private files, as in release-evidence.test.
// Isolate only its process and fixed root. The adapter has no path overrides.
export async function webFixture(t: TestContext) {
  const root = await fs.mkdtemp("/tmp/dearbuild-serving-");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const state = join(root, ".deploy-state"), live = join(root, "estio-app");
  await fs.mkdir(state);
  const env = { NODE_ENV: "production", PROCESS_ROLE: "web", PORT: "", ESTIO_WEB_REVISION: "" };
  let slot = "";
  const deps: Record<string, unknown> = {
    "server-only": {}, zod: require("zod"), "./release-publication": require("./release-publication"),
    "node:path": { join: (base: string, ...parts: string[]) => join(base === "/home/martin" ? root : base, ...parts) },
    "node:fs/promises": { ...fs, lstat: (path: string, options: { bigint: true }) =>
      fs.lstat(path === "." ? slot : path, options) },
  };
  const path = require.resolve("./release-evidence");
  assert.equal(require.cache[path], undefined);
  const code = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const api = {};
  vm.runInNewContext(code, { exports: api, require: (id: string) => deps[id], Buffer, TextDecoder,
    process: { env, cwd: () => slot } });
  require.cache[path] = { exports: api } as NodeModule;
  t.after(() => { delete require.cache[path]; });

  const artifact = (file: string) => join(slot, ".next", file);
  async function publish(current: Publication, previous: Publication, previousToken = randomUUID()) {
    slot = join(root, "estio-app-" + current.slot);
    env.PORT = current.slot === "blue" ? "3001" : "3002";
    env.ESTIO_WEB_REVISION = current.revision;
    await fs.mkdir(join(slot, ".next"), { recursive: true });
    await fs.writeFile(artifact("BUILD_ID"), current.buildId);
    await fs.writeFile(artifact("estio-source.sha256"), current.fingerprint + "\n");
    await fs.rm(live, { force: true });
    await fs.symlink(slot, live);
    await fs.writeFile(join(state, "current-release.json"), JSON.stringify({
      ...current, token: randomUUID(), previous: { ...previous, token: previousToken },
    }) + "\n");
    await fs.writeFile(artifact("estio-published"), current.revision + "\n");
  }
  async function archivePreviousGraph(raw: string) {
    const {previous} = JSON.parse(await fs.readFile(join(state,"current-release.json"),"utf8"));
    const {head,buildId,fingerprint} = JSON.parse(raw);
    assert.deepEqual([head,buildId,fingerprint],[previous.revision,previous.buildId,previous.fingerprint]);
    const history=join(state,"history");
    await fs.mkdir(history,{recursive:true});
    await fs.writeFile(join(history,previous.token+".parents"),raw,{flag:"wx"});
  }
  // Keep the entire sequence when exercising a rollback and a later build.
  async function publishAfter(current:Publication,parents:string) {
    const path = join(state,"current-release.json");
    const raw = await fs.readFile(path,"utf8");
    const {previous:_,token,...prior} = JSON.parse(raw);
    assert.notEqual(current.slot,prior.slot);
    const history=join(state,"history");
    await fs.mkdir(history,{recursive:true});
    await fs.writeFile(join(history,token+".json"),raw,{flag:"wx"});
    await fs.copyFile(artifact("dearbuild-parents.json"),join(history,token+".parents"),fs.constants.COPYFILE_EXCL);
    await publish(current,prior,token);
    const {revision:head,buildId,fingerprint}=current;
    await fs.writeFile(artifact("dearbuild-parents.json"),JSON.stringify({head,buildId,fingerprint,parents}));
  }
  return { env, publish, publishAfter, artifact, archivePreviousGraph };
}
