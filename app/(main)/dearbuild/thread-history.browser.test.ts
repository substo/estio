import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {featureOutcomes,knowledgeBrief,recallSources} from "@/lib/build/thread-recall";
import {taskWorkspace} from "./owner-task.test.fixture";
import {syncHeader,syncJob,syncView,type SyncCommand} from "@/lib/build/thread-sync";
import {trackingHeader,trackingList} from "@/lib/build/tracked-threads";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("owner can resume scoped history, upgrade once, recover failures and recall beyond 50",{skip:!bin,timeout:65000},async t=>{
  const {post,relay,session,poll,sql,secret,db}=await taskWorkspace(t,bin!);
  for(const name of ["20261224090000_dearbuild_tracked_threads","20261224150000_dearbuild_thread_sync",
    "20261224170000_dearbuild_project_threads","20261224180000_dearbuild_thread_knowledge","20261226090000_dearbuild_history","20261231160000_dearbuild_launch_import","20261231170000_dearbuild_launch_outcomes","20261231190000_dearbuild_thread_review","20261231200000_dearbuild_background"])
    sql("-f","prisma/migrations/"+name+"/migration.sql");
  const {POST}=await import("../../api/build/chat-relay/route");
  const worker=async(sync=true,current=true)=>{
    const response=await POST(new Request("https://estio.co/api/build/chat-relay",{
      method:"POST",headers:{host:"estio.co",authorization:"Bearer "+secret,"content-type":"application/json",
        [trackingHeader]:"v1","x-dearbuild-analysis":"v1",...(sync?{[syncHeader]:"v1"}:{}),
        ...(current?{"x-dearbuild-backfill":"v1"}:{})},body:JSON.stringify(poll)
    }));
    assert.equal(response.status,200);
    return response.json();
  };
  const send=(command:SyncCommand)=>post({action:"threads",command});
  const read=async()=>syncView.parse(await (await send({kind:"read"})).json());
  const toggle=async(enabled:boolean)=>send({kind:"backfill",enabled,revision:(await read()).revision});
  const track=(command:unknown)=>post({action:"tracked",command});
  const list=async()=>trackingList.parse(await (await track({kind:"list"})).json());
  const recall=async()=>await (await track({kind:"recall",app:"estio"})).json();
  const updated="2026-12-01T10:00:00Z";
  const roots=Array.from({length:56},()=>({id:randomUUID(),updated}));
  const report=(sync:string,cursor:number,next:number|null)=>({action:"sync-result",sync,verified:false,items:[],
    backfill:{cursor,next,scanned:roots.length,roots}});
  await relay(poll);
  const {page}=await session(390);
  page.setDefaultTimeout(11000);
  await page.getByRole("button",{name:"Work",exact:true}).click();
  await page.getByText("Checking T3…",{exact:true}).waitFor();
  const first=syncJob.parse(await worker());
  assert.equal(first.backfill,undefined);
  assert.equal(await relay(report(first.sync,0,100)),null,"no consent");
  await relay({action:"sync-result",sync:first.sync,verified:false,items:[]});
  await page.getByText("Settled thread history",{exact:true}).click();
  await page.getByRole("button",{name:"Analyze settled threads"}).click();
  await page.getByRole("button",{name:"Pause history analysis"}).waitFor();
  await page.close();
  const old=syncJob.parse(await worker(true,false));
  assert.equal(old.backfill,undefined);
  assert.equal(await relay(report(old.sync,0,100)),null,"old relay");
  await relay({action:"sync-result",sync:old.sync,verified:false,items:[]});
  await send({kind:"scan"});
  const pass=syncJob.parse(await worker());
  assert.equal(pass.backfill,0);
  assert.equal(await relay(report(pass.sync,4,100)),null,"wrong checkpoint");
  assert.deepEqual(await relay(report(pass.sync,0,100)),{ok:true});
  assert.equal(await relay(report(pass.sync,0,100)),null);
  const items=await list();
  assert.equal(items.length,56);
  assert.equal((await read()).backfill?.pending,56);
  assert.equal(await worker(false,false),null);
  const removed=items[0];
  assert.equal((await track({kind:"remove",threadId:removed.threadId,revision:removed.revision})).status,200);
  assert.equal((await toggle(false)).status,200);
  assert.equal(await worker(false),null,"stopped before next claim");
  assert.equal((await toggle(true)).status,200);
  const resume=syncJob.parse(await worker());
  assert.equal(resume.backfill,100);
  await relay(report(resume.sync,100,null));
  assert.deepEqual((await read()).backfill,{enabled:true,complete:true,pending:55,scanned:112,failed:0,imported:55});
  const ticket=await worker(false);
  assert.ok(ticket.inspect);
  const snapshot={environment:randomUUID(),title:"Invoice exports",model:"gpt-6.2-sol",branch:null,status:"completed",
    pending:0,runs:1,settled:true,snoozed:false,updated};
  const legacy={updated,analyzed:updated,runs:1,model:"gpt-6.2-sol",partial:false,messages:2,ownerMessages:1,
    intent:{text:"Offer invoice export",position:0},decisions:[],stages:[],open:[]};
  const outcome={featureId:null,feature:"Invoices",area:"Sales",topic:"Export",pages:[],edition:"estio",
    status:"implemented",summary:"Export uses CSV.",position:1,value:"CSV",replaces:[]};
  const knowledge={...legacy,outcomes:[outcome]};
  // Populate the other synthetic completed reads without paying for live calls.
  sql("-c",`UPDATE "BuildTrackedThread" SET requested=NULL,checked=now(),snapshot='${JSON.stringify(snapshot)}',
    knowledge='${JSON.stringify(knowledge)}' WHERE claim IS NULL`);
  assert.deepEqual(await relay({action:"tracked-result",...ticket,snapshot}),{ok:true});
  const analysis=await worker(false);
  assert.equal(analysis.analyze,updated);
  // A single subscription summary can last longer than the 45 second chat
  // heartbeat. Show the real pending job without granting a stale send.
  sql("-c",`UPDATE "BuildChatRelay" SET "seenAt"=now()-interval '65 seconds'`);
  const {page:home}=await session(390);
  home.setDefaultTimeout(7500);
  await home.getByText("DearBuild is analyzing a thread. Your draft will stay here.",{exact:true}).waitFor();
  const question=home.getByRole("textbox",{name:"Question",exact:true});
  await question.fill("https://estio.co/admin/platform Check my draft");
  assert.ok(await home.getByRole("button",{name:"Send question"}).isDisabled());


  assert.deepEqual(await relay({action:"tracked-result",...analysis,snapshot,knowledge}),{ok:true});
  await home.getByText(/The Mac relay is offline/).first().waitFor({timeout:18000});
  assert.match(await question.inputValue(),/Check my draft/);
  await home.close();
  assert.equal((await recall()).length,55);
  assert.equal(await worker(false),null);
  sql("-c",`UPDATE "BuildTrackedThread" SET historical=false,knowledge='${JSON.stringify(legacy)}'
    WHERE "threadId"='${ticket.inspect}'`);
  assert.equal(await worker(false,false),null,"older relay cannot claim upgrade");
  const upgrade=await worker(false);
  assert.equal(upgrade.inspect,ticket.inspect);
  await relay({action:"tracked-result",...upgrade,snapshot});
  assert.equal(await worker(false),null,"a failed analysis does not repeat");
  const failed=(await list()).find(row=>row.threadId===ticket.inspect)!;
  assert.equal(failed.analysis,"failed");
  assert.deepEqual(failed.knowledge,legacy);
  assert.equal((await recall()).length,55);
  assert.equal((await track({kind:"analyze",threadId:failed.threadId,revision:failed.revision})).status,200);
  const retry=await worker(false);
  await relay({action:"tracked-result",...retry,snapshot,knowledge});
  assert.equal(await worker(false),null,"upgrade exactly once");
  sql("-c",`UPDATE "BuildTrackedThread" SET snapshot='${JSON.stringify({...snapshot,runs:2})}' WHERE "threadId"='${ticket.inspect}'`);
  const second=await worker(false);
  await relay({action:"tracked-result",...second,snapshot:{...snapshot,runs:2},knowledge:{...knowledge,runs:2,
    outcomes:[{...outcome,summary:"Export uses XLSX.",value:"XLSX",replaces:["CSV"]}]}});
  const result=(await recall()).find((r:{threadId:string})=>r.threadId===ticket.inspect);
  assert.equal(result.outcomes[0].value,"XLSX");
  assert.equal(result.prior[0].summary,"Export uses CSV.");
  const row=(await list()).find(r=>r.threadId===ticket.inspect)!;
  await track({kind:"remove",threadId:row.threadId,revision:row.revision});
  assert.deepEqual(await db.$queryRaw`SELECT revision FROM "BuildThreadKnowledgeRevision"`,[]);
  await send({kind:"scan"});
  const late=syncJob.parse(await worker());
  const reopened=(await list()).map(r=>r.threadId).sort().at(-1)!;
  await relay({action:"sync-result",sync:late.sync,verified:false,items:[],
    backfill:{cursor:0,next:null,scanned:1,roots:[],reopened:[{id:reopened,updated}]}});
  assert.equal((await recall()).length,53,"refresh removes out-of-window stale history");
  const check=await worker(false);
  assert.equal(check.inspect,reopened);
  await relay({action:"tracked-result",...check,snapshot:{...snapshot,settled:false,status:"running"}});
  const remaining=recallSources.parse(await recall());
  assert.equal(remaining.length,53);
  assert.equal(featureOutcomes(remaining,"estio","export")[0].status,"uncertain");
  assert.doesNotMatch(knowledgeBrief(remaining,"estio","export","",null,5200),/CSV/);
  await send({kind:"scan"});
  const paused=syncJob.parse(await worker());
  assert.equal((await toggle(false)).status,200);
  assert.equal(await relay(report(paused.sync,0,100)),null,"pause invalidates in-flight scan");
  assert.equal((await list()).length,54);

  // Fill the regular window without losing the saved outcomes. The newest root
  // must not require deleting earlier work or paying to summarize it again.
  sql("-c",`UPDATE "BuildTrackedThread" SET historical=false WHERE "threadId" IN
    (SELECT "threadId" FROM "BuildTrackedThread" WHERE snapshot->>'settled'='true' ORDER BY "threadId" LIMIT 50)`);
  const active=await db.$queryRaw<{threadId:string}[]>`SELECT "threadId" FROM "BuildTrackedThread"
    WHERE NOT historical ORDER BY "threadId"`;
  assert.equal(active.length,50);
  const savedId=active[0].threadId;
  const saved=(await list()).find(r=>r.threadId===savedId)!;
  assert.equal((await track({kind:"update",threadId:savedId,revision:saved.revision,
    outcome:"done",note:"Keep the invoice decision."})).status,200);
  const before=(await list()).find(r=>r.threadId===savedId)!;
  const fresh=randomUUID();
  const external=(id:string,settled:boolean)=>({id,source:"external",state:"finished",
    title:id===fresh?"Delivery labels":"Invoice exports",settled,updated,version:"a".repeat(64)});
  const inventory=[external(savedId,true),external(reopened,false),external(fresh,false)];
  await send({kind:"scan"});
  const off=syncJob.parse(await worker());
  assert.equal(off.backfill,undefined);
  await relay({action:"sync-result",sync:off.sync,verified:false,items:inventory});
  assert.equal((await list()).length,54,"no history without consent");
  assert.equal((await toggle(true)).status,200);
  const protectedScan=syncJob.parse(await worker());
  await relay({action:"sync-result",sync:protectedScan.sync,verified:false,
    items:[{...inventory[0],state:"protected"},...inventory.slice(1)],
    backfill:{cursor:protectedScan.backfill,next:null,scanned:1,roots:[{id:savedId,updated}]}});
  assert.equal((await list()).length,54,"protected work still holds its slot");
  await send({kind:"scan"});
  const ready=syncJob.parse(await worker());
  const fill={action:"sync-result",sync:ready.sync,verified:false,items:inventory,
    backfill:{cursor:ready.backfill,next:null,scanned:1,roots:[{id:savedId,updated}]}};
  assert.deepEqual(await relay(fill),{ok:true});
  assert.equal(await relay(fill),null);
  const after=await list();
  assert.equal(after.filter(r=>r.threadId===fresh).length,1,"automatically linked the next project thread");
  assert.deepEqual(after.find(r=>r.threadId===savedId),before);
  const refreshed=await read();
  assert.equal(refreshed.backfill?.imported,5,"moved only one completed root");
  assert.ok(!refreshed.items.some(t=>t.id===savedId),"no stale reopen action outside the live window");
  const inspection=await worker(false);
  assert.equal(inspection.inspect,fresh);
  assert.equal(inspection.analyze,undefined);
  const nextSnapshot={...snapshot,settled:false,title:"Delivery labels"};
  await relay({action:"tracked-result",...inspection,snapshot:nextSnapshot});
  const analyze=await worker(false);
  assert.equal(analyze.inspect,fresh);
  assert.equal(analyze.analyze,updated);
  const nextOutcome={...outcome,feature:"Delivery labels",topic:"Printing",summary:"Print labels in batches.",value:null};
  await relay({action:"tracked-result",...analyze,snapshot:nextSnapshot,knowledge:{...knowledge,outcomes:[nextOutcome]}});
  assert.equal(await worker(false),null);
  const sources=recallSources.parse(await recall());
  assert.equal(sources.find(r=>r.threadId===savedId)?.outcomes?.[0].summary,"Export uses CSV.");
  assert.match(knowledgeBrief(sources,"estio","Delivery labels","",null,5200),/Print labels in batches/);
  const {page:work}=await session(390);
  work.setDefaultTimeout(7500);
  await work.getByRole("button",{name:"Work",exact:true}).click();
  await work.getByRole("button",{name:/Delivery labels/}).click();
  const reports=work.getByRole("region",{name:"Product check"});
  await reports.getByText("Print labels in batches.",{exact:true}).waitFor();
  assert.equal(await reports.locator("details").count(),0);
  await reports.getByRole("button",{name:"Source for Printing"}).press("Enter");
  await work.getByRole("dialog",{name:"Outcome source"}).getByText("Print labels in batches.",{exact:true}).waitFor();
  await work.keyboard.press("Escape");
  assert.ok(await work.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await work.close();
});
