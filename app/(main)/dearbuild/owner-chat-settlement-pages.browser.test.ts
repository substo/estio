import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { defaults, reportText, type Report } from "@/lib/build/chat-task";
import { chatSnapshot } from "@/lib/build/owner-chat-api";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Chats pages through owner settlement receipts without changing any T3 or task state", {skip:!bin}, async t => {
  const { session, post, relay, poll, plannerModel:model, sql, db } = await taskWorkspace(t,bin!);
  await relay(poll);
  const turnId = randomUUID();
  const threadId = randomUUID();
  const request = {
    action:"send", threadId, turnId, previous:null, question:"Check the Library list", app:"estio", product:null, model,
    task:{stage:"plan",planner:true,options:{execution:"adaptive",mode:"review",models:defaults,push:false}},
  };
  assert.equal((await post(request)).status,200);
  const {id,claim} = await relay(poll);
  const delivery = {id,claim,thread:"private-thread"};
  await relay({...delivery,action:"release"});
  const result:Report = {
    ok:true,what:"Library list",why:"Reduce scrolling",how:"Use rows",checks:"Check keyboard navigation",
    steps:[{title:"Use rows",difficulty:"easy"}],
    modelPlan:{steps:[{route:"sol-low",reason:"One page",delegate:false}],verify:{route:"sol-high",reason:"Keyboard checks"}},
  };
  await relay({...delivery,action:"finish",run:randomUUID(),answer:reportText(result),completion:{head:"a".repeat(40),result}});
  const filter = {action:"browse",kind:"settlement",app:null,before:null};
  assert.equal((await post(filter,"v3")).status,409,"no settlement capability");
  assert.equal((await post({...filter,app:"estio",product:{id:"example",revision:1}},"v3")).status,400);
  const expiredClaim = randomUUID();
  // Keep the original open. Clone earlier closed plans with equal timestamps
  // and a different membership, account, policy and edition at the boundary.
  sql("-c",`INSERT INTO "BuildChatTurn" (id,"threadId","projectId","userId","ownerVersion","accountVersion",
    ordinal,app,model,policy,question,evidence,updated,status,workflow,"t3Thread","t3Run",answer,"t3Settlement")
    SELECT gen_random_uuid(),gen_random_uuid(),"projectId","userId",
      CASE WHEN n=53 THEN gen_random_uuid() ELSE "ownerVersion" END,
      CASE WHEN n=54 THEN 'old' ELSE "accountVersion" END,
      1,CASE WHEN n=52 THEN 'substo' ELSE 'estio' END,model,CASE WHEN n=55 THEN 'older-policy' ELSE policy END,
      'Closed plan '||n,'',updated-CASE WHEN n=56 THEN interval '0 seconds' WHEN n=2 THEN interval '2 minutes' ELSE interval '1 minute' END,'answered',workflow || '{"declined":true}',
      'private-thread-'||n,'private-run-'||n,answer,CASE
        WHEN n=1 THEN '{"state":"checking","claim":"${expiredClaim}","at":1}'::jsonb
        WHEN n=2 THEN '{"state":"requested"}'::jsonb
        WHEN n=52 THEN '{"state":"review","hold":"busy"}'::jsonb
        WHEN n=56 THEN '{"state":"settled"}'::jsonb END
    FROM "BuildChatTurn", generate_series(1,56) n WHERE id='${turnId}'`);
  const records = () => db.buildChatTurn.findMany({orderBy:{id:"asc"}});
  const before = await records();
  const {page} = await session(1440);
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  await button("Chats").click();
  const show=page.getByRole("checkbox",{name:"Show settled"});
  await show.waitFor();
  assert.equal(await page.getByText("Closed plan 56",{exact:true}).count(),0);
  await show.check();
  await page.getByText("Closed plan 56",{exact:true}).waitFor();
  await show.uncheck();
  const received = () => page.waitForResponse(r=>r.url().endsWith("/owner-chat") && r.request().postDataJSON()?.kind==="settlement");
  const read = async (control:string) => {
    const response = received();
    await button(control).press("Enter");
    const text = await (await response).text();
    assert.doesNotMatch(text,/private-thread|private-run|claim|t3Settlement/);
    assert.ok(!text.includes(expiredClaim));
    return chatSnapshot.parse(JSON.parse(text));
  };
  const first = await read("T3 follow-up");
  assert.equal(first.threads.length,50);
  const second = await read("Older closed tasks");
  assert.equal(second.threads.length,2);
  const rows = [...first.threads,...second.threads];
  assert.deepEqual(new Set(rows.map(r=>r.title)),new Set(Array.from({length:52},(_,i)=>"Closed plan "+(i+1))));
  assert.equal(rows.find(r=>r.title==="Closed plan 1")?.t3Status,"review");
  assert.equal(rows.find(r=>r.title==="Closed plan 2")?.t3Status,"pending");
  assert.equal(rows.filter(r=>r.t3Status==="available").length,49);
  assert.equal(chatSnapshot.safeParse({...first,page:undefined}).success,false);
  assert.equal(chatSnapshot.safeParse({...first,threads:[{...rows[0],task:{state:"running",label:"Working"}}]}).success,false);
  // The pending receipt is on the older page. The background check must
  // preserve the full cursor. Stop when the automatic check window ends.
  await page.getByText(/Plan declined.*Waiting for the Mac/).waitFor({timeout:5000});
  const checks:unknown[]=[];
  page.on("request",r=>{
    if(r.url().endsWith("/owner-chat") && r.postDataJSON().kind==="settlement") checks.push(r.postDataJSON());
  });
  const next=received();
  await page.clock.runFor(12_500);
  const refreshed=chatSnapshot.parse(await (await next).json());
  assert.deepEqual(refreshed.page,second.page);
  assert.deepEqual(refreshed.threads,second.threads);
  await page.clock.fastForward(140_000);
  await page.clock.runFor(15_000);
  assert.equal(checks.length,1);
  assert.deepEqual((await read("Newer closed tasks")).threads,first.threads);
  const substo = received();
  await page.getByRole("combobox",{name:"Edition",exact:true}).selectOption("substo");
  assert.equal(chatSnapshot.parse(await (await substo).json()).threads.length,1);
  await page.getByText(/Plan declined.*Other work in progress/).waitFor({timeout:5000});
  assert.equal(await page.locator("[data-chat-id]").count(),1);
  assert.deepEqual(await records(),before);
  sql("-c",`UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='private-admin'`);
  await page.getByRole("combobox",{name:"Edition",exact:true}).selectOption("estio");
  await page.getByText("DearBuild access denied",{exact:true}).waitFor({timeout:5000});
  assert.equal(await page.locator("[data-chat-id]").count(),0);
});
