import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import test from "node:test";
import {writeFile} from "node:fs/promises";
import {defaults,reportText,type Report} from "@/lib/build/chat-task";
import {taskWorkspace,trackingTables} from "./owner-task.test.fixture";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("Work reviews native tasks and separates branch closure, settlement and release approval",{skip:!bin},async t=>{
  const {session,relay,poll,post,plannerModel,sql,db,web}=await taskWorkspace(t,bin!);
  trackingTables(sql);
  const base="a".repeat(40);
  const result:Report={ok:true,what:"Checked the phone layout",why:"Use the full width",how:"Stack the controls",checks:"Checked at 390px",steps:[]};
  const plan:Report={...result,what:"Plan the layout",checks:"Check at 390px",steps:[{title:"Stack controls",difficulty:"easy"}],
    modelPlan:{steps:[{route:"sol-low",reason:"CSS only",delegate:false}],verify:{route:"sol-high",reason:"Check layout"}}};
  for (const width of [390,1440]) {
    const threadId=randomUUID(),thread=randomUUID(),head=(width===390?"b":"e").repeat(40);
    const question="Improve the overview at "+width+" pixels";
    assert.equal(await relay(poll),null);
    const created=await post({action:"send",threadId,turnId:randomUUID(),previous:null,model:plannerModel,app:"estio",product:null,
      question,task:{stage:"plan",planner:true,options:{execution:"adaptive",mode:"review",models:defaults,push:false}}},"v3");
    assert.equal(created.status,200);
    async function claim(stage:string) {
      const job=await relay(poll);
      assert.equal(job.workflow.stage,stage);
      assert.equal(job.conversation,threadId);
      const ticket={id:job.id,claim:job.claim,thread};
      await relay({...ticket,action:"release"});
      return ticket;
    }
    async function complete(stage:string,report:Report) {
      const ticket=await claim(stage);
      await relay({...ticket,action:"finish",run:randomUUID(),answer:reportText(report),
        completion:{head:stage==="plan"?base:head,result:report}});
      return ticket.id;
    }
    await complete("plan",plan);
    const {page}=await session(width);
    const button=(name:string)=>page.getByRole("button",{name,exact:true});
    const draft=page.getByRole("textbox",{name:"Question",exact:true});
    await draft.fill("Keep this unsent idea");
    const writes:string[]=[];
    page.on("request",r=>{
      if(!r.url().endsWith("/api/build/owner-chat")) return;
      const body=r.postDataJSON();
      if(body.action==="send" || body.action==="finish-branch" || body.action==="settle-task")
        writes.push(body.task?.stage??body.action);
    });
    await button("Work").click();
    await page.getByRole("button",{name:new RegExp(question)}).press("Enter");
    const controls=page.getByRole("region",{name:"Task controls"});
    await controls.getByText("Stack controls",{exact:true}).waitFor();
    async function publishAndRollBack() {
      const now=()=>new Date().toISOString().replace("Z","000+00:00");
      const published={revision:(width===390?"c":"f").repeat(40),buildId:"published",fingerprint:"d".repeat(64),slot:"blue",at:now()} as const;
      const previous={...published,revision:base,slot:"green",at:"2026-12-21T10:00:00+00:00"} as const;
      await web.publish(published,previous);
      await writeFile(web.artifact("dearbuild-parents.json"),JSON.stringify({
        head:published.revision,buildId:published.buildId,fingerprint:published.fingerprint,
        parents:[published.revision+" "+head,head+" "+base,base].join("\n")
      }));
      await button("Refresh task history").press("Enter");
      await controls.getByText("This commit is in the current release history.").waitFor();
      await web.publishAfter({...previous,at:now()},base);
      await button("Refresh task history").press("Enter");
      await controls.getByText("This commit is outside the current release history.").waitFor();
      assert.equal(await button("Request deployment").count(),0);
    }
    if (width===1440) {
      // A stale task summary cannot grant access to another edition.
      let wrongEdition=true;
      await page.route("**/api/build/owner-chat",async route=>{
        const body=route.request().postDataJSON();
        if (!wrongEdition || body.action!=="read") return route.fallback();
        wrongEdition=false;
        const data=await (await post(body,"v3")).json();
        data.threads.find((r:{id:string})=>r.id===threadId).app="substo";
        await route.fulfill({json:data});
      });
      await button("Refresh task history").press("Enter");
      await page.getByText("Couldn’t load task history.").waitFor();
      assert.equal(await button("Approve plan and models").count(),0);
      await button("Refresh task history").press("Enter");
      await controls.getByText("Stack controls",{exact:true}).waitFor();
    }
    assert.equal(new URL(page.url()).hash,"#!work/chat/"+threadId);
    assert.deepEqual(writes,[]);
    const queued=()=>page.getByRole("region",{name:"Task history"}).getByText("Queued",{exact:true}).waitFor();
    await button("Approve plan and models").press("Enter");
    await queued();
    await complete("implement",{...result,what:"Stacked controls"});
    await complete("verify",result);
    await page.clock.runFor(3500);
    await controls.getByRole("region",{name:"Push review"}).getByText(plan.checks).waitFor();
    assert.deepEqual(writes,["implement"]);
    if (width===390) {
      // The server saves the push, then the response and first receipt read
      // both fail. The only recovery action must be a read.
      let check=false;
      await page.route("**/api/build/owner-chat",async route=>{
        const body=route.request().postDataJSON();
        if (body.action==="send" && body.task?.stage==="push") {
          assert.equal((await post(body,"v3")).status,200);
          check=true;
          return route.abort("connectionreset");
        }
        if (check && body.action==="read") {
          check=false;
          return route.abort("connectionreset");
        }
        return route.fallback();
      });
    }
    await button("Push task branch").press("Enter");
    if (width===390) {
      await button("Check task status").waitFor();
      assert.ok(await button("Push task branch").isDisabled());
      await button("Check task status").press("Enter");
    }
    await queued();
    const pushed=await complete("push",{...result,what:"Pushed branch"});
    await page.clock.runFor(3500);
    await controls.getByRole("region",{name:"Release review"}).getByText(result.checks).waitFor();
    assert.ok(await button("Request deployment").isDisabled());
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.deepEqual(writes,["implement","push"]);
    if (width===390) {
      // A separate publication blocks deployment even after rollback.
      // The exact pushed receipt still permits explicit closure.
      await publishAndRollBack();
      await button("Finish after push").press("Enter");
      await page.keyboard.press("Escape");
      assert.ok(await button("Finish after push").evaluate(el=>el===document.activeElement));
      await button("Finish after push").press("Enter");
      await button("Confirm closure").press("Enter");
      await controls.getByText("Finished after push. This task did not request deployment.").waitFor();
      assert.equal(await relay({action:"settle-next"}),null);
      await controls.getByRole("button",{name:"Settle in T3"}).press("Enter");
      await controls.getByText(/Waiting for the Mac to settle/).waitFor();
      const claim=await relay({action:"settle-next"});
      assert.equal(claim.id,pushed);
      assert.equal(claim.thread,thread);
      const receipt={id:claim.id,claim:claim.claim,conversation:threadId};
      await relay({...receipt,action:"settle-check"});
      await relay({...receipt,action:"settle-result",settled:true});
      await page.clock.runFor(6500);
      await controls.getByText(/T3 thread settled/).waitFor();
      assert.deepEqual(writes,["implement","push","finish-branch","settle-task"]);
    } else {
      await controls.getByRole("checkbox",{name:/I approve one guarded/}).check();
      await button("Request deployment").press("Enter");
      await queued();
      const {id,claim:token}=await claim("ship");
      await relay({action:"stop",id,claim:token});
      await page.clock.runFor(3500);
      await controls.getByText("Release request unconfirmed").waitFor();
      // Independent publication and rollback must never confirm delivery
      // or enable a second deployment of the same commit.
      await publishAndRollBack();
      await controls.getByText("Release request unconfirmed").waitFor();
      assert.equal(await button("Request deployment").count(),0);
      assert.equal(await button("Finish after push").count(),0);
      assert.equal(await db.buildChatTurn.count({where:{threadId}}),5);
      assert.deepEqual(writes,["implement","push","ship"]);
    }
    assert.equal(new URL(page.url()).hash,"#!work/chat/"+threadId);
    await button("Home").click();
    assert.equal(await draft.inputValue(),"Keep this unsent idea");
    assert.equal(await relay(poll),null);
    await page.close();
  }
});
