import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { reportText, type Report } from "@/lib/build/chat-task";
import { taskWorkspace } from "./owner-task.test.fixture";

export async function finishTask(t: TestContext, bin:string, pushed:boolean) {
  const {session,relay,poll,db,post,settlementPage,legacySettlement,model,sql}=await taskWorkspace(t,bin);
  const base="a".repeat(40), head="b".repeat(40);
  const answer:Report={ok:true,what:"Checked the phone layout",why:"Use the full width",how:"Stack the controls",checks:"Checked at 390px",steps:[]};
  const plan:Report={...answer,what:"Plan the layout",checks:"Check at 390px",steps:[{title:"Stack controls",difficulty:"easy"}],
    modelPlan:{steps:[{route:"sol-low",reason:"CSS only",delegate:false}],verify:{route:"sol-high",reason:"Check layout"}}};
  const active=async()=> (await (await post({action:"browse",kind:"active",app:null,before:null},"v3")).json()).threads;
  for (const width of [390,1440,768]) await t.test(width===768 ? "Competing approval" : "Owner review at "+width,async()=>{
    assert.equal(await relay(poll),null);
    const {page}=await session(width);
    const button=(name:string)=>page.getByRole("button",{name,exact:true});
    const draft=page.getByRole("textbox",{name:"Question",exact:true});
    await draft.fill("https://estio.co/admin/platform\nMake the overview work on phones.");
    await page.getByRole("combobox",{name:"Task mode"}).selectOption("auto");
    await button("Start autonomous task").click();
    await page.getByText("Waiting for the Mac…").waitFor();
    const thread=randomUUID();
    let turnId="";
    for(const [stage,result] of [["plan",plan],["implement",{...answer,what:"Stacked controls"}],["verify",answer]] as const) {
      const job=await relay(width===1440?{...poll,settleTasks:true}:poll);
      assert.equal(job.workflow.stage,stage);
      turnId=job.id;
      const ticket={id:job.id,claim:job.claim,thread};
      await relay({...ticket,action:"release"});
      await relay({...ticket,action:"finish",run:randomUUID(),answer:reportText(result),completion:{head:stage==="plan"?base:head,result}});
    }
    await page.clock.runFor(3500);
    await button("Push task branch").waitFor({timeout:5000});
    if (pushed) {
      const verification=await db.buildChatTurn.findUniqueOrThrow({where:{id:turnId}});
      const threadId=verification.threadId;
      assert.equal((await post({action:"finish-branch",turnId,threadId,head},"v3")).status,409);
      await button("Push task branch").click();
      await page.getByText("Waiting for the Mac…").waitFor({timeout:5000});
      const job=await relay(width===1440?{...poll,settleTasks:true}:poll);
      assert.equal(job.workflow.stage,"push");
      turnId=job.id;
      const ticket={id:job.id,claim:job.claim,thread};
      await relay({...ticket,action:"release"});
      assert.equal((await post({action:"finish-branch",turnId,threadId,head},"v3")).status,409);
      const result={...answer,what:"Pushed branch"};
      await relay({...ticket,action:"finish",run:randomUUID(),answer:reportText(result),completion:{head,result}});
      await page.clock.runFor(3500);
      await button("Request deployment").waitFor({timeout:5000});
    }
    const finish=button(pushed?"Finish after push":"Finish locally");
    await finish.waitFor({timeout:3000});
    const row=()=>db.buildChatTurn.findUniqueOrThrow({where:{id:turnId}});
    if (pushed && width===1440) {
      // Guidance can change during the push. Deployment stays blocked, but the
      // owner can still close the exact branch from its saved receipt.
      const current=await row();
      await db.buildChatTurn.update({where:{id:turnId},data:{workflow:{...current.workflow as object,guidanceChanged:true}}});
      await button("Refresh task").click();
      await button("Request deployment").waitFor({state:"detached",timeout:5000});
      await finish.waitFor({timeout:5000});
    }
    const before=await row();
    const {threadId}=before;
    const command={action:pushed?"finish-branch":"finish-local",turnId,threadId,head};
    const next=()=>relay({action:"settle-next"});
    assert.equal(await next(),null,"Verification alone cannot close a task");
    assert.equal(await button("Settle in T3").count(),0);
    const nextAction={action:"send",turnId:randomUUID(),threadId,previous:turnId,app:"estio",model,
      question:pushed?"Request deployment":"Push branch",product:null,task:{stage:pushed?"ship":"push",head}};
    const history=()=>db.buildChatTurn.findMany({where:{threadId},orderBy:{ordinal:"asc"}});
    const prior=await history();
    assert.equal(prior.length,pushed?4:3);
    assert.equal((await active()).length,1);
    for(const stale of [{...command,head:base},{...command,turnId:prior[1].id},{...command,threadId:randomUUID()}])
      assert.equal((await post(stale,"v3")).status,409);
    assert.equal((await post(command,"v2")).status,409);
    assert.equal((await post({...command,push:true},"v3")).status,400);
    if (width===768) {
      const [approval,closure]=await Promise.all([post(nextAction,"v3"),post(command,"v3")]);
      assert.deepEqual([approval.status,closure.status].sort(),[200,409]);
      const won=approval.status===200;
      assert.equal((await history()).length,prior.length+Number(won));
      assert.equal((await post(won?command:nextAction,"v3")).status,409);
      if (won) {
        assert.deepEqual(await row(),before);
        assert.equal((await post({action:"cancel",threadId,turnId:nextAction.turnId},"v3")).status,200);
      }
      assert.equal(await relay(poll),null);
      sql("-c",`UPDATE "BuildProjectMember" SET "revokedAt"=clock_timestamp() WHERE "userId"='private-admin'`);
      assert.equal((await post(command,"v3")).status,403);
      await page.close();
      return;
    }
    // The latest success cannot stand in for the preceding edit receipt.
    await db.buildChatTurn.update({where:{id:prior[1].id},data:{answer:"Incomplete"}});
    assert.equal((await post(command,"v3")).status,409);
    await db.buildChatTurn.update({where:{id:prior[1].id},data:{answer:prior[1].answer}});
    await draft.fill("Another idea");
    if (width===1440) await button("Continue in Chats").click();
    await finish.click();
    await button("Keep open").waitFor();
    assert.ok(await button("Keep open").evaluate(el=>document.activeElement===el));
    await page.keyboard.press("Escape");
    assert.ok(await finish.evaluate(el=>document.activeElement===el));
    assert.deepEqual(await history(),prior);
    await finish.press("Enter");
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    let writes=0;
    await page.route("**/api/build/owner-chat", async route=>{
      const input=route.request().postDataJSON();
      if(input.action!==command.action) return route.fallback();
      assert.deepEqual(input,command);
      ++writes;
      assert.equal((await post(input,"v3")).status,200);
      return route.abort("connectionreset");
    });
    await button(pushed?"Confirm closure":"Confirm finish").press("Enter");
    await page.getByText(pushed?"Finished after push. This task did not request deployment.":"Finished locally. No push was requested.",{exact:true}).waitFor({timeout:5000});
    assert.equal(writes,1);
    assert.equal(await finish.count(),0);
    assert.equal(await button(pushed?"Request deployment":"Push task branch").count(),0);
    assert.equal((await active()).length,0);
    const saved=await row();
    assert.deepEqual(saved,{...before,updated:pushed?before.updated:saved.updated,workflow:{...before.workflow as object,declined:true}});
    assert.equal((await post(command,"v3")).status,200);
    assert.equal((await post(nextAction,"v3")).status,409);
    assert.deepEqual(await history(),[...prior.slice(0,-1),saved]);
    const read=await (await post({action:"read",threadId},"v3")).json();
    assert.deepEqual(read.threads.find((r:{id:string})=>r.id===threadId).task,{state:"done",label:pushed?"Finished after push":"Finished locally"});
    const change=read.changes.find((r:{thread:string})=>r.thread===threadId);
    assert.equal(change.verification.outcome,"passed");
    if (pushed) {
      assert.equal(change.state,"pushed");
      assert.equal(change.at,before.updated.toISOString());
    }
    if(width===390) {
      assert.equal(await next(),null,"No automatic backlog");
      const closed = await (await settlementPage()).json();
      assert.equal(closed.threads.length,1);
      assert.equal(closed.threads[0].id,threadId);
      assert.equal(closed.threads[0].t3Status,"available");
      assert.equal(await next(),null,"Listing older closed tasks does not request settlement");
      await button("Settle in T3").press("Enter");
    }
    await button("Check status").waitFor({timeout:5000});
    const requests=await Promise.all([next(),next()]);
    assert.equal(requests.filter(Boolean).length,1);
    const target=requests.find(Boolean);
    assert.equal(target.thread,thread);
    assert.equal(target.id,turnId);
    const ticket={id:target.id,claim:target.claim,conversation:target.conversation};
    await relay({...ticket,action:"settle-check",id:randomUUID()},409);
    assert.deepEqual(await relay({...ticket,action:"settle-check"}),target);
    await relay({...ticket,action:"settle-result",settled:true,hold:"pinned"},400);
    await relay({...ticket,action:"settle-result",settled:false,hold:"private thread name"},400);
    await relay({...ticket,action:"settle-result",settled:width===1440,...(width===390?{hold:"pinned"}:{})});
    await relay({...ticket,action:"settle-result",settled:true},409);
    assert.equal(await next(),null);
    await button("Check status").press("Enter");
    await page.getByText(width===390?/Mac found a pinned T3 thread/:/T3 thread settled/).waitFor({timeout:5000});
    assert.equal(await button("Check and settle in T3").count(),width===390?1:0);
    if (width===390) {
      const legacy=await (await legacySettlement(threadId)).json();
      assert.equal(legacy.thread.settlement,"review");
      assert.ok(!("settlementHold" in legacy.thread));
      assert.equal(await page.getByText(/T3 settlement unconfirmed/).count(),0);
      assert.equal(await next(),null);
      await button("Check and settle in T3").press("Enter");
      await button("Check status").waitFor();
      assert.equal(await page.getByText(/Mac found a pinned T3 thread/).count(),0);
      const again=await next();
      assert.notEqual(again.claim,target.claim);
      await relay({...ticket,action:"settle-result",settled:false,hold:"busy"},409);
      await relay({...ticket,claim:again.claim,action:"settle-result",settled:true});
      await button("Check status").press("Enter");
      await page.getByText(/T3 thread settled/).waitFor();
    }
    assert.deepEqual(await row(),saved);
    assert.equal((await active()).length,0);
    if(width===1440) await button("Home").click();
    assert.equal(await draft.inputValue(),"Another idea");
    assert.equal(await relay(poll),null);
    await page.close();
  });
}
