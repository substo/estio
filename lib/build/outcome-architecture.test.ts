import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { knowledgeBrief, recallSources } from "./thread-recall";
import { architecture, scopeArchitecture } from "./architecture-api";
import { featurePage, resolveOutcomePaths } from "./outcome-architecture";

const { graph } = require("../../scripts/build/source-graph.cjs");

test("Project outcomes resolve actual uncatalogued pages and the selected feature against the same web scan", () => {
  const snapshot = architecture.parse({...graph(process.cwd()),app:null});
  const pages = ["/admin/platform/access","/admin/platform/access/settings","/admin/platform/notifications"];
  const feature="Email and notifications";
  assert.equal(featurePage(snapshot,"estio",feature,[],["Email & notifications"]),pages[2]);
  assert.equal(featurePage(snapshot,"estio",feature,[pages[2]],[]),pages[2]);
  assert.equal(featurePage(snapshot,"estio",feature,[],[]),undefined);
  assert.equal(featurePage(snapshot,"estio",feature,[pages[1]],["Email & notifications"]),undefined);
  assert.equal(featurePage(snapshot,"estio","Alerts",[pages[2]],["Email & notifications"]),undefined);
  const matches = resolveOutcomePaths(snapshot,null,pages,"estio");
  assert.deepEqual(matches.map(path=>path.page),pages);
  assert.deepEqual(resolveOutcomePaths(snapshot,null,[],"estio",
    ["Access requests","Access settings","Email and notifications","Imaginary screen"]),matches);
  assert.deepEqual(matches[0].steps.map(s=>s.file),["app/(main)/admin/platform/access/page.tsx","lib/access/mail.ts","public/access_request"]);
  assert.deepEqual(matches[1].steps.map(s=>s.file),["app/(main)/admin/platform/access/settings/page.tsx","app/(main)/admin/platform/access/actions.ts","public/access_policy"]);
  assert.deepEqual(matches[2].steps.map(s=>s.file),["app/(main)/admin/platform/notifications/page.tsx","lib/access/mail.ts","public/access_delivery"]);
  // Check the actual agent briefing, using synthetic evidence. Include an
  // invented link beside a real one. Only the scanned page can enter a prompt.
  const date="2026-01-01T10:00:00Z";
  const sources=recallSources.parse([{app:"estio",environment:randomUUID(),threadId:randomUUID(),updated:date,
    analyzed:date,partial:false,title:"Synthetic workflow",intent:{text:"Review alerts.",position:0},
    decisions:[],stages:[],outcomes:[{area:"Platform",featureId:null,feature:"Synthetic alerts",topic:"Alerts",
      edition:"estio",summary:"Owners can inspect alerts.",value:null,replaces:[],status:"implemented",
      position:1,pages:["/invented",pages[2]]}]}]);
  const brief=knowledgeBrief(sources,"estio","Alerts","",null,5200,(id,paths)=>resolveOutcomePaths(snapshot,id,paths,"estio"));
  assert.match(brief,/public\/access_delivery/);
  assert.doesNotMatch(brief,/invented/);
  assert.equal(knowledgeBrief(sources,"substo","Alerts","",null,5200,(id,paths)=>resolveOutcomePaths(snapshot,id,paths,"substo")),"");
  const catalog=resolveOutcomePaths(snapshot,"pilot-20261220-studio-source-import",[],"substo");
  assert.equal(catalog[0].page,null);
  assert.equal(catalog[0].steps.at(-1)?.file,"studio/studio_records");
  for (const {steps} of [...matches,...catalog]) {
    for (const [i,step] of steps.slice(0,-1).entries()) {
      assert.notEqual(step.link,"type");
      assert.ok(snapshot.nodes.find(n=>n.file===step.file)?.edges.some(([to,kind,line])=>
        to===steps[i+1].file && kind===step.link && line===step.line));
    }
  }
});

test("Only unique screens and literal declared tables produce links, with no edition or type-only fallback", t => {
  const root = mkdtempSync("/tmp/outcome-links-");
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  function put(file:string, body="") {
    const path=join(root,file);
    mkdirSync(dirname(path),{recursive:true});
    writeFileSync(path,body);
  }
  put("prisma/schema.prisma");
  put("prisma/migrations/20260101_fixture/migration.sql", "CREATE TABLE public.visible (id int);\nCREATE TABLE removed (id int);");
  put("prisma/migrations/20260102_change/migration.sql", "DROP TABLE removed;");
  put("lib/build/pilot/features.json",JSON.stringify([{id:"first",name:"One",area:"CRM",app:"estio",source:"app/one/page.tsx"}]));
  put("app/one/page.tsx","db.$queryRaw`SELECT * FROM visible`");
  put("app/(team)/page-name/page.tsx","import type {X} from '../../one/page'; import '@/no-such-file';");
  put("app/(a)/duplicate/page.tsx");
  put("app/(b)/duplicate/page.tsx");
  put("app/_hidden/page.tsx");
  put("app/@parallel/other/page.tsx");
  put("app/details/[id]/page.tsx");
  put("app/api/private/route.ts","db.$queryRaw`SELECT 'FROM visible' FROM removed JOIN unknown_table ON true`;db.$queryRaw`SELECT * FROM visible${suffix}`");
  const snapshot = architecture.parse({...graph(root),app:null});
  const id="pilot-20261220-first";
  assert.deepEqual(resolveOutcomePaths(snapshot,null,["/one","/one"],"estio")[0].steps,
    [{file:"app/one/page.tsx",link:"sql",line:1},{file:"public/visible"}]);
  assert.deepEqual(snapshot.nodes.find(n=>n.file==="app/api/private/route.ts")?.edges,[]);
  assert.deepEqual(resolveOutcomePaths(snapshot,id,["/one"],"substo"),[]);
  assert.deepEqual(resolveOutcomePaths(snapshot,null,["/one"],"substo"),[]);
  assert.deepEqual(resolveOutcomePaths(scopeArchitecture(snapshot,"estio"),id,[],"substo"),[]);
  assert.deepEqual(resolveOutcomePaths(snapshot,null,["/details/[id]"]),
    [{page:null,partial:false,steps:[{file:"app/details/[id]/page.tsx"}]}]);
  assert.deepEqual(resolveOutcomePaths(snapshot,"pilot-20261220-unknown",["/one"]),[]);
  assert.deepEqual(resolveOutcomePaths(snapshot,null,["/api/private","/duplicate","/details/123","/details/[unknown]",
    "/_hidden","/other","//example.org","https://fake.example/one","/one?token=x","/one/../one","/%6fne"]),[]);
  assert.deepEqual(resolveOutcomePaths(snapshot,null,["/page-name","/page-name"]),
    [{page:"/page-name",partial:true,steps:[{file:"app/(team)/page-name/page.tsx"}]}]);
});

test("page identity needs one matching screen, route and allowed edition",()=>{
  const file="app/receipt/page.tsx",heading="Receipt delivery";
  const node={file,heading,layer:"Screen",partial:false,edges:[]};
  const scan=architecture.parse({version:1,digest:"a".repeat(64),app:null,nodes:[node],
    entries:[{id:"pilot-20261220-receipt",app:"estio",name:heading,files:[file],area:"CRM"}]});
  assert.equal(featurePage(scan,"estio",heading,[],[heading]),"/receipt");
  assert.equal(featurePage(scan,"substo",heading,[],[heading]),undefined);
  assert.equal(featurePage(scan,undefined,heading,[],[heading]),undefined);
  assert.equal(featurePage(scan,"estio",heading,["/receipt","/invented"],[]),undefined);
  for(const other of ["app/second/page.tsx","app/(group)/receipt/page.tsx"]){
    const duplicate=architecture.parse({...scan,nodes:[node,{...node,file:other}]});
    assert.equal(featurePage(duplicate,"estio",heading,["/receipt"],[]),undefined);
  }
  const dynamic=architecture.parse({...scan,entries:[],nodes:[{...node,file:"app/details/[id]/page.tsx"}]});
  assert.equal(featurePage(dynamic,"estio",heading,[],[heading]),undefined);
});
