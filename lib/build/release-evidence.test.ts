import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import * as fs from "node:fs/promises";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import type { LocalReleaseEvidence, ReleaseTrail } from "./release-evidence";
import { chatRequest, chatSnapshot } from "./owner-chat-api";
import { reviewedEdits } from "./owner-release-notes";

const code = ts.transpileModule(readFileSync("lib/build/release-evidence.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const blue = { revision: "a".repeat(40), buildId: "old_A-1", fingerprint: "1".repeat(64),
  slot: "blue", at: "2026-12-19T13:00:00+00:00" } as const;
const green = { revision: "b".repeat(40), buildId: "new_B-2", fingerprint: "2".repeat(64),
  slot: "green", at: "2026-12-19T13:30:00.123456+00:00" } as const;
const unknown = { status: "unknown" };
const match = { status: "local-match", environment: "production", current: green, previous: blue };

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp("/tmp/dearbuild-release-");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const state = join(root, ".deploy-state");
  const current = join(state, "current-release.json");
  const live = join(root, "estio-app");
  const slot = join(root, "estio-app-green");
  const other = join(root, "estio-app-blue");
  const next = join(slot, ".next");
  const build = join(next, "BUILD_ID");
  const source = join(next, "estio-source.sha256");
  const marker = join(next, "estio-published");
  const drain = join(next, "estio-draining");
  await fs.mkdir(join(state, "history"), { recursive: true });
  for (const artifact of [blue, green]) {
    const dir = join(root, "estio-app-" + artifact.slot, ".next");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(join(dir, "BUILD_ID"), artifact.buildId);
    await fs.writeFile(join(dir, "estio-source.sha256"), artifact.fingerprint + "\n");
  }
  async function point(target: string) {
    await fs.rm(live, { force: true });
    await fs.symlink(target, live);
  }
  await point(slot);
  const record = { ...green, token: randomUUID(), previous: { ...blue, token: randomUUID() } };
  async function replace(file: string, value: string | Buffer) {
    await fs.writeFile(file + ".tmp", value);
    await fs.rename(file + ".tmp", file);
  }
  async function publish(value: unknown = record) {
    await replace(current, JSON.stringify(value) + "\n");
    await fs.writeFile(marker, green.revision + "\n");
  }

  // Isolate process identity and redirect the fixed deploy root. The helper
  // has no request, environment path override or injectable production reader.
  const env = { NODE_ENV: "production", PROCESS_ROLE: "web", PORT: "3002", ESTIO_WEB_REVISION: green.revision as string };
  const runtime = { env, dir: slot, physical: slot };
  const hooks: { beforeStat?: (file: string) => Promise<void>; failOpen?: string; now?: () => number } = {};
  const deps: Record<string, unknown> = {
    "server-only": {}, zod: require("zod"), "./release-publication": require("./release-publication"),
    "node:path": { join: (base: string, ...parts: string[]) => join(base === "/home/martin" ? root : base, ...parts) },
    "node:fs/promises": {
      constants: fs.constants, readlink: fs.readlink,
      open: async (file: string, flags: number) => {
        if (file === hooks.failOpen) throw Object.assign(new Error(root + "/private"), { code: "EACCES" });
        return fs.open(file, flags);
      },
      lstat: async (file: string, options: { bigint: true }) => {
        await hooks.beforeStat?.(file);
        return fs.lstat(file === "." ? runtime.physical : file, options);
      },
    },
  };
  const api = {} as typeof import("./release-evidence");
  const logs: unknown[] = [];
  vm.runInNewContext(code, {
    exports: api, require: (id: string) => deps[id], Buffer, TextDecoder,
    Date: class extends Date { static now() { return hooks.now?.() ?? Date.now(); } },
    process: { env, cwd: () => runtime.dir },
    console: new Proxy({}, { get: () => () => logs.push(true) }),
  });
  async function read(): Promise<LocalReleaseEvidence> {
    const result = await api.readLocalReleaseEvidence();
    assert.equal(logs.length, 0);
    return structuredClone(result);
  }
  return { root, state, current, live, slot, other, build, source, marker, drain, point, record, replace,
    publish, env, runtime, hooks, read, trail: async () => structuredClone(await api.readReleaseTrail()) };
}

test("actual guard bootstrap, first publish and republication retain only exact identities", async t => {
  const f = await fixture(t);
  await f.point(f.other);
  // Only the isolated guard instance touches these files. No service, real
  // lease, Caddy configuration or production state participates.
  const guard = (action: "bootstrap" | "green" | "blue") => execFileSync("python3", ["-B", "-c", `
import os, runpy, secrets, sys, time
from pathlib import Path
root, action = sys.argv[1:]
module = runpy.run_path("scripts/deploy-server-guard.py")
state = Path(root) / ".deploy-state"
guard = module["Guard"](state, Path(root) / "estio-app", None, process_identity=str)
if action == "bootstrap":
    guard.bootstrap("a"*40, "old_A-1", "blue")
else:
    token = secrets.token_hex(16)
    module["atomic_json"](state / "lease.json", dict(token=token, expectedRevision=guard.manifest()["revision"],
        pid=os.getpid(), start=str(os.getpid()), heartbeatAt=time.time()))
    if action == "green":
        guard.publish(token, "b"*40, "new_B-2", "2"*64, "green")
    else:
        guard.publish(token, "a"*40, "old_A-1", "1"*64, "blue")
print(guard.manifest()["at"])
`, f.root, action], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  function web(slot: string, revision: string, port: string) {
    f.runtime.dir = f.runtime.physical = slot;
    f.env.ESTIO_WEB_REVISION = revision;
    f.env.PORT = port;
  }
  const oldMarker = join(f.other, ".next", "estio-published");
  web(f.other, blue.revision, "3001");
  const initial = { ...blue, at: guard("bootstrap") };
  await fs.writeFile(oldMarker, blue.revision + "\n");
  assert.deepEqual(await f.read(), unknown);

  await f.point(f.slot);
  web(f.slot, green.revision, "3002");
  const first = { ...green, at: guard("green") };
  assert.deepEqual(await f.read(), unknown);
  await fs.writeFile(f.marker, green.revision + "\n");
  assert.deepEqual(await f.read(), { ...match, current: first, previous: initial });

  await f.point(f.other);
  web(f.other, blue.revision, "3001");
  await fs.utimes(oldMarker, 1, 1);
  const rollback = { ...blue, at: guard("blue") };
  assert.deepEqual(await f.read(), unknown);
  await fs.writeFile(oldMarker, blue.revision + "\n");
  assert.deepEqual(await f.read(), { ...match, current: rollback, previous: first });

  await f.point(f.slot);
  web(f.slot, green.revision, "3002");
  const again = { ...green, at: guard("green") };
  assert.notEqual(again.at, first.at);
  await fs.writeFile(f.marker, green.revision + "\n");
  assert.deepEqual(await f.read(), { ...match, current: again, previous: rollback });
});

test("history ahead of current, failed switch, restored link and post-commit marker gap", async t => {
  const f = await fixture(t);
  await fs.writeFile(join(f.state, "history", f.record.token + ".json"), JSON.stringify(f.record));
  await fs.writeFile(f.marker, green.revision + "\n");
  assert.deepEqual(await f.read(), unknown);
  await f.publish({ ...blue, token: randomUUID(), previous: { ...green, token: randomUUID() } });
  assert.deepEqual(await f.read(), unknown);
  await fs.rm(f.marker);
  await f.replace(f.current, JSON.stringify(f.record));
  assert.deepEqual(await f.read(), unknown);
  await fs.writeFile(f.marker, green.revision + "\n");
  assert.deepEqual(await f.read(), match);
  await f.point(f.other);
  assert.deepEqual(await f.read(), unknown);
  await f.point(f.slot);
  assert.deepEqual(await f.read(), match);
  await fs.rm(f.live);
  assert.deepEqual(await f.read(), unknown);
});

test("invalid or ambiguous publications never expose partial identity or diagnostics", async t => {
  const f = await fixture(t);
  const { previous, token } = f.record;
  for (const changes of [
    { revision: [green.revision] }, { revision: green.revision.toUpperCase() }, { fingerprint: "f".repeat(63) },
    { slot: "red" }, { buildId: "../private" }, { buildId: "a".repeat(129) }, { token: undefined }, { token: "bad!" },
    { at: "2026-02-29T13:30:00+00:00" }, { at: "2026-12-19T13:30:00.123Z" }, { at: null },
    { previous: undefined }, { previous: null }, { previous: { ...previous, token } },
    { previous: { ...previous, slot: "green" } }, { previous: { ...previous, fingerprint: null } },
    { previous: { ...previous, previous: null } }, { previous: { ...blue, bootstrap: "unknown" } },
    { customer: "private" }, { previous: { ...previous, detail: f.root } },
  ]) {
    await f.publish({ ...f.record, ...changes });
    assert.deepEqual(await f.read(), unknown);
  }
  for (const raw of ["", "{", "null", "[]", JSON.stringify({ revision: green.revision, at: green.at }),
    '{"revi\\u0073ion":"conflict",' + JSON.stringify(f.record).slice(1),
    JSON.stringify(f.record) + " ".repeat(4096), Buffer.from([255])]) {
    await f.replace(f.current, raw);
    await fs.writeFile(f.marker, green.revision + "\n");
    assert.deepEqual(await f.read(), unknown);
  }
});

test("process role, port, revision and physical slot must agree independently", async t => {
  const f = await fixture(t);
  await f.publish();
  const env = { ...f.env };
  for (const change of [{ NODE_ENV: "test" }, { PROCESS_ROLE: "worker" }, { PORT: "3001" },
    { ESTIO_WEB_REVISION: blue.revision }, { ESTIO_WEB_REVISION: undefined }]) {
    Object.assign(f.env, change);
    assert.deepEqual(await f.read(), unknown);
    Object.assign(f.env, env);
  }
  f.runtime.dir = f.other;
  assert.deepEqual(await f.read(), unknown);
  f.runtime.dir = f.slot;
  f.runtime.physical = f.other;
  assert.deepEqual(await f.read(), unknown);
  f.runtime.physical = f.slot;
  assert.deepEqual(await f.read(), match);
});

test("unreadable evidence and incomplete marker writes cannot use prior cached results", async t => {
  const f = await fixture(t);
  await f.publish();
  assert.deepEqual(await f.read(), match);
  for (const file of [f.current, f.build, f.source, f.marker]) {
    f.hooks.failOpen = file;
    assert.deepEqual(await f.read(), unknown);
  }
  delete f.hooks.failOpen;
  for (const partial of ["", green.revision.slice(0, 39), green.revision]) {
    await fs.writeFile(f.marker, partial);
    assert.deepEqual(await f.read(), unknown);
  }
  await fs.writeFile(f.marker, green.revision + "\n");
  assert.deepEqual(await f.read(), match);
});

test("canonical prebuild and inline fingerprint files prove the same release and history", async t => {
  const f = await fixture(t);
  await f.publish();
  for (const suffix of ["", "\n"]) {
    await f.replace(f.source, green.fingerprint + suffix);
    assert.deepEqual(await f.read(), match);
    assert.deepEqual((await f.trail()).releases[0], green);
  }
  for (const raw of [blue.fingerprint, green.fingerprint.slice(0, -1), green.fingerprint + "\r",
    green.fingerprint + " ", green.fingerprint + "\n\n", "\n" + green.fingerprint]) {
    await f.replace(f.source, raw);
    assert.deepEqual(await f.read(), unknown);
    assert.deepEqual((await f.trail()).releases, []);
  }
});

test("missing, stale, oversized and redirected inputs, drain and rollback all hold the read", async t => {
  const f = await fixture(t);
  await f.publish();
  for (const [file, stale] of [[f.build, blue.buildId], [f.source, blue.fingerprint + "\n"],
    [f.marker, blue.revision + "\n"], [f.current, "{}"]]) {
    const saved = await fs.readFile(file);
    await fs.rm(file);
    assert.deepEqual(await f.read(), unknown);
    await fs.writeFile(file, stale);
    assert.deepEqual(await f.read(), unknown);
    await f.replace(file, "x".repeat(5000));
    assert.deepEqual(await f.read(), unknown);
    await f.replace(file + ".copy", saved);
    await fs.rm(file);
    await fs.symlink(file + ".copy", file);
    assert.deepEqual(await f.read(), unknown);
    await f.replace(file, saved);
    await fs.writeFile(f.marker, green.revision + "\n");
    assert.deepEqual(await f.read(), match);
  }
  for (const content of ["", "rollback\n", blue.revision + "\n", "unreadable"]) {
    await fs.writeFile(f.drain, content);
    assert.deepEqual(await f.read(), unknown);
  }
  await fs.rm(f.drain);
  await fs.symlink(f.drain + ".missing", f.drain);
  assert.deepEqual(await f.read(), unknown);
});

test("the read rejects concurrent replacement, even with equal bytes and the same publication time", async t => {
  const f = await fixture(t);
  await f.publish();
  for (const file of [f.build, f.source, f.marker, f.current]) {
    const bytes = await fs.readFile(file);
    f.hooks.beforeStat = async name => {
      if (name !== f.build) return;
      delete f.hooks.beforeStat;
      await f.replace(file, bytes);
    };
    assert.deepEqual(await f.read(), unknown);
    assert.equal(f.hooks.beforeStat, undefined);
    await f.publish();
  }
  f.hooks.beforeStat = async name => {
    if (name === f.build) await f.replace(f.current, JSON.stringify({ ...f.record, at: "2026-12-19T13:30:00.123457+00:00" }));
  };
  assert.deepEqual(await f.read(), unknown);
  delete f.hooks.beforeStat;
  await fs.writeFile(f.marker, green.revision + "\n");
  assert.deepEqual(await f.read(), { ...match, current: { ...green, at: "2026-12-19T13:30:00.123457+00:00" } });
});

test("a drain, slot switch, process change or read error during observation gives only unknown", async t => {
  const f = await fixture(t);
  await f.publish();
  for (const change of [
    async () => fs.writeFile(f.drain, "rollback\n"),
    async () => f.point(f.other),
    async () => {
      await fs.symlink(f.other, f.live + ".switch");
      await fs.symlink(f.slot, f.live + ".restore");
      await fs.rename(f.live + ".switch", f.live);
      await fs.rename(f.live + ".restore", f.live);
    },
    async () => { f.env.ESTIO_WEB_REVISION = blue.revision; },
  ]) {
    f.hooks.beforeStat = async file => { if (file === f.build) await change(); };
    assert.deepEqual(await f.read(), unknown);
    await fs.rm(f.drain, { force: true });
    await f.point(f.slot);
    f.env.ESTIO_WEB_REVISION = green.revision;
  }
  for (const target of [f.drain, f.current, f.marker]) {
    f.hooks.beforeStat = async file => {
      if (file === target) throw Object.assign(new Error(f.root + "/private"), { code: "EACCES" });
    };
    assert.deepEqual(await f.read(), unknown);
  }
});

test("archive only the committed artifact, never replace an earlier graph", async t => {
  const {archive} = require("../../scripts/dearbuild-release-graph.cjs");
  const f = await fixture(t);
  const token = "deploy-20261221000000-42";
  const file = join(f.slot,".next","dearbuild-parents.json");
  const target = join(f.state,"history",token+".parents");
  await f.publish({...f.record,token});
  const raw = JSON.stringify({head:green.revision,buildId:green.buildId,fingerprint:green.fingerprint,parents:green.revision});
  await fs.writeFile(file,raw);
  assert.throws(()=>archive(f.slot,f.state,token+"1"));
  assert.throws(()=>archive(f.slot,f.state,"../"+token));
  archive(f.slot,f.state,token);
  assert.equal(await fs.readFile(target,"utf8"),raw);
  assert.throws(()=>archive(f.slot,f.state,token));
});

test("the owner feed follows only committed predecessors, including a rollback", async t => {
  const f = await fixture(t);
  const old = { ...green, token: randomUUID(), at:"2026-12-17T13:00:00+00:00" };
  const predecessor = { ...f.record.previous, previous:old };
  const history = join(f.state,"history");
  await f.publish();
  await fs.writeFile(join(history, predecessor.token+".json"),JSON.stringify(predecessor));
  await fs.writeFile(join(history,randomUUID()+".json"),JSON.stringify({...f.record,revision:"c".repeat(40)}));
  const graph = {head:green.revision, buildId:green.buildId, fingerprint:green.fingerprint,
    parents:green.revision+" "+blue.revision+"\n"+blue.revision};
  const file = join(f.slot,".next","dearbuild-parents.json");
  await fs.writeFile(file,JSON.stringify(graph));
  const trail = await f.trail();
  assert.deepEqual(trail.releases.map(r=>r.at), [green.at, blue.at, old.at]);
  assert.deepEqual(trail.parents.get(green.revision),[blue.revision]);
  assert.equal(trail.partial,true);
  assert.ok(!JSON.stringify(trail).includes(old.token));
  for (const change of [{buildId:"other"}, {parents:green.revision+" "+green.revision},
    {parents:graph.parents+"\n"+"c".repeat(40)}, {parents:green.revision+" "+blue.revision}]) {
    await f.replace(file,JSON.stringify({...graph,...change}));
    assert.equal((await f.trail()).parents.size,0);
  }
  await f.replace(file,JSON.stringify({...graph,parents:green.revision}));
  const branch = "d".repeat(40);
  const oldFile = join(history,predecessor.token+".parents");
  await f.replace(oldFile, JSON.stringify({head:blue.revision, buildId:blue.buildId, fingerprint:blue.fingerprint,
    parents:blue.revision+" "+branch+"\n"+branch}));
  const rollback = await f.trail();
  assert.ok(!rollback.parents.has(branch));
  assert.deepEqual(rollback.historical?.get(blue.revision),[branch]);
  await f.replace(oldFile,JSON.stringify(graph));
  assert.equal((await f.trail()).historical?.size,0);
  await f.replace(join(history,predecessor.token+".json"),JSON.stringify({...predecessor,buildId:"other"}));
  assert.equal((await f.trail()).releases.length,2);
  await fs.rm(f.marker);
  assert.equal((await f.trail()).releases.length,0);
});

test("Work distinguishes the release window, read timeout, broken link and complete trail", async t => {
  const f = await fixture(t);
  const history = join(f.state, "history");
  await f.publish();
  const graph = {head:green.revision, buildId:green.buildId, fingerprint:green.fingerprint,
    parents:green.revision+" "+blue.revision+"\n"+blue.revision};
  await fs.writeFile(join(f.slot,".next","dearbuild-parents.json"),JSON.stringify(graph));
  assert.deepEqual((await f.trail()).gaps, { releases:"gap" });
  let time=0;
  f.hooks.now=() => time+=301;
  assert.deepEqual((await f.trail()).gaps, { releases:"timeout" });
  f.hooks.now=() => 100;
  let prior: typeof green | typeof blue = blue;
  let token=f.record.previous.token;
  for (let i=1;i<=127;i++) {
    const previous = {...(i%2 ? green : blue),token:randomUUID()};
    await f.replace(join(history,token+".json"), JSON.stringify({...prior,token,previous}));
    if (i===127) break;
    token=previous.token;
    prior=i%2 ? green : blue;
  }
  const limited=await f.trail();
  assert.equal(limited.releases.length,128);
  assert.deepEqual(limited.gaps,{releases:"limit"});
  assert.equal(limited.partial,true);
  await f.replace(join(history,token+".json"),JSON.stringify({...blue,token,
    previous:{...green,bootstrap:"explicit-operator-verified-live-build"}}));
  const complete=await f.trail();
  assert.equal(complete.releases.length,128);
  assert.equal(complete.partial,false);
  assert.equal(complete.gaps,undefined);
  await fs.rm(f.marker);
  assert.deepEqual((await f.trail()).gaps,{releases:"unavailable"});
});

function taskFeed(trail?:ReleaseTrail) {
  const server = ts.transpileModule(readFileSync("lib/build/chat-task-server.ts","utf8"), {
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}
  }).outputText;
  const api = {} as typeof import("./chat-task-server");
  const task = require("./chat-task");
  vm.runInNewContext(server,{exports:api,require:(id:string)=>id==="./chat-task"?task:
    id==="./owner-release-notes"?require("./owner-release-notes"):
    id==="./release-publication"?require("./release-publication"):
    id==="./release-evidence" && trail ? {readReleaseTrail:async()=>trail}:{}});
  return api;
}

test("only a passing isolated recall check can add recall evidence",async t=>{
  const {root}=await fixture(t);
  const dir=join(root,"lib","build");
  await fs.mkdir(dir,{recursive:true});
  await fs.symlink(join(process.cwd(),"node_modules"),join(root,"node_modules"));
  const {recallCheck}=require("../../scripts/dearbuild-release-graph.cjs");
  assert.equal(recallCheck(root),undefined);
  for(const kind of ["skip","failed","passed"]){
    await fs.writeFile(join(dir,"recall-release.test.ts"),`
      import test from "node:test";
      test${kind==="skip"?".skip":""}("corrected-choice-v1",()=>{
        if("${kind}"==="failed") throw Error("failed check");
      });
    `);
    assert.equal(recallCheck(root),kind==="passed"?"corrected-choice-v1":undefined);
  }
});

test("A skipped or missing edition cannot leave an older isolated result on the build",async t=>{
  const {root}=await fixture(t);
  const dir=join(root,"lib","studio"),output=join(root,".next","dearbuild-import-check.json");
  await fs.mkdir(dir,{recursive:true});
  await fs.mkdir(join(root,".next"));
  await fs.symlink(join(process.cwd(),"node_modules"),join(root,"node_modules"));
  const {importCheck}=require("../../scripts/dearbuild-release-graph.cjs");
  const testFile=join(dir,"library-import.test.ts");
  for(const kind of ["missing","skip","failed"]){
    await fs.writeFile(output,"old");
    if(kind!=="missing") await fs.writeFile(testFile,`
      import test from "node:test";
      test("repeat-video-v1 estio",()=>{});
      test${kind==="skip"?".skip":""}("repeat-video-v1 substo",()=>{throw Error("failed check")});
    `);
    assert.equal(importCheck(root,{head:green.revision,buildId:green.buildId,fingerprint:green.fingerprint}),undefined);
    await assert.rejects(fs.stat(output),{code:"ENOENT"});
  }
});

test("Work derives area labels from a real merge without publishing paths or inferring behavior",async t=>{
  const f=await fixture(t);
  const repo=join(f.root,"repo");
  await fs.mkdir(repo);
  const git=(...args:string[])=>execFileSync("git",["-c","user.email=ops@example.invalid","-c","user.name=PrivateUser",
    "-c","commit.gpgSign=false","-c","core.hooksPath=/dev/null",...args],
    {cwd:repo,env:{NODE_ENV:"test",PATH:process.env.PATH,GIT_CONFIG_GLOBAL:"/dev/null",GIT_CONFIG_NOSYSTEM:"1"},encoding:"utf8"}).trim();
  git("init","-q","-b","main");
  git("commit","--allow-empty","-qm","Private subject");
  const base=git("rev-parse","HEAD");
  git("switch","-qc","feature");
  const change=async(name:string)=>{
    const dir=join(repo,"lib/build");
    await fs.mkdir(dir,{recursive:true});
    await fs.writeFile(join(dir,name),"private content");
    git("add","--all");
    git("commit","-qm","Private subject");
  };
  await change("tracked-secret.ts");
  const side=git("rev-parse","HEAD");
  git("switch","-q","main");
  await change("project-context.ts");
  const middle=git("rev-parse","HEAD");
  git("merge","--no-ff","-qm","Private merge","feature");
  await change("release-only.browser.test.ts");
  const head=git("rev-parse","HEAD");
  await fs.mkdir(join(repo,".next"));
  await fs.writeFile(join(repo,".next/BUILD_ID"),green.buildId);
  await fs.writeFile(join(repo,".next/estio-source.sha256"),green.fingerprint);
  execFileSync(process.execPath,[join(process.cwd(),"scripts/dearbuild-release-graph.cjs"),head],{cwd:repo});
  const raw=await fs.readFile(join(repo,".next/dearbuild-parents.json"),"utf8");
  assert.doesNotMatch(raw,/private|secret|\.ts|lib\/build|ops@/i);
  const data=JSON.parse(raw);
  assert.deepEqual(data.areas[head],[]);
  assert.equal(data.areas[side],undefined);
  const parents=new Map<string,string[]>(data.parents.split("\n").map((line:string)=>{
    const [id,...ids]=line.split(" ");
    return [id,ids];
  }));
  const current={...green,revision:head,at:"2026-12-26T14:00:00+00:00"}, prior={...blue,revision:base};
  const trail:ReleaseTrail={parents,areas:new Map(Object.entries(data.areas)),releases:[current,prior],partial:false};
  const read=(value:ReleaseTrail)=>taskFeed().projectChanges([],value)[0];
  const entry=read(trail);
  assert.equal(entry.what,"Code changes · T3 thread tracking and T3 context");
  assert.match(entry.checks,/separate check/);
  assert.equal(entry.app,"platform");
  assert.equal(entry.thread,null);
  assert.equal(entry.state,"published");
  for (const previous of [side,head,"f".repeat(40)])
    assert.match(read({...trail,releases:[current,{...prior,revision:previous}]}).what,/Platform release/);
  const rollback={...prior,at:"2026-12-26T15:00:00+00:00"};
  assert.match(read({...trail,releases:[rollback,current,prior]}).what,/^Published again · Platform release/);
  trail.areas!.delete(middle);
  assert.match(read(trail).what,/^Platform release/);
  trail.areas!.set(middle,["unknown"]);
  assert.match(read(trail).what,/^Platform release/);
  assert.equal(read(trail).state,"published");
});

test("Work matches every documented release to its exact build and revision",()=>{
  const record=readFileSync("documentation/2026-12-21-dearbuild/change-history.md","utf8");
  const rows=Array.from(record.matchAll(/^\| `([\da-f]{40})` \| `([\w-]+)` \|/gm));
  assert.ok(rows.length>=17,"Missing reviewed release records");
  const api=taskFeed();
  const seen=new Set<string>();
  for (const [,revision,buildId] of rows) {
    const pair=revision+"/"+buildId;
    assert.ok(!seen.has(pair),pair);
    seen.add(pair);
    const release={...green,revision,buildId};
    const identify=(r:typeof release)=>{
      const entries=api.projectChanges([],{releases:[r,blue],parents:new Map(),partial:true});
      const entry=entries.find(e=>e.revision===r.revision);
      assert.ok(entry,pair);
      return entry;
    };
    const exact=identify(release);
    assert.notEqual(exact.app,"platform",pair);
    assert.equal(exact.thread,null);
    assert.ok("publishedIn" in exact);
    assert.equal(exact.publishedIn,revision);
    for(const text of [exact.what,exact.why,exact.how,exact.checks]) assert.ok(text.trim().length>0 && text.length<=500);
    assert.equal(identify({...release,buildId:"other"}).app,"platform");
    assert.equal(identify({...release,revision:"9".repeat(40)}).app,"platform");
  }
});

test("Finish after push appears as an edit only with evidence of a new inclusion",()=>{
  const revision="2ce7182a755d9bf6df6d49e7c5538d12c9d3ea66";
  const api=taskFeed();
  const trail={releases:[green,blue],parents:new Map([[blue.revision,[] as string[]],
    [revision,[blue.revision]],[green.revision,[revision]]]),partial:false};
  const shown=api.projectChanges([],trail,true).filter(row=>row.revision===revision);
  assert.equal(shown.length,1);
  assert.equal(shown[0].what,"Finish a task after a branch push");
  assert.equal(shown[0].thread,null);
  assert.ok("publishedIn" in shown[0]);
  assert.equal(shown[0].publishedIn,green.revision);
  assert.equal(shown[0].state,"published");
  for (const parents of [new Map([[green.revision,[revision]]]),
    new Map([[blue.revision,[] as string[]],[green.revision,[blue.revision]]])]) {
    const missing=api.projectChanges([],{...trail,parents,partial:true},true);
    assert.ok(!missing.some(row=>row.revision===revision));
  }
});

test("Work ties the Astra default to the exact Estio release and separates it from live AI use", async()=>{
  const release={...green,revision:"2730d79e15c89e7eb16000ff83c1d8c81f565df4",buildId:"9qUOJC4zP_FRsKys32Xg1"};
  const trail={releases:[release,blue],parents:new Map([[blue.revision,[]],[release.revision,[blue.revision]]]),partial:false};
  const api=taskFeed(trail);
  const history=await api.changes([],{history:{app:"estio"}});
  const note=history.entries.find(entry=>entry.revision===release.revision);
  assert.ok(note);
  assert.match(note.what,/Astra 6\.3 High/);
  assert.match(note.how,/each step/);
  assert.match(note.checks,/No live AI request/);
  assert.equal(note.thread,null);
  const other=await api.changes([],{history:{app:"substo"}});
  assert.ok(!other.entries.some(entry=>entry.revision===release.revision));
  for (const mismatch of [{...release,buildId:"other"}, {...release,revision:"c".repeat(40)}]) {
    const entries=api.projectChanges([],{...trail,releases:[mismatch,blue]});
    assert.ok(!entries.some(entry=>entry.what===note.what));
  }
});

test("Work explains the three DearBuild releases in publication order and withholds mismatched summaries",async()=>{
  const releases=[
    {...green,revision:"2da871a370e945a4ac2d5c6d630f5321cd61ed31",buildId:"yDIM6zj7eoMGAwJ11sX8r"},
    {...blue,revision:"7318669e3c2d2b3aa5ac6aef3b1aa19a0643f935",buildId:"U8_X2WXUDmKoIzTm3t5Oa"},
    {...green,revision:"79178d22d26f583e2eb766d7680c8fa5fcc61165",buildId:"1QNkdojuVnCqwAg8o2OZO"},
  ].map((release,i)=>({...release,at:new Date(Date.UTC(2026,11,23,16-i)).toISOString()}));
  const parents=new Map(releases.map((r,i)=>[r.revision,releases.slice(i+1,i+2).map(p=>p.revision)]));
  const trail={releases,parents,partial:false};
  const api=taskFeed(trail);
  const history=await api.changes([],{history:{app:"estio"}});
  assert.deepEqual(Array.from(history.entries.slice(0,3),e=>e.revision),releases.map(r=>r.revision));
  assert.match(history.entries[0].what,/source paths/);
  assert.match(history.entries[0].how,/pinned/);
  assert.match(history.entries[1].what,/architecture/);
  assert.match(history.entries[2].what,/second review/);
  assert.ok(history.entries.slice(0,3).every(e=>e.thread===null && e.app==="estio"));
  const other=await api.changes([],{history:{app:"substo"}});
  assert.ok(!other.entries.some(e=>releases.some(r=>r.revision===e.revision)));
  const mismatches=releases.map(r=>({...r,buildId:"unverified"}));
  const unknown=api.projectChanges([],{...trail,releases:mismatches});
  for (const release of releases)
    assert.match(unknown.find(e=>e.revision===release.revision)!.what,/^Platform release/);
});

test("A merged task cannot hide the verified release checks for both editions",async()=>{
  const task=require("./chat-task");
  const release={...green,revision:"0eb3d98894f1eb9b2f003e03669774fb1b4b2779",buildId:"5t44mfCZeNpgAW_yyyG24"};
  const head="d".repeat(40);
  const parents=new Map([[blue.revision,[]],[head,[blue.revision]],[release.revision,[head]]]);
  const trail={releases:[release,blue],parents,partial:false};
  const api=taskFeed(trail);
  const row={threadId:randomUUID(),app:"estio" as const,updated:new Date(blue.at),product:{id:"feature",revision:1},
    workflow:{stage:"implement",options:{models:task.defaults,mode:"review",push:false,execution:"adaptive"},
      route:"sol-high",index:0,steps:[],automatic:false,head,
      result:{ok:true,what:"One edit",why:"Task reason",how:"Task details",checks:"Task checks",steps:[]}}};
  const entries=api.projectChanges([row],trail,true);
  assert.equal(entries.filter(c=>c.thread===row.threadId).length,1);
  const build=entries.find(c=>c.revision===release.revision);
  assert.ok(build,"the build has separate release evidence");
  assert.equal(build.thread,null);
  assert.equal(build.app,"both");
  assert.match(build.checks,/Companion/);
  assert.equal(entries.find(c=>c.thread===row.threadId)?.checks,"Task checks");
  for (const app of ["estio","substo"] as const) {
    const history=await api.changes([row],{history:{app}});
    assert.equal(history.entries.filter(e=>e.what===build.what).length,1);
    assert.equal(history.entries.some(e=>e.thread===row.threadId),app==="estio");
  }
  const product=await api.changes([row],{history:{app:"estio",product:row.product}});
  assert.deepEqual(Array.from(product.entries,e=>e.thread),[row.threadId]);
  const unknown=api.projectChanges([row],{...trail,releases:[{...release,buildId:"other"},blue]});
  assert.ok(!unknown.some(e=>e.revision===release.revision),"no duplicate generic release");
});

test("The last page can include reviewed changes alongside the maximum task and release history",async()=>{
  const total=512+128+2+reviewedEdits.length;
  const index=Math.ceil(total/24)-1;
  assert.ok(chatRequest.safeParse({action:"changes",app:null,index,version:"a".repeat(64)}).success);
  assert.equal(new Set(reviewedEdits.map(e=>e.revision)).size,reviewedEdits.length);
  for(const entry of reviewedEdits) assert.match(entry.revision,/^[a-f0-9]{40}$/);
  const task=require("./chat-task");
  const revision=(i:number)=>i.toString(16).padStart(40,"0");
  const rows=Array.from({length:512},(_,i)=>({
    threadId:randomUUID(),app:"estio" as const,updated:new Date(blue.at),
    workflow:{stage:"implement",options:{models:task.defaults,mode:"review",push:false,execution:"adaptive"},
      route:"sol-high",index:0,steps:[],automatic:false,head:revision(1000+i),
      result:{ok:true,what:"One edit",why:"Task reason",how:"Task details",checks:"Task checks",steps:[]}},
  }));
  const releases:ReleaseTrail["releases"]=Array.from({length:128},(_,i)=>({...blue,revision:revision(128-i)}));
  releases[0]={...blue,revision:"65b51f7120fbed3795fe98c097e3e896cffbf19a",buildId:"vbw14fJa2_IvLC0omkt26"};
  const parents=new Map<string,string[]>();
  for(let i=1;i<=127;i++) parents.set(revision(i),i===1?[]:[revision(i-1)]);
  let base=revision(127);
  for(const entry of reviewedEdits) {
    parents.set(entry.revision,[base]);
    base=entry.revision;
  }
  parents.set(releases[0].revision,[base]);
  const {entries}=await taskFeed({releases,parents,partial:true}).changes(rows,{history:{app:null},inclusion:true,reviewed:true});
  assert.equal(entries.length,total);
  const version="a".repeat(64);
  for(let i=0;i<=index;i++) {
    const snapshot=chatSnapshot.parse({online:false,models:[],threads:[],thread:null,changes:entries.slice(i*24,i*24+24),
      history:{app:null,index:i,version,more:i<index}});
    assert.equal(snapshot.history?.more,i<index);
  }
  assert.equal(chatRequest.safeParse({action:"changes",app:null,index:index+1,version}).success,false);
});

test("Work shows recovery and verification in the release that first contains each change",()=>{
  const revisions=["a44c2510bc7692b26ca05ba4365536c52a88d60b","89d7ee07d999e208f0c0f76875ec62a7ce3085d8"];
  const parents=new Map([[blue.revision,[]],[revisions[1],[blue.revision]],[revisions[0],[revisions[1]]],[green.revision,[revisions[0]]]]);
  const entries=taskFeed().projectChanges([],{releases:[green,blue],parents,partial:false},true);
  const edits=entries.filter(e=>"reviewedEdit" in e && e.reviewedEdit);
  assert.deepEqual(Array.from(edits,e=>e.revision),revisions);
  for(const edit of edits) {
    assert.equal(edit.app,"estio");
    assert.equal(edit.thread,null);
    assert.ok("publishedIn" in edit && edit.publishedIn===green.revision);
    assert.ok(edit.checks.includes("Offline"));
  }
});

test("Work describes reviewed source edits only when the committed trail establishes their arrival", () => {
  const api=taskFeed();
  const coverage="d587d8fc516225c64a51ec16193bef2fac57d6c0";
  const coverageTrail={releases:[green,blue],parents:new Map([[blue.revision,[]],[coverage,[blue.revision]],[green.revision,[coverage]]]),partial:false};
  const note=api.projectChanges([],coverageTrail).find(row=>row.revision===coverage);
  assert.equal(note?.what,"Explain how far back Work checked for changes");
  assert.ok(note && "publishedIn" in note);
  assert.equal(note.publishedIn,green.revision);
  const withCheck=api.projectChanges([],{...coverageTrail,recall:"corrected-choice-v1"});
  assert.deepEqual(Array.from(withCheck.filter(row=>row.checks.includes("Isolated recall test")),row=>row.revision),[green.revision]);
  assert.equal(withCheck.find(row=>row.revision===coverage)?.checks,note.checks);
  assert.equal(api.projectChanges([],{...coverageTrail,releases:[green]}).some(row=>row.revision===coverage),false);
  const edit="541b77910f1cb2c9e885fa9332d065fc2d192cec";
  const parents=new Map([[blue.revision,[]],[edit,[blue.revision]],[green.revision,[edit]]]);
  const trail={releases:[green,blue],parents,partial:true};
  const title="Request a replacement plan in the original chat";
  const initial=chatSnapshot.parse({online:false,models:[],threads:[],thread:null,
    changes:api.projectChanges([],trail)}).changes!;
  const added=initial.find(row=>row.what===title);
  assert.ok(added);
  assert.equal(added.publishedIn,green.revision);
  assert.equal(added.serving,true);
  assert.equal(added.app,"estio");
  assert.equal(added.thread,null);
  assert.equal(added.revision,edit);
  assert.equal(added.at,new Date(green.at).toISOString());
  assert.match(added.checks,/Offline/);
  assert.ok(!initial.some(row=>row.revision===green.revision));

  const rebuilt={...green,slot:"blue" as const,buildId:"second-build",at:"2026-12-23T12:00:00+00:00"};
  const repeat=api.projectChanges([],{...trail,releases:[rebuilt,green,blue]});
  assert.match(repeat[0].what,/Published again/);
  assert.equal(repeat.filter(row=>row.what===title).length,1);
  const rolled={...blue,at:rebuilt.at};
  const after=api.projectChanges([],{...trail,releases:[rolled,green,blue],
    parents:new Map([[blue.revision,[]]]),historical:parents});
  const former=after.find(row=>row.what===title);
  assert.ok(former && "serving" in former && former.serving===false);
  assert.equal(former.at,added.at);
  const task = require("./chat-task");
  const threadId=randomUUID();
  const linked=api.projectChanges([{app:"estio",threadId,updated:new Date(blue.at),workflow:{
    stage:"implement", options:{models:task.defaults,mode:"review",push:false,execution:"adaptive"},
    route:"sol-high",index:0,steps:[],automatic:false,head:edit,
    result:{ok:true,what:"Original task report",why:"Test",how:"Test",checks:"Task checks",steps:[]},
  }}],trail);
  assert.deepEqual(Array.from(linked.filter(row=>row.revision===edit),row=>[row.thread,row.what]),
    [[threadId,"Original task report"]]);
  for (const uncertain of [
    {...trail,parents:new Map<string,string[]>()},
    {...trail,releases:[green]},
    {...trail,parents:new Map([[edit,[]],[green.revision,[edit]]])},
    {...trail,parents:new Map([[blue.revision,[]],[green.revision,[blue.revision]]])},
    {...trail,releases:[{...green,at:"2026-12-18T12:00:00+00:00"},blue]},
    {...trail,releases:[green,{...blue,at:"2026-12-19T13:30:00.123457+00:00"}]},
  ]) assert.ok(!api.projectChanges([],uncertain).some(row=>row.what===title));
});

test("Work describes each relay prerequisite only after its own verified release", () => {
  const api=taskFeed();
  const model="e54f18b4d31d9d716a35bf622213a56db503bb8d";
  const recovery="1a401489e3c9017d39761d6d8751f1307a7ec6b0";
  const parents=new Map([[blue.revision,[]],[model,[blue.revision]],[green.revision,[model]]]);
  const initial={...green,at:"2026-12-23T12:00:00+00:00"};
  const first=api.projectChanges([],{releases:[initial,blue],parents,partial:false},true);
  assert.equal(first[0].revision,model);
  assert.ok(!first.some(c=>c.revision===recovery));
  const next={...blue,revision:"e".repeat(40),at:"2026-12-23T13:00:00+00:00"};
  parents.set(recovery,[green.revision]);
  parents.set(next.revision,[recovery]);
  const both=api.projectChanges([],{releases:[next,initial,blue],parents,partial:false},true);
  assert.deepEqual(Array.from(both.slice(0,2),c=>c.revision),[recovery,model]);
  for (const edit of both.slice(0,2)) {
    assert.equal(edit.app,"estio");
    assert.equal(edit.thread,null);
    assert.match(edit.checks,/requires a matching Mac relay/);
  }
});

test("Work dates a reviewed edit by its latest proven exclusion or restoration", () => {
  const api=taskFeed();
  const edit="541b77910f1cb2c9e885fa9332d065fc2d192cec";
  const graph=new Map([[blue.revision,[]],[edit,[blue.revision]],[green.revision,[edit]]]);
  const rollback={...blue,at:"2026-12-20T13:00:00+00:00"};
  const restored={...green,at:"2026-12-21T13:00:00+00:00"};
  const former={releases:[rollback,green,blue],parents:new Map([[blue.revision,[]]]),historical:graph,partial:false};
  const read=(trail:ReleaseTrail) => chatSnapshot.parse({online:false,models:[],threads:[],thread:null,
    changes:api.projectChanges([],trail,true)}).changes!;
  const excluded=read(former).find(c=>c.revision===edit)!;
  assert.deepEqual(excluded.inclusion,{kind:"excluded",previous:green.revision,revision:blue.revision,at:new Date(rollback.at).toISOString()});
  assert.equal(excluded.at,new Date(green.at).toISOString());
  assert.equal(excluded.thread,null);
  const valid=(change:unknown)=>chatSnapshot.safeParse({online:false,models:[],threads:[],thread:null,changes:[change]}).success;
  for(const patch of [{reviewedEdit:undefined},{thread:randomUUID()},{serving:true},{app:"platform"},
    {state:"requested"},{product:{id:"other",revision:1}},{publishedIn:undefined},
    {verification:{outcome:"passed",checks:"Not from an Ask AI task"}}])
    assert.equal(valid({...excluded,...patch}),false);
  const back=read({releases:[restored,...former.releases],parents:graph,partial:false});
  const row=back.find(c=>c.revision===edit)!;
  assert.deepEqual(row.inclusion,{kind:"restored",previous:blue.revision,revision:green.revision,at:new Date(restored.at).toISOString()});
  assert.equal(row.checks,excluded.checks);
  assert.equal(row.at,excluded.at);
  assert.equal(row.serving,true);
  assert.equal(back.filter(c=>c.revision===edit).length,1);
  // A later release on the same line cannot take credit for the restoration.
  const later={...restored,revision:"c".repeat(40),at:"2026-12-22T13:00:00+00:00"};
  const retained=read({releases:[later,restored,...former.releases],
    parents:new Map([...graph,[later.revision,[restored.revision]]]),partial:false});
  assert.equal(retained[0].revision,later.revision);
  assert.deepEqual(retained[1],row);
  const gap={...rollback,revision:"e".repeat(40)};
  for(const releases of [[restored,gap,...former.releases],[restored,green,blue],
    [restored,{...rollback,at:"2026-12-22T13:00:00+00:00"},green,blue]]) {
    const unchanged=read({releases,parents:graph,partial:true}).find(c=>c.revision===edit);
    assert.ok(unchanged && !unchanged.inclusion);
  }
});

test("task publication survives two newer releases and distinguishes merged tasks from the serving release", async () => {
  const api=taskFeed();
  const task = require("./chat-task");
  const branch = "d".repeat(40);
  const other = {...green,revision:"c".repeat(40),at:"2026-12-20T14:00:00+00:00"};
  const threadId=randomUUID();
  const rows = ["ship","push","implement"].map((stage,index)=>({
    app:"estio" as const,threadId, updated:new Date(Date.UTC(2026,11,20,13-index)), workflow:{
      stage, options:{models:task.defaults, mode:"review",push:false,execution:"adaptive"},
      route:"sol-high",index:0,steps:[],automatic:false,head:branch,
      result:{ok:true,what:"Test",why:"Test",how:"Test",checks:"Test",steps:[]}
    }
  }));
  const parents = new Map([[other.revision,[green.revision]],[green.revision,[blue.revision]],[blue.revision,[branch]],[branch,[]]]);
  const entries = api.projectChanges(rows,{releases:[other,green,blue],parents,partial:false});
  const entry = entries.find(c=>c.revision===branch)!;
  assert.equal(entry.state,"published");
  assert.equal(entry.at,new Date(blue.at).toISOString());
  assert.ok("serving" in entry && entry.serving && entry.publishedIn===blue.revision);
  assert.ok(entries.some(c=>c.revision===other.revision && c.thread===null));
  // Only a matching verifier can describe this exact edit. A claim of
  // success with no required reviewer evidence stays unconfirmed.
  const edit = {...rows[2].workflow,base:"e".repeat(40)};
  const verify = {...edit,stage:"verify",options:{...edit.options,independent:true}};
  const outcome = (verifier:unknown) => {
    const row = {...rows[2],workflow:edit,verifier};
    const item = api.projectChanges([row],{releases:[other,green,blue],parents,partial:false})
      .find(c=>c.thread===threadId);
    return item && "verification" in item ? item.verification?.outcome : undefined;
  };
  assert.equal(outcome(verify),"unconfirmed");
  assert.equal(outcome({...verify,delegation:"confirmed"}),"passed");
  assert.equal(outcome({...verify,result:{...verify.result,ok:false}}),"failed");
  assert.equal(outcome({...verify,head:edit.base}),undefined);
  assert.equal(outcome({...verify,base:branch}),undefined);
  assert.equal(outcome(edit),undefined);
  assert.equal(outcome({stage:"verify"}),undefined);
  const original = {...verify,options:edit.options,steps:[{title:"Check",difficulty:"easy"}],
    modelPlan:{steps:[{route:"sol-low",delegate:false,reason:"One step"}],
      verify:{route:"sol-high",reason:"Check the change"}}};
  const failure = {...original,result:{...original.result,ok:false}};
  assert.equal(outcome([[1,failure],[2,original]]),"passed");
  assert.equal(outcome([[1,failure],[3,original]]),"failed");
  assert.equal(outcome([[2,original]]),undefined);
  assert.equal(outcome([[1,failure],[2,{...original,automatic:true}]]),"failed");
  assert.equal(outcome([[1,failure],[2,{...original,route:"sol-low"}]]),"failed");
  assert.equal(outcome([[1,failure],[2,{...original,head:edit.base}]]),"failed");
  assert.equal(outcome([[1,failure],[2,{...original,stage:"plan"}],[3,original]]),"failed");
  assert.equal(outcome([[1,original],[2,failure]]),"passed");
  const firstReview = task.workflow.parse({...original,candidates:["sol-high","astra-low"]});
  const command = task.secondReviewRequest(firstReview,"astra-low");
  const additionalReview = task.advance(command,firstReview);
  const request = task.taskText(additionalReview,command);
  const initial = [1,firstReview,"answered","Verify"];
  const followup = {...additionalReview,result:original.result};
  assert.equal(outcome([initial,[2,additionalReview,"blocked",request]]),undefined);
  assert.equal(outcome([initial,[2,followup,"answered",request]]),"unconfirmed");
  assert.equal(outcome([initial,[2,{...followup,delegation:"confirmed"},"answered",request]]),"passed");
  assert.equal(outcome([initial,[2,{...followup,result:failure.result,delegation:"confirmed"},"answered",request]]),"failed");
  const previous = api.projectChanges(rows,{releases:[other,green,blue],parents:new Map([[other.revision,[]]]),
    historical:new Map([[blue.revision,[branch]],[branch,[]]]),partial:false}).find(c=>c.revision===branch)!;
  assert.equal(previous.state,"published");
  assert.ok("serving" in previous && previous.serving === false && previous.publishedIn === blue.revision);
  const exact = api.projectChanges(rows,{releases:[other,green,{...blue,revision:branch}],parents:new Map(),partial:true});
  assert.equal(exact.find(c=>c.revision===branch)?.state,"published");
  const missing = api.projectChanges(rows,{releases:[other,green,blue],parents:new Map(),partial:true});
  assert.equal(missing.find(c=>c.revision===branch)?.state,"requested");
  assert.equal(missing.find(c=>c.revision===branch)?.at,rows[0].updated.toISOString());
  const pushed=api.projectChanges(rows.slice(1),{releases:[other],parents:new Map(),partial:true});
  assert.equal(pushed.find(c=>c.revision===branch)?.at,rows[1].updated.toISOString());
  // Database timestamps can tie. The final successful action sets the label.
  const tie=api.projectChanges([...rows].reverse().map(r=>({...r,updated:rows[0].updated})),
    {releases:[other],parents:new Map(),partial:true});
  assert.equal(tie.find(c=>c.revision===branch)?.state,"requested");
  const separate={...rows[2],threadId:randomUUID()};
  const sharedHead=api.projectChanges([...rows,separate],{releases:[other,green,blue],parents:new Map(),partial:true});
  assert.equal(sharedHead.find(c=>c.thread===separate.threadId)?.state,"committed");
  assert.equal(sharedHead.find(c=>c.thread===threadId)?.state,"requested");
  const recorded={...other,revision:"0eb3d98894f1eb9b2f003e03669774fb1b4b2779",buildId:"5t44mfCZeNpgAW_yyyG24"};
  const reused={...recorded,at:"2026-12-22T14:00:00+00:00"};
  const timeline=api.projectChanges([], {releases:[reused,other,recorded],parents:new Map(),partial:true});
  const repeats=timeline.filter(c=>c.revision===recorded.revision);
  assert.equal(repeats.length,2);
  assert.match(repeats[0].what,/Published again/);
  assert.match(repeats[1].what,/Linked Substo admins/);
  assert.equal(repeats[1].app,"both");
  assert.doesNotMatch(JSON.stringify(repeats),/5t44mf|fingerprint|token/);
  const mismatch=api.projectChanges([], {releases:[{...recorded,buildId:"different"}],parents:new Map(),partial:true});
  assert.equal(mismatch.find(c=>c.revision===recorded.revision)?.app,"platform");
  const taskRelease = { ...green, revision: "4f6b123f7f0b357e4caafdd955b6c5c7b59cbd12",
    buildId: "KPmqnkc9wuoTpVNw4FiMB", at: "2026-12-22T13:03:30+00:00" };
  const actual = api.projectChanges([], { releases:[taskRelease,recorded], parents:new Map(), partial:true });
  assert.equal(actual[0].app,"estio");
  assert.match(actual[0].what,/task preferences/);
  assert.match(actual[0].checks,/No live AI task ran/);
  assert.doesNotMatch(JSON.stringify(actual),/KPmqnkc9|fingerprint|token/);
  const rebuild = api.projectChanges([], { releases:[{...taskRelease,buildId:"other"}], parents:new Map(), partial:true });
  assert.equal(rebuild[0].app,"platform");
  const historyRelease = { ...blue, revision: "a83487859f7c973b1f79e759bb852e5731466635",
    buildId: "po7Xg-LsIFDzqa2NkuVWR", at: "2026-12-22T14:03:29+00:00" };
  const restored = api.projectChanges([], { releases:[historyRelease,taskRelease,recorded], parents:new Map(), partial:true });
  assert.equal(restored[0].app,"estio");
  assert.match(restored[0].what,/Restored recent releases/);
  assert.match(restored[0].checks,/128 entries/);
  assert.doesNotMatch(JSON.stringify(restored),/po7Xg-Ls|fingerprint.*[a-f0-9]{64}|token/);
  const differentBuild = api.projectChanges([], { releases:[{...historyRelease,buildId:"other"}], parents:new Map(), partial:true });
  assert.equal(differentBuild[0].app,"platform");
  assert.ok(!entries.some(c=>c.revision===recorded.revision));
  // PostgreSQL and JavaScript may display two separate publications at
  // the same millisecond. Never lose one by joining rounded timestamps.
  const second={...blue,at:"2026-12-19T13:00:00.000100+00:00"};
  const rapid=api.projectChanges(rows,{releases:[second,green,blue],parents,partial:false});
  assert.ok(rapid.some(c=>c.revision===blue.revision && c.what.includes("Published again")));
  assert.equal(rapid.filter(c=>c.thread===threadId).length,1);
  // A later publication of the same revision comes before the original
  // task when both timestamps round to the same millisecond.
  assert.ok(rapid.findIndex(c=>c.revision===blue.revision && !c.thread) <
    rapid.findIndex(c=>c.thread===threadId));
  const header={...blue,revision:"bc63bad74703f20a3f5ce3671417cd51273121cc"};
  const headersAt=(at:string)=>api.projectChanges([],{releases:[{...header,at}],parents:new Map(),partial:true})
    .filter(c=>c.revision===header.revision);
  // This acceptance check predates the rebuild by one microsecond.
  assert.equal(headersAt("2026-12-20T15:17:00.000001+00:00").length,2);
  assert.equal(headersAt("2026-12-20T15:17:00.000000+00:00").length,1);
  const history=Array.from({length:48},(_,index)=>({...other,revision:index.toString(16).padStart(40,"0")}));
  const full=api.projectChanges(rows,{releases:history,parents:new Map(),partial:true});
  assert.equal(full.length,24);
  assert.equal(full.at(-1)?.revision,branch);
  assert.equal(full.at(-1)?.state,"requested");

  // One owner row keeps the initial publication and shows the latest
  // confirmed change of inclusion, even when a later release retains it.
  const first = new Map<string,string[]>([[branch,[]],[blue.revision,[branch]]]);
  const without = new Map<string,string[]>([[green.revision,[]]]);
  const removed = {releases:[green,blue],parents:without,historical:first,partial:false};
  const rowFor = (trail:ReleaseTrail) => api.projectChanges(rows,trail,true).find(c=>c.thread===threadId)!;
  const gone = rowFor(removed);
  assert.ok("inclusion" in gone && gone.inclusion);
  assert.equal(gone.inclusion.kind,"excluded");
  assert.equal(gone.inclusion.revision,green.revision);
  assert.equal(gone.inclusion.previous,blue.revision);
  assert.equal(gone.inclusion.at,new Date(green.at).toISOString());
  assert.equal(gone.at,new Date(blue.at).toISOString());
  const reversed=rowFor({...removed,releases:[green,{...blue,at:"2026-12-19T13:30:00.123457+00:00"}]});
  assert.ok(!("inclusion" in reversed));
  assert.ok(!("inclusion" in api.projectChanges(rows,removed).find(c=>c.thread===threadId)!));
  const later = {...green,revision:"e".repeat(40),at:"2026-12-20T15:00:00+00:00"};
  const returned = {releases:[later,other,green,blue],
    parents:new Map([...first,[other.revision,[blue.revision]],[later.revision,[other.revision]]] as [string,string[]][]),
    historical:without,partial:false};
  const back = rowFor(returned);
  assert.ok("inclusion" in back && back.inclusion);
  assert.equal(back.inclusion.kind,"restored");
  assert.equal(back.inclusion.revision,other.revision);
  assert.equal(back.inclusion.previous,green.revision);
  assert.ok("serving" in back && back.serving && back.publishedIn===blue.revision);
  for (const gap of [{...returned,historical:new Map()}, {...removed,parents:new Map()},
    {...returned,releases:[later,other,blue]}, {...returned,releases:[later,other,green]}]) {
    const item = rowFor(gap);
    assert.ok(!("inclusion" in item) || !item.inclusion);
  }
});
