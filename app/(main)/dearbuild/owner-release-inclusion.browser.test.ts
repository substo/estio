import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { defaults, reportText, type Workflow } from "@/lib/build/chat-task";
import { chatSnapshot } from "@/lib/build/owner-chat-api";
import { taskWorkspace, trackingTables } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Work and Product date a change by its verified exclusion and return, without repeating an edit",
  {skip:!bin,timeout:90000}, async t => {
  let phase="database setup";
  t.after(() => { if (phase) t.diagnostic("Last phase: "+phase); });
  const {web, post, relay, poll, model, session, sql, db} = await taskWorkspace(t,bin!);
  await relay(poll);
  const product = {id:"pilot-20261220-studio-source-import",revision:1};
  const threadId = randomUUID();
  const original = {action:"send", threadId, turnId:randomUUID(), previous:null, model, app:"estio",
    product, question:"Keep the notes when importing again."};
  assert.equal((await post(original)).status,200);

  const first = "1".repeat(40), second = "2".repeat(40);
  const template:Workflow = {stage:"implement", index:0, steps:[{title:"Use the original",difficulty:"easy"}],
    route:"sol-low", automatic:false, options:{execution:"adaptive",mode:"review",models:defaults,push:false},
    result:{ok:true,steps:[],what:"Retain notes",why:"Avoid duplicates",how:"Reuse the source",checks:"Checked one import"}};
  sql("-c",`UPDATE "BuildChatTurn" SET status='answered', "t3Thread"='fixture-thread-1',"t3Run"='fixture-run-1', answer='${reportText(template.result!)}',
    workflow='${JSON.stringify({...template, head:first})}'::jsonb WHERE "threadId"='${threadId}';
    INSERT INTO "BuildChatTurn"
    (id,"threadId","projectId","userId","ownerVersion","accountVersion",ordinal,app,model,policy,
      "productId",revision,question,evidence,updated,status,"t3Thread","t3Run",workflow,answer)
    SELECT gen_random_uuid(),gen_random_uuid(),"projectId","userId","ownerVersion","accountVersion",1,app,
      model,policy,"productId",revision,'Layout question',evidence,updated,status,'fixture-thread-2','fixture-run-2',
      jsonb_set(workflow,'{result,what}','"Fit on phone"') || '{"head":"${second}"}'::jsonb,answer
      FROM "BuildChatTurn" WHERE "threadId"='${threadId}'`);
  const records = () => db.buildChatTurn.findMany({orderBy:{id:"asc"}});
  const before = await records();
  function release(n:number) {
    return {revision:String(n).repeat(40), buildId:"fixture-"+n, fingerprint:"f".repeat(64),
      slot:n%2 ? "blue" as const : "green" as const, at:"2026-12-21T1"+n+":00:00+00:00"};
  }
  const initial=release(3), both=release(4), rollback=release(5), restored=release(6);
  await web.publish(initial,release(0));
  await writeFile(web.artifact("dearbuild-parents.json"),JSON.stringify({
    head:initial.revision,buildId:initial.buildId,fingerprint:initial.fingerprint,
    parents:[initial.revision+" "+first,first].join("\n")
  }));
  await web.publishAfter(both,[both.revision+" "+initial.revision+" "+second,initial.revision+" "+first,first,second].join("\n"));
  const views = [];
  for (const width of [390,1440]) {
    phase="open "+width;
    const {page} = await session(width);
    phase="first release at "+width;
    const button = (name:string) => page.getByRole("button",{name,exact:true});
    const edition = page.getByRole("combobox",{name:"Edition",exact:true});
    const history = page.getByRole("region",{name:"Recent changes"});
    const draft = page.getByRole("textbox",{name:"Question",exact:true});
    await draft.fill("Keep my unsent draft");
    await edition.selectOption("estio");
    if (width===390) {
      await button("Product").press("Enter");
      await page.getByRole("button",{name:/^Import video/}).first().press("Enter");
      await button("Linked chats and changes").press("Enter");
      await button("View linked changes").press("Enter");
    } else await button("Work").press("Enter");
    await history.getByText("Retain notes",{exact:true}).waitFor();
    assert.match(await history.locator("summary").first().innerText(),/Fit on phone/);
    views.push({page,width,history,button,edition,draft});
  }
  await web.publishAfter(rollback,[rollback.revision+" "+second,second].join("\n"));
  const legacy=await (await post({action:"list"},"v3")).json();
  assert.ok(legacy.changes.every((c:object)=>!("inclusion" in c) && !("product" in c)));
  for (const {page,history,button,width} of views) {
    phase="check exclusion at "+width;
    await button("Refresh changes").press("Enter");
    await history.getByText(/Commit excluded/).waitFor();
    const row = history.locator("summary").first();
    assert.match(await row.innerText(),/Retain notes[\s\S]*Outside current release/);
    await row.press("Enter");
    await history.getByText("Release 444444444444 → 555555555555").waitFor();
    await history.getByText(/First seen in 333333333333/).waitFor();
    await history.getByText("Checked one import",{exact:true}).first().waitFor();
    // A Work summary must carry the same exact product binding as Product history.
    // The displaced release keeps its link but must never claim a measurement.
    const review = history.getByRole("region",{name:"Delivery and behavior"});
    await review.getByText(/outside the current release/).waitFor();
    assert.equal(await review.getByRole("button",{name:"Review Import video in Product"}).count(),1);
    assert.equal(await review.getByRole("button",{name:"Recheck evidence"}).count(),0);
    assert.equal(await history.locator("summary").filter({hasText:"Retain notes"}).count(),1);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await web.publishAfter(restored,[restored.revision+" "+both.revision,both.revision+" "+initial.revision+" "+second,
    initial.revision+" "+first,first,second].join("\n"));
  for (const {page,history,button,width,draft,edition} of views) {
    phase="check return at "+width;
    await button("Refresh changes").press("Enter");
    await history.getByText(/Commit restored/).waitFor();
    const row=history.locator("summary").first();
    assert.match(await row.innerText(),/Retain notes[\s\S]*In current release/);
    await row.press("Enter");
    await history.getByText("Release 555555555555 → 666666666666").waitFor();
    await history.getByText(/First seen in 333333333333/).waitFor();
    await history.getByText("No approved decision to compare.").waitFor();
    assert.doesNotMatch(await history.innerText(),/fixture-|fingerprint|token|Commit excluded/);
    if (width===390) {
      await row.locator("..").getByRole("button",{name:"Open task"}).press("Enter");
      await page.getByRole("heading",{name:original.question}).waitFor();
    } else {
      await button("Review Import video in Product").press("Enter");
      await page.waitForFunction(()=>document.activeElement?.textContent==="Import video");
      assert.equal(await edition.inputValue(),"estio");
      await button("Work").press("Enter");
      await history.getByText("Retain notes",{exact:true}).waitFor();
      await edition.selectOption("substo");
      await history.getByText("Retain notes").waitFor({state:"detached"});
    }
    await button("Home").click();
    assert.equal(await draft.inputValue(),"Keep my unsent draft");
  }
  const task=legacy.changes.find((row:{thread?:string})=>row.thread===threadId);
  const valid = {kind:"restored",revision:restored.revision,previous:rollback.revision,at:"2026-12-21T16:00:00.000Z"};
  const parse = (patch:object) => chatSnapshot.safeParse({...legacy,changes:[{...task,serving:true,inclusion:valid,...patch}]}).success;
  assert.ok(parse({}));
  for (const invalid of [{thread:null},{state:"committed"},{serving:false},{inclusion:{...valid,previous:valid.revision}},
    {inclusion:{...valid,at:"2025-01-01T10:00:00.000Z"}},{inclusion:{...valid,buildId:"fixture"}}]) assert.ok(!parse(invalid));
  assert.deepEqual(await records(),before);
  assert.equal(await relay(poll),null);
  phase="published reports in Product and fresh questions";
  // Keep the thread unchanged as publication evidence changes. Even an
  // included edit to this feature does not verify the thread's claim.
  trackingTables(sql);
  const updated="2026-12-21T16:05:00Z";
  const snapshot={environment:randomUUID(),title:"Repeat import",model,branch:null,status:"completed",pending:0,
    runs:1,settled:true,snoozed:false,updated};
  const summary="The importer now preserves annotations.";
  const knowledge={updated,analyzed:updated,runs:1,model,partial:false,messages:2,ownerMessages:1,
    intent:{text:"Preserve annotations.",position:0},decisions:[],stages:[],open:[],messageDates:[{position:1,at:updated}],
    outcomes:[{featureId:product.id,feature:"Import video",area:"Studio",topic:"Annotations",pages:[],edition:"estio",
      status:"deployed",summary,position:1,value:null,replaces:[]}]};
  sql("-c",`INSERT INTO "BuildTrackedThread" ("projectId","userId","ownerVersion","accountVersion","threadId",app,requested,checked,snapshot,knowledge,note)
    SELECT "projectId","userId","ownerVersion","accountVersion",gen_random_uuid(),'estio',NULL,now(),
      '${JSON.stringify(snapshot)}','${JSON.stringify(knowledge)}','' FROM "BuildChatTurn" WHERE "threadId"='${threadId}'`);
  for(const included of [true,false]){
    if(!included){
      const reverted=release(7);
      await web.publishAfter(reverted,[reverted.revision+" "+second,second].join("\n"));
    }
    await relay(poll);
    const {page}=await session(390);
    page.setDefaultTimeout(7500);
    const click=(name:string)=>page.getByRole("button",{name,exact:true}).click();
    await click("Product");
    await page.getByRole("searchbox",{name:"Name, alias or subject link"}).fill("Import video");
    const reports=page.getByRole("region",{name:"Published task reports"});
    await reports.getByText("Fit on phone",{exact:true}).waitFor();
    const outcomes=page.getByRole("region",{name:"Feature outcomes"});
    await outcomes.getByText(summary).waitFor();
    assert.match(await outcomes.innerText(),/Deployment reported/);
    assert.doesNotMatch(await outcomes.innerText(),/Current ·|Reported live/);
    assert.equal(await reports.getByText("Retain notes",{exact:true}).count(),included?1:0);
    assert.doesNotMatch(await reports.innerText(),/Keep the notes when importing again|Layout question|fixture-run/);
    await page.getByRole("combobox",{name:"Edition",exact:true}).selectOption("substo");
    await reports.waitFor({state:"detached"});
    await outcomes.waitFor({state:"detached"});
    await click("Home");
    await page.getByRole("combobox",{name:"Edition",exact:true}).selectOption("estio");
    await page.getByLabel("Task mode").selectOption("ask");
    await page.getByRole("textbox",{name:"Question",exact:true}).fill("How does Import video work?");
    const preview=page.getByRole("region",{name:"Related published tasks"});
    await preview.locator("summary").click();
    await preview.getByText("Fit on phone",{exact:true}).waitFor();
    assert.equal(await preview.getByText("Retain notes",{exact:true}).count(),included?1:0);
    const sent=page.waitForResponse(r=>r.request().postDataJSON()?.action==="send");
    await click("Send question");
    assert.equal((await sent).status(),200);
    const {id,claim}=await relay(poll);
    const ticket={id,claim,thread:"report-reader-"+included};
    const {prompt}=await relay({...ticket,action:"release"});
    assert.match(prompt,/"evidence":"thread report","verifiesCurrentBehavior":false/);
    assert.match(prompt,/"title":"Repeat import","position":1,"messageAt":"2026-12-21T16:05:00Z"/);
    assert.ok(prompt.includes(summary));
    assert.match(prompt,/"evidence":"release-included edit","verifiesCurrentBehavior":false/);
    assert.match(prompt,/Fit on phone/);
    assert.equal(prompt.includes("Retain notes"),included);
    assert.equal(prompt.includes(first.slice(0,12)),included);
    assert.doesNotMatch(prompt,/Keep the notes when importing again|Layout question|fixture-run/);
    await relay({...ticket,action:"finish",run:"report-check-"+included,answer:"Test only."});
    await page.close();
  }
  phase="";
});
