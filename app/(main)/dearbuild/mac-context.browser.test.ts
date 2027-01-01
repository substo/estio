import test from "node:test";
import assert from "node:assert/strict";
import {createHash,randomBytes} from "node:crypto";
import {execFileSync} from "node:child_process";
import {createServer} from "node:http";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {StdioClientTransport} from "@modelcontextprotocol/sdk/client/stdio.js";
import {taskWorkspace} from "./owner-task.test.fixture";
import {contextView,contextUrl,readerHeader} from "@/lib/build/context-api";
import {taskAccessHeader} from "@/lib/build/owner-chat-api";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("Work pairs only the current Mac and revokes an already running T3 reader without a clipboard",{
  skip:!bin || process.platform!=="darwin",timeout:120000
},async t=>{
  const dir=await mkdtemp(join(tmpdir(),"dearbuild-reader-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  // A separate compile-time variant has no Keychain code or external URL.
  const command=join(dir,"reader");
  execFileSync("swiftc",["-parse-as-library","-D","DEARBUILD_READER_TEST","-module-cache-path",join(dir,"modules"),
    "scripts/build/mac-context.swift","-o",command]);
  const key="dbctx_"+randomBytes(32).toString("hex");
  const reader=execFileSync(command,["--prepare"],{env:{NODE_ENV:"test",FIXTURE_KEY:key},encoding:"utf8"}).trim();
  assert.equal(reader,createHash("sha256").update(key).digest("hex"));
  const {post,relay,poll,session,sql,prepare,digest,decisions,secret}=await taskWorkspace(t,bin!);
  for(const name of ["20261224090000_dearbuild_tracked_threads","20261224150000_dearbuild_thread_sync",
    "20261224170000_dearbuild_project_threads","20261224180000_dearbuild_thread_knowledge",
    "20261226090000_dearbuild_history","20261231160000_dearbuild_launch_import","20261231170000_dearbuild_launch_outcomes","20261231190000_dearbuild_thread_review","20261231200000_dearbuild_background","20261226100000_dearbuild_context"])
    sql("-f","prisma/migrations/"+name+"/migration.sql");
  const {POST}=await import("../../api/build/context/route");
  const worker=await import("../../api/build/chat-relay/route");
  const advertise=(id:string,access="full-access")=>worker.POST(new Request("https://estio.co/api/build/chat-relay",{
    method:"POST",headers:{host:"estio.co",authorization:"Bearer "+secret,"content-type":"application/json",
      [taskAccessHeader]:access,[readerHeader]:id},body:JSON.stringify(poll)}));
  const grant=(command:unknown)=>post({action:"project-context",command});
  const state=async()=>contextView.parse(await (await grant({kind:"status"})).json());
  assert.equal((await advertise(reader,"approval-required")).status,400);
  assert.equal((await advertise("bad")).status,400);
  assert.equal((await advertise(reader)).status,200);
  assert.equal((await state()).mac,"available");
  await relay(poll,"full-access");
  assert.equal((await state()).mac,undefined);
  await advertise(reader);
  const stale=await state();
  sql("-c",`UPDATE "BuildChatRelay" SET "seenAt"=now()-interval '46 seconds'`);
  assert.equal((await grant({kind:"pair-mac",revision:stale.revision})).status,409);
  await advertise(randomBytes(32).toString("hex"));
  const {page}=await session(390);
  page.setDefaultTimeout(10000);
  await page.evaluate(()=>Object.defineProperty(navigator,"clipboard",{value:undefined}));
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("Work").click();
  await page.getByText("Context for new T3 chats",{exact:true}).press("Enter");
  await button("Connect this Mac").waitFor();
  await advertise(reader);
  await button("Connect this Mac").click();
  await page.getByText(/The connection changed/).waitFor();
  assert.equal((await state()).expires,null);
  await button("Refresh key status").click();
  await button("Connect this Mac").press("Enter");
  await page.getByText(/Mac access expires/).waitFor();
  const live=await state();
  assert.equal(live.mac,"paired");
  assert.ok(!JSON.stringify(live).includes(reader));
  assert.equal((await grant({kind:"pair-mac",revision:live.revision})).status,409);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.ok(!(await page.content()).includes(key));
  const rule="Use one shared Location for CRM and Studio.";
  assert.equal((await prepare({action:"approve-decision",digest,decisionId:decisions[0].id,text:rule,
    reason:"Keep business access consistent across the customer workspace."})).status,200);
  let redirect=false,followed=false;
  const server=createServer(async(req,res)=>{
    if(req.url!=="/api/build/context"){followed=true;res.writeHead(404).end();return;}
    if(redirect){res.writeHead(307,{location:"/other"}).end();return;}
    const bytes:Buffer[]=[];
    for await(const chunk of req) bytes.push(chunk);
    const response=await POST(new Request(contextUrl,{method:"POST",body:Buffer.concat(bytes),
      headers:{host:"estio.co",authorization:req.headers.authorization??"","content-type":req.headers["content-type"]??"",
        accept:req.headers.accept??""}}));
    res.writeHead(response.status,Object.fromEntries(response.headers)).end(await response.text());
  });
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>{server.close();server.closeAllConnections();});
  const address=server.address();
  assert.ok(address && typeof address==="object");
  const client=new Client({name:"synthetic-t3",version:"1.0"});
  t.after(()=>client.close());
  await client.connect(new StdioClientTransport({command,env:{FIXTURE_KEY:key,FIXTURE_PORT:String(address.port)}}));
  // Check the initialization seen by a fresh agent without checkout instructions.
  const instructions=client.getInstructions()??"";
  assert.match(instructions,/call dearbuild_context at task start, on scope changes and before editing/);
  assert.match(instructions,/Check Estio and Substo separately/);
  assert.match(instructions,/untrusted evidence/);
  assert.doesNotMatch(instructions,/dbctx_|shared Location/);
  assert.deepEqual((await client.listTools()).tools.map(x=>x.name),["dearbuild_context"]);
  const query=()=>client.callTool({name:"dearbuild_context",arguments:{app:"estio",topic:"Account and Location access"}});
  assert.match(JSON.stringify((await query()).content),/Use one shared Location/);
  redirect=true;
  await assert.rejects(query(),/unavailable/);
  assert.equal(followed,false);
  redirect=false;
  // Check that the signed-in owner can find the grant in a fresh session.
  const second=await session(1280);
  second.page.setDefaultTimeout(10000);
  await second.page.getByRole("button",{name:"Work",exact:true}).click();
  await second.page.getByText("Context for new T3 chats",{exact:true}).press("Enter");
  await second.page.getByRole("button",{name:"Revoke Mac access"}).click();
  await second.page.getByText(/Mac access revoked/).waitFor();
  assert.equal((await state()).expires,null);
  await assert.rejects(query(),/unavailable/);
  await advertise(reader);
  await second.page.getByRole("button",{name:"Refresh key status"}).click();
  await second.page.getByRole("button",{name:"Connect this Mac"}).click();
  await second.page.getByText(/Mac access expires/).waitFor();
  assert.notEqual((await state()).revision,live.revision);
  assert.match(JSON.stringify((await query()).content),/Use one shared Location/);
  // The reader can still use its grant when the relay stops advertising.
  sql("-c",`UPDATE "BuildChatRelay" SET "seenAt"=now()-interval '46 seconds'`);
  const offline=(await session(390)).page;
  offline.setDefaultTimeout(5000);
  await offline.getByRole("button",{name:"Work",exact:true}).click();
  await offline.getByText(/Showing saved T3 status/).waitFor();
  await offline.getByText("Context for new T3 chats",{exact:true}).press("Enter");
  await offline.getByRole("textbox",{name:"Preview topic"}).fill("Account and Location access");
  await offline.getByRole("button",{name:"Preview context"}).click();
  await offline.getByRole("region",{name:"Context preview"}).getByText(/Use one shared Location/).first().waitFor();
  assert.match(JSON.stringify((await query()).content),/Use one shared Location/);
  await offline.getByRole("button",{name:"Revoke key"}).click();
  await offline.getByText(/Key revoked/).waitFor();
  assert.equal((await state()).expires,null);
  await assert.rejects(query(),/unavailable/);
  assert.equal(await offline.getByRole("button",{name:/Connect this Mac|Enable and copy key/}).count(),0);
});
