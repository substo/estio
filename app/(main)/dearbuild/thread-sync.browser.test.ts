import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {taskWorkspace} from "./owner-task.test.fixture";
import {defaults,reportText} from "@/lib/build/chat-task";
import {syncHeader,syncJob,syncView,type SyncCommand} from "@/lib/build/thread-sync";
import {scanThreads} from "../../../scripts/build/thread-sync";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("Work reconciles a superseded plan only against confirmed publication", {skip:!bin,timeout:65000},async t=>{
  const {post,relay,session,poll,sql,secret,web,db,plannerModel:model}=await taskWorkspace(t,bin!);
  sql("-f","prisma/migrations/20261224090000_dearbuild_tracked_threads/migration.sql");
  sql("-f","prisma/migrations/20261224150000_dearbuild_thread_sync/migration.sql");
  sql("-f","prisma/migrations/20261224170000_dearbuild_project_threads/migration.sql");
  sql("-f","prisma/migrations/20261224180000_dearbuild_thread_knowledge/migration.sql");
  sql("-f","prisma/migrations/20261226090000_dearbuild_history/migration.sql");
  sql("-f","prisma/migrations/20261231160000_dearbuild_launch_import/migration.sql");
  sql("-f","prisma/migrations/20261231170000_dearbuild_launch_outcomes/migration.sql");
  sql("-f","prisma/migrations/20261231190000_dearbuild_thread_review/migration.sql");
  sql("-f","prisma/migrations/20261231200000_dearbuild_background/migration.sql");
  const {POST}=await import("../../api/build/chat-relay/route");
  const worker=async()=>await (await POST(new Request("https://estio.co/api/build/chat-relay",{
    method:"POST",headers:{host:"estio.co",authorization:"Bearer "+secret,"content-type":"application/json",[syncHeader]:"v1"},
    body:JSON.stringify(poll)
  }))).json();
  const send=(command:SyncCommand)=>post({action:"threads",command});
  const read=async()=>syncView.parse(await (await send({kind:"read"})).json());
  const head="7".repeat(40),other="6".repeat(40);
  const release={revision:head,buildId:"blue",slot:"blue",fingerprint:"a".repeat(64),at:"2026-12-21T11:00:00+00:00"} as const;
  await web.publish(release,{...release,revision:"8".repeat(40),slot:"green",buildId:"green",at:"2026-12-21T10:00:00+00:00"});
  await relay(poll);
  const id=randomUUID(),thread="mcp:launch:"+"a".repeat(64),replacement=randomUUID(),projectId=randomUUID();
  const options={execution:"adaptive",mode:"review",models:defaults,push:false};
  const prompt={action:"send",threadId:id,turnId:randomUUID(),previous:null,app:"estio",model,question:"Original shortcut",product:null,
    task:{stage:"plan",planner:true,options}};
  assert.equal((await post(prompt)).status,200);
  const result={what:"Home link",why:"Find changes",how:"Open Work",checks:"Phone",steps:[],ok:true};
  const push={stage:"push",index:0,steps:[{title:"Home link",difficulty:"easy"}],route:"sol-low",automatic:false,options,result,head,declined:true};
  sql("-c",`UPDATE "BuildChatTurn" SET status='answered',answer='Plan',"t3Thread"='${thread}',"t3Run"='run1';
    INSERT INTO "BuildChatTurn" (id,"threadId","projectId","userId","ownerVersion","accountVersion",ordinal,app,model,policy,question,evidence,status,workflow,"t3Thread")
    SELECT gen_random_uuid(),"threadId","projectId","userId","ownerVersion","accountVersion",2,app,model,policy,'Adjust','', 'uncertain',workflow,"t3Thread"
    FROM "BuildChatTurn" WHERE ordinal=1;
    INSERT INTO "BuildChatTurn" (id,"threadId","projectId","userId","ownerVersion","accountVersion",ordinal,app,model,policy,question,evidence,status,workflow,"t3Thread","t3Run",answer)
    SELECT gen_random_uuid(),'${replacement}',"projectId","userId","ownerVersion","accountVersion",1,app,model,policy,'Replacement shortcut','', 'answered',
      '${JSON.stringify(push)}','mcp:launch:${"b".repeat(64)}','run2','${reportText(result)}' FROM "BuildChatTurn" WHERE ordinal=1;`);
  const original={threadId:thread,projectId,parentThreadId:null,createdBy:"agent",creationSource:"mcp",title:"Original",latestRunId:"run1",
    updatedAt:new Date().toISOString(),snoozed:false,pinned:false,blockedOnThreadWait:false,waitingForInput:false,pendingBackgroundTasks:[],settled:false,status:"completed"};
  const external=randomUUID();
  const rows=[original,{...original,threadId:external,title:"Separate request",createdBy:"user",link:`https://app.t3.codes/threads/${randomUUID()}/${external}`}];
  const mac=async()=>({projectId,threads:rows,nextCursor:null});
  const {page}=await session(390);
  page.setDefaultTimeout(12000);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.getByRole("region",{name:"Ask AI requests"}).getByRole("button",{name:/Original shortcut/}).click();
  await button("Review delivery in Work").press("Enter",{timeout:3500});
  const detail=page.getByRole("region",{name:"Thread overview"});
  await detail.getByRole("heading",{name:"Original shortcut"}).waitFor();
  assert.ok(await detail.getByRole("heading",{level:2}).evaluate(h=>h===document.activeElement));
  await detail.getByRole("region",{name:"Task history"}).waitFor();

  await detail.getByText("Checking T3…",{exact:true}).waitFor();
  const job=syncJob.parse(await worker());
  assert.equal(job.instruction,null);
  assert.equal(await worker(),null);
  const items=await scanThreads({directory:"",projectId,checkout:""},job,mac);
  assert.equal(items.length,2);
  assert.deepEqual(await relay({action:"sync-result",sync:job.sync,items,verified:false}),{ok:true});
  const v=await read();
  const cmd={kind:"settle",id,revision:v.revision,version:items[0].version,replacement:other} as const;
  assert.equal((await send(cmd)).status,409);
  await detail.getByRole("button",{name:"Link published replacement"}).click();
  assert.ok(await button("Confirm settlement").isDisabled());
  await button("Cancel").click();
  await detail.getByRole("button",{name:/Back to Work/}).click();
  await page.waitForFunction(()=>document.activeElement?.getAttribute("aria-label")==="Find a thread");
  await page.getByText("Separate request",{exact:true}).waitFor();
  assert.equal(await worker(),null,"Opening and cancelling the review must never send a command");
  const tracked=async()=>await (await post({action:"tracked",command:{kind:"list"}})).json();
  assert.equal((await tracked())[0].app,"project");
  assert.equal((await tracked())[0].threadId,external);
  const title=page.getByRole("button",{name:/Original shortcut/});
  assert.equal(await title.count(),1);
  await button("Board").click();
  await page.getByLabel("Work source").selectOption("T3 Code");
  await page.getByText("Separate request",{exact:true}).waitFor();
  assert.equal(await title.count(),0);
  await page.getByLabel("Work source").selectOption("");
  await button("List").click();
  await page.getByLabel("Find a thread").fill("Original shortcut");
  await title.click();
  await button("Link published replacement").waitFor();
  // Review again from the chat. The new page must check T3 again before enabling a change.
  await button("Open chat").click();
  await button("Review delivery in Work").click();
  await detail.getByText("Checking T3…",{exact:true}).waitFor();
  const recheck=syncJob.parse(await worker());
  assert.equal(recheck.instruction,null);
  assert.ok(await detail.getByRole("button",{name:"Link published replacement"}).isDisabled());
  assert.deepEqual(await relay({action:"sync-result",sync:recheck.sync,items,verified:false}),{ok:true});
  await detail.getByRole("button",{name:"Link published replacement"}).click();
  assert.ok(await button("Confirm settlement").isDisabled());
  await page.getByLabel("Which published change",{exact:false}).selectOption(head);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await button("Confirm settlement").click();
  await detail.getByText("Checking T3…",{exact:true}).waitFor();
  const task=syncJob.parse(await worker());
  assert.equal(task.instruction?.target?.thread,thread);
  const check={action:"sync-check",sync:task.sync};
  assert.deepEqual(await relay(check),task);
  assert.equal(await relay(check),null);
  const receipt={action:"sync-result",sync:task.sync,items:[{...items[0],settled:true},items[1]],verified:true};
  assert.deepEqual(await relay(receipt),{ok:true});
  assert.equal(await relay(receipt),null);
  assert.equal((await send({...cmd,replacement:head})).status,409);
  await page.getByText(/Replaced by 777777777/).filter({visible:true}).waitFor();
  assert.equal((await read()).result,"verified");
  assert.deepEqual(await db.$queryRaw`SELECT status, workflow->>'declined' AS closed FROM "BuildChatTurn" WHERE ordinal=2`,[{status:"uncertain",closed:"true"}]);
  assert.equal(await worker(),null);
  const [{revision}]=await tracked();
  assert.equal((await post({action:"tracked",command:{kind:"remove",threadId:external,revision}})).status,200);
  sql("-c",`UPDATE "BuildThreadSync" SET checked=now()-interval '61 seconds'`);
  const background=syncJob.parse(await worker());
  assert.equal(background.instruction,null);
  assert.deepEqual(await relay({...receipt,sync:background.sync,verified:false}),{ok:true});
  assert.equal((await tracked()).length,0,"Background refresh respects removal");
  await send({kind:"scan"});
  const pending=syncJob.parse(await worker());
  sql("-c",`UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='private-admin'`);
  assert.equal(await relay({...receipt,sync:pending.sync}),null);
  assert.equal((await send({kind:"read"})).status,403);
});
