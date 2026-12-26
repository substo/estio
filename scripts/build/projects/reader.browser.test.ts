import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, realpathSync, existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { independentDatabase } from "./isolated.test.fixture";
import { desktopConsole } from "./desktop";
import { listenProjects } from "./listener";
import { localReader } from "./reader";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("a second repository can share current guidance with a read-only tool and revoke the running reader",
  {skip:!bin,timeout:90000},async t=>{
  const {db,device,dir,sql,token}=await independentDatabase(t,bin!);
  sql("-c","INSERT INTO build_directory.account(id,label) VALUES ('alice','Alice')");
  const root=realpathSync(dir);
  const socket=root+"/connector.sock";
  const listener=await listenProjects(device,socket);
  t.after(()=>listener.close());
  for(const name of ["shop","orders"]) {
    const checkout=root+"/"+name;
    mkdirSync(checkout+"/app/catalog",{recursive:true});
    writeFileSync(checkout+"/app/catalog/page.tsx","PRIVATE_SOURCE_"+name);
    const git=(...args:string[])=>execFileSync("git",args,{cwd:checkout,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
    git("init");
    git("remote","add","origin","https://github.com/example/"+name+".git");
    git("add",".");
    git("-c","user.name=fixture","-c","user.email=test@example.invalid","commit","-m","catalog");
    sql("-c",`INSERT INTO build_directory.source(account,repository,checkout,revision)
      VALUES ('alice','github.com/example/${name}','${checkout}','${git("rev-parse","HEAD")}')`);
  }
  const path=root+"/client";
  mkdirSync(path,{mode:0o700});
  const env={NODE_ENV:"test" as const,DEARBUILD_DEVICE_DIR:path,DEARBUILD_DEVICE_SOCKET:socket,
    DEARBUILD_CONNECTOR_UID:String(process.getuid!()),PATH:process.env.PATH!};
  const command=["--import","tsx","scripts/build/projects/device.ts"];
  const publicKey=execFileSync(process.execPath,[...command,"init-reader"],{encoding:"utf8",
    env:{...env,DEARBUILD_READER_REPOSITORY:"github.com/example/orders",DEARBUILD_READER_ACCOUNT:"alice"}}).trim();
  const reader=await localReader(path,socket,process.getuid!());
  const win=await desktopConsole(db,token("alice"),{reader,headless:true,width:390});
  t.after(()=>win.close());
  const {page}=win;
  page.setDefaultTimeout(12000);
  const click=(name:string)=>page.getByRole("button",{name,exact:true}).click();
  const setup=page.getByRole("region",{name:"Local coding tool"});
  for(const name of ["shop","orders"]) {
    await page.getByLabel("Approved repository").selectOption({label:"github.com/example/"+name});
    for(const [key,value] of Object.entries({name,audience:"Owners",outcome:"Find "+name,success:"See "+name}))
      await page.locator('input[name="'+key+'"]').fill(value);
    await click("Preview pages");
    await page.getByText("Catalog · /catalog").waitFor();
    await click("Register project");
    await page.getByText("Connections · Paused").waitFor();
    if(name==="shop") {
      assert.equal(await setup.count(),0);
      await click("All projects");
    }
  }
  await click("Review reader");
  await setup.getByText(publicKey).waitFor();
  assert.equal(sql("-Atc","SELECT count(*) FROM build_connection.device").toString().trim(),"0");
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await click("Pair read-only tool");
  await click("Go to connection limits");
  assert.equal(await page.getByLabel("Pause all devices").evaluate(el=>document.activeElement===el),true);
  assert.equal(existsSync(path+"/profile.json"),false);
  await page.getByLabel("Pause all devices").uncheck();
  await click("Review limits");
  await click("Confirm change");
  await page.getByText("Connections · Active").waitFor();
  await click("Catalog · /catalog");
  await click("Add feature to this page");
  await page.getByLabel("Feature name").fill("Search");
  await page.getByLabel("Purpose").fill("Find one order");
  await click("Review feature");
  await click("Confirm change");
  await page.getByText("Add decision",{exact:true}).click();
  await page.getByLabel("Project rule").fill("Keep archived orders out of search.");
  await page.getByLabel("Reason",{exact:true}).fill("Avoid stale results.");
  await page.getByLabel("Source reference").fill("Owner meeting");
  await click("Review decision");
  await click("Approve decision");
  await page.getByText("Change or withdraw decision",{exact:true}).waitFor();
  await click("Save profile and check access");
  await setup.getByText("Decision 1 received · Keep archived orders out of search.").waitFor();
  await setup.getByText("Last check passed · 1 page · 1 feature").waitFor();
  assert.doesNotMatch(await page.locator("body").innerText(),/PRIVATE_SOURCE_|device\.pem|BEGIN PRIVATE|dearbuild-test-/);
  // An unrelated, broader profile must neither be used nor replaced.
  const profile=path+"/profile.json";
  const saved=readFileSync(profile,"utf8");
  const wrong=JSON.stringify({...JSON.parse(saved),capabilities:["read-context","register-work"]});
  writeFileSync(profile,wrong);
  assert.throws(()=>execFileSync(process.execPath,[...command,"mcp"],{env,stdio:"ignore",timeout:5000}),
    error=>(error as {status:number}).status===1);
  await click("Save profile and check access");
  await setup.getByText(/Could not verify access/).waitFor();
  assert.equal(readFileSync(profile,"utf8"),wrong);
  writeFileSync(profile,saved);
  const client=new Client({name:"separate-harness",version:"1"});
  t.after(()=>client.close());
  await client.connect(new StdioClientTransport({command:process.execPath,args:[...command,"mcp"],env,stderr:"ignore"}));
  assert.deepEqual((await client.listTools()).tools.map(t=>t.name).sort(),["dearbuild_read_context","dearbuild_read_guidance"]);
  const request={name:"dearbuild_read_context",arguments:{event:randomUUID()}};
  const context=await client.callTool(request);
  assert.ok(!context.isError);
  assert.match(JSON.stringify(context.structuredContent),/Find orders/);
  assert.doesNotMatch(JSON.stringify(context.structuredContent),/Find shop|PRIVATE_SOURCE_/);
  const read={name:"dearbuild_read_guidance",arguments:{event:randomUUID(),version:1,
    feature:(context.structuredContent as {features:{id:string}[]}).features[0].id}};
  assert.match(JSON.stringify((await client.callTool(read)).structuredContent),/Keep archived orders/);
  const cli=process.env.DEARBUILD_TEST_CLAUDE_BIN;
  if(cli) await t.test("Claude Code reads the selected project and approved rule offline",async()=>{
    const {checkClaude}=await import("./claude.test.fixture");
    await checkClaude(cli,root,read.arguments.feature,"original");
  });
  await page.reload();
  await page.getByText("Change or withdraw decision",{exact:true}).waitFor();
  assert.equal(await setup.getByText(/Last check passed/).count(),0);
  if(cli) await t.test("a new client receives the replacement while the owner retains the previous decision",async()=>{
    await page.getByText("Change or withdraw decision",{exact:true}).click();
    await page.getByLabel("Project rule").fill("Include archived orders only with the archive filter.");
    await page.getByLabel("Reason",{exact:true}).fill("Audit search.");
    await page.getByLabel("Source reference").fill("Owner follow-up");
    await click("Review decision");
    await click("Approve decision");
    await page.getByText("Earlier decisions",{exact:true}).click();
    await page.getByText("Keep archived orders out of search.",{exact:true}).waitFor();
    const {checkClaude}=await import("./claude.test.fixture");
    const replay=await client.callTool(read);
    assert.ok(replay.isError);
    assert.doesNotMatch(JSON.stringify(replay),/Keep archived orders|Include archived orders/);
    await checkClaude(cli,root,read.arguments.feature,"replacement");
  });
  await click("Revoke device");
  await click("Confirm change");
  await setup.getByText(/key is unavailable/).waitFor();
  if(cli) await t.test("a fresh Claude Code session cannot read the revoked project",async()=>{
    const {checkClaude}=await import("./claude.test.fixture");
    await checkClaude(cli,root,read.arguments.feature,"revoked");
  });
  for(const input of [request,read,{...request,arguments:{event:randomUUID()}}]) {
    const denied=await client.callTool(input);
    assert.ok(denied.isError);
    assert.doesNotMatch(JSON.stringify(denied),/archived orders|Find orders/);
  }
  assert.equal(sql("-Atc","SELECT count(*) FROM build_connection.entry WHERE operation NOT IN ('negotiate','read-context','read-guidance')").toString().trim(),"0");
});
