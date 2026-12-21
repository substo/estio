import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync,writeFileSync } from "node:fs";
import { generateKeyPairSync,sign,randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildTestDatabase } from "../../../lib/build/test-postgres";
import { previewProject, registerProject } from "./onboard";
import { administer, expireProjectData, exchange, signingBytes, listProjects, readProject } from "./connector";
import { projectMcp, projectPost } from "./transport";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("isolated onboarding, independent devices, signed receipts and revocation", {skip:!bin},async t=>{
  const {db,sql,dir,pg,socket} = await buildTestDatabase(t,bin!);
  assert.equal(sql("-Atc","SHOW listen_addresses").toString().trim(),"");
  sql("-f","scripts/build/projects/registration.sql");
  sql("-c",`INSERT INTO "User" VALUES ('alice'),('beth'),('reviewer')`);
  function repo(name:string) {
    const root = dir+"/"+name;
    mkdirSync(root);
    const git = (...args:string[])=>execFileSync("git",args,{cwd:root,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
    git("init");
    const repository = "github.com/example/"+name;
    git("remote","add","origin","https://"+repository+".git");
    git("-c","user.name=fixture","-c","user.email=test@example.invalid","commit","--allow-empty","-m","fixture");
    const brief = {name,audience:"Owners",outcome:"Find saved work",success:"One result"};
    assert.deepEqual(previewProject(root,{brief,repository,revision:git("rev-parse","HEAD")}).pages,[]);
    mkdirSync(root+"/app/library",{recursive:true});
    writeFileSync(root+"/app/library/page.tsx",name);
    git("add",".");
    git("-c","user.name=fixture","-c","user.email=test@example.invalid","commit","-m","page");
    const draft = previewProject(root,{brief,repository,revision:git("rev-parse","HEAD"),origin:"https://"+name+".example"});
    assert.deepEqual(draft.pages,[{route:"/library",name:"Library"}]);
    assert.throws(()=>previewProject(root,{brief,repository:"github.com/example/other",revision:draft.revision}));
    return {root,draft};
  }
  const a=repo("alice"),b=repo("beth");
  await assert.rejects(registerProject(db,"alice",a.root,a.draft));
  // Only this disposable, socket-only fixture permits a second project.
  sql("-c",'ALTER TABLE "BuildProject" DROP CONSTRAINT "BuildProject_pilot_only"');
  const first = await registerProject(db,"alice",a.root,a.draft);
  const second = await registerProject(db,"beth",b.root,b.draft);
  await assert.rejects(administer(db,second,"alice",{action:"export"}));
  await assert.rejects(administer(db,"estio-pilot","alice",{action:"export"}));
  const reviewer = {action:"reviewer",subject:"reviewer",enabled:true} as const;
  await administer(db,first,"alice",reviewer);
  assert.deepEqual((await listProjects(db,"reviewer")).map(p=>p.project),[first]);
  const link = (await readProject(db,"reviewer",first)).pages[0].id;
  assert.equal((await readProject(db,"alice",first,link)).selected?.route,"/library");
  await assert.rejects(readProject(db,"beth",second,link));
  await assert.rejects(readProject(db,"reviewer",second));
  await assert.rejects(administer(db,first,"reviewer",{action:"export"}));
  await administer(db,first,"alice",{...reviewer,enabled:false});
  await assert.rejects(readProject(db,"reviewer",first,link));
  const feature={action:"feature",name:"Upload",purpose:"Save one copy",route:"/library",previous:null} as const;
  const {featureId}=await administer(db,first,"alice",feature);
  assert.ok(featureId);
  const rename={...feature,name:"Add source",previous:{id:featureId,version:1}};
  await administer(db,first,"alice",rename);
  await assert.rejects(administer(db,first,"alice",rename));
  await assert.rejects(administer(db,second,"beth",rename));
  await assert.rejects(readProject(db,"beth",second,undefined,featureId));
  await assert.rejects(administer(db,second,"beth",{...feature,route:"/unknown"}));
  const [server,client] = InMemoryTransport.createLinkedPair();
  const api = projectMcp(db);
  await api.connect(server);
  const mcp = new Client({name:"independent",version:"1.0"});
  await mcp.connect(client);
  t.after(async()=>{ await mcp.close(); await api.close(); });
  const sharedWork = randomUUID();
  for (const [owner,project,source] of [["alice",first,a],["beth",second,b]] as const) {
    const harness:"t3"|"external" = owner==="alice"?"t3":"external";
    const {publicKey,privateKey} = generateKeyPairSync("ed25519");
    const capabilities = ["read-context","register-work","receive-event","report-evidence"] as const;
    const pair = {harness,capabilities:[...capabilities],publicKey:publicKey.export({format:"der",type:"spki"}).toString("base64")};
    const grant = await administer(db,project,owner,{action:"pair",device:pair});
    const device = grant.device!;
    let generation=grant.generation;
    let negotiation:string|null = null;
    const request = (body:object, event:string=randomUUID())=>{
      const message={version:1,project,repository:source.draft.repository,device,harness,event,generation,negotiation,issued:Date.now(),body};
      return {message,signature:sign(null,signingBytes(message),privateKey).toString("base64url")};
    };
    const call = async (input:ReturnType<typeof request>)=>{
      if (owner==="alice") {
        const response = await projectPost(db,new Request("https://isolated.example/dearbuild/v1/connector",{
          method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(input)
        }));
        assert.equal(response.status,200);
        return response.json();
      }
      const result = await mcp.callTool({name:"dearbuild_project_v1",arguments:input});
      assert.ok(!result.isError);
      return result.structuredContent;
    };
    await assert.rejects(exchange(db,request({operation:"read-context"})));
    generation=(await administer(db,project,owner,{action:"policy",dailyLimit:6,paused:false,retentionDays:30})).generation;
    negotiation=(await call(request({operation:"negotiate",capabilities:["read-context"]}))).event;
    const work={operation:"register-work",thread:"same-thread",outcome:"Check Library"};
    await assert.rejects(exchange(db,request(work,sharedWork)));
    const context=await call(request({operation:"read-context"}));
    assert.equal(context.brief.name,owner);
    assert.deepEqual(context.features,owner==="alice"?[{id:featureId,name:"Add source",purpose:"Save one copy",version:2,route:"/library"}]:[]);
    negotiation=null;
    const negotiated=request({operation:"negotiate",capabilities});
    negotiation=(await call(negotiated)).event;
    const record=request(work,sharedWork);
    await assert.rejects(exchange(db,{...record,message:{...record.message,project:project===first?second:first}}));
    const [one,two] = await Promise.all([call(record),call(record)]);
    assert.deepEqual(one,two);
    assert.deepEqual(await call(request(work,sharedWork)),one);
    await assert.rejects(exchange(db,{...record,signature:"A".repeat(86)}));
    await assert.rejects(exchange(db,request({...work,outcome:"Changed"},sharedWork)));
    await call(request({operation:"receive-event",work:sharedWork,feedback:"Recheck title"}));
    await call(request({operation:"report-evidence",work:sharedWork,commit:source.draft.revision,check:"Title visible",passed:true}));
    await assert.rejects(exchange(db,request({operation:"read-context"})));
    assert.deepEqual(await call(request(work,sharedWork)),one);
    // The limit is exhausted. An old read can only recover the same context.
    // Reusing its ID after a correction must not disclose a new snapshot.
    const readAgain=()=>request({operation:"read-context"},context.event);
    assert.deepEqual(await call(readAgain()),context);
    await administer(db,project,owner,owner==="alice"
      ? {...feature,name:"Current sources",previous:{id:featureId,version:2}}
      : {...feature,name:"Saved items"});
    await assert.rejects(exchange(db,readAgain()));
    await assert.rejects(exchange(db,request({operation:"read-context"})));
    await db.$executeRaw`UPDATE build_connection.entry SET observed=now()-interval '16 minutes'
      WHERE project=${project} AND event=${negotiation}::uuid`;
    await assert.rejects(exchange(db,negotiated));
    await assert.rejects(exchange(db,record));
    await db.$executeRaw`UPDATE build_connection.entry SET observed=now()
      WHERE project=${project} AND event=${negotiation}::uuid`;
    const audit=await administer(db,project,owner,{action:"export"});
    assert.ok(Array.isArray(audit.records) && audit.records.length===6);
    // A delayed retry can recover a receipt. It cannot restore text or
    // attach a new event to work whose payload is past retention.
    await db.$executeRaw`UPDATE build_connection.entry SET observed=now()-interval '31 days'
      WHERE project=${project} AND operation='register-work'`;
    assert.deepEqual(await call(request(work,sharedWork)),one);
    await assert.rejects(exchange(db,request({operation:"receive-event",work:sharedWork,feedback:"Too late"})));
    const redacted=await administer(db,project,owner,{action:"export"});
    assert.ok(Array.isArray(redacted.records) && redacted.records.find(r=>r.event===sharedWork)?.payload===null);
    const fresh=generateKeyPairSync("ed25519").publicKey.export({format:"der",type:"spki"}).toString("base64");
    const replacement=await administer(db,project,owner,{action:"rotate",id:device,device:{...pair,publicKey:fresh}});
    assert.notEqual(replacement.device,device);
    await assert.rejects(exchange(db,record));
    await administer(db,project,owner,{action:"revoke",id:replacement.device!});
    await administer(db,project,owner,{action:"disconnect"});
    await assert.rejects(exchange(db,record));
    await assert.rejects(exchange(db,request({operation:"read-context"})));
  }
  await db.$executeRaw`UPDATE build_connection.entry SET observed=now()-interval '31 days' WHERE project=${first}`;
  assert.equal(await expireProjectData(db,first),5);
  assert.equal(await expireProjectData(db,first),0);
  assert.equal(await expireProjectData(db,second),0);
  assert.equal(await db.buildJob.count(),0);
  assert.equal(await db.buildTalk.count(),0);
  pg("pg_dump",...socket,"-d","postgres","-Fc","-f",dir+"/data.dump");
  pg("createdb",...socket,"restored");
  pg("pg_restore",...socket,"-d","restored","--exit-on-error",dir+"/data.dump");
  assert.equal(pg("psql","-X",...socket,"-d","restored","-Atc","SELECT count(*) FROM build_connection.entry WHERE operation='register-work'").toString().trim(),"2");
  assert.equal(pg("psql","-X",...socket,"-d","restored","-Atc","SELECT count(*) FROM build_connection.device WHERE revoked IS NULL").toString().trim(),"0");
});
