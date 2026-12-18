import test from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { hour, fresh, nextRun, problemsAt, receipt, retention, type Snapshot } from "./policy";
import { allowed, requestBackup, save, status } from "./state";

const now = Date.parse("2026-12-18T12:00:00Z");
const at = (hours:number) => new Date(now-hours*hour).toISOString();
function object(hours:number) {
  const date=at(hours);
  return {key:"postgres-backups/estio/scheduled/"+date.slice(0,10)+"/"+date.replaceAll(":","")+"-12345678-1234-1234-1234-123456789abc.tar.age", at:date, bytes:500};
}
function sample(): Snapshot {
  return {latest:{...object(2),verifiedAt:at(2),sha256:"1".repeat(64)}, at:at(0), problems:[],free:9*1024**3,
    macAt:null,lastAlert:null,lastFailure:null,drill:null,recent:[],stored:0,total:0,review:0,reviewBytes:0,dbBytes:0,schedule:true,journalActive:false};
}

test("untrusted receipt never supplies a path or a false success",()=>{
  const ok=sample().latest!;
  assert.ok(receipt.safeParse(ok).success);
  for (const bad of [{sha256:"x"},{bytes:0},{key:ok.key.replace("scheduled","manual")},{key:ok.key+"/../../x"},{verifiedAt:"yesterday"}])
    assert.equal(receipt.safeParse({...ok,...bad}).success,false);
  assert(!fresh(at(-2),now,14*hour));
  assert.deepEqual(problemsAt(null,now),["monitor","missing"]);
  assert.deepEqual(problemsAt(sample(),now),[]);
  assert.deepEqual(problemsAt(sample(),now+13*hour,at(2)),["monitor","late","queue"]);
});
test("next run rolls over the day and excludes the current scheduled minute",()=>{
  assert.equal(nextRun(now),"2026-12-18T14:17:00.000Z");
  assert.equal(nextRun(Date.parse(nextRun(now))),"2026-12-19T02:17:00.000Z");
});
test("retention never selects manual, malformed, new, weekly, monthly or current copies",()=>{
  const rows=[0,1,14*24,20*24,20*24+1,28*24,75*24,75*24+1,500*24,502*24].map(object);
  const manual={...rows[8],key:rows[8].key.replace("scheduled","manual")};
  const r=retention([...rows.reverse(),manual,object(-1),{...manual,key:"other"}],object(502*24).key,now);
  assert.equal(r.total,10);
  assert.deepEqual(r.review.map(o=>o.at),[20*24+1,75*24+1,500*24].map(at));
  assert.equal(r.bytes,1500);
  assert.throws(()=>retention([],object(0).key,now));
});
test("request requires a fresh monitor, disk reserve, enabled cron and cooldown",()=>{
  const s=sample();
  assert.ok(allowed(s,now));
  for (const changes of [{free:0},{at:at(1)},{schedule:false},{latest:{...s.latest!,verifiedAt:at(0)}}])
    assert(!allowed({...s,...changes},now));
});
test("parallel requests create one fixed marker and invalid reports fail closed",async t=>{
  const dir=await mkdtemp(tmpdir()+"/pg-health-");
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await writeFile(dir+"/health.json","invalid");
  assert.equal((await status(dir)).data,null);
  assert(!await requestBackup(dir));
  await save("health.json",{...sample(),at:new Date().toISOString(),latest:null},dir);
  const results=await Promise.all(Array.from({length:10},()=>requestBackup(dir)));
  assert.equal(results.filter(Boolean).length,1);
  assert.equal(await readFile(dir+"/request","utf8"),"backup\n");
});
test("route, test notification and backup request check the platform administrator separately",async()=>{
  const page=await readFile("app/(main)/admin/platform/backups/page.tsx","utf8");
  assert.equal(page.match(/await getPlatformAdminContext\(\)/g)?.length,3);
  assert.match(page,/if \(!actor\) notFound\(\)/);
  assert.match(page,/userId: actor.internalUserId/);
  assert.doesNotMatch(page,/child_process|execSync|credentials|DATABASE_URL/);
});
