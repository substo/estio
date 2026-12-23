import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { defaults, heldEditReport, reportText, type Report } from "@/lib/build/chat-task";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("An owner can leave an unsuccessful task without losing the result or granting more work", {skip:!bin}, async t=>{
  const {session,relay,poll,db,post,plannerModel,model,sql,blocked}=await taskWorkspace(t,bin!);
  const base="a".repeat(40), head="b".repeat(40);
  const edit:Report={ok:true,what:"Stacked controls",why:"Use full width",how:"Changed the layout",checks:"Checked CSS",steps:[]};
  const failed:Report={...edit,ok:false,what:"Labels overflow",checks:"The label check failed at 390px."};
  const plan:Report={...edit,what:"Plan the layout",checks:"Check at 390px",steps:[{title:"Stack controls",difficulty:"easy"}],
    modelPlan:{steps:[{route:"sol-low",reason:"CSS only",delegate:false}],verify:{route:"sol-high",reason:"Check layout"}}};
  const active=async()=> (await (await post({action:"browse",kind:"active",app:null,before:null},"v3")).json()).threads;
  for (const width of [390,1440,768,820]) await t.test("Close at "+width,async()=>{
    const stage=width===1440 ? "implement" : "verify";
    const prompt="https://estio.co/admin/platform\nCheck the platform layout at "+width+" pixels.";
    assert.equal(await relay(poll),null);
    const {page}=await session(width);
    const button=(name:string)=>page.getByRole("button",{name,exact:true});
    const draft=page.getByRole("textbox",{name:"Question",exact:true});
    await draft.fill(prompt);
    await page.getByRole("combobox",{name:"Task mode"}).selectOption("auto");
    await button("Start autonomous task").click();
    await page.getByText("Waiting for the Mac…").waitFor();
    const thread=randomUUID();
    let turnId="";
    for(const step of ["plan","implement","verify"] as const) {
      const job=await relay(poll);
      assert.equal(job.workflow.stage,step);
      turnId=job.id;
      const ticket={id:job.id,claim:job.claim,thread};
      await relay({...ticket,action:"release"});
      const result=step==="plan" ? plan : step==="verify" ? failed : stage==="verify" ? edit : heldEditReport(job.workflow,head)!;
      await relay({...ticket,action:"finish",run:randomUUID(),answer:reportText(result),completion:{head:step==="plan"?base:head,result}});
      if(step===stage) break;
    }
    await page.clock.runFor(3500);
    const close=button("Close failed task");
    await close.waitFor({timeout:4000});
    const row=()=>db.buildChatTurn.findUniqueOrThrow({where:{id:turnId}});
    const before=await row();
    const {threadId}=before;
    const history=()=>db.buildChatTurn.findMany({where:{threadId},orderBy:{ordinal:"asc"}});
    const prior=await history();
    const command={action:"close-failed",stage,turnId,threadId,head};
    const repeat={action:"send",turnId:randomUUID(),threadId:randomUUID(),previous:null,model:plannerModel,question:prompt,app:"estio",product:null,
      task:{stage:"plan",planner:true,options:{execution:"adaptive",models:defaults,mode:"review",push:false}}};
    const retry={action:"send",turnId:randomUUID(),threadId,previous:turnId,model,question:"Verify · "+head.slice(0,9),app:"estio",product:null,
      task:{stage:"verify",head,route:"sol-high",recheck:true}};
    assert.equal((await active()).length,1);
    assert.equal((await post(repeat,"v3")).status,409);
    for(const patch of [{stage:stage==="verify"?"implement":"verify"},{turnId:prior[0].id},{threadId:randomUUID()},{head:base}])
      assert.equal((await post({...command,...patch},"v3")).status,409);
    assert.equal((await post(command,"v2")).status,409);
    assert.equal((await post({...command,push:true},"v3")).status,400);
    assert.equal((await post({...command,action:"finish-local",stage:undefined},"v3")).status,409);
    if(width===768 || width===820) {
      // Queue both requests behind the original plan. A closure taking the
      // latest turn first can deadlock with Verify again in the other tab.
      const retryFirst=width===768;
      const [winner,loser]=retryFirst?[retry,command]:[command,retry];
      let second!: ReturnType<typeof post>;
      const first=await blocked(
        tx=>tx.$queryRaw`SELECT id FROM "BuildChatTurn" WHERE "threadId"=${threadId}::uuid AND ordinal=1 FOR UPDATE`.then(()=>{}),
        ()=>post(winner,"v3"),
        async tx=>{
          second=post(loser,"v3");
          for(let i=0;i<200;i++) {
            const waiting=await tx.$queryRaw<unknown[]>`SELECT DISTINCT pid FROM pg_locks WHERE NOT granted
              AND cardinality(pg_blocking_pids(pid))>0`;
            if(waiting.length>=2) return;
            await new Promise(resolve=>setTimeout(resolve,10));
          }
          assert.fail("Both owner requests must be waiting");
        });
      assert.deepEqual([first.status,(await second).status],[200,409]);
      assert.equal((await post(loser,"v3")).status,409);
      if(retryFirst) {
        assert.deepEqual(await row(),before);
        assert.equal((await post({action:"cancel",threadId,turnId:retry.turnId},"v3")).status,200);
      } else {
        assert.equal((await history()).length,prior.length);
        assert.deepEqual((await row()).workflow,{...before.workflow as object,declined:true});
        sql("-c",`UPDATE "BuildProjectMember" SET "revokedAt"=clock_timestamp() WHERE "userId"='private-admin'`);
        assert.equal((await post(command,"v3")).status,403);
      }
      await page.close();
      return;
    }
    await db.buildChatTurn.update({where:{id:prior[0].id},data:{answer:"Incomplete"}});
    assert.equal((await post(command,"v3")).status,409);
    await db.buildChatTurn.update({where:{id:prior[0].id},data:{answer:prior[0].answer}});
    await db.buildChatTurn.update({where:{id:turnId},data:{t3Thread:randomUUID()}});
    assert.equal((await post(command,"v3")).status,409);
    await db.buildChatTurn.update({where:{id:turnId},data:{t3Thread:before.t3Thread}});
    await draft.fill("Keep this draft");
    if(width===1440) await button("Continue in Chats").click();
    await close.click({trial:true}); // Wait for the Chats refresh before using the keyboard.
    await close.press("Enter");
    await button("Keep open").waitFor();
    assert.ok(await button("Keep open").evaluate(el=>document.activeElement===el));
    await page.keyboard.press("Escape");
    assert.ok(await close.evaluate(el=>document.activeElement===el));
    assert.deepEqual(await history(),prior);
    await close.click();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    let writes=0;
    await page.route("**/api/build/owner-chat", async route=>{
      const input=route.request().postDataJSON();
      if(input.action!=="close-failed") return route.fallback();
      assert.deepEqual(input,command);
      ++writes;
      assert.equal((await post(input,"v3")).status,200);
      return route.abort("connectionreset");
    });
    await button("Confirm closure").press("Enter");
    await page.getByText("Task closed. The failed result stays in Chats.",{exact:true}).waitFor({timeout:5000});
    assert.equal(writes,1);
    for (const label of ["Close failed task","Explain and replan","Verify again","Push task branch","Request deployment"])
      assert.equal(await button(label).count(),0);
    assert.equal((await active()).length,0);
    const saved=await row();
    assert.deepEqual(saved,{...before,updated:saved.updated,workflow:{...before.workflow as object,declined:true}});
    assert.equal((await post(command,"v3")).status,200);
    assert.equal((await post(retry,"v3")).status,409);
    assert.deepEqual(await history(),[...prior.slice(0,-1),saved]);
    const read=await (await post({action:"read",threadId},"v3")).json();
    assert.deepEqual(read.threads.find((r:{id:string})=>r.id===threadId).task,{state:"done",label:"Closed after failure"});
    if(stage==="verify") assert.equal(read.changes.find((r:{thread:string})=>r.thread===threadId).verification.outcome,"failed");
    if(width===1440) await button("Home").click();
    assert.equal(await draft.inputValue(),"Keep this draft");
    assert.equal(await relay(poll),null);
    assert.equal((await post(repeat,"v3")).status,200);
    assert.equal((await post({action:"cancel",threadId:repeat.threadId,turnId:repeat.turnId},"v3")).status,200);
    await page.close();
  });
});
