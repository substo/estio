import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { revisions } from "@/lib/build/behavior-comparison.test.fixture";
import { buildTestAdmin, buildTestDatabase } from "@/lib/build/test-postgres";
import { installStudioImports } from "@/lib/build/library-import-observation.test.fixture";
import { prepare } from "@/scripts/build/library-proof";
import { libraryForm } from "./library-import-form.test.fixture";

const bin=process.env.DEARBUILD_TEST_PG_BIN;

test("Substo Library retries the same save and the operator detects a change to the original notes", {skip:!bin}, async t=>{
  const fixture=await buildTestDatabase(t,bin!);
  const {session}=await buildTestAdmin(t,fixture);
  const submit=await libraryForm(t,"substo","south",1440);
  const studio=await installStudioImports(t,fixture,session);
  const operator=spawn("python3",["-IBS","scripts/library-observe.test.py","--fixture",fixture.dir,bin+"/psql"],
    {stdio:["pipe","pipe","inherit"],timeout:30000});
  const exit=once(operator,"close");
  t.after(async()=>{if (operator.exitCode===null && !operator.signalCode) operator.kill(); await exit;});
  const lines=createInterface({input:operator.stdout})[Symbol.asyncIterator]();
  async function line():Promise<string> {
    const next=await lines.next();
    assert.ok(!next.done,"Observation stopped");
    return next.value;
  }
  const release=JSON.parse(await line());
  operator.stdin.write(JSON.stringify({release,revision:1,edition:"substo",actor:"user_local",location:"south",
    video_id:"Fixture0001",test:revisions().testRevision})+"\n");
  assert.equal(await line(),"original");
  const snapshots:unknown[]=[];
  const measured=await studio.measure(t,"substo","south",snapshots,submit,async(stage,reply)=>{
    operator.stdin.write(JSON.stringify({stage,request_key:reply.idempotencyKey,returned_id:reply.recordId})+"\n");
    if(stage!=="retry") assert.equal(await line(),stage==="original"?"repeat":"retry");
  });
  const output=await line();
  assert.doesNotMatch(output,/My notes|Fixture0001|user_local|south|request_key|returned_id|token/);
  assert.deepEqual(await exit,[0,null]);
  const scope={project:measured.projectId,feature:"pilot-20261220-studio-source-import",revision:1,
    edition:"substo",scenario:"library-video-import",release,test:measured.testRevision};
  const sample=JSON.parse(prepare("measure",JSON.parse(output)));
  const manual=JSON.parse(prepare("measure",{...scope,snapshots}));
  assert.deepEqual(sample,{...manual,checkedAt:sample.checkedAt});
  assert.partialDeepStrictEqual(sample,{edition:"substo",activeSources:1,returnedOriginal:true,
    notesRetained:true,retryReturnedSame:true,retryRowsUnchanged:true});
  assert.throws(()=>prepare("measure",{...scope,edition:"estio",snapshots}),/Inconsistent Studio snapshots/);

  // Inject loss only into the disposable database, after characterizing the real retry.
  const [row]=await studio.read();
  const key=row.payload.importRequestKeys[1].split(":").at(-1)!;
  assert.equal(await fixture.db.$executeRaw`UPDATE studio.studio_records SET payload=payload-'notes'
    WHERE location_id='south' AND id=${row.id}::uuid`,1);
  const captureRetry=(returned=row.id,stage="retry")=>fixture.sql("-qAt","-v","edition=substo","-v","location=south","-v","actor=user_local",
    "-v","video_id=Fixture0001","-v","request_key="+key,"-v","original_id="+row.id,"-v","returned_id="+returned,
    "-v","stage="+stage,"-f","scripts/build/library-snapshot.sql").toString().trim();
  const changed=prepare("measure",{...scope,snapshots:[snapshots[0],snapshots[1],JSON.parse(captureRetry())]});
  assert.partialDeepStrictEqual(JSON.parse(changed),{notesRetained:false,retryReturnedSame:true,retryRowsUnchanged:false});
  assert.doesNotMatch(changed,/My notes|Fixture0001|user_local|Digest/);
  assert.ok(!changed.includes(key) && !changed.includes(row.id));

  // An unrelated third import for the same URL must not look like a changed retry.
  await studio.importStudioLibrary("south", {input:"https://youtu.be/Fixture0001",
    idempotencyKey:"d34db001-0000-4000-8000-000000000003"});
  assert.equal(captureRetry(),"");

  // A separate second source with its own key is a valid result too.
  const [first,second]=row.payload.importRequestKeys;
  const split="d34db001-0000-4000-8000-000000000004";
  await fixture.db.$executeRaw`INSERT INTO studio.studio_records
      (location_id,id,kind,title,payload,created_by_clerk_user_id)
    SELECT location_id,${split}::uuid,kind,title,jsonb_build_object('url',source_url,
      'importRequestKeys',jsonb_build_array(${second}::text),
      'importRequestSources',jsonb_build_object(${second}::text,source_url)),created_by_clerk_user_id
    FROM studio.studio_records WHERE location_id='south' AND id=${row.id}::uuid`;
  await fixture.db.$executeRaw`UPDATE studio.studio_records SET payload=payload || jsonb_build_object(
      'importRequestKeys',jsonb_build_array(${first}::text),
      'importRequestSources',jsonb_build_object(${first}::text,source_url))
      WHERE location_id='south' AND id=${row.id}::uuid`;
  const separate=prepare("measure",{...scope,snapshots:[snapshots[0],
    JSON.parse(captureRetry(split,"repeat")),JSON.parse(captureRetry(split))]});
  assert.partialDeepStrictEqual(JSON.parse(separate),{activeSources:2,returnedOriginal:false,
    notesRetained:false,retryReturnedSame:true,retryRowsUnchanged:true});
  await fixture.db.$executeRaw`UPDATE studio.studio_records SET payload=payload-'importRequestSources'
    WHERE location_id='south' AND id=${row.id}::uuid`;
  assert.equal(captureRetry(split),"");
});
