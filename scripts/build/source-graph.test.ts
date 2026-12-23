import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { architecture, scopeArchitecture } from "../../lib/build/architecture-api";
import { sourceLinks } from "../../lib/build/architecture-links";

const { graph } = require("./source-graph.cjs");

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
