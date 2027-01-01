import test from "node:test";
import assert from "node:assert/strict";
import { taskWorkspace } from "./owner-task.test.fixture";
import { chatSnapshot } from "@/lib/build/owner-chat-api";
import { routeIds } from "@/lib/build/chat-task";

const bin = process.env.DEARBUILD_TEST_PG_BIN;

test("Mac reports command access separately from the owner's preferred workflow", { skip: !bin }, async t => {
  const {session,post,poll,relay,db,sql}=await taskWorkspace(t,bin!);
  // An offline check also checks for background analysis before it reports a lost Mac.
  for(const name of ["20261224090000_dearbuild_tracked_threads","20261224150000_dearbuild_thread_sync",
    "20261224170000_dearbuild_project_threads","20261224180000_dearbuild_thread_knowledge","20261226090000_dearbuild_history","20261231160000_dearbuild_launch_import","20261231170000_dearbuild_launch_outcomes","20261231190000_dearbuild_thread_review","20261231200000_dearbuild_background"])
    sql("-f","prisma/migrations/"+name+"/migration.sql");
  await relay(poll);
  const {page}=await session(390);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("Settings").click();
  await page.getByText("New tasks · Access unreported",{exact:true}).waitFor({timeout:5000});
  await relay(poll,"full-access");
  await button("Check connection").press("Enter");
  await page.getByText("New tasks · Full access",{exact:true}).waitFor({timeout:5000});
  await page.getByText(/outside the checkout/).first().waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
  // Older pages cannot parse the optional field. The owner endpoint has no
  // request field that can assert access or change the relay.
  assert.equal((await (await post({action:"list"},"v3")).json()).newTaskAccess,undefined);
  assert.equal((await post({action:"list",newTaskAccess:"full-access"},"v3")).status,400);
  const empty={online:true,models:[],threads:[],thread:null,routes:routeIds,newTaskAccess:"full-access"};
  for(const incompatible of [{online:false},{routes:[]},{newTaskAccess:"auto"},{relayIssue:"upgrade"}])
    assert.equal(chatSnapshot.safeParse({...empty,...incompatible}).success,false);
  await relay(poll,"approval-required");
  await button("Check connection").click();
  await page.getByText("New tasks · Supervised",{exact:true}).waitFor({timeout:5000});
  assert.equal(await page.getByText("New tasks · Full access",{exact:true}).count(),0);
  await db.$executeRaw`UPDATE "BuildChatRelay" SET "seenAt"=clock_timestamp()-interval '43 seconds'`;
  await button("Check connection").click();
  await page.getByText("Connection needs a check",{exact:true}).waitFor({timeout:5000});
  assert.equal(await page.getByText(/New tasks ·/).count(),0);
  await db.$executeRaw`UPDATE "BuildChatRelay" SET "seenAt"=clock_timestamp()+interval '1 minute'`;
  assert.equal((await (await post({action:"list"},"v3")).json()).online,false);
  await db.$executeRaw`UPDATE "BuildChatRelay" SET "seenAt"=clock_timestamp()-interval '46 seconds'`;
  await button("Check connection").click();
  await page.getByText("Mac offline",{exact:true}).waitFor({timeout:5000});
  assert.equal(await page.getByText(/New tasks ·/).count(),0);
  await relay(poll);
  await button("Check connection").click();
  await page.getByText("New tasks · Access unreported",{exact:true}).waitFor({timeout:5000});
  assert.equal(await db.buildChatTurn.count(),0);
});
