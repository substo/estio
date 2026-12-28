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
import { connectProjects, directorySession } from "./host";
import { projectConsole } from "./console";
import { configuredReaders, localReader } from "./reader";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("a second repository can share current guidance with a read-only tool and revoke the running reader",
  {skip:!bin,timeout:process.env.DEARBUILD_TEST_CLAUDE_BIN?180000:90000},async t=>{
  const {db,device,dir,sql,token,pg,pilot,socket:postgres}=await independentDatabase(t,bin!);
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
  const initReader=(directory:string,repository="orders")=>execFileSync(process.execPath,[...command,"init-reader"],{encoding:"utf8",
    env:{...env,DEARBUILD_DEVICE_DIR:directory,DEARBUILD_READER_REPOSITORY:"github.com/example/"+repository,DEARBUILD_READER_ACCOUNT:"alice"}}).trim();
  const publicKey=initReader(path);
  const shop=root+"/shop-client";
  mkdirSync(shop,{mode:0o700});
  const shopKey=initReader(shop,"shop");
  const config={...env,DEARBUILD_PROJECT_READER_DIRS:JSON.stringify([path,shop])};
  const readers=await configuredReaders(config);
  const [reader]=readers;
  await t.test("ambiguous configurations cannot silently select a reader",async()=>{
    assert.deepEqual(await configuredReaders(env),[]);
    assert.equal((await configuredReaders({...env,DEARBUILD_PROJECT_READER_DIR:path}))[0].publicKey,publicKey);
    await assert.rejects(configuredReaders({...config,DEARBUILD_PROJECT_READER_DIR:path}));
    for(const invalid of ["","[]",JSON.stringify(["relative"])])
      await assert.rejects(configuredReaders({...env,DEARBUILD_PROJECT_READER_DIRS:invalid}));
    const other=root+"/duplicate";
    mkdirSync(other,{mode:0o700});
    initReader(other);
    const duplicate={...env,DEARBUILD_PROJECT_READER_DIRS:JSON.stringify([path,other])};
    await assert.rejects(configuredReaders(duplicate));
    writeFileSync(other+"/reader.json",JSON.stringify({publicKey,account:"alice",repository:"github.com/example/shop"}));
    await assert.rejects(configuredReaders(duplicate));
  });
  const login=token("alice");
  const win=await desktopConsole(db,login,{readers,headless:true,width:390});
  t.after(()=>win.close());
  const {page}=win;
  page.setDefaultTimeout(12000);
  const click=(name:string)=>page.getByRole("button",{name,exact:true}).click();
  const setup=page.getByRole("region",{name:"Local coding tool"});
  const control=await projectConsole(db,directorySession(db,login),undefined,undefined,readers);
  let shopProfile="";
  for(const name of ["shop","orders"]) {
    await page.getByLabel("Approved repository").selectOption({label:"github.com/example/"+name});
    for(const [key,value] of Object.entries({name,audience:"Owners",outcome:"Find "+name,success:"See "+name}))
      await page.locator('input[name="'+key+'"]').fill(value);
    await click("Preview pages");
    await page.getByText("Catalog · /catalog").waitFor();
    await click("Register project");
    await page.getByText("Connections · Paused").waitFor();
    await click("Review reader");
    await setup.getByText(name==="shop"?shopKey:publicKey).waitFor();
    assert.equal(await setup.getByText(name==="shop"?publicKey:shopKey).count(),0);
    if(name==="shop") {
      const [project,generation]=sql("-Atc","SELECT project,generation FROM build_connection.profile").toString().trim().split("|");
      // A manual pair attempt cannot consume another project's reserved key.
      const pair=(key:string)=>control({action:"manage",project,generation,command:{action:"pair",
        device:{publicKey:key,harness:"external",capabilities:["read-context","read-guidance"]}}});
      await assert.rejects(pair(publicKey),/Project access changed/);
      // A replacement since review requires a new enrollment and review.
      const descriptor=shop+"/reader.json";
      const before=readFileSync(descriptor,"utf8");
      writeFileSync(descriptor,readFileSync(path+"/reader.json"));
      await assert.rejects(pair(shopKey));
      writeFileSync(descriptor,before);
      assert.equal(sql("-Atc","SELECT count(*) FROM build_connection.device").toString().trim(),"0");
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await click("Pair read-only tool");
    await click("Go to connection limits");
    assert.equal(await page.getByLabel("Pause all devices").evaluate(el=>document.activeElement===el),true);
    assert.equal(existsSync(path+"/profile.json"),false);
    await page.getByLabel("Pause all devices").uncheck();
    await click("Review limits");
    await click("Confirm change");
    await page.getByText("Connections · Active").waitFor();
    if(name==="shop") {
      await click("Save profile and check access");
      await setup.getByText("Last check passed · 1 page · 0 features").waitFor();
      shopProfile=readFileSync(shop+"/profile.json","utf8");
      assert.equal(JSON.parse(shopProfile).publicKey,shopKey);
      assert.equal(existsSync(path+"/profile.json"),false);
      await click("All projects");
    }
  }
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
  assert.equal(readFileSync(shop+"/profile.json","utf8"),shopProfile);
  const {project,generation}=JSON.parse(saved);
  await assert.rejects(control({action:"check-reader",project,generation,device:JSON.parse(shopProfile).device}),
    /Project access changed/);
  assert.equal(readFileSync(profile,"utf8"),saved);
  assert.equal(readFileSync(shop+"/profile.json","utf8"),shopProfile);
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
  // This snapshot still grants access. Recovery must not undo the later revocation.
  const backup=root+"/before-revocation.dump";
  pg("pg_dump",...postgres,"-d","dearbuild_projects","--exclude-table-data=build_directory.login","-Fc","-f",backup);
  await click("Revoke device");
  await click("Confirm change");
  await setup.getByText(/key is unavailable/).waitFor();
  await click("All projects");
  await click("shop · OWNER");
  await page.getByRole("button",{name:"Save profile and check access"}).press("Enter");
  await setup.getByText("Last check passed · 1 page · 0 features").waitFor();
  assert.equal(readFileSync(profile,"utf8"),saved);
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

  await t.test("after restoring an older backup only a newly paired reader receives the decision",async recovery=>{
    await win.close();
    await listener.close();
    await Promise.all([db.$disconnect(),device.$disconnect()]);
    pilot.sql("-c","ALTER DATABASE dearbuild_projects RENAME TO before_restore");
    pg("createdb",...postgres,"dearbuild_projects");
    pg("pg_restore",...postgres,"-d","dearbuild_projects","--exit-on-error",backup);
    const count=(query:string)=>sql("-Atc",query).toString().trim();
    assert.equal(count("SELECT count(*) FROM build_connection.device WHERE revoked IS NULL"),"2");
    sql("-f","scripts/build/projects/recover.sql");
    const restored=await connectProjects("console",dir,55439);
    t.after(()=>restored.$disconnect());
    const connector=await connectProjects("connector",dir,55439);
    t.after(()=>connector.$disconnect());
    const service=await listenProjects(connector,socket);
    t.after(()=>service.close());

    // Operator re-enrollment selects only the verified checkout and owner.
    const revision=execFileSync("git",["-C",root+"/orders","rev-parse","HEAD"],{encoding:"utf8"}).trim();
    sql("-c",`INSERT INTO build_directory.source(account,repository,checkout,revision)
      VALUES ('alice','github.com/example/orders','${root}/orders','${revision}');
      UPDATE "BuildProjectMember" SET "revokedAt"=NULL WHERE "userId"='alice' AND
      "projectId"=(SELECT project FROM build_connection.profile WHERE repository='github.com/example/orders')`);
    const open=(tool:typeof reader)=>desktopConsole(restored,token("alice"),{readers:[readers[1],tool],headless:true,width:390});
    await assert.rejects(desktopConsole(restored,login,{headless:true}));
    const former=await open(reader);
    t.after(()=>former.close());
    await former.page.getByRole("button",{name:"orders · OWNER"}).click();
    await former.page.getByText("Connections · Paused").waitFor();
    await former.page.getByText(/key is unavailable/).waitFor();
    assert.equal(await former.page.getByRole("button",{name:"Save profile and check access"}).count(),0);
    await former.close();

    const fresh=root+"/replacement";
    mkdirSync(fresh,{mode:0o700});
    const key=initReader(fresh);
    assert.notEqual(key,publicKey);
    const next=await open(await localReader(fresh,socket,process.getuid!()));
    t.after(()=>next.close());
    const phone=next.page;
    phone.setDefaultTimeout(10000);
    const press=(name:string)=>phone.getByRole("button",{name,exact:true}).press("Enter");
    await phone.getByText("orders · OWNER",{exact:true}).waitFor();
    assert.equal(await phone.getByText("shop · OWNER",{exact:true}).count(),0);
    await press("orders · OWNER");
    await press("Catalog · /catalog");
    await phone.getByRole("link",{name:"Search · Find one order"}).press("Enter");
    const rule=cli?"Include archived orders only with the archive filter.":"Keep archived orders out of search.";
    await phone.getByText(rule,{exact:true}).waitFor();
    const selected=new URL(phone.url()).hash;
    assert.ok(selected);
    await press("Review reader");
    await phone.getByText(key).waitFor();
    await press("Pair read-only tool");
    await phone.getByText("Connections · Paused").waitFor();
    assert.equal(existsSync(fresh+"/profile.json"),false);
    await phone.getByRole("button",{name:"Go to connection limits"}).waitFor();
    assert.equal(new URL(phone.url()).hash,selected,"Pairing lost the selected feature");
    await press("Go to connection limits");
    await phone.getByLabel("Pause all devices").uncheck();
    await press("Review limits");
    await press("Confirm change");
    await phone.getByText("Connections · Active").waitFor();
    assert.equal(new URL(phone.url()).hash,selected,"Resuming the project lost the selected feature");
    await press("Save profile and check access");
    await phone.getByText("Decision "+(cli?2:1)+" received · "+rule).waitFor();
    assert.equal(count("SELECT count(*) FROM build_connection.profile WHERE NOT paused"),"1");
    assert.equal(readFileSync(profile,"utf8"),saved);
    if(cli) await recovery.test("fresh coding sessions receive the replacement rule only with the new profile",async()=>{
      const {checkClaude}=await import("./claude.test.fixture");
      await checkClaude(cli,root,read.arguments.feature,"revoked");
      await checkClaude(cli,root,read.arguments.feature,"replacement","replacement");
    });
    // Neither the old event nor a new read on the old connection may succeed after unpausing.
    for(const input of [read,{...read,arguments:{...read.arguments,event:randomUUID()}}]) {
      const denied=await client.callTool(input);
      assert.ok(denied.isError);
      assert.doesNotMatch(JSON.stringify(denied),/archived orders|Find orders/);
    }
  });
});
