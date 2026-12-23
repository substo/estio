import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { defaults, reportText, type Report, type Workflow } from "@/lib/build/chat-task";
import { linkedCommits, chatSnapshot } from "@/lib/build/owner-chat-api";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Ask AI separates verified ancestry from behavior and holds automatic work on rollback", {skip:!bin}, async t => {
  const {web, post, relay, poll, model, plannerModel, session, sql, db} = await taskWorkspace(t,bin!);
  await relay(poll);
  const product = {id:"pilot-20261220-studio-source-import",revision:1};
  const input = (question:string) => ({action:"send", threadId:randomUUID(), turnId:randomUUID(), previous:null,
    model, app:"estio", product, question});
  const seed = input("Private earlier question");
  assert.equal((await post(seed)).status,200);
  const first = "1".repeat(40), second = "2".repeat(40);
  const edit:Workflow = {stage:"implement", index:0, steps:[{title:"Private step",difficulty:"easy"}],
    route:"sol-low", automatic:false, options:{execution:"adaptive",mode:"review",models:defaults,push:false},
    result:{ok:true,steps:[],what:"Private report",why:"Avoid duplicates",how:"Reuse the source",checks:"Checked one import"}};
  sql("-c",`UPDATE "BuildChatTurn" SET status='answered', "t3Thread"='private-thread-0',"t3Run"='fixture-run', answer='${reportText(edit.result!)}',
    workflow='${JSON.stringify({...edit,head:first})}'::jsonb WHERE id='${seed.turnId}';
    INSERT INTO "BuildChatTurn"
    (id,"threadId","projectId","userId","ownerVersion","accountVersion",ordinal,app,model,policy,
      "productId",revision,question,evidence,updated,status,"t3Thread","t3Run",workflow,answer)
    SELECT gen_random_uuid(),gen_random_uuid(),"projectId","userId",
      CASE WHEN n=3 THEN gen_random_uuid() ELSE "ownerVersion" END,
      CASE WHEN n=4 THEN 'old' ELSE "accountVersion" END,1,CASE WHEN n=5 THEN 'substo' ELSE app END,
      model,policy,CASE WHEN n=6 THEN 'other' ELSE "productId" END,revision,question,evidence,updated,status,
      'private-thread-'||n,'fixture-run',
      CASE WHEN n=1 THEN workflow WHEN n=2 THEN workflow || '{"head":"${second}"}'::jsonb
        WHEN n=7 THEN jsonb_set(workflow,'{result,ok}','false') || '{"head":"${"b".repeat(40)}"}'::jsonb
        ELSE workflow || '{"head":"${"c".repeat(40)}"}'::jsonb END,answer
    FROM "BuildChatTurn", generate_series(1,7) n WHERE id='${seed.turnId}'`);
  async function collect(request:ReturnType<typeof input> | ReturnType<typeof plan>, expected:unknown) {
    assert.equal((await post(request,"v3")).status,200);
    const turn = await relay(poll);
    assert.equal(turn.id, request.turnId);
    const ticket = {id:turn.id,claim:turn.claim,thread:"new-"+randomUUID()};
    const {prompt} = await relay({...ticket,action:"release"});
    const line = /^Distinct implementation commits from other tasks for this product and edition: (.*)$/m.exec(prompt);
    assert.ok(line);
    assert.deepEqual(JSON.parse(line[1]),expected);
    assert.match(prompt,/Ancestry cannot prove behavior/);
    for (const hidden of [first,second,seed.threadId,seed.turnId,"private-thread-","Private report",seed.question])
      assert.ok(!prompt.includes(hidden));
    return ticket;
  }
  const ask = async (expected:unknown) => {
    const ticket = await collect(input("Check the last change."), expected);
    await relay({...ticket,action:"finish",run:"read-run",answer:"Check the source first."});
  };
  await ask({included:0,excluded:0,unknown:2});
  function release(n:number) {
    return {revision:String(n).repeat(40),buildId:"fixture-"+n,fingerprint:"f".repeat(64),
      slot:n%2 ? "blue" as const : "green" as const,at:"2026-12-21T1"+n+":00:00+00:00"};
  }
  const initial=release(3), both=release(4), rollback=release(5), restored=release(6);
  await web.publish(initial,release(0));
  const graph=[initial.revision+" "+first+" "+second,first,second].join("\n");
  await writeFile(web.artifact("dearbuild-parents.json"),JSON.stringify({
    head:initial.revision,buildId:initial.buildId,fingerprint:initial.fingerprint,parents:graph
  }));
  const two={included:2,excluded:0,unknown:0};
  const plan = (question:string,mode:string) => ({...input(question),model:plannerModel,task:{stage:"plan",planner:true,
    options:{execution:"adaptive",models:defaults,mode,push:false}}});
  const result:Report = {ok:true,what:"Import video",why:"Avoid duplicates",how:"Check source",checks:"Verify notes",
    steps:[{title:"Keep the original",difficulty:"easy"}],modelPlan:{steps:[{route:"sol-low",reason:"One change",delegate:false}],
      verify:{route:"sol-high",reason:"Check source count"}}};
  const completion={action:"finish",run:"planning",answer:reportText(result),completion:{head:"a".repeat(40),result}};
  const review = plan("Keep my notes.","review");
  const reviewed = await collect(review,two);
  await web.publishAfter(both,both.revision+" "+initial.revision+"\n"+graph);
  await relay({...reviewed,...completion});
  const read = async (threadId:string) => chatSnapshot.parse(await (await post({action:"read",threadId},"v3")).json()).thread!.turns[0];
  assert.ok(!(await read(review.threadId)).workflow?.guidanceChanged);
  const auto = plan("Preserve original videos.","auto");
  const ticket = await collect(auto,two);
  await web.publishAfter(rollback,[rollback.revision+" "+second,second].join("\n"));
  await relay({...ticket,...completion});
  assert.equal(await relay(poll),null);
  const legacy = await read(auto.threadId);
  assert.equal(legacy.workflow?.guidanceChanged,true);
  assert.equal(legacy.change,undefined);
  assert.equal(legacy.guidance?.commits,undefined);
  const {page} = await session(390);
  await page.getByRole("button",{name:"Chats",exact:true}).click();
  await page.getByRole("button",{name:/Preserve original videos/}).first().click();
  const notice = page.getByRole("alert").filter({hasText:"Release evidence changed for earlier commits."});
  await notice.waitFor({timeout:5000});
  assert.match(await notice.innerText(),/In release · 2 → 1/);
  await page.getByText(/^Guidance used ·/).first().click();
  await page.getByText("Earlier commits · Estio",{exact:true}).waitFor();
  await page.getByText(/^In release 2 ·/).waitFor();
  await ask({included:1,excluded:1,unknown:0});
  await web.publishAfter(restored,restored.revision+" "+initial.revision+"\n"+graph);
  await ask(two);
  assert.equal((await read(auto.threadId)).workflow?.guidanceChanged,true);
  assert.equal(await db.buildChatTurn.count({where:{threadId:auto.threadId}}),1);
  assert.equal(await relay(poll),null);
  for (const invalid of [{...two,included:0},{...two,unknown:-1},{...two,excluded:0.1},{...two,secret:"id"}])
    assert.equal(linkedCommits.safeParse(invalid).success,false);
});
