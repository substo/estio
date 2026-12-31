import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {taskWorkspace,trackingTables} from "./owner-task.test.fixture";
import {coverageHeader,trackingHeader} from "@/lib/build/tracked-threads";
import {rootHeader} from "@/lib/build/thread-identity";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("owner upgrades a capped analysis, resumes one section, verifies Product and reviews suggestions from Work",
  {skip:!bin,timeout:105000},async t=>{
  const {post,relay,session,poll,sql,secret}=await taskWorkspace(t,bin!);
  trackingTables(sql);
  const {POST}=await import("../../api/build/chat-relay/route");
  const worker=async(modern=true)=>{
    const response=await POST(new Request("https://estio.co/api/build/chat-relay",{method:"POST",
      headers:{host:"estio.co",authorization:"Bearer "+secret,"content-type":"application/json",[trackingHeader]:"v1",
        "x-dearbuild-analysis":"v1",[rootHeader]:"v1",...(modern?{[coverageHeader]:"v1"}:{})},body:JSON.stringify(poll)}));
    assert.equal(response.status,200);return response.json();
  };
  await relay(poll);
  await post({action:"threads",command:{kind:"scan"}});
  const id="mcp:launch:"+"a".repeat(64),environment=randomUUID(),updated="2026-12-30T12:00:00Z",revision=randomUUID();
  const title="Review a long conversation";
  const snapshot={environment,title,updated,model:"gpt-6.3-astra",branch:null,status:"completed",runs:17,pending:0,settled:false,snoozed:false};
  const outcomes=Array.from({length:120},(_,i)=>({area:"Studio",feature:"Media",topic:"Display "+i,featureId:null,pages:[],
    edition:"estio",status:"implemented",summary:"Change "+i+" "+"More context. ".repeat(69).trimEnd(),position:736,value:null,replaces:[]}));
  const knowledge={updated,analyzed:updated,runs:17,messages:74,ownerMessages:8,agentBrief:true,partial:true,model:"gpt-6.2-sol",
    intent:{position:0,text:"Check this work"},decisions:[],stages:[],open:[],outcomes:outcomes.slice(0,8)};
  sql("-c",`INSERT INTO "BuildTrackedThread" ("projectId","userId","ownerVersion","accountVersion","threadId","launchId",app,requested,
      revision,snapshot,knowledge)
    SELECT "projectId","userId","ownerVersion","accountVersion",gen_random_uuid(),'${id}','estio',NULL,
      '${revision}','${JSON.stringify(snapshot)}','${JSON.stringify(knowledge)}' FROM "BuildThreadSync"`);
  const {page}=await session(390);
  page.setDefaultTimeout(10500);
  const cmd=async(command:object,version="v2")=>page.evaluate(async ({command,version})=>{
    const response=await fetch("/api/build/owner-chat",{method:"POST",headers:{"Content-Type":"application/json",
      "x-dearbuild-roots":"v2","x-dearbuild-coverage":version,"x-dearbuild-background":"v1"},body:JSON.stringify({action:"tracked",command})});
    return {status:response.status,data:await response.json()};
  },{command,version});
  const row=async()=>(await cmd({kind:"list"})).data[0];
  const recall=async()=>(await cmd({kind:"recall",app:"estio"})).data;
  await page.getByRole("link",{name:new RegExp(title)}).click();
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("Process next").press("Enter");
  await page.getByRole("dialog").getByText(/up to 8 analyses/).waitFor();
  await page.keyboard.press("Escape");
  assert.ok(await button("Process next").evaluate(e=>e===document.activeElement));
  assert.equal((await row()).requested,null);
  await button("Analyze one section").click();
  await button("Check full conversation").click();
  await page.getByText("Waiting for your Mac…").waitFor();
  assert.equal((await cmd({kind:"coverage",mode:"restart",threadId:id,revision})).status,409);
  assert.equal(await worker(false),null);
  const job=await worker();
  assert.equal(job.analyze,updated);
  const coverage={source:83,owner:8,assistant:65,agent:9,system:1,excluded:9,included:40,shortened:1,
    section:1,sections:2,fingerprint:"b".repeat(64),unmatched:[],limited:false,releases:[],commits:[]};
  const earlier=outcomes.map((o,i)=>({...o,topic:"Earlier "+i,position:30}));
  const part={...knowledge,coverage,outcomes:earlier,messageDates:[{position:30,at:updated}]};
  const first={action:"tracked-result",...job,snapshot,knowledge:part};
  assert.deepEqual(await relay(first),{ok:true});
  assert.equal(await relay(first),null);
  assert.equal(await worker(),null,"no automatic extra call");
  assert.deepEqual(await recall(),[]);
  assert.equal((await row()).knowledge.coverage,undefined);
  await page.reload();
  await page.getByText(/40 of 74 eligible/).waitFor();
  await button("Process next").click();
  const confirm=page.getByRole("dialog");
  await confirm.getByText(/up to 1 analysis/).waitFor();
  await confirm.getByRole("button",{name:"Process next"}).click();
  await button("Pause analysis").waitFor();
  assert.equal((await row()).background,1);
  await page.reload();
  await button("Pause analysis").click();
  await page.getByText("Paused",{exact:true}).first().waitFor();
  assert.equal((await row()).background,-1);
  await button("Analyze one section").click();
  await button("Analyze next section").click();
  await page.getByText("Waiting for your Mac…").waitFor();
  const interrupted=await worker();
  assert.deepEqual(interrupted.previous,{...part,outcomes:[],messageDates:[]});
  const ticket={inspect:id,claim:interrupted.claim,analyze:updated};
  assert.deepEqual(await relay({action:"tracked-result",...ticket,snapshot}),{ok:true});
  assert.equal((await row()).progress.coverage.included,40);
  assert.equal(await worker(),null);
  await page.reload();
  await button("Analyze one section").click();
  await button("Retry missing section").click();
  await page.getByText("Waiting for your Mac…").waitFor();
  const next=await worker();
  const complete={...knowledge,open:[{position:12,text:"Confirm the new labels"}],partial:false,outcomes,
    coverage:{...coverage,section:2,included:74,shortened:0}};
  const last={action:"tracked-result",...ticket,claim:next.claim,snapshot,knowledge:complete};
  assert.equal(await relay({...last,knowledge:{...complete,coverage:{...complete.coverage,fingerprint:"c".repeat(64)}}}),null);
  assert.ok(Buffer.byteLength(JSON.stringify(last))>65536);
  assert.deepEqual(await relay(last),{ok:true});
  const merged=(await recall())[0];
  assert.equal(merged.outcomes.length,240);
  assert.deepEqual((await cmd({kind:"recall",app:"estio"},"v1")).data,[]);
  assert.equal((await cmd({kind:"list"},"v1")).data[0].knowledge,null);
  assert.deepEqual((await cmd({kind:"recall",app:"substo"})).data,[]);
  assert.equal(merged.outcomes[0].topic,"Earlier 0");
  assert.equal(merged.outcomes.at(-1).topic,"Display 119");
  assert.deepEqual(merged.messageDates,[{position:30,at:updated}]);
  assert.ok(Buffer.byteLength(JSON.stringify((await row()).knowledge))>262144);
  assert.equal(await relay(last),null);
  await page.reload();
  await page.getByText(/240 of 240 accounted for/).waitFor();
  await page.getByText(/1 chat · 83 messages/).waitFor();
  await page.getByText(/65 assistant replies/).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const before=await row();
  await button("Mark resolved").press("Enter");
  await page.getByText("Next steps · 0 to review").waitFor();
  assert.equal((await cmd({kind:"review",threadId:id,revision:before.revision,index:0,state:"dismissed"})).status,409);
  await page.reload();
  await page.getByText("Next steps · 0 to review").waitFor();
  await button("Restore").click();
  await button("Dismiss").click();
  await page.getByText("Next steps · 0 to review").waitFor();
  assert.equal((await row()).review[0],"dismissed");
  assert.equal(await worker(),null);
  sql("-c",`UPDATE "BuildTrackedThread" SET revision=gen_random_uuid(),knowledge=jsonb_set(knowledge,'{open,0,text}','"Check the revised labels"')`);
  await page.reload();
  await button("Create follow-up").click();
  assert.equal(await page.getByLabel("Next step").inputValue(),"Check the revised labels");
  assert.equal(await worker(),null);
  // Older complete reads flagged a full timeline as incomplete. The user
  // can upgrade the same run without discarding its current evidence.
  sql("-c",`UPDATE "BuildTrackedThread" SET revision=gen_random_uuid(),
    knowledge=jsonb_set(jsonb_set(knowledge,'{partial}','true'),'{coverage,limited}','true')`);
  await page.reload();
  await page.getByText(/did not record which limit/).waitFor();
  await button("Process next").click();
  await page.getByRole("dialog").getByRole("button",{name:"Process next"}).click();
  await button("Pause analysis").waitFor();
  assert.equal((await row()).background,8);
  assert.equal((await row()).knowledge.outcomes.length,240);
  await button("Pause analysis").click();
  await page.getByText("Paused",{exact:true}).first().waitFor();
  // The relay's waiting flag also protects an active run from settlement.
  // It cannot tell the owner that there is a question to answer.
  for(const [status,pending,headline] of [["running",0,"Working"],["waiting",1,"Input needed"]] as const){
    const live={...snapshot,runs:18,status,pending,waiting:true};
    sql("-c",`UPDATE "BuildTrackedThread" SET revision=gen_random_uuid(),snapshot='${JSON.stringify(live)}'`);
    await page.reload();
    await page.getByRole("heading",{name:headline,exact:true}).waitFor();
    assert.equal(await page.getByText("Answer the pending request in T3 Code.").count(),pending);
    assert.ok(await button("Finish & settle").isDisabled());
    assert.equal(await page.locator("[data-thread-detail] summary:visible").count(),0);
    assert.equal(await button("Check full conversation").count(),0);
  }
});
