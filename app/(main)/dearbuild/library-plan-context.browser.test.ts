import test from "node:test";
import assert from "node:assert/strict";
import {origin} from "./offline-browser";
import {taskWorkspace} from "./owner-task.test.fixture";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
const id="pilot-20261220-studio-source-import";

test("offline review retains its target, ignores an old success and closes on a late denial",
  {skip:!bin,timeout:60000},async t=>{
  const {session,relay,poll,sql,db}=await taskWorkspace(t,bin!);
  for(const name of ["20261224090000_dearbuild_tracked_threads","20261224150000_dearbuild_thread_sync",
    "20261224170000_dearbuild_project_threads","20261224180000_dearbuild_thread_knowledge","20261226090000_dearbuild_history","20261231160000_dearbuild_launch_import","20261231170000_dearbuild_launch_outcomes","20261231190000_dearbuild_thread_review","20261231200000_dearbuild_background"])
    sql("-f","prisma/migrations/"+name+"/migration.sql");
  assert.equal(await relay(poll),null);
  sql("-c",`UPDATE "BuildChatRelay" SET "seenAt"=now()-interval '65 seconds'`);
  const {page}=await session(390);
  page.setDefaultTimeout(7500);
  await page.getByText(/The Mac relay is offline/).first().waitFor();
  await page.evaluate(()=>location.hash="#plan-studio.library.add-source");
  const target=page.getByRole("region",{name:"Library selection"});
  const feature=target.getByRole("combobox",{name:"Product context"});
  await feature.selectOption({label:"Import video · revision 1"});
  const collect:import("playwright").Route[]=[];
  const held=[Promise.withResolvers<void>(),Promise.withResolvers<void>()];
  await page.route(origin+"/api/build/product-memory",route=>{
    if(collect.length>=2 || route.request().postDataJSON().action!=="overview") return route.fallback();
    collect.push(route);
    held[collect.length-1].resolve();
  });
  const check=target.getByRole("button",{name:"Check decisions and work"});
  await check.click();
  await target.getByText("Loading product overview…").waitFor();
  await held[0].promise;
  await feature.selectOption({label:"Library search · revision 1"});
  await check.click();
  await target.getByText("Loading product overview…").waitFor();
  await held[1].promise;
  assert.equal(collect.length,2);
  assert.equal(collect[0].request().postDataJSON().target.id,id);
  await collect[0].fallback();
  await target.getByRole("button",{name:"Prepare review plan"}).click();
  await page.getByRole("button",{name:"Remove product context: Library search"}).waitFor();
  const question=page.getByRole("textbox",{name:"Question",exact:true});
  assert.match(await question.inputValue(),/Add source in the Library header/);
  const submit=page.getByRole("button",{name:"Create plan",exact:true});
  await question.fill((await question.inputValue())+"Review the action.");
  assert.ok(await submit.isDisabled());
  assert.equal(await relay(poll),null);
  await page.getByRole("button",{name:"Check connection",exact:true}).first().click();
  await page.getByRole("button",{name:"Create plan",exact:true,disabled:false}).waitFor();
  await collect[1].fulfill({status:403,json:{error:"Private denial"}});
  await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
  assert.equal(await question.count(),0);
  assert.equal(await db.buildChatTurn.count(),0);
});
