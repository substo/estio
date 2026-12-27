import assert from "node:assert/strict";
import test from "node:test";
import {reportText, type Report} from "@/lib/build/chat-task";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const request="Compare Companies and Deals.";

test("Review plan can handle multiple products and an existing task takes priority over a new choice",
  {skip:!bin,timeout:60000}, async t=>{
  const {session,relay,poll,db}=await taskWorkspace(t,bin!);
  assert.equal(await relay(poll),null);
  const {page}=await session(1280);
  page.setDefaultTimeout(7500);
  const mode=page.getByRole("combobox",{name:"Task mode"});
  await page.getByRole("textbox",{name:"Question",exact:true}).fill(request);
  await page.getByRole("combobox",{name:"Chat edition"}).selectOption("estio");
  await mode.selectOption("auto");
  await page.getByRole("checkbox",{name:/Push the task branch/}).check();
  await page.getByRole("button",{name:"Start autonomous task"}).click();
  const chooser=page.getByRole("combobox",{name:"Product for this task"});
  await chooser.waitFor();
  const search = page.getByRole("searchbox", {name:"Search by product name or area"});
  await search.fill("no matching product");
  await search.press("Tab");
  const clear = page.getByRole("button", {name:"Clear filter"});
  assert.ok(await clear.evaluate(button => button === document.activeElement));
  await clear.press("Enter");
  assert.equal(await search.inputValue(), "");
  assert.ok(await search.evaluate(field => field === document.activeElement));
  await search.fill("Companies");
  await search.press("Tab");
  await clear.press("Tab");
  assert.ok(await chooser.evaluate(field => field === document.activeElement));
  await chooser.press("c");
  await page.getByRole("button",{name:"Remove product context: Companies"}).waitFor();
  await page.getByRole("button",{name:"Remove product context: Companies"}).click();
  assert.equal(await db.buildChatTurn.count(),0);
  await mode.selectOption("review");
  assert.equal(await chooser.count(),0);
  await page.getByRole("button",{name:"Create plan"}).click();
  await page.getByText("Waiting for the Mac…").first().waitFor();
  const job=await relay(poll);
  assert.equal(job.workflow.options.mode,"review");
  assert.equal(job.workflow.options.push,false);
  const ticket={id:job.id,claim:job.claim,thread:"review-products"};
  const result:Report={
    ok:true,what:"Compare products",why:"Find shared fields",how:"Check names",checks:"Compare both tables",
    steps:[{title:"Check names",difficulty:"easy"}],
    modelPlan:{steps:[{route:"sol-low",reason:"One field",delegate:false}],
      verify:{route:"sol-high",reason:"Check both products"}},
  };
  await relay({...ticket,action:"release"});
  await relay({...ticket,action:"finish",run:"review",answer:reportText(result),completion:{head:"b".repeat(40),result}});
  const other=(await session(390)).page;
  other.setDefaultTimeout(7500);
  await other.getByRole("textbox",{name:"Question",exact:true}).fill(request);
  await other.getByRole("combobox",{name:"Chat edition"}).selectOption("estio");
  await other.getByRole("combobox",{name:"Task mode"}).selectOption("auto");
  await other.getByRole("button",{name:"Start autonomous task"}).click();
  await other.getByRole("button",{name:"Open existing task"}).waitFor();
  assert.equal(await other.getByRole("combobox",{name:"Product for this task"}).count(),0);
  assert.equal(await db.buildChatTurn.count(),1);
});
