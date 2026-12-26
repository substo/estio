import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {defaults, reportText, type Report} from "@/lib/build/chat-task";
import {taskWorkspace} from "./owner-task.test.fixture";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
const head="b".repeat(40);
const result:Report={
  ok:true,what:"Account settings",why:"Find the current Location",how:"Show its name",checks:"Check both editions",
  steps:[{title:"Show the Location",difficulty:"easy"}],
  modelPlan:{steps:[{route:"sol-low",reason:"One label",delegate:false}],
    verify:{route:"sol-high",reason:"Check two sizes"}},
};

test("A long owner request uses the complete question for Product guidance and stops before approval",
  {skip:!bin,timeout:90000},async t=>{
  const {session,relay,poll,plannerModel:model,post,db,prepare,digest,decisions}=await taskWorkspace(t,bin!);
  const rule="Use one shared Location for CRM and Studio.";
  assert.equal((await prepare({action:"approve-decision",digest,decisionId:decisions[0].id,text:rule,
    reason:"Keep business access consistent across the customer workspace."})).status,200);
  await relay(poll);
  const plan=(question:string)=>({action:"send",threadId:randomUUID(),turnId:randomUUID(),previous:null,
    model,app:"estio",product:null,question,
    task:{stage:"plan",planner:true,options:{models:defaults,execution:"adaptive",mode:"review",push:false}}});
  const investigation = "Research the missing entries in Work. ".repeat(18).trim();
  const tail = "Account and Location access";
  const request = "Please ".repeat(1139) + tail;
  assert.equal(request.length,8000);
  assert.equal((await post(plan(request+"!"),"v3")).status,400);
  const oversized="x".repeat(2200)+" "+tail;
  const boundary = "Please ".repeat(69)+"  "+tail;
  assert.equal(boundary.length,512);
  for (const question of [investigation,request,boundary,boundary+"!",oversized]) {
    const body=plan(question);
    assert.equal((await post(body,"v3")).status,200);
    const assigned=await relay(poll);
    const ticket={id:assigned.id,claim:assigned.claim,thread:randomUUID()};
    const {prompt}=await relay({...ticket,action:"release"});
    assert.ok(prompt.endsWith(question));
    const evidence=JSON.parse(prompt.split("<dearbuild-evidence>\n")[1].split("\n")[0]);
    assert.notEqual(evidence.reason,"identity");
    if(question!==investigation && question!==oversized) {
      assert.equal(assigned.workflow.guidance.match,"advisory");
      assert.equal(assigned.workflow.guidance.label,tail);
      assert.ok(prompt.includes(rule) && prompt.includes("feedbackCitation"));
    }
    if(question===oversized) {
      assert.equal(evidence.reason,"search-limit");
      assert.ok(!prompt.includes(rule));
    }
    assert.equal(assigned.workflow.guidance.review,question===oversized);
    const run=randomUUID();
    await relay({...ticket,action:"finish",run,answer:reportText(result),completion:{head,result}});
    assert.equal(await relay(poll),null);
    const rows=await db.buildChatTurn.findMany({where:{threadId:body.threadId}});
    assert.deepEqual(rows.map(row=>[row.question,row.productId,row.status]),[[question,null,"answered"]]);
    if(question!==investigation) continue;

    // Restore the hold saved by the old 512-unit query validator.
    const previous=rows[0].evidence.replace(/\n<dearbuild-evidence>\n[^\n]+\n/, "\n<dearbuild-evidence>\n"+
      JSON.stringify({...evidence,status:"review",reason:"identity",match:"none"})+"\n");
    await db.$executeRaw`UPDATE "BuildChatTurn" SET evidence=${previous},
      workflow=jsonb_set(workflow,'{guidance,review}','true') WHERE id=${body.turnId}::uuid`;
    const legacy=await (await post({action:"read",threadId:body.threadId},"v3")).json();
    assert.equal(legacy.thread.turns[0].retryFullRequest,undefined);
    const {page}=await session(390);
    const button=(name:string)=>page.getByRole("button",{name,exact:true});
    await button("Chats").click();
    await page.getByRole("button",{name:/Check product guidance/}).click();
    await page.getByText(/Product search could not match this long request/).waitFor();
    assert.equal(await button("Approve plan and models").count(),0);
    assert.equal(await relay(poll),null);
    await button("Replan with full request").press("Enter");
    await page.getByText("Waiting for the Mac…").waitFor();
    const next=await relay(poll);
    assert.equal(next.conversation,body.threadId);
    assert.deepEqual(next.prior,{thread:ticket.thread,run});
    assert.equal(next.workflow.options.mode,"review");
    assert.equal(next.workflow.options.push,false);
    assert.equal(next.workflow.guidance.review,false);
    const retry={id:next.id,claim:next.claim,thread:ticket.thread};
    assert.ok((await relay({...retry,action:"release"})).prompt.endsWith(question));
    await relay({...retry,action:"finish",run:randomUUID(),answer:reportText(result),completion:{head,result}});
    await page.clock.runFor(3500);
    await button("Approve plan and models").waitFor();
    assert.equal(await button("Replan with full request").count(),0);
    assert.equal(await relay(poll),null);
    assert.equal(await db.buildChatTurn.count({where:{threadId:body.threadId}}),2);
    assert.equal((await db.buildChatTurn.findUniqueOrThrow({where:{id:body.turnId}})).evidence,previous);
    await page.close();
  }
  // Incidental words still overlap, but another feature, another path,
  // a shared prefix or an ineligible edition must keep the original hold.
  for (const [app,opening] of [
    ["estio","Fix DearBuild Home → Latest release and Deals"],
    ["estio","Fix DearBuild Home → Latest release and Inbox"],
    ["estio","Fix DearBuild Home → Latest release and Studio Home → Library"],
    ["estio","Fix Studio Home → Overview"],
    ["estio","Fix Add Home → Overview"],
    ["substo","Fix DearBuild Home → Latest release"],
    ["estio","Fix DearBuild Homegrown → Latest release"],
  ] as const) {
    const question=opening+". Check the list, navigation and settings.";
    const body={...plan(question),app};
    assert.equal((await post(body,"v3")).status,200);
    const assigned=await relay(poll);
    const ticket={id:assigned.id,claim:assigned.claim,thread:randomUUID()};
    const {prompt}=await relay({...ticket,action:"release"});
    const evidence=JSON.parse(prompt.split("<dearbuild-evidence>\n")[1].split("\n")[0]);
    assert.equal(evidence.reason,"ambiguous",opening);
    assert.equal(assigned.workflow.guidance.review,true);
    assert.equal(evidence.subject,undefined);
    await relay({...ticket,action:"finish",run:randomUUID(),answer:reportText(result),completion:{head,result}});
    assert.equal(await relay(poll),null);
  }
});
