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
  writeFileSync(join(task,"prisma/schema.prisma"),"model Item {}");
  writeFileSync(join(task,"lib/build/pilot/features.json"),JSON.stringify([{
    id:"example",name:"Example",area:"Studio",app:"both",source:"lib/example.ts",
  }]));
  writeFileSync(join(task,"lib/example.ts"),"db.item.findMany()");
  const locked = JSON.stringify({packages:{"node_modules/typescript":{version:require("typescript").version,integrity:"fixture"}}});
  for (const dir of [release,task]) writeFileSync(join(dir,"package-lock.json"),locked);
  symlinkSync(resolve("node_modules"),join(release,"node_modules"));
  const run = (query="--json") => spawnSync(process.execPath,[script,query],{cwd:task,env,encoding:"utf8"});
  const result=run();
  assert.equal(result.status,0,result.stderr);
  const snapshot = architecture.parse({...JSON.parse(result.stdout),app:null});
  assert.deepEqual(snapshot.nodes.map(n=>n.file),["lib/example.ts","Prisma/Item"]);
  const query = run("pilot-20261220-example");
  assert.equal(query.status,0,query.stderr);
  const lookup = JSON.parse(query.stdout);
  assert.equal(lookup.digest,snapshot.digest);
  assert.deepEqual(lookup.reachable,["Prisma/Item"]);
  assert.deepEqual(lookup.focus[0].edges,[["Prisma/Item","model",1]]);
  writeFileSync(join(task,"package-lock.json"),locked.replace("fixture","changed"));
  const mismatch=run();
  assert.notEqual(mismatch.status,0);
  assert.match(mismatch.stderr,/locked TypeScript/);
  writeFileSync(join(task,"package-lock.json"),locked);
  git("-C",release,"branch","-m","unrelated");
  assert.notEqual(run().status,0);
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
  const shared = scopeArchitecture(original,"substo");
  assert.deepEqual(shared.entries.map(e=>e.app),["substo"]);
  assert.ok(shared.nodes.every(n=>n.layer!=="Data"));
  assert.equal(architecture.safeParse({...shared,app:"estio"}).success,false);
  assert.equal(architecture.safeParse({...shared,nodes:shared.nodes.slice(0,1)}).success,false);
  put("lib/gate.ts","export {}");
  assert.notEqual(graph(root).digest,original.digest);
});

test("Every catalog entry resolves and the Studio import chain reaches the records table", () => {
  const snapshot = architecture.parse({...graph(process.cwd()),app:null});
  assert.ok(snapshot.entries.length >= 40);
  assert.ok(snapshot.entries.every(e=>e.files.length));
  const links = sourceLinks(snapshot);
  assert.ok(links.consumers.get("app/api/build/chat-relay/route.ts")?.some(([file,kind]) =>
    file === "scripts/build/owner-chat.ts" && kind === "fetch"));
  const form = snapshot.entries.find(e=>e.id==="pilot-20261220-studio-source-import")!.files[0];
  assert.deepEqual(links.trail(form).map(step=>step.source.file),[
    "app/(main)/studio/_components/library-import-form.tsx","app/api/studio/library/import/route.ts",
    "lib/studio/library-import.ts","studio/studio_records",
  ]);
  assert.ok(links.related("studio/studio_records").some(e=>e.name==="Import video"));
  assert.ok(!scopeArchitecture(snapshot,"substo").entries.some(e=>e.app==="estio"));
});
