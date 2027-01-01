import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {taskWorkspace,trackingTables} from "./owner-task.test.fixture";
import {coverageHeader,trackingHeader} from "@/lib/build/tracked-threads";
import {rootHeader} from "@/lib/build/thread-identity";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("an interrupted correction cannot revive the superseded choice on the next run", {skip:!bin,timeout:60000},async t=>{
  const {post,relay,poll,sql,secret}=await taskWorkspace(t,bin!);
  trackingTables(sql);
  const {POST}=await import("../../api/build/chat-relay/route");
  await relay(poll);
  await post({action:"threads",command:{kind:"scan"}});
  const environment=randomUUID(),updated="2026-12-30T12:00:00Z";
  const snapshot={environment,title:"Format",updated,model:"gpt-6.3-astra",branch:null,status:"completed",runs:1,pending:0,settled:false,snoozed:false};
  const item={area:"CRM",feature:"Invoices",topic:"Export",featureId:null,pages:[],edition:"estio",status:"implemented",
    summary:"Old choice",position:2,value:"CSV",replaces:[]};
  const old={updated,analyzed:updated,runs:1,messages:2,ownerMessages:1,partial:false,model:"gpt-6.2-sol",
    intent:{position:0,text:"Change invoice export"},decisions:[],stages:[],open:[],outcomes:[item]};
  const progress={...old,partial:true,outcomes:[{...item,value:"XLSX",replaces:["CSV"],summary:"Private unfinished change"}],
    coverage:{source:2,owner:1,assistant:1,agent:0,system:0,excluded:0,included:1,shortened:0,
      section:1,sections:2,fingerprint:"b".repeat(64),unmatched:[],limited:false,releases:[],commits:[]}};
  const id=randomUUID();
  for(const [threadId,field,data] of [[randomUUID(),"knowledge",old],[id,"progress",progress]] as const){
    sql("-c",`INSERT INTO "BuildTrackedThread" ("projectId","userId","ownerVersion","accountVersion","threadId",app,requested,snapshot,${field})
      SELECT "projectId","userId","ownerVersion","accountVersion",'${threadId}','estio',NULL,
        '${JSON.stringify({...snapshot,runs:field==="progress"?2:1})}','${JSON.stringify(data)}' FROM "BuildThreadSync"`);
  }
  const worker=await POST(new Request("https://estio.co/api/build/chat-relay",{method:"POST",
    headers:{host:"estio.co",authorization:"Bearer "+secret,"content-type":"application/json",[trackingHeader]:"v1",
      "x-dearbuild-analysis":"v1",[coverageHeader]:"v1"},body:JSON.stringify(poll)}));
  const ticket=await worker.json();
  assert.equal(ticket.inspect,id);
  assert.equal(ticket.previous,undefined);
  assert.deepEqual(await relay({action:"tracked-result",...ticket,snapshot:{...snapshot,runs:2},
    knowledge:{...old,outcomes:[],runs:2}}),{ok:true});
  const sources=await (await post({action:"tracked",command:{kind:"recall",app:"estio"}})).json();
  assert.doesNotMatch(JSON.stringify(sources),/Private unfinished change/);
  assert.ok(sources.some((s:{pendingTopics?:string[]})=>s.pendingTopics?.length));
});
