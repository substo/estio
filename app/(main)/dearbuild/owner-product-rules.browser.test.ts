import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readRuleResult, type RuleDraft } from "@/lib/build/pilot/rule-api";
import { taskWorkspace } from "./owner-task.test.fixture";
import { fillFeedback } from "@/lib/build/test-fixtures/long-owner-history.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("a pilot owner reviews and corrects one edition's guidance without giving chat write authority",
  {skip:!bin,timeout:90000}, async t => {
  const {db,prepare,relay,poll,model,post,sql,session}=await taskWorkspace(t,bin!);
  const target={subjectId:"pilot-20261220-studio-source-import",kind:"feature",app:"estio",nodeRevision:1} as const;
  const draft:RuleDraft={target,name:"Import video",kind:"decision",requestId:randomUUID(),
    replaces:null,text:"Keep a single video per URL.",reason:"Avoid duplicate sources."};
  const review={action:"review-rule",draft} as const;
  const count=()=>db.buildMemoryEvent.count();
  const status=async(input:unknown,expected:number)=>{
    const result=await prepare(input);
    assert.equal(result.status,expected);
    assert.equal(result.headers.get("cache-control"),"private, no-store");
    return result.json();
  };
  await status(review,404);
  const readonly=await session(390);
  await readonly.page.getByRole("button",{name:"Product",exact:true}).click();
  await readonly.page.getByRole("combobox",{name:"Edition",exact:true}).selectOption("estio");
  await readonly.page.getByRole("button",{name:/^Import video/}).first().click();
  await readonly.page.getByRole("button",{name:"Decisions and feedback",exact:true}).waitFor();
  assert.equal(await readonly.page.getByRole("button",{name:"Add decision or goal"}).count(),0);
  await readonly.page.close();
  process.env.DEARBUILD_OWNER_PRODUCT_RULES_ENABLED="1";
  await status({...review,draft:{...draft,target:{...target,app:"both"}}},400);
  await status({...review,draft:{...draft,thread:randomUUID()}},400);
  await status({...review,draft:{...draft,target:{...target,nodeRevision:2}}},409);
  await status({...review,draft:{...draft,name:"Wrong"}},409);
  const proposed=readRuleResult(review,await status(review,200));
  assert.ok(proposed.status==="review");
  assert.deepEqual(proposed.impact,{entry:"included",shared:false,otherOmissions:0});
  assert.throws(()=>readRuleResult(review,{...proposed,impact:{...proposed.impact,otherOmissions:-1}}));
  const oversized=await status({...review,draft:{...draft,text:"界".repeat(3000)}},200);
  assert.deepEqual(oversized.impact,{entry:"withheld",shared:false,otherOmissions:0});
  assert.equal(await count(),0);
  const approval={action:"approve-rule",draft,version:proposed.version} as const;
  const check={...approval,action:"check-rule"} as const;
  await status(check,409);
  await status({...approval,draft:{...draft,text:"Different rule"}},409);
  await status({...approval,draft:{...draft,target:{...target,app:"substo"}}},409);
  const other=await status({...review,draft:{...draft,requestId:randomUUID(),text:"Use two copies."}},200);
  assert.equal(await count(),0);
  sql("-c",`CREATE FUNCTION block_approval() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.action='accept' THEN RAISE EXCEPTION 'fixture failure'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER block_one BEFORE INSERT ON "BuildMemoryEvent" FOR EACH ROW EXECUTE FUNCTION block_approval();`);
  await status(approval,503);
  assert.equal(await count(),0);
  sql("-c",`DROP TRIGGER block_one ON "BuildMemoryEvent"`);
  const [a,b]=await Promise.all([status(approval,200),status(approval,200)]);
  assert.deepEqual(a,b);
  assert.equal(await count(),3);
  assert.deepEqual(await status(check,200),a);
  await status({action:"approve-rule",draft:other.draft,version:other.version},409);
  await status({...check,draft:{...draft,reason:"Changed"}},409);
  assert.throws(()=>readRuleResult(approval,{...a,revision:3}));
  const book=await session(390);
  const playbook=book.page;
  const bookAction=(name:string)=>playbook.getByRole("button",{name,exact:true});
  await bookAction("Playbook").click();
  await bookAction("View reason and feedback").press("Enter");
  await playbook.getByText(draft.reason,{exact:true}).waitFor();
  await playbook.getByText("Reason · revision 2").waitFor();
  await bookAction("Hide source").press("Enter");
  assert.equal(await playbook.getByText(draft.reason,{exact:true}).count(),0);
  const updated={...draft,requestId:randomUUID(),text:"Keep one copy and preserve human notes.",
    replaces:{recordId:a.recordId,revision:2,text:draft.text,reason:draft.reason}};
  const correction=await status({...review,draft:updated},200);
  const result=await status({action:"approve-rule",draft:updated,version:correction.version},200);
  assert.equal(result.recordId,a.recordId);
  assert.equal(result.revision,4);
  await bookAction("View reason and feedback").press("Enter");
  await playbook.getByText("This revision could not be confirmed. Refresh Playbook.").waitFor();
  assert.equal(await playbook.getByText(draft.reason,{exact:true}).count(),0);
  await bookAction("Refresh").click();
  await playbook.getByText(updated.text,{exact:true}).waitFor();
  await bookAction("View reason and feedback").click();
  await playbook.getByText("Reason · revision 4").waitFor();
  await playbook.getByText("The original feedback matches this wording and reason.").waitFor();
  assert.ok(await playbook.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await playbook.getByRole("combobox",{name:"Edition",exact:true}).selectOption("substo");
  await playbook.getByText("No approved decisions or goals for this selection.").waitFor();
  assert.equal(await playbook.getByText(updated.reason,{exact:true}).count(),0);
  await playbook.close();
  assert.equal((await status(check,200)).current,false);
  await status({...review,draft:updated},409);
  assert.equal(await count(),6);
  assert.equal(await db.buildJob.count(),0);
  assert.equal(await db.buildChatTurn.count(),0);
  assert.equal(await relay(poll),null);
  for (const app of ["estio","substo"]) {
    const threadId=randomUUID();
    const question={action:"send",threadId,turnId:randomUUID(),previous:null,model,app,
      question:"How should we import the same video?",product:{id:target.subjectId,revision:1}};
    assert.equal((await post(question)).status,200);
    const {id,claim}=await relay(poll);
    const link={id,claim,thread:"fixture-"+app};
    const {prompt}=await relay({...link,action:"release"});
    assert.equal(prompt.includes(updated.text),app==="estio");
    assert.equal(prompt.includes(result.recordId),app==="estio");
    assert.equal(prompt.includes("direct-original-"+updated.requestId),app==="estio");
    assert.ok(!prompt.includes(draft.text));
    await relay({...link,action:"finish",run:"test-"+app,answer:"Understood."});
  }
  const written="Retain source notes after repeated imports.";
  let approvals=0;
  for (const width of [390,1440]) {
    const {page}=await session(width,width===390);
    page.on("request",r=>{
      if (r.url().endsWith("/pilot-setup") && r.postDataJSON()?.action==="approve-rule") approvals++;
    });
    const button=(name:string)=>page.getByRole("button",{name,exact:true});
    const area=page.getByRole("dialog");
    const question=page.getByRole("textbox",{name:"Question",exact:true});
    await question.fill("Keep this draft");
    await page.getByRole("combobox",{name:"Edition",exact:true}).selectOption("estio");
    await button("Product").press("Enter");
    await page.getByRole("button",{name:/^Import video/}).first().press("Enter");
    if (width===390) {
      await button("Add decision or goal").press("Enter");
      await area.getByLabel("Entry type").selectOption("goal");
      await area.getByLabel("Your goal").fill("Send reports to example@example.test.");
      await area.getByLabel("Your reason").fill("Respect owner edits.");
      await button("Review goal").click();
      await area.getByText(/Ask AI would leave this goal out/).waitFor();
      assert.equal(await count(),6);
      await button("Edit").click();
      await area.getByLabel("Your goal").fill(written);
      await button("Review goal").click();
      await area.getByText(/This goal fits the current briefing for Estio/).waitFor();
      await button("Approve goal").waitFor();
      assert.equal(await count(),6);
      await button("Edit").click();
      assert.equal(await area.getByLabel("Your goal").inputValue(),written);
      await button("Review goal").click();
      await button("Approve goal").click();
      await button("Check receipt").waitFor();
      assert.equal(await count(),9);
      await button("Check receipt").click();
      await area.getByText("Approved · revision 2").waitFor();
      assert.equal(approvals,1);
    } else {
      await button("Decisions and feedback").press("Enter");
      await button("Correct goal").press("Enter");
      assert.equal(await area.getByLabel("Your goal").inputValue(),written);
      await area.getByLabel("Your goal").fill("Keep all original notes for every repeated import.");
      await button("Review goal").click();
      await area.getByText("Replaces revision 2").waitFor();
      await area.getByText(/This goal fits the current briefing for Estio/).waitFor();
      await button("Approve correction").press("Enter");
      await area.getByText("Approved · revision 4").waitFor();
      assert.equal(approvals,2);
    }
    assert.ok(await area.evaluate(el=>el.scrollWidth<=el.clientWidth));
    await button("Done").click();
    await area.waitFor({state:"detached"});
    await button("Decisions and feedback").click();
    await page.getByText("Goal · accepted · revision "+(width===390 ? 2 : 4),{exact:true}).waitFor();
    assert.equal(await button("Correct goal").count(),1);
    assert.equal(await page.getByText("Superseded by revision 4",{exact:true}).count(),width===390 ? 1 : 2);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await button("Home").click();
    assert.equal(await question.inputValue(),"Keep this draft");
    await button("Chats").click();
    await page.locator("[data-chat-id]").filter({hasText:"Estio"}).first().click();
    await button("Open in Product · Import video").waitFor();
    await button("Add decision or goal").press("Enter");
    await area.getByText("Import video · Estio only · Product revision 1").waitFor();
    assert.equal(await area.getByLabel("Your decision").inputValue(),"");
    assert.equal(await area.getByLabel("Your reason").inputValue(),"");
    await area.getByLabel("Your decision").fill("Private draft");
    await page.keyboard.press("Escape");
    await area.waitFor({state:"hidden"});
    await button("Back to chats").click();
    await page.getByRole("combobox",{name:"Edition",exact:true}).selectOption("substo");
    await page.locator("[data-chat-id]").filter({hasText:"Substo"}).first().click();
    await button("Add decision or goal").press("Enter");
    await area.getByText("Import video · Substo only · Product revision 1").waitFor();
    assert.equal(await area.getByLabel("Your decision").inputValue(),"");
    await page.close();
  }
  assert.equal(await count(),12);
  const goalRows=await db.buildMemoryEvent.findMany({where:{kind:"goal"},orderBy:{position:"asc"}});
  assert.equal(goalRows[0].text,written);
  // A new unlinked question can surface the current guidance. Only the
  // owner can select the suggestion. That action never relinks the chat.
  const unlinked=randomUUID();
  const question="How should we import video and preserve human notes?";
  assert.equal((await post({action:"send",threadId:unlinked,turnId:randomUUID(),previous:null,
    model,app:"estio",question,product:null})).status,200);
  const {id,claim}=await relay(poll);
  const link={id,claim,thread:"fixture-general"};
  const {prompt}=await relay({...link,action:"release"});
  assert.ok(prompt.includes(updated.text) && prompt.includes(updated.reason));
  assert.ok(prompt.includes("Keep all original notes for every repeated import."));
  assert.ok(!prompt.includes(written) && !prompt.includes(draft.text));
  await relay({...link,action:"finish",run:"test-general",answer:"Use the latest guidance."});
  const {page}=await session(390);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.getByRole("textbox",{name:"Question",exact:true}).fill("Do not send me");
  await button("Chats").click();
  await page.locator('[data-chat-id="'+unlinked+'"]').click();
  await page.getByText("Guidance used · Import video").press("Enter");
  await page.getByText("Suggested match · At the time of this request").waitFor();
  assert.equal(await button("Add decision or goal").count(),0);
  await button("Select suggested product · Import video").press("Enter");
  await button("Add decision or goal").waitFor();
  assert.equal(await page.getByRole("combobox",{name:"Edition",exact:true}).inputValue(),"estio");
  await button("Home").click();
  assert.equal(await page.getByRole("textbox",{name:"Question",exact:true}).inputValue(),"Do not send me");
  await page.close();
  assert.equal((await db.buildChatTurn.findFirstOrThrow({where:{threadId:unlinked}})).productId,null);
  assert.equal(await count(),12);
  const staleReview=await status({...review,draft:{...draft,requestId:randomUUID(),text:"Save edits."}},200);
  sql("-c",`UPDATE "User" SET "firstName"='Updated' WHERE id='private-admin'`);
  await status({action:"approve-rule",draft:staleReview.draft,version:staleReview.version},409);
  assert.equal((await status(check,200)).current,false);
  assert.deepEqual(await status({action:"check-rule",draft:updated,version:correction.version},200),result);
  delete process.env.DEARBUILD_OWNER_PRODUCT_RULES_ENABLED;
  await status({action:"approve-rule",draft:staleReview.draft,version:staleReview.version},404);
  process.env.DEARBUILD_OWNER_PRODUCT_RULES_ENABLED="1";
  await status({...review,draft:{...draft,replaces:{...updated.replaces,recordId:"pilot-20261220-any"}}},400);
  assert.equal(await db.buildJob.count(),0);
  assert.equal(await db.buildChatTurn.count(),3);
  assert.equal(await relay(poll),null);
  // The ninth rule could itself be omitted, or displace another acceptance
  // depending on stable record order. Preview both without inserting either.
  const substoRule=(n:number)=>({...draft,target:{...target,app:"substo" as const},
    text:"Edition rule "+n,requestId:n.toString().padStart(8,"0")+"-0000-4000-8000-000000000000"});
  for (let n=1;n<=8;n++) {
    const next=await status({...review,draft:substoRule(n)},200);
    assert.deepEqual(next.impact,{entry:"included",shared:false,otherOmissions:0});
    await status({action:"approve-rule",draft:next.draft,version:next.version},200);
  }
  assert.deepEqual((await status({...review,draft:substoRule(9)},200)).impact,
    {entry:"withheld",shared:false,otherOmissions:0});
  assert.deepEqual((await status({...review,draft:substoRule(0)},200)).impact,
    {entry:"included",shared:false,otherOmissions:1});
  assert.equal(await count(),36);
  // Preview and real approval must agree when the three new events span pages.
  await fillFeedback(db,"estio-pilot",target.subjectId,"estio",255);
  const last = await status({...review,draft:{...draft,requestId:randomUUID(),text:"Save the original video title."}},200);
  assert.equal(last.impact.entry,"included");
  await status({action:"approve-rule",draft:last.draft,version:last.version},200);
  const saved = await status({action:"check-rule",draft:last.draft,version:last.version},200);
  assert.equal(saved.current,true);
  assert.equal(await count(),258+24);
  assert.equal(await relay(poll),null);
  assert.equal((await post({action:"send",threadId:randomUUID(),turnId:randomUUID(),previous:null,
    model,app:"estio",question,product:{id:target.subjectId,revision:1}})).status,200);
  const task = await relay(poll);
  const destination = {id:task.id,claim:task.claim,thread:"fixture-long-history"};
  const answer = await relay({...destination,action:"release"});
  for (const value of [last.draft.text,saved.recordId,"direct-original-"+last.draft.requestId,updated.text])
    assert.ok(answer.prompt.includes(value));
  assert.doesNotMatch(answer.prompt,/Private lunar telescope|Edition rule/);
  await relay({...destination,action:"finish",run:"test-long-history",answer:"Understood."});
  await fillFeedback(db,"estio-pilot",target.subjectId,"estio",510);
  const over = await status({...review,draft:{...draft,requestId:randomUUID(),text:"Keep the source link."}},200);
  assert.equal(over.impact.entry,"history-limit");
  await status({action:"approve-rule",draft:over.draft,version:over.version},409);
  assert.equal(await count(),510+24);
  const {page:full}=await session(390);
  full.setDefaultTimeout(7500);
  await full.getByRole("combobox",{name:"Edition",exact:true}).selectOption("estio");
  await full.getByRole("button",{name:"Product",exact:true}).click();
  await full.getByRole("button",{name:/^Import video/}).first().click();
  await full.getByRole("button",{name:"Add decision or goal"}).click();
  const dialog=full.getByRole("dialog");
  await dialog.getByLabel("Your decision").fill(over.draft.text);
  await dialog.getByLabel("Your reason").fill(over.draft.reason);
  await dialog.getByRole("button",{name:"Review decision"}).click();
  await dialog.getByRole("alert").filter({hasText:/history limit/}).waitFor();
  assert.ok(await dialog.getByRole("button",{name:"Approve decision"}).isDisabled());
  await dialog.getByRole("button",{name:"Edit"}).click();
  assert.equal(await dialog.getByLabel("Your decision").inputValue(),over.draft.text);
  await full.close();
  // The edition can run out of room even when a new feature has no events.
  // The 24 Substo events must not count against Estio's 4,096.
  const others=await db.$queryRaw<{id:string;name:string}[]>`
    SELECT id,spec->>'name' AS name FROM "BuildNode" WHERE "projectId"='estio-pilot'
    AND id<>${target.subjectId} AND spec->>'app' IN ('estio','both') AND spec ? 'productIdentity'
    AND spec->>'kind'='feature' ORDER BY id LIMIT 9`;
  assert.equal(others.length,9);
  for(const item of others.slice(0,7))
    await fillFeedback(db,"estio-pilot",item.id,"estio",item===others[6]?511:512);
  const another=(i:number)=>({...draft,requestId:randomUUID(),name:others[i].name,
    target:{...target,subjectId:others[i].id}});
  const fits=await status({...review,draft:another(7)},200);
  const race=await status({...review,draft:another(8)},200);
  assert.equal(fits.impact.entry,"included");
  await status({action:"approve-rule",draft:fits.draft,version:fits.version},200);
  await status({action:"approve-rule",draft:race.draft,version:race.version},409);
  assert.equal((await status({...review,draft:race.draft},200)).impact.entry,"history-limit");
  assert.equal((await status({action:"check-rule",draft:fits.draft,version:fits.version},200)).current,true);
  await db.buildProjectMember.updateMany({data:{role:"REVIEWER"}});
  await status(check,403);
  assert.equal(await count(),4096+24);
});
