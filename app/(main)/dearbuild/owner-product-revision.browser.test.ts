import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {defaults,reportText,revisionRequest,type Report} from "@/lib/build/chat-task";
import {chatSnapshot,updateProductMessage} from "@/lib/build/owner-chat-api";
import {taskWorkspace} from "./owner-task.test.fixture";
import snapshot from "@/lib/build/architecture-source.json";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("a rename before edits keeps the original chat and requires a new plan and approval",
  {skip:!bin,timeout:90000},async t=>{
  const {session,relay,poll,plannerModel:model,post,db,sql}=await taskWorkspace(t,bin!);
  // Match the production loader using only the isolated test tree.
  const graph = require("../../../scripts/build/source-graph.cjs").graph(process.cwd());
  Object.assign(snapshot,graph);
  await relay(poll);
  const threadId=randomUUID(),id="pilot-20261220-studio-source-import",head="b".repeat(40);
  const first={action:"send",threadId,turnId:randomUUID(),previous:null,model,app:"estio",
    product:{id,revision:1},question:"Make the import title readable.",
    task:{stage:"plan",planner:true,options:{models:defaults,execution:"adaptive",mode:"auto",push:true}}};
  const submit=(body:unknown)=>post(body,"v3");
  assert.equal((await submit(first)).status,200);
  const initial=await relay(poll);
  const ticket={id:initial.id,claim:initial.claim,thread:"original-thread"};
  const lookup = "node scripts/build/source-graph.cjs " + id;
  const firstPrompt = (await relay({...ticket,action:"release"})).prompt;
  assert.ok(firstPrompt.includes(lookup));
  assert.match(firstPrompt,/library-import-form\.tsx.*fetch.*app\/api\/studio\/library\/import\/route\.ts.*lib\/studio\/library-import\.ts.*sql.*studio\/studio_records/);
  assert.ok(firstPrompt.endsWith(first.question));
  assert.doesNotMatch(firstPrompt,/crm-contacts|studio-source-search/);
  const query="Which screens need this change?";
  const ask:Report={ok:false,what:"Check scope",why:"Avoid guessing",how:"Ask",checks:"Pending",steps:[],question:query};
  const run=randomUUID();
  await relay({...ticket,action:"finish",run,answer:reportText(ask),completion:{head,result:ask}});
  assert.equal(await relay(poll),null);
  const saved=await db.buildChatTurn.findUniqueOrThrow({where:{id:initial.id}});
  const decline={action:"decline",threadId,turnId:initial.id,head};
  assert.equal((await submit(decline)).status,409);
  const separate={...first,threadId:randomUUID(),turnId:randomUUID(),question:"Check the upload button."};
  assert.equal((await submit(separate)).status,200);
  const held=await relay(poll);
  const otherTicket={id:held.id,claim:held.claim,thread:"other-thread"};
  await relay({...otherTicket,action:"release"});
  await relay({...otherTicket,action:"finish",run:randomUUID(),answer:reportText(ask),completion:{head,result:ask}});
  sql("-c",`UPDATE "BuildNode" SET revision=2, spec=jsonb_set(spec,'{name}','"Save video"') WHERE id='${id}'`);
  const close={...decline,threadId:separate.threadId,turnId:held.id};
  assert.equal((await submit(close)).status,200);
  assert.equal((await submit(close)).status,200);
  assert.equal(await relay(poll),null);
  const read=async()=>chatSnapshot.parse(await (await submit({action:"read",threadId})).json());
  const task=revisionRequest((await read()).thread!.turns[0].workflow!);
  const choice={id,name:"Save video",primaryArea:"Studio",kind:"feature",app:"both",revision:2};
  const answer="Both desktop and mobile.";
  const proposed={...first,previous:first.turnId,turnId:randomUUID(),chooseProduct:choice,product:null,
    task,question:updateProductMessage(1,2)+"\n"+answer};
  for(const change of [{revision:1},{name:"Import video"},{primaryArea:"CRM"},{id:"pilot-20261220-platform-accounts"}])
    assert.equal((await submit({...proposed,chooseProduct:{...choice,...change}})).status,409);
  assert.equal((await submit({...proposed,question:updateProductMessage(1,2)})).status,409);
  const competing={...first,threadId:randomUUID(),turnId:randomUUID(),product:{id,revision:2}};
  assert.equal((await submit(competing)).status,200);
  assert.equal((await submit(proposed)).status,409);
  assert.equal((await submit({action:"cancel",threadId:competing.threadId,turnId:competing.turnId})).status,200);
  const {page}=await session(390);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("Chats").click();
  await page.getByRole("button",{name:/Make the import title readable/}).last().click();
  await page.getByText("Review updated product",{exact:true}).press("Enter");
  await page.getByText("Previous · Import video · revision 1").waitFor();
  await page.getByText("Current · Save video · revision 2").waitFor();
  const replan=button("Replan with revision 2");
  assert.equal(await replan.isEnabled(),false);
  assert.equal(await button("Approve plan and models").count(),0);
  assert.equal(await relay(poll),null);
  await page.getByLabel(query,{exact:true}).fill(answer);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await replan.press("Enter");
  await page.getByText("Waiting for the Mac…").waitFor();
  const next=await relay(poll);
  assert.deepEqual(next.prior,{thread:ticket.thread,run});
  assert.equal(next.conversation,threadId);
  assert.equal(next.workflow.options.mode,"review");
  assert.equal(next.workflow.options.push,false);
  assert.equal(next.workflow.guidance.label,"Save video");
  const second={...ticket,id:next.id,claim:next.claim};
  const {prompt}=await relay({...second,action:"release"});
  assert.ok(prompt.includes(lookup));
  assert.ok(prompt.includes(answer) && prompt.includes(updateProductMessage(1,2)));
  const result:Report={ok:true,what:"Align title",why:"Readability",how:"Adjust heading",checks:"Check both sizes",
    steps:[{title:"Fix heading",difficulty:"easy"}],modelPlan:{steps:[{route:"sol-low",reason:"One change",delegate:false}],
      verify:{route:"sol-high",reason:"Two sizes"}}};
  await relay({...second,action:"finish",run:randomUUID(),answer:reportText(result),completion:{head,result}});
  await page.clock.runFor(3500);
  await button("Approve plan and models").waitFor();
  assert.equal(await relay(poll),null);
  assert.equal((await submit(proposed)).status,409);
  assert.equal((await submit({...proposed,turnId:next.id})).status,200);
  assert.deepEqual(await db.buildChatTurn.findUniqueOrThrow({where:{id:initial.id}}),saved);
  await button("Approve plan and models").press("Enter");
  await page.getByText("Waiting for the Mac…").waitFor();
  const edit=await relay(poll);
  assert.equal(edit.conversation,threadId);
  assert.equal(edit.workflow.stage,"implement");
  const rows=await db.buildChatTurn.findMany({where:{threadId},orderBy:{ordinal:"asc"}});
  assert.deepEqual(rows.map(row=>row.revision),[1,2,2]);
  // A later rename cannot transfer a task that has already started edits.
  const work={id:edit.id,claim:edit.claim,thread:ticket.thread};
  assert.ok(!(await relay({...work,action:"release"})).prompt.includes(lookup));
  const changed:Report={ok:true,what:"Aligned title",why:"Readability",how:"Adjusted heading",checks:"Checked both sizes",steps:[]};
  const edited="a".repeat(40);
  await relay({...work,action:"finish",run:randomUUID(),answer:reportText(changed),completion:{head:edited,result:changed}});
  const verify=await relay(poll);
  assert.equal(verify.workflow.stage,"verify");
  const check={id:verify.id,claim:verify.claim,thread:ticket.thread};
  assert.ok(!(await relay({...check,action:"release"})).prompt.includes(lookup));
  await relay({...check,action:"finish",run:randomUUID(),answer:reportText(changed),completion:{head:edited,result:changed}});
  assert.equal(await relay(poll),null);
  const verified=(await read()).thread!.turns.at(-1)!;
  assert.equal((await submit({...first,turnId:randomUUID(),previous:verified.id,product:null,
    task:revisionRequest(verified.workflow!),question:"Check the subtitle too."})).status,200);
  const again=await relay(poll);
  const updated={id:again.id,claim:again.claim,thread:ticket.thread};
  await relay({...updated,action:"release"});
  await relay({...updated,action:"finish",run:randomUUID(),answer:reportText(result),completion:{head:edited,result}});
  sql("-c",`UPDATE "BuildNode" SET revision=3, spec=jsonb_set(spec,'{name}','"New title"') WHERE id='${id}'`);
  const latest=(await read()).thread!.turns.at(-1)!;
  assert.equal((await submit({...proposed,turnId:randomUUID(),previous:latest.id,
    task:revisionRequest(latest.workflow!),question:updateProductMessage(2,3),
    chooseProduct:{...choice,name:"New title",revision:3}})).status,409);
  assert.equal(await relay(poll),null);
});
