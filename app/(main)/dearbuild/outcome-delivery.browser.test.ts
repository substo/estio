import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { defaults } from "@/lib/build/chat-task";
import { analyzeThread } from "../../../scripts/build/thread-knowledge";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("Product, fresh Ask AI and a fresh plan use the same correction after an older import", {skip:!bin,timeout:65000},async t=>{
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
  for(const current of [true,false]){
    const threadId=randomUUID(),updated="2026-12-24T11:00:00Z";
    const title=current?"Replace the export method":"Initial invoice export";
    const at=current?"2026-12-20T11:00:00Z":"2026-11-10T11:00:00Z";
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
    const summary=current?"Owners can download invoices as XLSX files. The export service adds one row per invoice.":"Owners download invoices as CSV files.";
    const other="Export backups in small batches.";
    const reply={...message,type:"assistant_message",createdBy:"agent",creationSource:"provider",position:2,text:summary+" "+other};
    const knowledge=await analyzeThread(projectId,threadId,environment,updated,async()=>({thread,items:[owner,reply],hasMore:false}),
      async prompt=>{
        assert.match(prompt,/outcomes:/);
        return {intent:{position:0,text:title},decisions:[],stages:[],open:[],outcomes:[{
          featureId:null,area:"CRM",feature:"Invoices",topic:"Invoice export",pages:[],edition:"estio",
          status:"implemented",summary,position:2,value:current?"PDF and XLSX":"PDF and CSV",replaces:current?["PDF and CSV"]:[]},{
          featureId:null,area:"Platform",feature:"Backups",topic:"Export size",pages:[],edition:"estio",
          status:"implemented",summary:other,position:2,value:null,replaces:[]}]};
      });
    assert.deepEqual(await relay({...receipt,...ticket,knowledge}),{ok:true});
    assert.equal(await worker(),null);
  }
  const {page}=await session(390);
  await page.getByRole("button",{name:"Product",exact:true}).click();
  await page.getByRole("searchbox",{name:"Name, alias or subject link"}).fill("CSV");
  const outcomes=page.getByRole("region",{name:"Feature outcomes"});
  await outcomes.getByText(/Owners can download invoices as XLSX/).waitFor();
  assert.doesNotMatch(await outcomes.innerText(),/as CSV/);
  await outcomes.getByText("Sources and history").click();
  await outcomes.getByText("Reported replacement · PDF and CSV → PDF and XLSX").waitFor();
  await page.close();
  for(const plan of [false,true]){
    const request={action:"send",threadId:randomUUID(),turnId:randomUUID(),previous:null,model:plan?plannerModel:"gpt-6.2-sol",
      app:"estio",product:null,question:plan?"Which invoice export format is available?":"Can I still export an invoice as CSV?",
      ...(plan?{task:{stage:"plan",planner:true,options:{execution:"adaptive",mode:"review",models:defaults,push:false}}}:{})};
    assert.equal((await post(request,"v2")).status,200);
    const {id,claim}=await relay(poll);
    const ticket={id,claim,thread:plan?"plan-invoices":"ask-invoices"};
    const {prompt}=await relay({...ticket,action:"release"});
    assert.match(prompt,/Owners can download invoices as XLSX/);
    assert.match(prompt,/"position":2/);
    assert.doesNotMatch(prompt,/as CSV files|Initial invoice export/);
    if(!plan) assert.doesNotMatch(prompt,/Export backups/);
    else assert.doesNotMatch(prompt,/CSV/);
    if(!plan) await relay({...ticket,action:"finish",run:"run-invoices",answer:"Verified the export."});
  }
});
