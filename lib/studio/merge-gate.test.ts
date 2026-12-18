import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createStudioDb } from "./db";
import { assertStudioMergeReady } from "./merge-gate";
const sha=(v:string|Buffer)=>createHash("sha256").update(v).digest("hex");
test("all producer database entry points fail closed; verified identity and schema required; freeze is immediate",async()=>{
 const dir=mkdtempSync(path.join(os.tmpdir(),'studio-gate-')), file=path.join(dir,'ready.json');
 const env={NODE_ENV:'production' as const,DATABASE_URL:'postgresql://fixture.invalid/crm',STUDIO_MERGE_STATE_FILE:file};
 try {
  const valid={version:1,verified:true,database:sha(env.DATABASE_URL),copyDigest:'a'.repeat(64),migrationDigest:sha(readFileSync('prisma/migrations/20261028100000_studio_schema/migration.sql'))};
  for(const producer of ['web','worker','cron','Mac']) {
   assert.throws(()=>assertStudioMergeReady(env),/not_verified_or_frozen/,producer);
  }
  for(const patch of [{verified:false},{database:'other'},{migrationDigest:'b'.repeat(64)},{copyDigest:null},{version:2}]) {
   writeFileSync(file,JSON.stringify({...valid,...patch}));assert.throws(()=>assertStudioMergeReady(env));
  }
  writeFileSync(file,JSON.stringify(valid));assert.doesNotThrow(()=>assertStudioMergeReady(env));
  unlinkSync(file);assert.throws(()=>assertStudioMergeReady(env));
  const previous = process.env;
  try {
   process.env = {...previous,...env};
   let attempts = 0;
   const client = createStudioDb({$queryRaw: (()=>{attempts++;throw new Error("query reached")}) as never});
   const probes = [()=>client.call("test"),()=>client.rows({} as never),()=>client.one({} as never)];
   for (const probe of probes) {
    await assert.rejects(probe(),/not_verified_or_frozen/);
    writeFileSync(file,JSON.stringify(valid));
    await assert.rejects(probe(),/Studio database request failed/);
    writeFileSync(file,JSON.stringify({...valid,database:"wrong"}));
    await assert.rejects(probe(),/not_verified_or_frozen/);
    unlinkSync(file);
    await assert.rejects(probe(),/not_verified_or_frozen/);
   }
   assert.equal(attempts,3);
  } finally {process.env=previous;}
  for(const [name,start] of [["deploy-local-build.sh","PROCESS_ROLE=web pm2 start"],["scripts/studio-deploy-readiness.sh","pm2 delete"]]) {
   const source=readFileSync(name,"utf8");
   assert.ok(source.includes("assertStudioMergeReady()") && source.indexOf("assertStudioMergeReady()") < source.indexOf(start));
  }
 } finally {rmSync(dir,{recursive:true,force:true});}
});
