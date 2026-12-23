import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { defaults } from "@/lib/build/chat-task";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("A change of account defaults stops a stale autonomous launch before the Mac receives it", {skip:!bin}, async t => {
  const {session,relay,poll,db,post,blocked,plannerModel:model} = await taskWorkspace(t,bin!);
  await relay(poll);
  const profile = async () => (await (await post({action:"list",preferences:true},"v3")).json()).preferences;
  const initial = await profile();
  const settings = {mode:"auto",models:defaults,independent:false,maxSteps:6,chatModel:null};
  // Hold the first INSERT, without blocking ordinary reads. A launch using the
  // empty profile must wait for that save before checking the revision.
  const first = {action:"send",turnId:randomUUID(),threadId:randomUUID(),app:"estio",model,question:"First change",
    previous:null,product:null,defaultsVersion:initial.version,task:{stage:"plan",planner:true,
      options:{mode:"auto",push:true,models:defaults,execution:"adaptive"}}};
  let concurrent!: Promise<Response>;
  const save = await blocked('LOCK TABLE "BuildChatPreference" IN SHARE MODE',
    ()=>post({action:"save-preferences",version:initial.version,settings},"v3"),async tx=>{
      concurrent=post(first,"v3");
      for (let i=0;i<150;i++) {
        const waiting=await tx.$queryRaw<unknown[]>`SELECT 1 FROM pg_locks waiter JOIN pg_locks writer
          ON writer.pid=ANY(pg_blocking_pids(waiter.pid))
          WHERE NOT waiter.granted AND waiter.locktype='advisory'
            AND NOT writer.granted AND pg_backend_pid()=ANY(pg_blocking_pids(writer.pid))`;
        if (waiting.length) return;
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      assert.fail("Autonomous start did not wait for the pending first save");
    });
  assert.equal(save.status,200);
  assert.equal((await concurrent).status,409);
  assert.equal((await post({...first,defaultsVersion:undefined},"v2")).status,409);
  assert.equal((await post({...first,defaultsVersion:"unknown"},"v3")).status,400);
  assert.equal((await post({...first,task:undefined},"v3")).status,400);
  assert.equal(await db.buildChatTurn.count(),0);
  const {page} = await session(390);
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  const mode = page.getByRole("combobox",{name:"Task mode"});
  const question = page.getByRole("textbox",{name:"Question",exact:true});
  const draft = "Improve the Platform overview on phones.";
  await page.getByRole("combobox",{name:"Edition",exact:true}).selectOption("estio");
  await question.fill(draft);
  const push = page.getByRole("checkbox",{name:/Push the task branch/});
  await push.check();
  const {page:desktop} = await session(1440);
  await desktop.getByRole("button",{name:"Settings",exact:true}).click();
  await desktop.getByRole("combobox",{name:"Default task mode"}).selectOption("review");
  await desktop.getByRole("combobox",{name:"Verification",exact:true}).selectOption("astra-high");
  await desktop.getByRole("button",{name:"Save defaults for all devices"}).click();
  await desktop.getByText("Saved for new sessions on your devices.").waitFor();
  const changed=await profile();
  assert.equal(changed.settings.mode,"review");
  assert.equal(changed.settings.models.verify,"astra-high");
  await desktop.close();
  const start = button("Start autonomous task");
  const sent = page.waitForResponse(response => response.url().endsWith("/owner-chat") &&
    response.request().postDataJSON().action==="send");
  await start.click();
  const response = await sent;
  assert.equal(response.status(),409);
  const body = response.request().postDataJSON();
  const load = button("Load saved defaults");
  await load.waitFor();
  assert.equal(await start.isDisabled(),true);
  assert.equal(await question.inputValue(),draft);
  assert.equal(await db.buildChatTurn.count(),0);
  assert.equal(await relay(poll),null);
  await load.press("Enter");
  await button("Create plan").waitFor();
  assert.equal(await mode.inputValue(),"review");
  assert.equal(await question.inputValue(),draft);
  assert.equal(await db.buildChatTurn.count(),0);
  await mode.selectOption("auto");
  assert.equal(await push.isChecked(),false);
  const accepted=page.waitForRequest(request=>request.url().endsWith("/owner-chat") &&
    request.postDataJSON().action==="send");
  await start.click();
  await page.getByText("Waiting for the Mac…").waitFor();
  const current=(await accepted).postDataJSON();
  assert.equal(current.defaultsVersion,changed.version);
  assert.equal((await post({action:"save-preferences",version:changed.version,settings},"v3")).status,200);
  // Changing defaults cannot erase an accepted receipt or issue a second task.
  assert.equal((await post(current,"v3")).status,200);
  assert.equal((await post({...current,turnId:randomUUID(),threadId:randomUUID(),question:"New request"},"v3")).status,409);
  const task = await relay(poll);
  assert.equal(task.workflow.options.push,false);
  assert.equal(task.workflow.options.models.verify,"astra-high");
  assert.equal(task.workflow.options.mode,"auto");
  assert.notEqual(task.id,body.turnId);
  assert.equal((await post({...body,turnId:randomUUID(),threadId:randomUUID(),question:"Another task"},"v3")).status,409);
  assert.equal(await db.buildChatTurn.count(),1);
});
