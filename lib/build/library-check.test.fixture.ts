import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { promises as fs } from "node:fs";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";
import { webFixture } from "./serving-review-evidence.test.fixture";
import { pilotCatalog, pilotNodeSpec } from "./pilot/setup-catalog";
import { prepare } from "../../scripts/build/library-proof";
import { sample as sampleSchema } from "./library-proof";
import type { LibrarySubmission } from "./library-import-observation.test.fixture";

export async function libraryFixture(t:TestContext, bin:string, measureImport:boolean | LibrarySubmission=false) {
  const fixture = await buildTestDatabase(t,bin);
  const {db,sql,dir} = fixture;
  const {admin,session} = await buildTestAdmin(t,fixture);
  const web = await webFixture(t);
  let now=Date.now();
  const release = {revision:"a".repeat(40),buildId:"sample_1",fingerprint:"1".repeat(64),slot:"green",
    at:new Date(now-30000).toISOString().replace(/\.\d+Z$/,"+00:00")} as const;
  const previous = {...release,revision:"b".repeat(40),slot:"blue",at:"2026-01-01T12:00:00+00:00"} as const;
  await web.publish(release,previous);
  sql("-f","prisma/migrations/20261220120000_dearbuild_owner_chat/migration.sql");
  sql("-f","prisma/migrations/20261226140000_dearbuild_mac_reader/migration.sql");
  sql("-f","prisma/migrations/20261220130000_dearbuild_chat_tasks/migration.sql");
  sql("-f","prisma/migrations/20261221140000_dearbuild_task_preferences/migration.sql");
  sql("-f","prisma/migrations/20261221170000_dearbuild_chat_input/migration.sql");
  sql("-f","prisma/migrations/20261222120000_dearbuild_task_access/migration.sql");
  sql("-f","prisma/migrations/20261223040000_dearbuild_thread_settlement/migration.sql");
  sql("-c",`INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','owner','OWNER')`);
  const item=pilotCatalog.features.find(f=>f.name==="Import video")!;
  const spec = pilotNodeSpec(item,"owner",new Date().toISOString());
  await db.buildNode.create({data:{id:item.id,projectId:admin.project.projectId,revision:1,spec:JSON.parse(JSON.stringify(spec))}});
  process.env.DEARBUILD_OWNER_MEMORY_ENABLED="1";
  const { POST }=await import("../../app/api/build/product-memory/route");
  const target={subjectId:item.id,app:"estio",kind:"feature",nodeRevision:1};
  const text="Use a separate source when you add the same video URL twice. Keep the human notes.";
  async function write(command:object) {
    const response=await POST(new Request("https://estio.co/api/build/product-memory",{
      method:"POST",headers:{host:"estio.co",origin:"https://estio.co","content-type":"application/json"},
      body:JSON.stringify({action:"write",target,command})
    }));
    assert.equal(response.status,200,await response.text());
  }
  await write({action:"feedback",recordId:"feedback",eventId:"capture",submissionId:"entry",
    expectedRevision:0,text:"Private project feedback",reason:"Original"});
  await write({action:"draft",recordId:"rule",eventId:"draft",expectedRevision:0,
    feedbackRecordId:"feedback",feedbackRevision:1,kind:"decision",text,reason:"Draft"});
  await write({action:"accept",eventId:"accept",recordId:"rule",expectedRevision:1,activeRevision:null,
    draftEventId:"draft",reason:"Separate research records."});
  const owner=generateKeyPairSync("ed25519"),operator=generateKeyPairSync("ed25519");
  const key=(pair:typeof owner)=>pair.publicKey.export({format:"der",type:"spki"}).toString("base64url");
  const scope={project:"estio-pilot",feature:item.id,revision:1,edition:"estio",scenario:"library-video-import"};
  const mapping={...scope,kind:"owner-criteria-v1",decision:{recordId:"rule",revision:2},feedback:{recordId:"feedback",revision:1},
    scope:"estio",textDigest:createHash("sha256").update(text).digest("hex"),
    criteria:{source:"separate",notes:"retained",retry:"unspecified"}};
  async function observe() {
    const {installStudioImports}=await import("./library-import-observation.test.fixture");
    const studio=await installStudioImports(t,fixture,session);
    const snapshots:unknown[]=[];
    const saved={...session};
    try {
      const measured=await studio.measure(t,"estio","east",snapshots,
        typeof measureImport==="function" ? measureImport : undefined,
        typeof measureImport==="function" ? async (_,reply)=>{
          assert.equal(reply.browser?.build_id,release.buildId);
          assert.equal(reply.browser?.returned_id,reply.recordId);
        } : undefined);
      now=Date.now();
      const bytes=prepare("measure",{...scope,release,test:measured.testRevision,snapshots},now);
      assert.doesNotMatch(bytes,/My notes|Fixture0001|user_local|d34db001|Digest/);
      return sampleSchema.parse(JSON.parse(bytes));
    } finally {
      Object.assign(session,saved);
      studio.restoreFetch();
    }
  }
  const sample=measureImport ? await observe() : sampleSchema.parse({...scope,kind:"serving-test-v1",release,
    checkedAt:new Date(now).toISOString(),test:"c".repeat(40),activeSources:1,returnedOriginal:true,
    notesRetained:true,retryReturnedSame:true,retryRowsUnchanged:true});
  const proof=(input:object,pair:typeof owner)=>sign(null,Buffer.from(JSON.stringify(input)),pair.privateKey).toString("base64url");
  const raw=JSON.stringify({mapping,ownerSignature:proof(mapping,owner),sample,testSignature:proof(sample,operator)});
  const file=dir+"/observation.json";
  await fs.writeFile(file,raw,{mode:0o600});
  const open=fs.open;
  t.mock.method(fs,"open",(path:string,...args:Parameters<typeof fs.open> extends [unknown,...infer A]?A:never)=>
    open(path==="/home/martin/.deploy-state/dearbuild-checks/estio.json"?file:path,...args));
  const model="gpt-6.2-sol";
  Object.assign(process.env,{DEARBUILD_OWNER_MEMORY_ENABLED:"0",DEARBUILD_OWNER_LOOKUP_ONLY:"1",
    DEARBUILD_OWNER_CHAT_ENABLED:"1",DEARBUILD_CHAT_TASKS_ENABLED:"1",DEARBUILD_CHAT_MODELS:model,
    DEARBUILD_CHAT_RELAY_SECRET:randomBytes(32).toString("hex"),DEARBUILD_LIBRARY_CHECKS_ENABLED:"1",
    DEARBUILD_CRITERIA_PUBLIC_KEY:key(owner),DEARBUILD_TEST_PUBLIC_KEY:key(operator)});
  return {db,sql,admin,session,write,web,release,previous,item,now,file,raw,owner,operator,key,mapping,sample,proof,model,POST};
}
