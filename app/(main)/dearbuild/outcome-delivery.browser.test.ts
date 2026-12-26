import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import snapshot from "@/lib/build/architecture-source.json";
import { defaults } from "@/lib/build/chat-task";
import { analyzeThread } from "../../../scripts/build/thread-knowledge";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("Product, fresh Ask AI and a fresh plan use the same correction after an older import", {skip:!bin,timeout:65000},async t=>{
  Object.assign(snapshot,{version:1,digest:"a".repeat(64),entries:[],nodes:[
    {file:"app/(main)/finance/invoices/page.tsx",heading:"Invoices",layer:"Screen",partial:false,
      edges:[["lib/export.ts","import",3]]},
    {file:"lib/export.ts",layer:"Server",partial:false,edges:[["Prisma/Invoice","model",4]]},
    {file:"Prisma/Invoice",layer:"Data",partial:false,edges:[]},
  ]});
  const {post,relay,session,poll,sql,secret,plannerModel}=await taskWorkspace(t,bin!);
  for(const name of ["20261224090000_dearbuild_tracked_threads","20261224150000_dearbuild_thread_sync",
    "20261224170000_dearbuild_project_threads","20261224180000_dearbuild_thread_knowledge","20261226090000_dearbuild_history"])
    sql("-f","prisma/migrations/"+name+"/migration.sql");
  const {POST}=await import("../../api/build/chat-relay/route");
  const worker=async()=>await (await POST(new Request("https://estio.co/api/build/chat-relay",{
    method:"POST",headers:{host:"estio.co",authorization:"Bearer "+secret,"content-type":"application/json",
      "x-dearbuild-track":"v1","x-dearbuild-analysis":"v1"},body:JSON.stringify(poll)
  }))).json();
  const projectId=randomUUID(),environment=randomUUID();
  for(const state of ["current","old","disputed"]){
    const current=state==="current";
    const threadId=randomUUID(),updated="2026-12-24T11:00:00Z";
    const title=current?"Replace the export method":state==="disputed"?"Unresolved invoice export":"Initial invoice export";
    const at=current?"2026-12-20T11:00:00Z":state==="disputed"?"2026-12-01T11:00:00Z":"2026-11-10T11:00:00Z";
    const thread={threadId,projectId,runCount:1,status:"completed",parentThreadId:null,createdBy:"user",archived:false,
      link:"t3-thread://v2/"+environment+"/"+threadId,updatedAt:updated};
    assert.equal((await post({action:"tracked",command:{kind:"add",threadId,app:"estio"}})).status,200);
    const snapshot={environment,title,model:"gpt-6.2-sol",branch:null,status:"completed",pending:0,runs:1,settled:true,snoozed:false,updated};
    const receipt={action:"tracked-result",snapshot};
    assert.deepEqual(await relay({...receipt,...await worker()}),{ok:true});
    const ticket=await worker();
    assert.equal(ticket.analyze,updated);
    const message={sourceThreadId:threadId,updatedAt:at,textTruncated:false,status:"completed",visibility:"local"};
    const owner={...message,position:0,type:"user_message",createdBy:"user",creationSource:"web",text:title};
    const summary=state==="disputed"?"The earlier CSV export is disputed.":current?"Owners can download invoices as XLSX files. The export service adds one row per invoice.":"Owners download invoices as CSV files.";
    const other="Export backups in small batches.";
    const reply={...message,type:"assistant_message",createdBy:"agent",creationSource:"provider",position:2,text:"Invoices. "+summary+" "+other};
    const knowledge=await analyzeThread(projectId,threadId,environment,updated,async()=>({thread,items:[owner,reply],hasMore:false}),
      async prompt=>{
        assert.match(prompt,/outcomes:/);
        return {intent:{position:0,text:title},decisions:[],stages:[],open:[],outcomes:[{
          featureId:null,area:"CRM",feature:"Invoices",topic:"Invoice export",pages:[],screens:["Invoices"],edition:"estio",
          status:state==="disputed"?"uncertain":"implemented",summary,position:2,value:current?"PDF and XLSX":"PDF and CSV",replaces:current?["PDF and CSV"]:[]},{
          featureId:null,area:"CRM",feature:"Invoices",topic:"Print layout",screens:["Invoices"],pages:[],edition:"estio",
          status:"implemented",summary:"Owners print one sheet per customer.",position:2,value:null,replaces:[]},{
          featureId:null,area:"Platform",feature:"Backups",topic:"Export size",pages:[],edition:"estio",
          status:"implemented",summary:other,position:2,value:null,replaces:[]}]};
      });
    assert.deepEqual(await relay({...receipt,...ticket,knowledge}),{ok:true});
    assert.equal(await worker(),null);
  }
  // An owner confirms the earlier report under a different name. The
  // stored analysis stays unchanged. A competing alias must break the link.
  const rename=(id:string,name:string,previous:string)=>sql("-c",`UPDATE "BuildNode" SET revision=2,
    spec=jsonb_set(jsonb_set(spec,'{name}','"${name}"'),'{productIdentity,confirmations}',
      (spec->'productIdentity'->'confirmations') || jsonb_build_array(jsonb_build_object(
        'previousName','${previous}','revision',2,'actorId','fixture','at','2026-12-24T11:00:00Z',
        'priorKeys','[]'::jsonb,'aliases','["Backups"]'::jsonb))) WHERE id='pilot-20261220-${id}'`);
  rename("platform-devices","Backup tools","Paired devices");
  const {page}=await session(390);
  await page.getByRole("button",{name:"Product",exact:true}).click();
  await page.getByRole("searchbox",{name:"Name, alias or subject link"}).fill("CSV");
  const outcomes=page.getByRole("region",{name:"Feature outcomes"});
  await outcomes.getByText(/Owners can download invoices as XLSX/).waitFor();
  assert.doesNotMatch(await outcomes.innerText(),/as CSV|disputed|Needs review/);
  assert.match(await outcomes.innerText(),/Implementation reported/);
  await outcomes.getByText("Page in this build · /finance/invoices").waitFor();
  await outcomes.getByRole("button",{name:"All topics for Invoices"}).press("Enter");
  await outcomes.getByText("Owners print one sheet per customer.",{exact:true}).waitFor();
  assert.doesNotMatch(await outcomes.innerText(),/Backups|Export size/);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.getByRole("button",{name:"Back to matching topics"}).press("Enter");
  await outcomes.getByText("Sources and history").click();
  await outcomes.getByText("Reported replacement · PDF and CSV → PDF and XLSX").waitFor();
  const search=page.getByRole("searchbox",{name:"Name, alias or subject link"});
  await search.fill("Backup tools");
  await outcomes.getByRole("heading",{name:"Platform → Backup tools"}).waitFor();
  await outcomes.getByRole("button",{name:"Open Backup tools"}).waitFor();
  rename("platform-business-profile","Company backups","Business profile");
  await page.close();
  const second=await session(1280);
  await second.page.getByRole("button",{name:"Product",exact:true}).click();
  await second.page.getByRole("searchbox",{name:"Name, alias or subject link"}).fill("Backups");
  const review=second.page.getByRole("region",{name:"Feature outcomes"});
  await review.getByRole("heading",{name:"Platform → Backups",exact:true}).waitFor();
  assert.equal(await review.getByRole("button",{name:/Open (Backup tools|Company backups)/}).count(),0);
  await second.page.close();
  for(const plan of [false,true]){
    const request={action:"send",threadId:randomUUID(),turnId:randomUUID(),previous:null,model:plan?plannerModel:"gpt-6.2-sol",
      app:"estio",product:null,question:plan?"Which invoice export format is available?":"Can I still export an invoice as CSV?",
      ...(plan?{task:{stage:"plan",planner:true,options:{execution:"adaptive",mode:"review",models:defaults,push:false}}}:{})};
    assert.equal((await post(request,"v2")).status,200);
    const {id,claim}=await relay(poll);
    const ticket={id,claim,thread:plan?"plan-invoices":"ask-invoices"};
    const {prompt}=await relay({...ticket,action:"release"});
    assert.match(prompt,/Owners can download invoices as XLSX/);
    assert.ok(prompt.includes('"featurePage":"/finance/invoices"'));
    assert.match(prompt,/Prisma\/Invoice/);
    assert.match(prompt,/"position":2/);
    assert.doesNotMatch(prompt,/as CSV files|Initial invoice export|disputed|"status":"uncertain"/);
    if(!plan) assert.doesNotMatch(prompt,/Export backups/);
    else assert.doesNotMatch(prompt,/CSV/);
    if(!plan) await relay({...ticket,action:"finish",run:"run-invoices",answer:"Verified the export."});
  }
});
