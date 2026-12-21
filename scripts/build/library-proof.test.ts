import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { spawnSync } from "node:child_process";
import { prepare } from "./library-proof";
import { checkBundle } from "../../lib/build/library-proof";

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

function signer() {
  const {publicKey,privateKey}=generateKeyPairSync("ed25519");
  return {key:publicKey.export({format:"der",type:"spki"}).toString("base64url"),
    sign:(value:string)=>sign(null,Buffer.from(value),privateKey).toString("base64url")};
}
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
    {retry:{...repeat,originalNotesDigest:"f".repeat(64)}},{extra:"private data"}])
    assert.throws(()=>prepare("observation",{...measurement,...update},now));
  const next={...repeat,returnedSourceDigest:"8".repeat(64),activeSourceDigests:["3".repeat(64),"8".repeat(64)]};
  const item=JSON.parse(prepare("observation",{...measurement,repeat:next,retry:{...next,rowsDigest:"9".repeat(64)}},now));
  assert.equal(item.activeSources,2);
  assert.equal(item.returnedOriginal,false);
  assert.equal(item.retryRowsUnchanged,false);
  assert.throws(()=>prepare("criteria",{...criteria,scope:"substo"}));
});
