import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { spawnSync } from "node:child_process";
import { prepare } from "./library-proof";
import { checkBundle } from "../../lib/build/library-proof";
import { differences } from "../../lib/build/library-check-api";

const now=Date.now();
const release={revision:"a".repeat(40),buildId:"sample_1",fingerprint:"1".repeat(64),slot:"green",
  at:new Date(now-30000).toISOString().replace(/\.\d+Z$/,"+00:00")} as const;
const pin={project:"estio-pilot",feature:"pilot-20261220-studio-source-import",revision:1,edition:"estio",scenario:"library-video-import"};
const criteria={...pin,decision:{recordId:"rule",revision:2},feedback:{recordId:"feedback",revision:1},
  scope:"both",acceptedText:"Keep approved notes.",criteria:{source:"unspecified",notes:"retained",retry:"unchanged"}};
const original={requestKeyDigest:"2".repeat(64),returnedSourceDigest:"3".repeat(64),
  activeSourceDigests:["3".repeat(64)],originalNotesDigest:"4".repeat(64),rowsDigest:"5".repeat(64)};
const repeat={...original,requestKeyDigest:"6".repeat(64),rowsDigest:"7".repeat(64)};
const measurement={...pin,release,checkedAt:new Date(now).toISOString(),test:"c".repeat(40),original,repeat,retry:repeat};

test("three scoped Studio snapshots produce only the dated outcome for the test signer",()=>{
  const snapshots=[original,repeat,repeat].map((evidence,index)=>({
    stage:["original","repeat","retry"][index], edition:"estio", scopeDigest:"9".repeat(64),
    capturedAt:new Date(now-2000+index*1000).toISOString(), evidence,
  }));
  const input={...pin,release,test:measurement.test,snapshots};
  const bytes=prepare("measure",input,now);
  assert.equal(bytes,prepare("observation",measurement,now));
  assert.doesNotMatch(bytes,/Digest|snapshots|requestKey|capturedAt/);
  const [a,b,c]=snapshots;
  for (const bad of [[a,b],[a,b,b],[c,b,a],[a,b,c,c],[a,{...b,edition:"substo"},c],
    [a,b,{...c,scopeDigest:"a".repeat(64)}],[a,b,{...c,capturedAt:b.capturedAt}],
    [a,b,{...c,evidence:original}],[a,b,{...c,actor:"private"}],
    [a,b,{...c,evidence:{...repeat,returnedSourceDigest:"7".repeat(64),activeSourceDigests:["7".repeat(64)]}}],
    [{...a,capturedAt:new Date(now-60000).toISOString()},b,c]])
    assert.throws(()=>prepare("measure",{...input,snapshots:bad},now));
  assert.throws(()=>prepare("measure",input,now-1));
  const at=a.capturedAt.replace("Z","001+00:00");
  assert.throws(()=>prepare("measure",{...input,release:{...release,at}},now),/Inconsistent Studio snapshots/);
  assert.throws(()=>prepare("measure",{...input,snapshots:[a,{...b,evidence:{...repeat,rowsDigest:original.rowsDigest}},c]},now));
  assert.throws(()=>prepare("measure",input,now+86400001));
  assert.throws(()=>prepare("measure",{...input,checkedAt:measurement.checkedAt},now));
  const changed=JSON.parse(prepare("measure",{...input,snapshots:[a,b,{...c,
    evidence:{...repeat,rowsDigest:"f".repeat(64)}}]},now));
  assert.equal(changed.retryRowsUnchanged,false);
  assert.equal(changed.notesRetained,true);
  const lostOnRetry=JSON.parse(prepare("measure",{...input,snapshots:[a,b,{...c,
    evidence:{...repeat,rowsDigest:"f".repeat(64),originalNotesDigest:"a".repeat(64)}}]},now));
  assert.equal(lostOnRetry.notesRetained,false);
  assert.equal(lostOnRetry.retryRowsUnchanged,false);
  // A later restore cannot hide loss during the second import.
  const restored=JSON.parse(prepare("observation",{...measurement,
    repeat:{...repeat,originalNotesDigest:"a".repeat(64)},retry:{...repeat,rowsDigest:"f".repeat(64)}},now));
  assert.equal(restored.notesRetained,false);
});

function signer() {
  const {publicKey,privateKey}=generateKeyPairSync("ed25519");
  return {key:publicKey.export({format:"der",type:"spki"}).toString("base64url"),
    sign:(value:string)=>sign(null,Buffer.from(value),privateKey).toString("base64url")};
}
const published={...release,at:"2026-12-23T12:00:00.123456+00:00"};
const early="2026-12-23T12:00:00.123455Z";
const exact="2026-12-23T12:00:00.123456Z";
const boundary=Date.parse("2026-12-23T12:00:01.000Z");
test("direct measurements respect publication, expiry and future times within a millisecond",()=>{
  const report=(checkedAt:string,clock=boundary)=>prepare("observation",{...measurement,release:published,checkedAt},clock);
  assert.throws(()=>report(early));
  assert.throws(()=>report("2026-12-23T12:00:00.123Z"));
  assert.throws(()=>report("2026-12-23T12:00:01.000001Z"));
  assert.throws(()=>report(exact,NaN));
  assert.equal(JSON.parse(report(exact)).checkedAt,exact);
  assert.equal(JSON.parse(report("2026-12-23T12:00:00.124Z")).returnedOriginal,true);
  assert.throws(()=>report(exact,Date.parse(exact)+86400001));
});

test("signed samples cannot predate the release or exceed the clock by a microsecond",()=>{
  const owner=signer(),operator=signer();
  const rule=prepare("criteria",criteria);
  const base=JSON.parse(prepare("observation",{...measurement,release:published,checkedAt:exact},boundary));
  const checked=(checkedAt:string,clock=boundary)=>{
    const sample={...base,checkedAt};
    const bundle=JSON.stringify({mapping:JSON.parse(rule),ownerSignature:owner.sign(rule),
      sample,testSignature:operator.sign(JSON.stringify(sample))});
    return checkBundle(bundle,owner.key,operator.key,"estio",published,clock);
  };
  assert.ok(checked(exact));
  assert.equal(checked(early),undefined);
  assert.equal(checked("2026-12-23T12:00:01.000001Z"),undefined);
  assert.ok(checked("2026-12-23T12:00:01.000Z",boundary+86400000));
  assert.equal(checked("2026-12-23T12:00:00.999999Z",boundary+86400000),undefined);
});

test("a rule about notes alone detects loss during retry without a rule about retries",()=>{
  const owner=signer(),operator=signer();
  const rule=prepare("criteria",{...criteria,criteria:{...criteria.criteria,retry:"unspecified"}});
  const report=prepare("observation",{...measurement,
    retry:{...repeat,rowsDigest:"f".repeat(64),originalNotesDigest:"a".repeat(64)}},now);
  const bundle=JSON.stringify({mapping:JSON.parse(rule),ownerSignature:owner.sign(rule),
    sample:JSON.parse(report),testSignature:operator.sign(report)});
  const checked=checkBundle(bundle,owner.key,operator.key,"estio",release,now);
  assert.ok(checked);
  assert.deepEqual(differences(checked.result),["notes"]);
});

test("two independent signatures on redacted statements verify with the serving reader",()=>{
  const owner=signer(),operator=signer();
  const run=(action:string,input:string)=>spawnSync(process.execPath,["--import","tsx","scripts/build/library-proof.ts",action],
    {input,encoding:"utf8",env:{NODE_ENV:"test",PATH:process.env.PATH,NODE_NO_WARNINGS:"1",
      DEARBUILD_CRITERIA_PUBLIC_KEY:owner.key,DEARBUILD_TEST_PUBLIC_KEY:operator.key}});
  const m=run("criteria",JSON.stringify(criteria)),s=run("observation",JSON.stringify(measurement));
  assert.equal(m.status,0,m.stderr);
  assert.equal(s.status,0,s.stderr);
  assert.ok(!m.stdout.includes(criteria.acceptedText));
  for (const digest of [repeat.requestKeyDigest,original.originalNotesDigest,original.returnedSourceDigest,repeat.rowsDigest])
    assert.ok(!s.stdout.includes(digest));
  const packet={edition:"estio",release,mapping:JSON.parse(m.stdout),ownerSignature:owner.sign(m.stdout),
    sample:JSON.parse(s.stdout),testSignature:operator.sign(s.stdout)};
  const result=run("assemble",JSON.stringify(packet));
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(checkBundle(result.stdout,owner.key,operator.key,"estio",release,now)?.result.observed,
    {source:"reuse",notes:"retained",retry:"unchanged"});
  for(const invalid of [JSON.stringify({...packet,edition:"substo"}),JSON.stringify({...packet,testSignature:owner.sign(s.stdout)}),
    JSON.stringify(packet).replace('{"edition"', '{"edition":"private-input","edition"')]) {
    const fail=run("assemble",invalid);
    assert.equal(fail.status,1);
    assert.equal(fail.stdout,"");
    assert.ok(!fail.stderr.includes("private-input"));
  }
});

test("inconsistent observations fail and a changed retry stays visible",()=>{
  for(const update of [{repeat:original},{retry:original},{checkedAt:new Date(now+10000).toISOString()},
    {retry:{...repeat,originalNotesDigest:"f".repeat(64)}},{extra:"private data"},
    {retry:{...repeat,rowsDigest:"f".repeat(64),returnedSourceDigest:"8".repeat(64),activeSourceDigests:["8".repeat(64)]}}])
    assert.throws(()=>prepare("observation",{...measurement,...update},now));
  const next={...repeat,returnedSourceDigest:"8".repeat(64),activeSourceDigests:["3".repeat(64),"8".repeat(64)]};
  const item=JSON.parse(prepare("observation",{...measurement,repeat:next,retry:{...next,rowsDigest:"9".repeat(64)}},now));
  assert.equal(item.activeSources,2);
  assert.equal(item.returnedOriginal,false);
  assert.equal(item.retryRowsUnchanged,false);
  assert.throws(()=>prepare("criteria",{...criteria,scope:"substo"}));
});
