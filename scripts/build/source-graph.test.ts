import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { architecture, scopeArchitecture } from "../../lib/build/architecture-api";
import { sourceLinks } from "../../lib/build/architecture-links";

const { graph } = require("./source-graph.cjs");

test("A fresh task checkout uses its own files and the registered release compiler only when locks agree", t => {
  const root = mkdtempSync("/tmp/graph-agent-");
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const release = join(root,"release"), task = join(root,"task");
  const env = {NODE_ENV:"test" as const,PATH:process.env.PATH,HOME:root,GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:"/dev/null"};
  const git = (...args:string[]) => execFileSync("git",args,{cwd:root,env,stdio:"pipe"});
  git("init","-b","release/studio-go-live",release);
  git("-C",release,"-c","user.name=Fixture","-c","user.email=test@example.invalid","commit","--allow-empty","-m","fixture");
  git("-C",release,"worktree","add","--detach",task,"HEAD");
  mkdirSync(join(task,"scripts/build"),{recursive:true});
  mkdirSync(join(task,"prisma"));
  mkdirSync(join(task,"lib/build/pilot"),{recursive:true});
  const script=join(task,"scripts/build/source-graph.cjs");
  copyFileSync("scripts/build/source-graph.cjs",script);
  copyFileSync("lib/build/architecture-paths.cjs",join(task,"lib/build/architecture-paths.cjs"));
  writeFileSync(join(task,"prisma/schema.prisma"),"model Item {}");
  writeFileSync(join(task,"lib/build/pilot/features.json"),JSON.stringify([{
    id:"example",name:"Example",area:"Studio",app:"both",source:"lib/example.ts",
  }]));
  writeFileSync(join(task,"lib/example.ts"),"db.item.findMany()");
  const locked = JSON.stringify({packages:{"node_modules/typescript":{version:require("typescript").version,integrity:"fixture"}}});
  for (const dir of [release,task]) writeFileSync(join(dir,"package-lock.json"),locked);
  symlinkSync(resolve("node_modules"),join(release,"node_modules"));
  const run = (query="--json",...args:string[]) => spawnSync(process.execPath,[script,query,...args],{cwd:task,env,encoding:"utf8"});
  const result=run();
  assert.equal(result.status,0,result.stderr);
  const snapshot = architecture.parse({...JSON.parse(result.stdout),app:null});
  assert.deepEqual(snapshot.nodes.map(n=>n.file),["lib/example.ts","Prisma/Item"]);
  const query = run("pilot-20261220-example");
  assert.equal(query.status,0,query.stderr);
  const lookup = JSON.parse(query.stdout);
  assert.equal(lookup.digest,snapshot.digest);
  assert.deepEqual(lookup.reachable,["Prisma/Item"]);
  const direct = run("example","--to","Prisma/Item");
  assert.equal(direct.status,0,direct.stderr);
  const trace = JSON.parse(direct.stdout);
  assert.equal(trace.digest,snapshot.digest);
  assert.deepEqual(trace.steps, sourceLinks(snapshot).downstream(snapshot.entries[0].files).pathTo("Prisma/Item"));
  assert.deepEqual(trace.steps,[{file:"lib/example.ts",link:"model",line:1},{file:"Prisma/Item"}]);
  assert.deepEqual(JSON.parse(run("Prisma/Item","--to","lib/example.ts").stdout).steps,[]);
  assert.equal(run("example","--to","Prisma/Unknown").status,1);
  assert.equal(run("example","--to").status,1);
  const item = JSON.parse(run("Prisma/Item").stdout);
  assert.deepEqual(item.relatedFeatures, ["pilot-20261220-example"]);
  assert.deepEqual(item.relatedPaths, [{
    feature: "pilot-20261220-example",
    steps: [{ file: "lib/example.ts", link: "model", line: 1 }, { file: "Prisma/Item" }],
  }]);
  assert.deepEqual(lookup.focus[0].edges,[["Prisma/Item","model",1]]);
  writeFileSync(join(task,"package-lock.json"),locked.replace("fixture","changed"));
  const mismatch=run();
  assert.notEqual(mismatch.status,0);
  assert.match(mismatch.stderr,/locked TypeScript/);
  writeFileSync(join(task,"package-lock.json"),locked);
  git("-C",release,"branch","-m","unrelated");
  assert.notEqual(run().status,0);
});

const trialEntries = [
  "app/(main)/dearbuild/local-owner-trial.ts",
  "app/(main)/dearbuild/local-decision-trial.ts",
  "scripts/build/projects/codex.acceptance.ts",
];

test("Offline trial entry points cannot add callers, database links or changes to the app map", t => {
  const root = mkdtempSync("/tmp/source-map-trials-");
  t.after(() => rmSync(root,{recursive:true,force:true}));
  function put(file:string, body:string) {
    mkdirSync(dirname(join(root,file)),{recursive:true});
    writeFileSync(join(root,file),body);
  }
  put("prisma/schema.prisma","model Thing {\n id String @id\n}");
  put("lib/build/pilot/features.json","[]");
  put("lib/feature.ts","export const title = 'Feature'");
  put("app/(main)/studio/local-owner-trial.ts","import '@/lib/feature'");
  put("scripts/build/projects/desktop.ts","import '@/lib/feature'");
  put("lib/terms.acceptance.form.tsx","export const title = 'Accept terms'");
  const original = graph(root);
  for (const file of trialEntries) put(file,"import test from 'node:test'; import '@/lib/feature'; test('example',()=>db.thing.findMany());");
  const current = graph(root);
  assert.equal(current.nodes.length,5);
  assert.deepEqual(current.nodes.find((n:{file:string}) => n.file==="Prisma/Thing"),
    {file:"Prisma/Thing",layer:"Data",partial:true,edges:[]});
  assert.deepEqual(current,original);
  const links = sourceLinks(architecture.parse({...current,app:null}));
  assert.deepEqual(links.consumers.get("lib/feature.ts")?.map(([file])=>file).sort(),[
    "app/(main)/studio/local-owner-trial.ts","scripts/build/projects/desktop.ts",
  ]);
  put("lib/feature.ts","import '../app/(main)/dearbuild/local-decision-trial'");
  const updated = sourceLinks(architecture.parse({...graph(root),app:null}));
  assert.equal(updated.sources.get("lib/feature.ts")?.partial,true);
  assert.deepEqual(updated.sources.get("lib/feature.ts")?.edges,[]);
});

test("Casts keep direct Prisma references and unknown consumers stay outside edition paths", t => {
  const root = mkdtempSync("/tmp/source-map-models-");
  t.after(() => rmSync(root,{recursive:true,force:true}));
  mkdirSync(join(root,"prisma"));
  mkdirSync(join(root,"lib/build/pilot"),{recursive:true});
  writeFileSync(join(root,"prisma/schema.prisma"),"model Note {}\nmodel Other {}\nmodel Unlinked {}");
  writeFileSync(join(root,"lib/build/pilot/features.json"),JSON.stringify([
    {id:"notes",name:"Notes",app:"estio",area:"CRM",source:"lib/read.ts"},
  ]));
  writeFileSync(join(root,"lib/read.ts"),[
    "const irrelevant = (other as any).unlinked;",
    "(db as any).note.findMany();",
    "((tx!) as Prisma.TransactionClient).other.findFirst();",
    "client.db.unlinked.findMany();",
  ].join("\n"));
  const data = architecture.parse({...graph(root),app:null});
  const links = sourceLinks(data);
  assert.deepEqual(links.sources.get("lib/read.ts")?.edges,
    [["Prisma/Note","model",2],["Prisma/Other","model",3]]);
  assert.equal(links.sources.get("Prisma/Note")?.partial,false);
  assert.equal(links.sources.get("Prisma/Unlinked")?.partial,true);
  assert.deepEqual(links.related("Prisma/Unlinked"),[]);
  assert.deepEqual(scopeArchitecture(data,"estio").nodes.map(n=>n.file),["lib/read.ts","Prisma/Note","Prisma/Other"]);
  assert.deepEqual(scopeArchitecture(data,"substo").nodes,[]);
});

test("Local map keeps type, lazy, HTTP, Prisma and SQL evidence separate without exporting code", t => {
  const root = mkdtempSync("/tmp/source-map-");
  t.after(() => rmSync(root,{recursive:true,force:true}));
  function put(file:string, body:string) {
    mkdirSync(dirname(join(root,file)),{recursive:true});
    writeFileSync(join(root,file),body);
  }
  put("prisma/schema.prisma","model Thing {\n id String @id\n}");
  put("lib/build/pilot/features.json",JSON.stringify(["estio","substo"].map(app=>({
    app,area:"Studio",name:app,id:app,source:"app/"+app+"/page.tsx",
  }))));
  put("app/substo/page.tsx","import type { Foo } from '@/lib/gate'");
  put("app/estio/page.tsx",[
    "import { go } from '@/lib/gate'",
    "fetch('/api/add?private=secret')",
    "fetch('/api/missing')",
    "import('./thing')",
    "// import './ghost'",
    "const irrelevant = 'SECRET'",
    "import(variable)",
  ].join("\n"));
  put("lib/gate.ts","export { foo } from '../app/estio/thing'");
  put("app/estio/thing.ts","import '@/lib/gate';");
  put("app/estio/ghost.ts","export {}");
  put("app/estio/private.test.ts","throw Error()");
  symlinkSync(resolve(root,"app/estio/private.test.ts"),join(root,"app/estio/leak.ts"));
  put("app/api/add/route.ts","db.thing.create({});\nPrisma.sql`SELECT * FROM studio.rows`;");
  const original = architecture.parse({...graph(root),app:null});
  assert.equal(graph(root).digest,original.digest);
  assert.doesNotMatch(JSON.stringify(original), /SECRET|leak|secret|private|missing/);
  const links = sourceLinks(original);
  const page = links.sources.get("app/estio/page.tsx")!;
  assert.equal(page.partial,true);
  assert.deepEqual(page.edges,[["lib/gate.ts","import",1],["app/api/add/route.ts","fetch",2],["app/estio/thing.ts","lazy",4]]);
  assert.deepEqual(links.sources.get("app/api/add/route.ts")!.edges,[["Prisma/Thing","model",1],["studio/rows","sql",2]]);
  assert.deepEqual(links.related("app/estio/thing.ts").map(e=>e.name),["estio"]);
  assert.deepEqual(links.related("studio/rows").map(e=>e.name),["estio"]);
  assert.equal(links.sources.get("app/substo/page.tsx")!.edges[0][1],"type");
  // The shorter lazy route beats the cyclic import path. A type-only import cannot reach it.
  assert.deepEqual(links.linkedFeatures("app/estio/thing.ts").map(p=>p.steps), [[
    {file:"app/estio/page.tsx",link:"lazy",line:4}, {file:"app/estio/thing.ts"},
  ]]);
  assert.deepEqual(links.linkedFeatures("app/estio/page.tsx")[0].steps, [{file:"app/estio/page.tsx"}]);
  assert.deepEqual(links.linkedFeatures("app/estio/ghost.ts"), []);
  assert.deepEqual(links.linkedFeatures("studio/rows").map(p=>p.steps), [[
    {file:"app/estio/page.tsx",link:"fetch",line:2}, {file:"app/api/add/route.ts",link:"sql",line:2},
    {file:"studio/rows"},
  ]]);
  const trace = links.downstream([page.file]);
  assert.deepEqual(trace.destinations.map(n=>n.file),["app/api/add/route.ts","Prisma/Thing","studio/rows"]);
  assert.equal(trace.partial,true);
  assert.deepEqual(trace.pathTo("studio/rows"),links.linkedFeatures("studio/rows")[0].steps);
  assert.deepEqual(trace.pathTo("app/estio/ghost.ts"),[]);
  assert.deepEqual(trace.pathTo("app/estio/thing.ts"),[{file:page.file,link:"lazy",line:4},{file:"app/estio/thing.ts"}]);
  const secondary = links.downstream(["app/estio/ghost.ts",page.file]);
  assert.deepEqual(secondary.pathTo("studio/rows"),trace.pathTo("studio/rows"));
  assert.deepEqual(links.downstream(["app/substo/page.tsx"]).destinations,[]);
  const shared = scopeArchitecture(original,"substo");
  assert.deepEqual(shared.entries.map(e=>e.app),["substo"]);
  assert.ok(shared.nodes.every(n=>n.layer!=="Data"));
  assert.deepEqual(sourceLinks(shared).linkedFeatures("studio/rows"), []);
  const scoped = sourceLinks(shared).downstream(shared.entries[0].files);
  assert.deepEqual(scoped.destinations,[]);
  assert.deepEqual(scoped.pathTo("studio/rows"),[]);
  assert.equal(scoped.partial,false);
  assert.equal(sourceLinks(shared).downstream(["app/estio/page.tsx"]).partial,true);
  assert.equal(architecture.safeParse({...shared,app:"estio"}).success,false);
  assert.equal(architecture.safeParse({...shared,nodes:shared.nodes.slice(0,1)}).success,false);
  put("lib/gate.ts","export {}");
  assert.notEqual(graph(root).digest,original.digest);
});

test("Requests follow route groups and encoded parameters without publishing arguments or guessing ambiguous paths", t => {
  const root = mkdtempSync("/tmp/graph-requests-");
  t.after(() => rmSync(root,{recursive:true,force:true}));
  function put(file:string, body = "export {}") {
    mkdirSync(dirname(join(root,file)),{recursive:true});
    writeFileSync(join(root,file),body);
  }
  put("prisma/schema.prisma","");
  put("lib/build/pilot/features.json","[]");
  const service = "app/(main)/studio/(tenant)/uploads/api/route.ts";
  const message = "app/api/sessions/[id]/messages/route.ts";
  put(service);
  put(message);
  put("app/api/sessions/[id]/items/[item]/route.ts");
  put("app/api/sessions/status/route.ts");
  put("app/api/sessions/[id]/route.ts");
  put("app/api/(a)/double/route.ts");
  put("app/api/(b)/double/route.ts");
  put("app/api/optional/[[...parts]]/route.ts");
  put("app/example.ts",[
    "fetch('/studio/uploads/api?' + secret)",
    "fetch(`/api/sessions/${encodeURIComponent(privateId)}/messages?search=${secret}`)",
    "fetch('/api/sessions/status')",
    "fetch('https://substo.com/api/sessions/privateId/items/otherId')",
  ].join("\n"));
  put("app/switch.ts","fetch(on ? '/studio/uploads/api?choice=one' : '/studio/uploads/api?choice=two')");
  put("app/unknown.ts",[
    "fetch(`/api/sessions/${privateId}/messages`)",
    "fetch(`/api/sessions/${encodeURIComponent(privateId)}`)",
    "fetch('/api/double')",
    "fetch('/api/optional/branch')",
    "fetch('https://estio.co.other.example/studio/uploads/api')",
    "fetch('//substo.com/studio/uploads/api')",
    "fetch('/studio/uploads/api' + suffix)",
    "fetch('/api/sessions/../messages')",
  ].join("\n"));
  const scan=architecture.parse({...graph(root),app:null});
  const links=sourceLinks(scan);
  assert.deepEqual(links.sources.get("app/example.ts")!.edges,[
    [service,"fetch",1],[message,"fetch",2],["app/api/sessions/status/route.ts","fetch",3],
    ["app/api/sessions/[id]/items/[item]/route.ts","fetch",4],
  ]);
  assert.deepEqual(links.consumers.get(service),[["app/example.ts","fetch",1],["app/switch.ts","fetch",1]]);
  assert.deepEqual(links.sources.get("app/unknown.ts")!.edges,[]);
  assert.ok(links.sources.get("app/unknown.ts")!.partial);
  assert.doesNotMatch(JSON.stringify(scan),/privateId|otherId|secret|choice=|other\.example/);
});

test("A shared HTTP helper links only the caller that supplies a known route", t => {
  const root = mkdtempSync("/tmp/graph-helper-");
  t.after(() => rmSync(root,{recursive:true,force:true}));
  function put(file:string, body:string) {
    mkdirSync(dirname(join(root,file)),{recursive:true});
    writeFileSync(join(root,file),body);
  }
  put("prisma/schema.prisma","");
  put("lib/build/pilot/features.json","[]");
  const helper = "export async function call(tenant:string, path:string) { return fetch(`/api/v1/${path}`); }";
  put("lib/client.ts",helper);
  put("app/api/v1/items/route.ts","export {}");
  put("app/api/v1/jobs/route.ts","export {}");
  put("app/jobs.ts","import {call as send} from '@/lib/client';\nsend(tenant, 'jobs?token=redacted')");
  put("app/items.ts","import {call} from '../lib/client'; call(tenant,'items'); call(tenant,unknownPath)");
  put("app/other.ts","import {call} from '../lib/client'; function unrelated(call) {call(tenant,'jobs')}");
  put("app/local.ts","function call(){}; call(tenant,'jobs')");
  const scan=()=>architecture.parse({...graph(root),app:null});
  const initial=scan();
  const links=sourceLinks(initial);
  assert.deepEqual(links.consumers.get("app/api/v1/jobs/route.ts"),[["app/jobs.ts","fetch",2]]);
  assert.deepEqual(links.consumers.get("app/api/v1/items/route.ts"),[["app/items.ts","fetch",1]]);
  assert.ok(links.sources.get("app/items.ts")!.partial);
  assert.doesNotMatch(JSON.stringify(initial),/token|redacted/);
  put("lib/client.ts",helper.replace("return fetch","path='jobs'; return fetch"));
  assert.equal(scan().nodes.some(n=>n.edges.some(e=>e[1]==="fetch")),false);
  put("lib/client.ts",helper.replace("v1/","v2/"));
  assert.equal(scan().nodes.some(n=>n.edges.some(e=>e[1]==="fetch")),false);
});

test("Every catalog entry resolves and the Studio import chain reaches the records table", () => {
  const snapshot = architecture.parse({...graph(process.cwd()),app:null});
  assert.ok(snapshot.entries.length >= 40);
  assert.ok(!snapshot.nodes.some(n => trialEntries.includes(n.file)));
  assert.ok(snapshot.entries.every(e=>e.files.length));
  const links = sourceLinks(snapshot);
  for (const [caller,route] of [
    ["studio/_components/studio-upload-form.tsx","(main)/studio/(tenant)/uploads/api"],
    ["studio/_components/source-assistant.tsx","(main)/studio/(tenant)/assistant/api"],
    ["studio/_components/text-provider-choice.tsx","(main)/studio/(tenant)/ai-capabilities/api"],
    ["studio/_components/trends-monitor.tsx","api/studio/trends/monitors"],
    ["admin/conversations/_components/chat-window.tsx","api/admin/conversations/scheduled-messages/[id]"],
    ["dearbuild/architecture-view.tsx","api/build/owner-panels"],
  ]) {
    assert.ok(links.consumers.get("app/"+route+"/route.ts")?.some(([file,kind]) =>
      file==="app/(main)/"+caller && kind==="fetch"),caller);
  }
  assert.ok(links.consumers.get("app/api/build/chat-relay/route.ts")?.some(([file,kind]) =>
    file === "scripts/build/owner-chat.ts" && kind === "fetch"));
  const form = snapshot.entries.find(e=>e.id==="pilot-20261220-studio-source-import")!.files[0];
  const monitor = snapshot.entries.find(e=>e.id==="pilot-20261220-studio-watch-channel")!.files[0];
  assert.equal(links.trail(monitor)[1].source.file,"app/api/studio/trends/monitors/route.ts");
  assert.ok(links.related("app/api/studio/trends/monitors/route.ts").some(e=>e.name==="Watched channels"));
  assert.deepEqual(links.trail(form).map(step=>step.source.file),[
    "app/(main)/studio/_components/library-import-form.tsx","app/api/studio/library/import/route.ts",
    "lib/studio/library-import.ts","studio/studio_records",
  ]);
  const connections = links.linkedFeatures("studio/studio_records");
  const imported = connections.find(({entry}) => entry.name === "Import video");
  assert.ok(imported);
  assert.deepEqual(imported.steps.map(step=>step.file), [
    form, "app/api/studio/library/import/route.ts", "lib/studio/library-import.ts", "studio/studio_records",
  ]);
  for (const entry of snapshot.entries) {
    const downstream = links.downstream(entry.files);
    assert.equal(new Set(downstream.destinations).size,downstream.destinations.length);
    for (const target of downstream.destinations) {
      const steps = downstream.pathTo(target.file);
      assert.ok(entry.files.includes(steps[0].file),entry.name);
      assert.equal(steps.at(-1)?.file,target.file);
    }
  }
  for (const {entry, steps} of connections) {
    assert.deepEqual(links.downstream(entry.files).pathTo("studio/studio_records"),steps);
    assert.ok(entry.files.includes(steps[0].file));
    assert.equal(steps.at(-1)?.file,"studio/studio_records");
    assert.equal(new Set(steps.map(step => step.file)).size, steps.length);
    for (const [i, step] of steps.slice(0,-1).entries()) {
      assert.notEqual(step.link,"type");
      assert.ok(links.sources.get(step.file)?.edges.some(([to,kind,line]) =>
        to===steps[i+1].file && kind===step.link && line===step.line));
    }
  }
  assert.ok(!scopeArchitecture(snapshot,"substo").entries.some(e=>e.app==="estio"));
});
