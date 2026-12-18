import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { holdClaims } from "./claim-hold";
import { verify, receiptPath } from "./connection.cjs";

test("receipt binds the release to a validated local application login", () => {
  const sha=(s:string)=>createHash("sha256").update(s).digest("hex");
  const url="postgresql://estio_app:fixture@127.0.0.1:5432/estio";
  const env={DATABASE_URL:url,DIRECT_URL:url,STUDIO_MERGE_STATE_FILE:receiptPath};
  const receipt={database:sha(url),version:1,verified:true,migrationDigest:sha("ddl"),archiveDigest:sha("dump"),copyDigest:sha("inventory")};
  verify(env,receipt,"ddl");
  for (const bad of [url+"?host=remote",url.replace("127.0.0.1","remote"),url.replace("estio_app","estio_owner")]) {
    assert.throws(()=>verify({...env,DATABASE_URL:bad,DIRECT_URL:bad},{...receipt,database:sha(bad)},"ddl"));
  }
  assert.throws(()=>verify(env,receipt,"changed"));
  assert.throws(()=>verify(env,{...receipt,verified:false},"ddl"));
});

test("held claims roll back real probes, propagate failures and resume after publication",async()=>{
  let held=true,committed=false,broken=false;
  const queue={claim:async()=>[{id:"real"}]};
  const prisma={$transaction:async(run:Function)=>{
    let count=0;
    await run({$queryRaw:async()=>{
      if(broken) throw Error("database down");
      return count++===0 ? [{name:"studio_claim_jobs",in_names:["p_worker_id","p_limit","p_lease_seconds"],in_types:["text","integer","integer"],defaults:0,retset:true}] : [{v:[{id:"probe"}]}];
    }});
    committed=true;
  }};
  const safe=holdClaims(queue as never,prisma as never,()=>held);
  assert.deepEqual(await safe.claim("worker",1,60),[]);
  assert.equal(committed,false);
  broken=true;
  await assert.rejects(safe.claim("worker",1,60));
  held=false;
  assert.deepEqual(await safe.claim("worker",1,60),[{id:"real"}]);
});

test("frozen handover rejects changed rows, missing ledger, and partial inventories",async()=>{
  const {compare}=await import("./verify-move.cjs");
  const sample=["migrations|295","view:studio.studio_location_members|6|def","sequence:a|5|t","function:sample|abc","table:public._prisma_migrations|303|abc","table:public.UserLocationRole|6|def",
    ...Array.from({length:299},(_,i)=>"table:public.demo"+i+"|0|abc")].join("\n");
  assert.match(compare(sample,sample),/^[0-9a-f]{64}$/);
  assert.throws(()=>compare(sample,sample.replace("def","abc")));
  for(const invalid of [sample.replace("295","294"),sample.replace("view:","table:"),"","migrations|295"]) assert.throws(()=>compare(invalid,invalid));
});
