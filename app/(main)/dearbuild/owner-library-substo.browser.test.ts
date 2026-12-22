import test from "node:test";
import assert from "node:assert/strict";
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
  const release={revision:"a".repeat(40),buildId:"sample_1",fingerprint:"1".repeat(64),slot:"blue",
    at:new Date(Date.now()-30000).toISOString().replace(/\.\d+Z$/,"+00:00")};
  const snapshots:unknown[]=[];
  const measured=await studio.measure(t,"substo","south",snapshots,submit);
  const scope={project:measured.projectId,feature:"pilot-20261220-studio-source-import",revision:1,
    edition:"substo",scenario:"library-video-import",release,test:measured.testRevision};
  const sample=JSON.parse(prepare("measure",{...scope,snapshots}));
  assert.partialDeepStrictEqual(sample,{edition:"substo",activeSources:1,returnedOriginal:true,
    notesRetained:true,retryReturnedSame:true,retryRowsUnchanged:true});
  assert.throws(()=>prepare("measure",{...scope,edition:"estio",snapshots}),/Inconsistent Studio snapshots/);

  // Inject loss only into the disposable database, after characterizing the real retry.
  const [row]=await studio.read();
  const key=row.payload.importRequestKeys[1].split(":").at(-1)!;
  assert.equal(await fixture.db.$executeRaw`UPDATE studio.studio_records SET payload=payload-'notes'
    WHERE location_id='south' AND id=${row.id}::uuid`,1);
  const afterLoss=fixture.sql("-qAt","-v","edition=substo","-v","location=south","-v","actor=user_local",
    "-v","video_id=Fixture0001","-v","request_key="+key,"-v","original_id="+row.id,"-v","returned_id="+row.id,
    "-v","stage=retry","-f","scripts/build/library-snapshot.sql").toString().trim();
  const changed=prepare("measure",{...scope,snapshots:[snapshots[0],snapshots[1],JSON.parse(afterLoss)]});
  assert.partialDeepStrictEqual(JSON.parse(changed),{notesRetained:false,retryReturnedSame:true,retryRowsUnchanged:false});
  assert.doesNotMatch(changed,/My notes|Fixture0001|user_local|Digest/);
  assert.ok(!changed.includes(key) && !changed.includes(row.id));
});
