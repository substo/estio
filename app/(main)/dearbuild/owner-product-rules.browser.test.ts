import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readRuleResult, type RuleDraft } from "@/lib/build/pilot/rule-api";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("a pilot owner reviews and corrects one edition's guidance without giving chat write authority",
  {skip:!bin,timeout:90000}, async t => {
  const {db,prepare,relay,poll,model,post,sql}=await taskWorkspace(t,bin!);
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
  process.env.DEARBUILD_OWNER_PRODUCT_RULES_ENABLED="1";
  await status({...review,draft:{...draft,target:{...target,app:"both"}}},400);
  await status({...review,draft:{...draft,thread:randomUUID()}},400);
  await status({...review,draft:{...draft,target:{...target,nodeRevision:2}}},409);
  await status({...review,draft:{...draft,name:"Wrong"}},409);
  const proposed=readRuleResult(review,await status(review,200));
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
  const updated={...draft,requestId:randomUUID(),text:"Keep one copy and preserve human notes.",
    replaces:{recordId:a.recordId,revision:2,text:draft.text,reason:draft.reason}};
  const correction=await status({...review,draft:updated},200);
  const result=await status({action:"approve-rule",draft:updated,version:correction.version},200);
  assert.equal(result.recordId,a.recordId);
  assert.equal(result.revision,4);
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
  await db.buildProjectMember.updateMany({data:{role:"REVIEWER"}});
  await status(check,403);
  assert.equal(await count(),6);
});
