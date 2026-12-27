import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync,writeFileSync } from "node:fs";
import { generateKeyPairSync,sign,randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { authenticatedConsole, connectProjects } from "./host";
import { listenProjects } from "./listener";
import { independentDatabase } from "./isolated.test.fixture";
import { previewProject, registerProject } from "./onboard";
import { administer, DeviceListChanged, expireProjectData, exchange, signingBytes, listProjects, readProject } from "./connector";
import { projectPost } from "./transport";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("isolated onboarding, independent devices, signed receipts and revocation", {skip:!bin},async t=>{
  const {db,device:connector,pilot,operator,sql,dir,pg,socket,token}=await independentDatabase(t,bin!);
  sql("-c",`INSERT INTO build_directory.account(id,label) VALUES ('alice','Alice'),('beth','Beth'),('reviewer','Reviewer')`);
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
  await assert.rejects(registerProject(pilot.db,"alice",a.root,a.draft),/BuildProject_pilot_only/);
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
  const listener=await listenProjects(connector);
  t.after(()=>listener.close());
  const forbidden:Record<string,string>[]=[{origin:"https://other.invalid"},{cookie:"invalid"},{authorization:"Bearer invalid"}];
  const client = new StdioClientTransport({command:process.execPath,args:["--import","tsx","scripts/build/projects/service.ts","mcp"],
    env:{DEARBUILD_PROJECT_SOCKET:dir,DEARBUILD_PROJECT_PORT:"55439",NODE_ENV:"test"}});
  const mcp = new Client({name:"independent",version:"1.0"});
  await mcp.connect(client);
  t.after(async()=>{ await mcp.close(); });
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
        const options={method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(input)};
        if (input.message.negotiation===null) for (const extra of forbidden) {
          const denied=await fetch(listener.url,{...options,headers:{...options.headers,...extra}});
          assert.equal(denied.status,403);
        }
        const response=await fetch(listener.url,options);
        if(response.status===200) {
          const replay=await projectPost(connector,new Request("https://isolated.example/dearbuild/v1/connector",options));
          assert.deepEqual(await replay.json(),await response.clone().json());
        }
        assert.equal(response.status,200);
        return response.json();
      }
      const result = await mcp.callTool({name:"dearbuild_project_v1",arguments:input});
      assert.ok(!result.isError);
      return result.structuredContent;
    };
    await assert.rejects(exchange(connector,request({operation:"read-context"})));
    generation=(await administer(db,project,owner,{action:"policy",dailyLimit:6,paused:false,retentionDays:30,reviewedDevices:[device]})).generation;
    negotiation=(await call(request({operation:"negotiate",capabilities:["read-context"]}))).event;
    const work={operation:"register-work",thread:"same-thread",outcome:"Check Library"};
    await assert.rejects(exchange(connector,request(work,sharedWork)));
    const context=await call(request({operation:"read-context"}));
    assert.equal(context.brief.name,owner);
    assert.deepEqual(context.features,owner==="alice"?[{id:featureId,name:"Add source",purpose:"Save one copy",version:2,route:"/library"}]:[]);
    negotiation=null;
    const negotiated=request({operation:"negotiate",capabilities});
    negotiation=(await call(negotiated)).event;
    const record=request(work,sharedWork);
    await assert.rejects(exchange(connector,{...record,message:{...record.message,project:project===first?second:first}}));
    const [one,two] = await Promise.all([call(record),call(record)]);
    assert.deepEqual(one,two);
    assert.deepEqual(await call(request(work,sharedWork)),one);
    await assert.rejects(exchange(connector,{...record,signature:"A".repeat(86)}));
    await assert.rejects(exchange(connector,request({...work,outcome:"Changed"},sharedWork)));
    await call(request({operation:"receive-event",work:sharedWork,feedback:"Recheck title"}));
    await call(request({operation:"report-evidence",work:sharedWork,commit:source.draft.revision,check:"Title visible",passed:true}));
    const inspect=await authenticatedConsole(db,token(owner));
    const journal=await inspect({action:"open",project});
    assert.ok(journal.kind==="detail" && journal.detail.controls);
    assert.deepEqual(journal.detail.controls.work.items.map(w=>[w.harness,w.evidence?.commit,w.basis]),
      [[harness,source.draft.revision,null]]);
    await assert.rejects(inspect({action:"open",project:project===first?second:first}));
    await assert.rejects(exchange(connector,request({operation:"read-context"})));
    assert.deepEqual(await call(request(work,sharedWork)),one);
    // The limit is exhausted. An old read can only recover the same context.
    // Reusing its ID after a correction must not disclose a new snapshot.
    const readAgain=()=>request({operation:"read-context"},context.event);
    assert.deepEqual(await call(readAgain()),context);
    await administer(db,project,owner,owner==="alice"
      ? {...feature,name:"Current sources",previous:{id:featureId,version:2}}
      : {...feature,name:"Saved items"});
    await assert.rejects(exchange(connector,readAgain()));
    await assert.rejects(exchange(connector,request({operation:"read-context"})));
    await operator.$executeRaw`UPDATE build_connection.entry SET observed=now()-interval '16 minutes'
      WHERE project=${project} AND event=${negotiation}::uuid`;
    await assert.rejects(exchange(connector,negotiated));
    await assert.rejects(exchange(connector,record));
    await operator.$executeRaw`UPDATE build_connection.entry SET observed=now()
      WHERE project=${project} AND event=${negotiation}::uuid`;
    const audit=await administer(db,project,owner,{action:"export"});
    assert.ok(Array.isArray(audit.records) && audit.records.length===6);
    // A delayed retry can recover a receipt. It cannot restore text or
    // attach a new event to work whose payload is past retention.
    await operator.$executeRaw`UPDATE build_connection.entry SET observed=now()-interval '31 days'
      WHERE project=${project} AND operation='register-work'`;
    const aged=await inspect({action:"work-receipt",project,generation,event:sharedWork});
    assert.ok(aged.kind==="work-receipt" && aged.receipt?.outcome===null);
    assert.equal(sql("-Atc","SELECT payload IS NOT NULL FROM build_connection.entry WHERE project='"+project+"' AND event='"+sharedWork+"'").toString().trim(),"t");
    assert.deepEqual(await call(request(work,sharedWork)),one);
    await assert.rejects(exchange(connector,request({operation:"receive-event",work:sharedWork,feedback:"Too late"})));
    const redacted=await administer(db,project,owner,{action:"export"});
    assert.ok(Array.isArray(redacted.records) && redacted.records.find(r=>r.event===sharedWork)?.payload===null);
    const fresh=generateKeyPairSync("ed25519").publicKey.export({format:"der",type:"spki"}).toString("base64");
    const replacement=await administer(db,project,owner,{action:"rotate",id:device,device:{...pair,publicKey:fresh}});
    assert.notEqual(replacement.device,device);
    const changed={action:"policy" as const,dailyLimit:100,retentionDays:3,paused:false};
    await assert.rejects(administer(db,project,owner,changed),DeviceListChanged);
    await assert.rejects(administer(db,project,owner,{...changed,reviewedDevices:[device]}),DeviceListChanged);
    const state=await administer(db,project,owner,{action:"export"});
    assert.equal(state.generation,generation);
    assert.equal(state.profile?.daily_limit,6);
    await assert.rejects(exchange(connector,record));
    await administer(db,project,owner,{action:"revoke",id:replacement.device!});
    await assert.rejects(administer(db,project,owner,{...changed,reviewedDevices:[replacement.device!]}),DeviceListChanged);
    await administer(db,project,owner,{action:"disconnect"});
    await assert.rejects(exchange(connector,record));
    await assert.rejects(exchange(connector,request({operation:"read-context"})));
  }
  await operator.$executeRaw`UPDATE build_connection.entry SET observed=now()-interval '31 days' WHERE project=${first}`;
  assert.equal(await expireProjectData(db,first),5);
  assert.equal(await expireProjectData(db,first),0);
  assert.equal(await expireProjectData(db,second),0);
  assert.equal(await pilot.db.buildJob.count(),0);
  assert.equal(await pilot.db.buildTalk.count(),0);
  const decision={action:"decision",previous:0,version:3,feature:featureId,
    rule:"Keep one copy",reason:"Protect notes",source:"Project interview 1"} as const;
  await administer(db,first,"alice",reviewer);
  await assert.rejects(administer(db,first,"reviewer",decision));
  await assert.rejects(administer(db,second,"beth",decision));
  await administer(db,first,"alice",decision);
  await administer(db,first,"alice",{...decision,previous:1,rule:"Keep one source and all notes",source:"Project interview 2"});
  const before=(await readProject(db,"reviewer",first,undefined,featureId)).history;
  assert.deepEqual(before.map(d=>[d.number,d.rule]),[[2,"Keep one source and all notes"],[1,"Keep one copy"]]);
  assert.deepEqual((await administer(db,first,"alice",{action:"export"})).history instanceof Array,true);
  await assert.rejects(db.$executeRaw`DELETE FROM build_connection.decision`,/permission denied/);
  await assert.rejects(connector.$queryRaw`SELECT actor FROM build_connection.decision`,/permission denied/);
  await assert.rejects(connector.$executeRaw`UPDATE build_connection.decision SET rule=NULL`,/permission denied/);
  const login=token("alice");
  const ownerConsole=await authenticatedConsole(db,login);
  assert.equal((await ownerConsole({action:"list"})).kind,"list");
  const previousKey=generateKeyPairSync("ed25519");
  const previousDevice=await administer(db,first,"alice",{action:"pair",device:{harness:"t3",
    publicKey:previousKey.publicKey.export({format:"der",type:"spki"}).toString("base64"),capabilities:["read-context"]}});
  const enabled=await administer(db,first,"alice",{action:"policy",dailyLimit:3,retentionDays:3,paused:false,reviewedDevices:[previousDevice.device!]});
  assert.throws(()=>sql("-f","scripts/build/projects/recover.sql"),/disconnected clients/);
  pg("pg_dump",...socket,"-d","dearbuild_projects","--exclude-table-data=build_directory.login","-Fc","-f",dir+"/data.dump");
  await listener.close();
  await mcp.close();
  await Promise.all([db.$disconnect(),connector.$disconnect(),operator.$disconnect()]);
  pilot.sql("-c","ALTER DATABASE dearbuild_projects RENAME TO before_restore");
  pg("createdb",...socket,"dearbuild_projects");
  pg("pg_restore",...socket,"-d","dearbuild_projects","--exit-on-error",dir+"/data.dump");
  const count=(query:string)=>sql("-Atc",query).toString().trim();
  assert.equal(count("SELECT count(*) FROM build_directory.login"),"0");
  assert.equal(count("SELECT count(*) FROM build_connection.device WHERE revoked IS NULL"),"1");
  sql("-f","scripts/build/projects/recover.sql");
  assert.equal(count("SELECT count(*) FROM build_connection.entry WHERE operation='register-work'"),"2");
  assert.equal(count("SELECT count(*) FROM build_connection.device WHERE revoked IS NULL"),"0");
  assert.equal(count('SELECT count(*) FROM "BuildProjectMember" WHERE "revokedAt" IS NULL'),"0");
  assert.equal(count("SELECT count(*) FROM build_connection.profile WHERE NOT paused"),"0");
  assert.notEqual(count("SELECT generation FROM build_connection.profile WHERE project='"+first+"'"),enabled.generation);
  const reopened=await connectProjects("console",dir,55439);
  t.after(()=>reopened.$disconnect());
  await assert.rejects(authenticatedConsole(reopened,login));
  assert.deepEqual(await listProjects(reopened,"alice"),[]);
  sql("-c",`UPDATE "BuildProjectMember" SET "revokedAt"=NULL WHERE "projectId"='${first}' AND "userId"='alice'`);
  const recovered=await authenticatedConsole(reopened,token("alice"));
  const opened=await recovered({action:"open",project:first,feature:featureId});
  assert.ok(opened.kind==="detail" && opened.detail.target?.name==="Current sources" && opened.detail.controls?.paused);
  assert.deepEqual(opened.detail.history,before);
  await assert.rejects(recovered({action:"open",project:second}));

  // Both projects used the same registration ID. Only the original T3
  // receipt is visible to the restored owner, without the expired text.
  const lookup={action:"work-receipt",project:first,generation:opened.detail.controls.generation,event:sharedWork} as const;
  const receipt=await recovered(lookup);
  assert.ok(receipt.kind==="work-receipt" && receipt.receipt);
  assert.equal(receipt.receipt.harness,"t3");
  assert.equal(receipt.receipt.outcome,null);
  await assert.rejects(recovered({...lookup,project:second,generation:count("SELECT generation FROM build_connection.profile WHERE project='"+second+"'")}));
  await assert.rejects(recovered({...lookup,generation:enabled.generation}));
  const missing=await recovered({...lookup,event:randomUUID()});
  assert.ok(missing.kind==="work-receipt" && missing.receipt===null);
  const ledger=await administer(reopened,first,"alice",{action:"export"});
  assert.ok(Array.isArray(ledger.records));
  assert.ok("featureHistory" in ledger && Array.isArray(ledger.featureHistory),"Missing feature revisions after restore");
  assert.deepEqual(ledger.featureHistory.map(({id,version,name,purpose,route})=>[id,version,name,purpose,route]),[
    [featureId,1,"Upload","Save one copy","/library"],
    [featureId,2,"Add source","Save one copy","/library"],
    [featureId,3,"Current sources","Save one copy","/library"],
  ]);
  assert.deepEqual(ledger.features?.map(f=>f.name),["Current sources"]);
  for(const entry of ledger.featureHistory) {
    assert.ok(entry.recorded instanceof Date);
    assert.deepEqual(Object.keys(entry).sort(),["id","name","purpose","recorded","route","version"]);
  }
  const registrations=ledger.records.filter(row=>row.operation==="register-work");
  assert.equal(registrations.length,1);
  assert.equal(registrations[0].event,sharedWork);
  assert.equal(registrations[0].payload,null);

  // Resume only the checked project. A replacement gets new grants, never
  // the old device's receipt, even with its project, event and exact body.
  const restored=await connectProjects("connector",dir,55439);
  t.after(()=>restored.$disconnect());
  const key=generateKeyPairSync("ed25519");
  const capabilities=["read-guidance","register-work","receive-event"] as const;
  const replacement=await administer(reopened,first,"alice",{action:"pair",device:{harness:"t3",capabilities:[...capabilities],
    publicKey:key.publicKey.export({format:"der",type:"spki"}).toString("base64")}});
  const resumed=await administer(reopened,first,"alice",{action:"policy",dailyLimit:3,retentionDays:3,paused:false,reviewedDevices:[replacement.device!]});
  assert.notEqual(resumed.generation,enabled.generation);
  const submit=(body:object, negotiation:string|null, event:string=randomUUID(), old=false)=>{
    const message={version:1,project:first,repository:a.draft.repository,harness:"t3",
      device:old?previousDevice.device:replacement.device,generation:resumed.generation,negotiation,
      event,issued:Date.now(),body};
    return exchange(restored,{message,signature:sign(null,signingBytes(message),old?previousKey.privateKey:key.privateKey).toString("base64url")});
  };
  await assert.rejects(submit({operation:"negotiate",capabilities:["read-context"]},null,randomUUID(),true),/Connection unavailable/);
  const fresh=(await submit({operation:"negotiate",capabilities},null)).event;
  const guide=await submit({operation:"read-guidance",feature:featureId,version:3},fresh);
  assert.ok("guidance" in guide);
  assert.deepEqual(guide.guidance,{feature:featureId,version:3,number:2,status:"current",
    decision:{rule:"Keep one source and all notes",reason:"Protect notes",source:"Project interview 2"}});
  const work={operation:"register-work",thread:"same-thread",outcome:"Check Library"};
  await assert.rejects(submit(work,fresh,sharedWork),/Connection unavailable/);
  await assert.rejects(submit({operation:"receive-event",work:sharedWork,feedback:"Reopen"},fresh),/Connection unavailable/);
  assert.equal(count("SELECT count(*) FROM build_connection.entry WHERE operation='register-work'"),"2");
  assert.equal(count("SELECT count(*) FROM build_connection.entry WHERE project='"+first+"' AND event='"+sharedWork+"' AND payload IS NULL"),"1");
  // Only a distinct owner request justifies a new event after recovery.
  const followup={...work,outcome:"Verify retained notes",basis:{feature:featureId,version:3,number:2,receipt:guide.event}};
  const event=randomUUID();
  const next=await submit(followup,fresh,event);
  assert.equal(next.event,event);
  assert.deepEqual(await submit(followup,fresh,event),next);
  const journal=await recovered({action:"open",project:first,feature:featureId});
  assert.ok(journal.kind==="detail" && journal.detail.controls);
  assert.deepEqual(journal.detail.controls.work.items.map(w=>[w.outcome,w.basis?.current,w.basis?.number]),
    [["Verify retained notes",true,2]]);
  assert.equal(count("SELECT count(*) FROM build_connection.entry WHERE operation='register-work'"),"3");
  assert.equal(count("SELECT count(*) FROM build_connection.profile WHERE NOT paused"),"1");
  assert.deepEqual((await readProject(reopened,"alice",first,undefined,featureId)).history,before);
  await administer(reopened,first,"alice",{action:"disconnect"});
  await assert.rejects(submit(followup,fresh,event),/Connection unavailable/);

  // The same name can move to another page or acquire a different purpose.
  // Show the exact scope of each approval even after more revisions.
  const move={...feature,name:"Current sources",route:null,purpose:"Organize notes",previous:{id:featureId,version:3}};
  await administer(reopened,first,"alice",move);
  await administer(reopened,first,"alice",{...decision,version:4,previous:2,rule:"Group by source"});
  await administer(reopened,first,"alice",{...feature,previous:{id:featureId,version:4}});
  const revised=await readProject(reopened,"alice",first,undefined,featureId);
  assert.equal(revised.target?.name,"Upload");
  assert.deepEqual(revised.history.map(d=>[d.number,d.version,d.name,d.purpose,d.route]),[
    [3,4,"Current sources","Organize notes",null],
    [2,3,"Current sources","Save one copy","/library"],
    [1,3,"Current sources","Save one copy","/library"],
  ]);
  assert.doesNotMatch(JSON.stringify(revised.history),/alice|beth|Saved items|same-thread/);
});
