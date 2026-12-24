import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { taskWorkspace } from "./owner-task.test.fixture";
import { inspectTrackedThread } from "../../../scripts/build/tracked-threads";
import { parseThreadLink, trackingHeader, trackingList } from "@/lib/build/tracked-threads";

const projectId=randomUUID(),threadId=randomUUID(),environment=randomUUID();
const thread={projectId,threadId,title:"Review navigation",link:`[Review navigation](t3-thread://v2/${environment}/${threadId})`,
  createdBy:"user",parentThreadId:null,model:"gpt-6.2-sol",branch:"work/current",archived:false,
  settled:false,pinned:true,snoozed:false,status:"completed",runCount:4,pendingRequestCount:0,updatedAt:new Date().toISOString()};
const list={projectId,nextCursor:null,threads:[thread]};
const snapshot=()=>inspectTrackedThread(projectId,threadId,async(name,args)=>{
  if(name==="t3_thread_list") return list;
  assert.equal(name,"t3_thread_read");
  assert.deepEqual(args,{threadId,view:"messages",limit:1,runLimit:1,maxCharsPerItem:1});
  return {thread,items:[{text:"private"}]};
});

test("only owner-selected project metadata passes through the Mac",async()=>{
  assert.equal(parseThreadLink(thread.link)?.threadId,threadId);
  assert.equal(parseThreadLink("https://example.com/"+threadId),undefined);
  const item=await snapshot();
  assert.equal(item?.runs,4);
  assert.equal(item?.pinned,true);
  assert.ok(!JSON.stringify(item).includes("private"));
  for(const other of [{projectId:"other"},{createdBy:"agent"},{parentThreadId:"child"},{readOnly:true}]) {
    const result=await inspectTrackedThread(projectId,threadId,async name=>{
      assert.equal(name,"t3_thread_list");
      return {...list,threads:[{...thread,...other}]};
    });
    assert.equal(result,null);
  }
  for(const other of [{threadId:randomUUID()},{projectId:"other"},{link:"javascript:alert(1)"}])
    assert.equal(await inspectTrackedThread(projectId,threadId,async name=>name==="t3_thread_list"?list:{thread:{...thread,...other}}),null);
});

test("the Mac reads the exact T3 HTTPS thread link and rejects lookalikes",async()=>{
  const read=(link:string)=>inspectTrackedThread(projectId,threadId,async name=>
    name==="t3_thread_list" ? list : {thread:{...thread,link}});
  const url=`https://app.t3.codes/threads/${environment}/${threadId}`;
  assert.deepEqual(await read(url),await snapshot());
  for(const other of [url.replace("https:", "http:"),url.replace("codes/", "codes.invalid/"),
    url.replace("threads/", "other/"),url+"?other",url.replace(threadId,randomUUID())]) {
    assert.equal(await read(other),null);
  }
});

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("track outside work, verify receipt, save a blocker and draft a separate Review plan", {skip:!bin,timeout:65000},async t=>{
  const {post,relay,session,poll,sql,secret}=await taskWorkspace(t,bin!);
  const {libraryDraftOwner}=await import("@/lib/build/library-draft-owner");
  assert.equal(await libraryDraftOwner("clerk"),true);
  assert.equal(await libraryDraftOwner("other"),false);
  sql("-f","prisma/migrations/20261224090000_dearbuild_tracked_threads/migration.sql");
  sql("-f","prisma/migrations/20261224150000_dearbuild_thread_sync/migration.sql");
  sql("-f","prisma/migrations/20261224170000_dearbuild_project_threads/migration.sql");
  const {POST}=await import("../../api/build/chat-relay/route");
  const inspect=async()=>await (await POST(new Request("https://estio.co/api/build/chat-relay",{
    method:"POST",headers:{host:"estio.co",authorization:"Bearer "+secret,"content-type":"application/json",[trackingHeader]:"v1"},
    body:JSON.stringify(poll)
  }))).json();
  const track=(command:unknown)=>post({action:"tracked",command});
  const read=async()=>trackingList.parse(await (await track({kind:"list"})).json());
  assert.equal(await relay(poll),null);
  const {page}=await session(390);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("Work").click();
  await page.getByText("Find older T3 thread").click();
  await page.getByLabel("T3 thread ID or link").fill(thread.link);
  await button("Track task").click();
  await page.locator("summary").filter({hasText:threadId}).click();
  await page.getByText("Checking with the Mac…").waitFor();
  assert.equal((await track({kind:"add",threadId,app:"project"})).status,200);
  assert.equal((await track({kind:"add",threadId,app:"substo"})).status,409);
  assert.equal((await read()).length,1);
  assert.equal(await relay(poll),null);
  const ticket=await inspect();
  assert.equal(ticket.inspect,threadId);
  assert.equal(await inspect(),null);
  const receipt={...ticket,action:"tracked-result",snapshot:await snapshot()};
  assert.equal(await relay({...receipt,claim:randomUUID()}),null);
  assert.deepEqual(await relay(receipt),{ok:true});
  assert.equal(await relay(receipt),null);
  await button("Reload list").click();
  await page.getByText(/Run finished/).waitFor();
  assert.equal(await page.getByLabel("Task status").inputValue(),"open");
  assert.equal(await page.getByRole("link",{name:"Open in T3 Code"}).getAttribute("href"),`t3-thread://v2/${environment}/${threadId}`);
  const original=(await read())[0];
  await page.getByLabel("Task status").selectOption("blocked");
  await page.getByLabel("Next step").fill("Check layout on phones");
  await button("Save status").click();
  await page.getByText("Project · Blocked",{exact:true}).waitFor();
  assert.equal((await track({kind:"remove",threadId,revision:original.revision})).status,409);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.getByLabel("Follow-up edition").selectOption("estio");
  await button("Draft follow-up plan").click();
  await button("Create plan").waitFor();
  assert.match(await page.getByRole("textbox",{name:"Question",exact:true}).inputValue(),/Check layout on phones/);
  assert.equal(await page.getByRole("combobox",{name:"Task mode"}).inputValue(),"review");
  assert.equal((await read())[0].outcome,"blocked");
  assert.equal(await relay(poll),null);
  const {page:desktop}=await session(1440);
  await desktop.getByRole("button",{name:"Work",exact:true}).click();
  await desktop.locator("summary").filter({hasText:"Review navigation"}).press("Enter");
  await desktop.getByText("Project · Blocked",{exact:true}).waitFor();
  await desktop.getByRole("button",{name:"Check T3 status"}).click();
  await desktop.getByText("Checking with the Mac…").waitFor();
  const again=await inspect();
  assert.equal(again.inspect,threadId);
  sql("-c",`UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='private-admin'`);
  assert.equal(await libraryDraftOwner("clerk"),false);
  assert.equal(await relay({...receipt,...again}),null);
  assert.equal((await track({kind:"list"})).status,403);
});
