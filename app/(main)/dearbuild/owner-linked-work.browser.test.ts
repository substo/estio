import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { defaults, reportText, type Report } from "@/lib/build/chat-task";
import { chatSnapshot, relatedCounts } from "@/lib/build/owner-chat-api";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const id = "pilot-20261220-studio-source-import";
const product = { id, revision: 1 };
const head = "b".repeat(40);
const result: Report = {
  ok: true, what: "Video import", why: "Keep one source", how: "Check for duplicates", checks: "Check on phone",
  steps: [{ title: "Keep the original", difficulty: "easy" }],
  modelPlan: { steps: [{ route: "sol-low", reason: "One change", delegate: false }],
    verify: { route: "sol-high", reason: "Check source count" } },
};
function counts(prompt: string) {
  const match = /^Other Ask AI tasks linked to this product and edition by last stage: (.*)$/m.exec(prompt);
  return match && JSON.parse(match[1]);
}

test("A fresh prompt sees only related task stages and a changed peer holds automatic edits", {skip:!bin}, async t => {
  const { session, post, relay, poll, plannerModel, model, db, sql, web } = await taskWorkspace(t, bin!);
  await relay(poll);
  const plan = (question: string, auto = false) => ({
    action: "send", threadId: randomUUID(), turnId: randomUUID(), previous: null, model:plannerModel, question,
    app: "estio", product, task: { stage: "plan", planner: true,
      options: { execution: "adaptive", models: defaults, mode: auto ? "auto" : "review", push: false } },
  });
  async function collect(input: ReturnType<typeof plan> | Omit<ReturnType<typeof plan>, "task">) {
    assert.equal((await post(input, "v3")).status, 200);
    const turn = await relay(poll);
    assert.equal(turn.id, input.turnId);
    const ticket = {id:turn.id,claim:turn.claim,thread:"private-thread-"+randomUUID()};
    const {prompt} = await relay({...ticket,action:"release"});
    return {ticket, prompt:prompt as string};
  }
  const peer = plan("Private wording from another conversation");
  const original = await collect(peer);
  assert.equal(counts(original.prompt), null);
  const otherResult = { ...result, why:"Private rationale from another task" };
  await relay({...original.ticket,action:"finish",run:"other-run",answer:reportText(otherResult),
    completion:{head,result:otherResult}});
  const seed = await db.buildChatTurn.findUniqueOrThrow({where:{id:peer.turnId}});
  const published = { revision: "4".repeat(40), buildId:"blue", slot:"blue", at:"2026-12-21T11:00:00+00:00",
    fingerprint:"a".repeat(64) } as const;
  await web.publish(published, {...published,revision:"5".repeat(40),slot:"green",buildId:"green",at:"2026-12-21T10:00:00+00:00"});
  // Make newer lookalikes and a published handoff. None may inflate the counts.
  sql("-c", `INSERT INTO "BuildChatTurn"
    (id,"threadId","projectId","userId","ownerVersion","accountVersion",ordinal,app,model,policy,
      "productId",revision,question,evidence,updated,status,workflow,"t3Thread","t3Run",answer)
    SELECT gen_random_uuid(),gen_random_uuid(),"projectId","userId",
      CASE WHEN n=1 THEN gen_random_uuid() ELSE "ownerVersion" END,
      CASE WHEN n=2 THEN 'old' ELSE "accountVersion" END,1,
      CASE WHEN n=3 THEN 'substo' ELSE app END,model,policy,
      CASE WHEN n=4 THEN 'other' ELSE "productId" END,revision,question,evidence,updated,status,
      CASE WHEN n=5 THEN workflow || '{"declined":true}'::jsonb WHEN n=6 THEN NULL
        WHEN n=7 THEN workflow || '{"stage":"ship","head":"${published.revision}"}'::jsonb
        ELSE workflow END, 'private-row-'||n,'private-run-'||n,answer
    FROM "BuildChatTurn", generate_series(1,7) n WHERE id='${peer.turnId}'`);
  const {task:_, ...request} = plan("What should happen on repeated imports?");
  const question = {...request,model};
  const answer = await collect(question);
  const one = {plan:1,implement:0,verify:0,push:0,ship:0,review:0,earlierRevision:0};
  assert.deepEqual(counts(answer.prompt), one);
  assert.doesNotMatch(answer.prompt,/Private wording|Private rationale|private-thread-|private-row-|dearbuild-read-v1/);
  await relay({...answer.ticket,action:"finish",run:"read-run",answer:"Consider existing plans."});
  const input = plan("Retain the notes on the first video import.", true);
  const {ticket,prompt} = await collect(input);
  assert.deepEqual(counts(prompt),one);
  for (const hidden of [peer.threadId, peer.turnId, seed.userId, seed.ownerVersion, seed.t3Thread!, seed.question, otherResult.why])
    assert.equal(prompt.includes(hidden),false);
  // A swap with identical counts must still invalidate the exact comparison.
  const decline = (task: ReturnType<typeof plan>) => post({
    action:"decline",head,threadId:task.threadId,turnId:task.turnId,
  },"v3");
  assert.equal((await decline(peer)).status,200);
  const replacement = plan("Another private change to import.");
  const second = await collect(replacement);
  await relay({...second.ticket,action:"finish",run:"second-run",answer:reportText(otherResult),
    completion:{head,result:otherResult}});
  const finish = {...ticket,action:"finish",run:"our-run",answer:reportText(result),completion:{head,result}};
  await relay(finish);
  await relay(finish);
  assert.equal(await relay(poll),null);
  const read = chatSnapshot.parse(await (await post({action:"read",threadId:input.threadId},"v3")).json());
  assert.equal(read.thread?.turns.length,1);
  assert.equal(read.thread?.turns[0].workflow?.guidanceChanged,true);
  // Old clients never receive the optional work disclosure.
  assert.equal(read.thread?.turns[0].guidance?.related,undefined);
  for (const invalid of [{...one,plan:0},{...one,review:-1},{...one,earlierRevision:2},
    {...one,secret:"other-run"},{...one,verify:2147483647}]) assert.ok(!relatedCounts.safeParse(invalid).success);
  const { page } = await session(390);
  await page.getByRole("button",{name:"Chats", exact:true}).click();
  await page.getByRole("button",{name:/Retain the notes/}).first().click();
  await page.getByText(/Product guidance or related work changed/).waitFor();
  assert.equal(await page.getByRole("button",{name:"Approve plan and models"}).count(),0);
  assert.equal(await db.buildChatTurn.count({where:{threadId:input.threadId}}),1);
  await page.getByText(/^Guidance used ·/).first().click();
  await page.getByText("Other Ask AI tasks · Estio",{exact:true}).waitFor();
  await page.getByText("Planning 1",{exact:true}).waitFor();
  assert.doesNotMatch(await page.getByRole("region",{name:"Conversation"}).innerText(),/Private wording|Private rationale|Another private change/);

  // The new plan sees the replacement. Its own previous turn is excluded.
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  await button("Compare approved rules").press("Enter");
  await page.getByText("The approved rules match the plan. Other evidence or work may have changed.").waitFor();
  await button("Close comparison").press("Enter");
  await button("Decline outdated plan").waitFor();
  await button("Request changes").click();
  await page.getByLabel("What should change?").fill("Recheck the other import task first.");
  await button("Revise plan").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  const revised = await relay(poll);
  assert.equal(revised.conversation,input.threadId);
  const next = {id:revised.id,claim:revised.claim,thread:ticket.thread};
  const revisedRequest = await relay({...next,action:"release"});
  assert.deepEqual(counts(revisedRequest.prompt),one);
  assert.doesNotMatch(revisedRequest.prompt,/Another private change|Private rationale/);
  await relay({...next,action:"finish",run:"revision-run",answer:reportText(result),completion:{head,result}});
  await page.clock.runFor(3500);
  // Another device closes the related plan after this one is on screen.
  await button("Approve plan and models").waitFor();
  assert.equal((await decline(replacement)).status,200);
  await button("Approve plan and models").click();
  await button("Approve plan and models").waitFor({state:"detached"});
  const alert = page.getByRole("alert").filter({hasText:"Related Ask AI tasks changed"});
  await alert.waitFor({timeout:4000});
  assert.match(await alert.innerText(),/Planning · 1 → 0/);
  assert.doesNotMatch(await alert.innerText(),/Another private change|private-thread|Private rationale/);
  assert.equal(await db.buildChatTurn.count({where:{threadId:input.threadId}}),2);
  assert.equal(await relay(poll),null);
  await button("Update plan").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  const retry = await relay(poll);
  assert.equal(retry.conversation,input.threadId);
  assert.equal(retry.workflow.options.mode,"review");
  assert.equal(retry.workflow.options.push,false);
  const fresh = {id:retry.id,claim:retry.claim,thread:ticket.thread};
  assert.equal(counts((await relay({...fresh,action:"release"})).prompt),null);
  await relay({...fresh,action:"finish",run:"fresh-run",answer:reportText(result),completion:{head,result}});
  assert.equal(await relay(poll),null);
  await page.clock.runFor(3500);
  await button("Approve plan and models").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  const edit = await relay(poll);
  assert.equal(edit.workflow.stage,"implement");
  // A change after approval and claim must still stop prompt release.
  sql("-c", `UPDATE "BuildChatTurn" SET workflow=workflow-'declined' WHERE id='${replacement.turnId}'`);
  await relay({action:"release",id:edit.id,claim:edit.claim,thread:ticket.thread},409);
  assert.equal((await db.buildChatTurn.findUniqueOrThrow({where:{id:edit.id}})).t3Thread,null);
  await relay({action:"stop",id:edit.id,claim:edit.claim});
  assert.equal((await decline(replacement)).status,200);
  assert.equal(await relay(poll),null);

  // An automatic plan held after planning can also leave the open list.
  // A decline cannot reach through to a successor or change earlier work.
  assert.equal((await decline(input)).status,409);
  const held = plan("Improve the hint on a duplicate video.",true);
  const planning = await collect(held);
  assert.equal((await post({action:"pause",threadId:held.threadId,turnId:held.turnId})).status,200);
  await relay({...planning.ticket,action:"finish",run:"held-run",answer:reportText(result),completion:{head,result}});
  assert.equal(await relay(poll),null);
  assert.equal((await decline(held)).status,409);
  sql("-c", `UPDATE "BuildChatTurn" SET workflow=workflow-'declined' WHERE id='${replacement.turnId}'`);
  assert.equal((await decline(held)).status,200);
  assert.equal((await decline(held)).status,200);
  assert.equal(await db.buildChatTurn.count({where:{threadId:held.threadId}}),1);
  assert.equal((await decline(replacement)).status,200);

  // The prompt budget must not depend on the number of related conversations.
  sql("-c", `UPDATE "BuildNode" SET revision=2, spec=jsonb_set(spec,'{name}','"Save video"') WHERE id='${id}';
    INSERT INTO "BuildChatTurn"
      (id,"threadId","projectId","userId","ownerVersion","accountVersion",ordinal,app,model,policy,
      "productId",revision,question,evidence,updated,status,workflow,"t3Thread","t3Run",answer)
    SELECT gen_random_uuid(),gen_random_uuid(),"projectId","userId","ownerVersion","accountVersion",
      1,app,model,policy,"productId",revision,question,evidence,updated,status,
      (workflow-'declined') || '{"stage":"verify"}'::jsonb,'bulk-'||n,'private-run-'||n,answer
    FROM "BuildChatTurn", generate_series(1,300) n WHERE id='${peer.turnId}'`);
  const later = await collect({...question,product:{...product,revision:2},threadId:randomUUID(),turnId:randomUUID()});
  assert.deepEqual(counts(later.prompt),{...one,plan:0,verify:300,review:1,earlierRevision:301});
  assert.ok(later.prompt.length < answer.prompt.length + 100);
  assert.doesNotMatch(later.prompt,/Private wording|Private rationale|private-run-|bulk-|[a-f0-9]{64}/);
  await relay({...later.ticket,action:"finish",run:"later-run",answer:"Check linked tasks."});

  // Existing work alone is not a duplicate. The same approved comparison
  // must survive this task's own transition to its first edit.
  const allowedInput = {...plan("Show a hint after a new import.",true), product:{...product,revision:2}};
  const allowed = await collect(allowedInput);
  assert.deepEqual(counts(allowed.prompt),counts(later.prompt));
  await relay({...allowed.ticket,action:"finish",run:"allowed-run",answer:reportText(result),completion:{head,result}});
  const implementation = await relay(poll);
  assert.equal((await decline(allowedInput)).status,409);
  assert.equal(implementation.workflow.stage,"implement");
  const released = await relay({action:"release",id:implementation.id,claim:implementation.claim,thread:allowed.ticket.thread});
  assert.deepEqual(counts(released.prompt),counts(later.prompt));
  assert.equal(released.prompt.match(/Other Ask AI tasks linked/g)?.length,1);
});
