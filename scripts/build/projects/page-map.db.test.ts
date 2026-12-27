import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync,writeFileSync } from "node:fs";
import { generateKeyPairSync,randomUUID,sign } from "node:crypto";
import { authenticatedConsole } from "./host";
import { administer,exchange,signingBytes } from "./connector";
import { independentDatabase } from "./isolated.test.fixture";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("a populated console upgrade keeps the old map and requires a fresh device negotiation after confirmation",
  {skip:!bin},async t=>{
  const project="project-"+randomUUID(), repository="github.com/example/archive", prior="1".repeat(40);
  const {db,device:service,dir,sql,token}=await independentDatabase(t,bin!,{beforePageMap:`
    INSERT INTO build_directory.account(id,label) VALUES ('owner','Owner');
    INSERT INTO "BuildProject" VALUES ('${project}','Archive');
    INSERT INTO "BuildProjectMember" ("projectId","userId",role) VALUES ('${project}','owner','OWNER');
    INSERT INTO "BuildRepository" VALUES ('repo','${project}','${repository}');
    INSERT INTO "BuildEdition" VALUES ('${project}','primary');
    INSERT INTO build_connection.profile(project,repository,brief,revision,pages)
      VALUES ('${project}','${repository}','{"name":"Archive","audience":"Writers","outcome":"Save","success":"Find"}',
      '${prior}','[{"name":"Old","route":"/old"}]');`});
  const checkout=dir+"/archive";
  mkdirSync(checkout+"/app/new",{recursive:true});
  writeFileSync(checkout+"/app/new/page.tsx","not exported");
  mkdirSync(checkout+"/src/pages/help",{recursive:true});
  writeFileSync(checkout+"/src/pages/help/index.js","not exported");
  mkdirSync(checkout+"/app/_hidden");
  writeFileSync(checkout+"/app/_hidden/page.tsx","not exported");
  const git=(...args:string[])=>execFileSync("git",args,{cwd:checkout,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
  git("init");
  git("remote","add","origin","https://"+repository);
  git("add",".");
  git("-c","user.name=fixture","-c","user.email=test@example.invalid","commit","-m","New page");
  const revision=git("rev-parse","HEAD");
  sql("-c",`INSERT INTO build_directory.source(account,repository,checkout,revision)
    VALUES ('owner','${repository}','${checkout}','${revision}')`);
  const owner=await authenticatedConsole(db,token("owner"));
  const {publicKey,privateKey}=generateKeyPairSync("ed25519");
  const {device}=await administer(db,project,"owner",{action:"pair",device:{harness:"t3",capabilities:["read-context"],
    publicKey:publicKey.export({format:"der",type:"spki"}).toString("base64")}});
  const {generation}=await administer(db,project,"owner",{action:"policy",dailyLimit:20,retentionDays:30,paused:false,reviewedDevices:[device!]});
  const read=(id:string,negotiation:string|null)=>{
    const body=negotiation?{operation:"read-context"}:{operation:"negotiate",capabilities:["read-context"]};
    const message={version:1,project,repository,device,generation:id,harness:"t3",event:randomUUID(),negotiation,issued:Date.now(),body};
    return exchange(service,{message,signature:sign(null,signingBytes(message),privateKey).toString("base64url")});
  };
  const oldGrant=(await read(generation,null)).event;
  const saved=await read(generation,oldGrant);
  assert.ok(saved.operation==="read-context" && "revision" in saved);
  assert.equal(saved.revision,prior);
  const preview=await owner({action:"review-pages",project,generation});
  assert.ok(preview.kind==="pages" && preview.token);
  assert.deepEqual(preview.changes.removed,["/old"]);
  assert.deepEqual(preview.changes.added,["/new","/help"]);
  const updated=await owner({action:"update-pages",project,token:preview.token});
  assert.ok(updated.kind==="detail" && updated.detail.controls);
  const current=updated.detail.controls.generation;
  await assert.rejects(read(generation,oldGrant));
  await assert.rejects(read(current,oldGrant));
  const result=await read(current,(await read(current,null)).event);
  assert.ok(result.operation==="read-context" && "revision" in result);
  assert.equal(result.revision,revision);
  assert.deepEqual(result.proposedPages,[{name:"New",route:"/new"},{name:"Help",route:"/help"}]);
  assert.equal(sql("-Atc","SELECT pages->0->>'route' FROM build_connection.page_history").toString().trim(),"/old");
});
