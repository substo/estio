import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {taskWorkspace,trackingTables} from "./owner-task.test.fixture";
const bin=process.env.DEARBUILD_TEST_PG_BIN;

test("native Chats and Work resolve the same private conversation outside the latest page",{skip:!bin,timeout:65000},async t=>{
  const {post,relay,session,poll,sql,model}=await taskWorkspace(t,bin!);
  trackingTables(sql);
  await relay(poll);
  const title="How can I review recent invoices?",threadId=randomUUID();
  assert.equal((await post({action:"send",threadId,turnId:randomUUID(),previous:null,question:title,
    app:"estio",product:null,model})).status,200);
  sql("-c",`UPDATE "BuildChatTurn" SET status='answered',answer='Open the invoices list.',
    "t3Thread"='mcp:launch:${"f".repeat(64)}',"t3Run"='${randomUUID()}'`);
  await post({action:"threads",command:{kind:"scan"}});
  const inventory=[{source:"app",id:threadId,title,settled:true,version:"e".repeat(64),state:"finished",updated:new Date().toISOString()}];
  sql("-c",`UPDATE "BuildThreadSync" SET inventory='${JSON.stringify(inventory)}',checked=now(),requested=NULL`);
  const {page}=await session(1440);
  page.setDefaultTimeout(7500);
  await page.getByRole("button",{name:"Chats",exact:true}).click();
  await page.getByRole("checkbox",{name:"Show settled"}).waitFor();
  assert.equal(await page.locator("[data-chat-id]").count(),0);
  await page.getByRole("checkbox",{name:"Show settled"}).check();
  await page.locator('[data-chat-id="'+threadId+'"]').click();
  await page.getByRole("region",{name:"Conversation",exact:true}).getByText("Open the invoices list.").waitFor();
  assert.equal(new URL(page.url()).hash,"#!chats/"+threadId);
  await page.goBack();
  await page.getByRole("heading",{name:"Chats",exact:true}).waitFor();
  await page.goForward();
  await page.getByRole("heading",{name:title}).waitFor();
  sql("-c",`INSERT INTO "BuildChatTurn" (id,"threadId","projectId","userId","ownerVersion","accountVersion",
    ordinal,app,model,policy,question,evidence,updated,status)
    SELECT gen_random_uuid(),gen_random_uuid(),"projectId","userId","ownerVersion","accountVersion",1,app,model,policy,
      'Newer chat '||n,'',updated+interval '1 second','blocked' FROM "BuildChatTurn", generate_series(1,51) n`);
  await page.reload();
  const link=(name:string)=>page.getByRole("link",{name});
  await link("View in Work").click();
  const detail=page.getByRole("region",{name:"Thread overview"});
  await detail.getByText("Open the invoices list.").waitFor();
  assert.equal(new URL(page.url()).hash,"#!work/chat/"+threadId);
  await page.reload();
  await detail.getByText("Open the invoices list.").waitFor();
  await link("View in Chats").click();
  await page.getByRole("heading",{name:title}).waitFor();
  await page.getByRole("button",{name:"Back to chats"}).click();
  await page.getByRole("heading",{name:"Chats",exact:true}).waitFor();
  await page.evaluate(id=>{location.hash="#!chats/"+id;},randomUUID());
  await page.getByText(/Conversation unavailable in this view/).waitFor();
  assert.equal(await page.getByText("Open the invoices list.").count(),0);
  assert.equal(await relay(poll),null);
});
