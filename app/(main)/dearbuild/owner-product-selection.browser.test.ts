import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {defaults, reportText, revisionRequest, type Report} from "@/lib/build/chat-task";
import {selectionMessage,chatRequest, chatSnapshot} from "@/lib/build/owner-chat-api";
import {taskWorkspace} from "./owner-task.test.fixture";
import snapshot from "@/lib/build/architecture-source.json";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
const head="b".repeat(40);
const result:Report={
  ok:true,what:"Account settings",why:"Find the current Location",how:"Show its name",checks:"Check both editions",
  steps:[{title:"Show the Location",difficulty:"easy"}],
  modelPlan:{steps:[{route:"sol-low",reason:"One label",delegate:false}],
    verify:{route:"sol-high",reason:"Check two sizes"}},
};

test("Choose a confirmed product for an ambiguous plan, check citations and approve in the same chat",
  {skip:!bin,timeout:90000},async t=>{
  const {session,relay,poll,plannerModel:model,post,db,prepare,digest,decisions}=await taskWorkspace(t,bin!);
  Object.assign(snapshot,require("../../../scripts/build/source-graph.cjs").graph(process.cwd()));
  await relay(poll);
  const target={id:"pilot-20261220-platform-accounts",revision:1};
  const name="Account and Location access";
  const choice={...target,name,primaryArea:"Platform",kind:"feature",app:"both"};
  const rule="Use one shared Location for CRM and Studio.";
  assert.equal((await prepare({action:"approve-decision",digest,decisionId:decisions[0].id,text:rule,
    reason:"Keep business access consistent across the customer workspace."})).status,200);
  const threadId=randomUUID();
  const first={action:"send",threadId,turnId:randomUUID(),previous:null,model,app:"estio",
    product:null,question:"Show the active business. "+"Keep the original details. ".repeat(24)+" Compare Companies and Deals.",
    task:{stage:"plan",planner:true,options:{models:defaults,execution:"adaptive",mode:"auto",push:true}}};
  const submit=(body:unknown)=>post(body,"v3");
  // The planner can return a complete plan while the server still needs
  // a product. No model question or typed answer is necessary in this case.
  await t.test("Home cannot approve an unresolved plan or replace another device's choice",async()=>{
    const {page}=await session(1440);
    const button=(name:string)=>page.getByRole("button",{name,exact:true});
    await page.getByRole("textbox",{name:"Question",exact:true}).fill(first.question+"Include navigation.");
    await page.getByRole("combobox",{name:"Task mode"}).selectOption("review");
    await page.getByRole("combobox",{name:"Chat edition",exact:true}).selectOption("estio");
    await button("Create plan").click();
    await page.getByText("Waiting for the Mac…").waitFor();
    const held=await relay(poll);
    const ticket={id:held.id,claim:held.claim,thread:"home-thread"};
    await relay({...ticket,action:"release"});
    await relay({...ticket,action:"finish",run:randomUUID(),answer:reportText(result),completion:{head,result}});
    await page.clock.runFor(3500);
    await page.getByText("Choose a product for this task",{exact:true}).press("Enter");
    assert.equal(await button("Approve plan and models").count(),0);
    assert.equal(await button("Replan with full request").count(),0);
    await page.getByRole("radio",{name:/Account and Location access/}).check();
    const replan=button("Replan with selected product");
    assert.equal(await replan.isEnabled(),true);
    const other={...choice,id:"pilot-20261220-crm-contacts",name:"Contacts",primaryArea:"CRM"};
    const read=await (await submit({action:"read",threadId:held.conversation})).json();
    const revise={...first,threadId:held.conversation,previous:held.id,question:selectionMessage,
      task:revisionRequest(read.thread.turns[0].workflow)};
    const attempts=[choice,other].map(chooseProduct=>({...revise,turnId:randomUUID(),chooseProduct}));
    const responses=await Promise.all(attempts.map(submit));
    assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
    const winner=attempts[responses.findIndex(r=>r.status===200)];
    const rows=await db.buildChatTurn.findMany({where:{threadId:held.conversation},orderBy:{ordinal:"asc"}});
    assert.deepEqual(rows.map(row=>row.productId),[null,winner.chooseProduct.id]);
    await replan.click();
    await page.getByText(/This task already changed/).waitFor();
    assert.equal((await db.buildChatTurn.count({where:{threadId:held.conversation}})),2);
    assert.equal((await submit({action:"cancel",threadId:held.conversation,turnId:winner.turnId})).status,200);
    await page.close();
    assert.equal(await relay(poll),null);
  });
  assert.equal((await submit(first)).status,200);
  const prior=await relay(poll);
  assert.equal(prior.workflow.guidance.match,"none");
  assert.equal(prior.workflow.guidance.review,true);
  const start={id:prior.id,claim:prior.claim,thread:"selection-thread"};
  const {prompt}=await relay({...start,action:"release"});
  assert.doesNotMatch(prompt,/source-graph\.cjs/);
  assert.ok(prompt.includes(first.question.trim()) && !prompt.includes(rule));
  const answer="On the account page.";
  const query="Which page should show the business?";
  const ask:Report={ok:false,what:"Need a page",why:"Avoid guessing",how:"Check scope",checks:"Pending",steps:[],question:query};
  const run=randomUUID();
  await relay({...start,action:"finish",run,answer:reportText(ask),completion:{head,result:ask}});
  assert.equal(await relay(poll),null);
  const initial=await db.buildChatTurn.findUniqueOrThrow({where:{id:first.turnId}});
  const read=async()=>chatSnapshot.parse(await (await submit({action:"read",threadId})).json());
  const task=revisionRequest((await read()).thread!.turns[0].workflow!)!;
  const revision={...first,previous:first.turnId,turnId:randomUUID(),question:selectionMessage+"\n"+answer,task,chooseProduct:choice};
  for (const change of [{name:"Different"},{revision:2},{app:"estio"},{primaryArea:"CRM"},
    {id:"pilot-20261220-substo-brand-setup",app:"estio",name:"First sign-in Brand setup"}]) {
    assert.equal((await submit({...revision,chooseProduct:{...choice,...change}})).status,409);
  }
  assert.equal((await post(revision,"v2")).status,409);
  assert.equal((await submit({...revision,question:selectionMessage})).status,409);
  for (const invalid of [{...first,chooseProduct:choice},{...revision,product:target},
    {...revision,task:{...task,options:first.task.options}},{...revision,chooseProduct:{...choice,app:"substo"}}])
    assert.equal(chatRequest.safeParse(invalid).success,false);
  // A different device already has an open task for this request and product.
  const competing={...first,threadId:randomUUID(),turnId:randomUUID(),product:target};
  assert.equal((await submit(competing)).status,200);
  assert.equal((await submit(revision)).status,409);
  assert.equal((await submit({action:"cancel",threadId:competing.threadId,turnId:competing.turnId})).status,200);
  assert.equal(await relay(poll),null);

  const {page}=await session(390);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("Chats").click();
  await page.getByRole("button",{name:/Show the active business.*Answer a question/}).click();
  const picker=page.getByText("Choose a product for this task",{exact:true});
  await picker.press("Enter");
  const search=page.getByRole("searchbox",{name:"Find a feature or process"});
  const replan=button("Replan with selected product");
  assert.equal(await page.getByRole("radio",{name:/First sign-in Brand setup/}).count(),0);
  await search.fill(target.id);
  const radio=page.getByRole("radio",{name:/Account and Location access/});
  assert.equal(await radio.isChecked(),false);
  await radio.press("Space");
  assert.equal(await replan.isDisabled(),true);
  await page.getByRole("textbox",{name:query}).fill(answer);
  await search.fill("Platform account");
  assert.equal(await replan.isDisabled(),true);
  await radio.check();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const sent=page.waitForRequest(r=>r.url().endsWith("/owner-chat") && r.postDataJSON()?.action==="send");
  await replan.press("Enter");
  const input=(await sent).postDataJSON();
  assert.deepEqual(input,{...revision,turnId:input.turnId});
  await page.getByText("Waiting for the Mac…").waitFor();
  assert.equal((await submit(input)).status,200);
  const {chooseProduct,...dropped}=input;
  assert.equal((await submit(dropped)).status,409);
  assert.equal((await submit(revision)).status,409);
  const next=await relay(poll);
  assert.equal(next.conversation,threadId);
  assert.deepEqual(next.prior,{thread:start.thread,run});
  assert.equal(next.workflow.guidance.match,"explicit");
  assert.equal(next.workflow.options.mode,"review");
  assert.equal(next.workflow.options.push,false);
  const ticket={id:next.id,claim:next.claim,thread:start.thread};
  const plan=await relay({...ticket,action:"release"});
  assert.ok(plan.prompt.includes("node scripts/build/source-graph.cjs " + target.id));
  assert.ok(plan.prompt.includes(rule) && plan.prompt.includes("feedbackCitation") && plan.prompt.includes(answer));
  await relay({...ticket,action:"finish",run:randomUUID(),answer:reportText(result),completion:{head,result}});
  assert.equal(await relay(poll),null);
  await page.clock.runFor(3500);
  await button("Approve plan and models").waitFor();
  await page.getByText("Earlier question",{exact:true}).waitFor();
  assert.equal(await page.getByText("AI needs your answer").count(),0);
  assert.equal(await picker.count(),0);
  const latest=await read();
  assert.equal(latest.threads.find(t=>t.id===threadId)?.productId,target.id);
  assert.equal(latest.thread?.turns.length,2);
  assert.equal(latest.thread?.turns[1].guidance?.rules[0].text,rule);
  const pageData=chatSnapshot.parse(await (await submit({action:"browse",kind:"product-tasks",app:"estio",product:target,before:null})).json());
  assert.deepEqual(pageData.threads.map(t=>[t.id,t.title,t.productRevision]),[[threadId,first.question.slice(0,90),1]]);
  for (const product of [null,target]) {
    const duplicate=await submit({...first,product,turnId:randomUUID(),threadId:randomUUID()});
    assert.equal(duplicate.status,409);
    assert.equal((await duplicate.json()).threadId,threadId);
  }
  assert.deepEqual(await db.buildChatTurn.findUniqueOrThrow({where:{id:first.turnId}}),initial);
  // A second device can reopen the same plan from the original unlinked hint.
  const second=await session(1440);
  const draft=second.page.getByRole("textbox",{name:"Question",exact:true});
  await draft.fill(first.question);
  await second.page.getByRole("combobox",{name:"Task mode"}).selectOption("review");
  await second.page.getByRole("combobox",{name:"Chat edition",exact:true}).selectOption("estio");
  await second.page.getByRole("button",{name:"Create plan",exact:true}).click();
  await second.page.getByText(/It started in Autonomous mode/).waitFor();
  await second.page.getByRole("button",{name:"Open existing task",exact:true}).click();
  await second.page.getByRole("button",{name:"Approve plan and models",exact:true}).waitFor();
  assert.equal(await relay(poll),null);
  await second.page.close();
  await page.setViewportSize({width:1440,height:900});
  await button("Approve plan and models").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  const edit=await relay(poll);
  assert.equal(edit.workflow.stage,"implement");
  const saved=await db.buildChatTurn.findUniqueOrThrow({where:{id:edit.id}});
  assert.equal(saved.productId,target.id);
  assert.equal(saved.revision,1);
  assert.equal(edit.conversation,threadId);
  // An older planner sent no access header. The new Mac must still use
  // supervised permissions for the same thread, even after owner approval.
  const release={id:edit.id,claim:edit.claim,thread:start.thread,action:"release"};
  await relay(release,409,"full-access");
  const held=await db.buildChatTurn.findUniqueOrThrow({where:{id:edit.id}});
  assert.equal(held.t3Thread,null);
  assert.equal(held.taskAccess,null);
  const work=await relay(release,"approval-required");
  assert.doesNotMatch(work.prompt,/source-graph\.cjs/);
  assert.ok(work.prompt.includes(rule) && work.prompt.includes("feedbackCitation"));
});
