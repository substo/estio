import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";
import { administer } from "./connector";
import { guidance } from "./device-contract";
import { desktopConsole } from "./desktop";
import { authenticatedConsole, connectProjects } from "./host";
import { independentDatabase } from "./isolated.test.fixture";
import { listenProjects } from "./listener";
import { previewProject, registerProject } from "./onboard";

const registrationReply=z.object({structuredContent:z.object({
  version:z.literal(1),operation:z.literal("register-work"),event:z.string().uuid()
}).strict()});
const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("a restored owner can identify which connection registered work without sending it again",{skip:!bin},async t=>{
  const {db,device,dir,operator,pilot,pg,socket,sql,token}=await independentDatabase(t,bin!);
  sql("-c","INSERT INTO build_directory.account(id,label) VALUES ('alice','Alice')");
  const root=realpathSync(dir);
  const repo=root+"/source";
  const repository="github.com/example/shop";
  mkdirSync(repo);
  const git=(...args:string[])=>execFileSync("git",["-c","core.hooksPath=/dev/null",...args],
    {cwd:repo,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
  git("init");
  git("remote","add","origin","https://"+repository);
  git("-c","user.name=test","-c","user.email=test@example.invalid","commit","--no-gpg-sign","--allow-empty","-m","example");
  const revision=git("rev-parse","HEAD");
  const brief={name:"Shop",audience:"Visitors",outcome:"Find products",success:"View a result"};
  const project=await registerProject(db,"alice",repo,previewProject(repo,{brief,repository,revision}));
  const {featureId:feature}=await administer(db,project,"alice",{
    action:"feature",name:"Search",purpose:"Find a product",route:null,previous:null
  });
  assert.ok(feature);
  const decision={action:"decision",feature,version:1,previous:0,rule:"Show one match",
    reason:"Avoid duplicates",source:"Interview 1"} as const;
  await administer(db,project,"alice",decision);
  const {generation}=await administer(db,project,"alice",{action:"policy",dailyLimit:50,retentionDays:3,paused:false,reviewedDevices:[]});
  const address=root+"/connector.sock";
  const listener=await listenProjects(device,address);
  t.after(()=>listener.close());

  async function connect(harness:"t3"|"external") {
    const path=root+"/"+harness;
    mkdirSync(path,{mode:0o700});
    const env={DEARBUILD_DEVICE_DIR:path,DEARBUILD_DEVICE_SOCKET:address,
      DEARBUILD_CONNECTOR_UID:String(process.getuid!()),PATH:process.env.PATH!,NODE_ENV:"test" as const};
    const entry=["--import","tsx","scripts/build/projects/device.ts"];
    const publicKey=execFileSync(process.execPath,[...entry,"init"],{encoding:"utf8",env}).trim();
    const info={harness,capabilities:["read-guidance","register-work","report-evidence","receive-event"] as const,publicKey};
    const pair=await administer(db,project,"alice",{action:"pair",device:{...info,capabilities:[...info.capabilities]}});
    writeFileSync(path+"/profile.json",JSON.stringify({
      version:1,project,repository,generation,device:pair.device,...info
    }),{mode:0o600});
    const client=new Client({name:"fixture-"+harness,version:"1.0"});
    t.after(()=>client.close());
    await client.connect(new StdioClientTransport({command:process.execPath,args:[...entry,"mcp"],env,stderr:"ignore"}));
    const guide={name:"dearbuild_read_guidance",arguments:{feature,version:1,event:randomUUID(),
      checkout:{project,repository,revision,harness}}};
    const result=await client.callTool(guide);
    assert.ok(!result.isError);
    const registration=(event:string,receipt=guide.arguments.event)=>({
      name:"dearbuild_register_work",arguments:{event,thread:"same",outcome:"Check results",
        basis:{feature,version:1,number:1,receipt}}
    });
    const read=z.object({guidance,event:z.literal(guide.arguments.event)}).parse(result.structuredContent);
    return {client,harness,guide,registration,guidance:read.guidance};
  }

  const connections=await Promise.all([connect("t3"),connect("external")]);
  assert.deepEqual(connections[0].guidance,connections[1].guidance);
  assert.equal(connections[0].guidance.decision?.rule,decision.rule);
  const shared=randomUUID();
  const results=await Promise.all(connections.map(c=>c.client.callTool(c.registration(shared))));
  assert.equal(results.filter(r=>r.isError).length,1);
  const winner=results.findIndex(r=>!r.isError);
  const first=connections[winner],second=connections[1-winner];
  assert.equal(registrationReply.parse(results[winner]).structuredContent.event,shared);
  assert.equal((await second.client.callTool(second.registration(randomUUID(),first.guide.arguments.event))).isError,true);
  const separate=randomUUID();
  assert.equal(registrationReply.parse(await second.client.callTool(second.registration(separate))).structuredContent.event,separate);
  for(const [client,work,passed] of [[first.client,shared,true],[first.client,shared,false],[second.client,separate,true]] as const) {
    const result=await client.callTool({name:"dearbuild_report_evidence",arguments:{
      event:randomUUID(),work:work.toUpperCase(),commit:revision,check:"Private report",passed
    }});
    assert.ok(!result.isError);
  }
  assert.ok(!(await first.client.callTool({name:"dearbuild_receive_event",arguments:{
    event:randomUUID(),work:shared,feedback:"Private feedback"
  }})).isError);
  await administer(db,project,"alice",{...decision,previous:1,rule:"Keep all matching products"});
  for(const c of connections) {
    assert.equal((await c.client.callTool(c.guide)).isError,true);
    assert.equal((await c.client.callTool(c.registration(randomUUID()))).isError,true);
  }
  assert.deepEqual(await first.client.callTool(first.registration(shared)),results[winner]);
  const oldLogin=token("alice");
  const original=await authenticatedConsole(db,oldLogin);
  const lookup=(event:string,version=generation)=>({action:"work-receipt" as const,project,generation:version,event});
  const ids=[shared,separate];
  const before:{harness:"t3"|"external";registered:string;outcome:string|null}[]=[];
  for(const event of ids) {
    const reply=await original(lookup(event));
    assert.ok(reply.kind==="work-receipt" && reply.receipt);
    before.push(reply.receipt);
  }
  assert.deepEqual(before.map(r=>r.harness),[first.harness,second.harness]);

  await Promise.all(connections.map(c=>c.client.close()));
  await listener.close();
  await Promise.all([db.$disconnect(),device.$disconnect(),operator.$disconnect()]);
  pg("pg_dump",...socket,"-d","dearbuild_projects","--exclude-table-data=build_directory.login","-Fc","-f",dir+"/data.dump");
  pilot.sql("-c","ALTER DATABASE dearbuild_projects RENAME TO before_restore");
  pg("createdb",...socket,"dearbuild_projects");
  pg("pg_restore",...socket,"-d","dearbuild_projects","--exit-on-error",dir+"/data.dump");
  sql("-f","scripts/build/projects/recover.sql");
  const restored=await connectProjects("console",dir,55439);
  t.after(()=>restored.$disconnect());
  await assert.rejects(authenticatedConsole(restored,oldLogin));
  const owner=await authenticatedConsole(restored,token("alice"));
  await assert.rejects(owner(lookup(shared)));
  sql("-c",`UPDATE "BuildProjectMember" SET "revokedAt"=NULL WHERE "projectId"='${project}' AND "userId"='alice'`);
  const opened=await owner({action:"open",project,feature});
  assert.ok(opened.kind==="detail" && opened.detail.controls?.paused);
  const controls=opened.detail.controls;
  assert.equal(controls.devices.length,0);
  assert.equal(controls.work.items.length,2);
  assert.ok(controls.work.items.every(item=>item.basis?.current===false));
  await assert.rejects(owner(lookup(shared)));
  for(const [index,event] of ids.entries()) {
    const reply=await owner(lookup(event,controls.generation));
    assert.ok(reply.kind==="work-receipt");
    assert.deepEqual(reply.receipt,before[index]);
  }
  await t.test("the restored phone console distinguishes matching work without reactivating a device",async sub=>{
    const window=await desktopConsole(restored,token("alice"),{headless:true,width:390});
    sub.after(()=>window.close());
    const {page}=window;
    page.setDefaultTimeout(7500);
    await page.getByRole("button",{name:"Shop · OWNER"}).press("Enter");
    await page.getByText("Connections · Paused").waitFor();
    const work=page.getByRole("region",{name:"Recent work"});
    await work.getByText("Find a work receipt").press("Enter");
    const input=work.getByLabel("Registration event ID");
    const result=work.getByRole("status");
    for (const [index,event] of ids.entries()) {
      await input.fill(event);
      assert.equal(await result.count(),0);
      await input.press("Enter");
      const harness=before[index].harness==="t3"?"T3 Code":"External";
      await result.getByText("Work registered · "+harness,{exact:true}).waitFor();
      assert.equal(await result.locator("time").first().getAttribute("datetime"),before[index].registered);
      const text=await result.innerText();
      assert.ok(text.includes(revision.slice(0,12)));
      assert.equal(text.includes("Reported failure"),index===0);
      assert.equal(text.includes("Reported pass"),index===1);
      assert.equal(text.includes("Latest feedback"),index===0);
      assert.doesNotMatch(text,/Private report|Private feedback/);
      await result.getByText("Check results",{exact:true}).waitFor();
      assert.match(await result.innerText(),/Decision 1/);
      assert.match(await result.innerText(),/Earlier guidance/);
      const link=result.getByRole("link",{name:"Open Search"});
      assert.ok((await link.getAttribute("href"))?.endsWith("/"+feature));
    }
    await input.fill(randomUUID());
    await input.press("Enter");
    await result.getByText(/No matching registration/).waitFor();
    assert.doesNotMatch(await result.innerText(),/Work registered|Check results/);
    assert.equal(await result.getByRole("link").count(),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await input.fill(shared);
    await input.press("Enter");
    await result.getByRole("link",{name:"Open Search"}).press("Enter");
    const current=page.getByRole("region",{name:"Feature decision"});
    await current.getByText("Keep all matching products",{exact:true}).waitFor();
    assert.equal(await input.count(),0);
    await page.getByText("Connections · Paused").waitFor();
    assert.equal(sql("-Atc","SELECT count(*) FROM build_connection.device WHERE revoked IS NULL").toString().trim(),"0");
  });
  // An expired registration keeps its receipt, even before the next cleanup.
  sql("-c",`UPDATE build_connection.entry SET observed=now()-interval '31 days'
    WHERE project='${project}' AND event='${shared}'`);
  const expired=await owner(lookup(shared,controls.generation));
  assert.ok(expired.kind==="work-receipt" && expired.receipt);
  assert.equal(expired.receipt.outcome,null);
  assert.equal(expired.receipt.basis,null);
  assert.equal(expired.receipt.check,null);
  assert.equal(expired.receipt.feedbackAt,null);
  assert.equal(sql("-Atc","SELECT count(*) FROM build_connection.entry WHERE operation='register-work'").toString().trim(),"2");
  assert.equal(await pilot.db.buildJob.count(),0);
  assert.equal(await pilot.db.buildTalk.count(),0);
});
