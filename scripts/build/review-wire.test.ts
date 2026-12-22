import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { IncomingMessage } from "node:http";
import test from "node:test";
import { Socket } from "node:net";
import { TLSSocket } from "node:tls";
import { digest, publicVerifier, verifyWire, wireHeader } from "../../lib/auth/review-wire";
import { reviewIntake } from "./review-wire";

const {privateKey, publicKey}=generateKeyPairSync("ed25519");
const verifier=publicVerifier(publicKey.export({format:"der",type:"spki"}).toString("base64url"));
const route={generation:"1".repeat(32),routed:{revision:"a".repeat(40),buildId:"build",
  fingerprint:"b".repeat(64),slot:"blue",at:"2026-12-20T14:00:00+00:00"}} as const;
const socket=Object.defineProperties(new TLSSocket(new Socket(),{isServer:true}),{
  localPort:{value:443},servername:{value:"estio.co"},
});
const rawHeaders=["Host","estio.co","Cookie","active_location_id=sample"];
const input={method:"GET",url:"/dearbuild",socket,complete:true,headers:{},httpVersion:"1.1",rawHeaders};
const {at,buildId,fingerprint,revision,slot}=route.routed;
const line=JSON.stringify({generation:route.generation,routed:{at,buildId,fingerprint,revision,slot}})+"\n";
const issue=()=>reviewIntake(line,3001,privateKey);
function source(fields:object,chunks:Buffer[]=[]) {
  const request = Object.assign(new IncomingMessage(socket), fields);
  for (const chunk of chunks) request.push(chunk);
  request.push(null);
  return request;
}
const token=async (req:object)=>(await issue().receive(source(req))).token;

test("only the unmodified original at the TLS listener can be signed",async()=>{
  for (const patch of [{socket:{}},{method:"HEAD"},{url:"/dearbuild?"},{url:"/%64earbuild"},{complete:false},
    {rawHeaders:[...rawHeaders,"coOkie","another"]},{rawHeaders:[...rawHeaders,"X-Forwarded-Host","estio.co"]},
    {rawHeaders:[...rawHeaders,wireHeader,"forged"]},{rawHeaders:["host","www.estio.co"]}]) {
    await assert.rejects(token({...input,...patch}));
  }
});

test("verify the route and exact browser fields without disclosing cookies to the next hop in the proof",async()=>{
  const proof=await token(input);
  const fields=[...rawHeaders,"X-Forwarded-Port","443","Connection","close"];
  const path="GET https://estio.co/dearbuild";
  const now=Date.now();
  const result=verifyWire(verifier,proof,fields,path,3001,now);
  assert.deepEqual(result?.routed,route.routed);
  assert.ok(!JSON.stringify(result).includes("active_location_id"));
  assert.equal(verifyWire(verifier,proof,fields,path,3002,now),null);
  assert.equal(verifyWire(verifier,proof,fields,path+"?",3001,now),null);
  assert.equal(verifyWire(verifier,proof,fields,path,3001,now+16000),null);
  assert.equal(verifyWire(verifier,proof,fields,path,3001,now-3000),null);
  assert.equal(verifyWire(verifier,proof,["host","estio.co","cookie","other"],path,3001,now),null);
  assert.equal(verifyWire(generateKeyPairSync("ed25519").publicKey,proof,fields,path,3001,now),null);
});

test("the protected operator pipe supplies exactly one route for the selected destination",()=>{
  assert.throws(()=>reviewIntake(line,3002,privateKey));
  assert.throws(()=>reviewIntake(line,3001,publicKey));
  for (const invalid of ["",line+line,line.trim(),line.replace('{"generation"', '{"generation":"ignored","generation"'),
    line.replace(at,"2026-02-31T14:00:00+00:00"),line.replace(slot,"green"),
    line.replace('{"generation"', '{"token":"private","generation"')])
    assert.throws(()=>reviewIntake(invalid,3001,privateKey),/^Error: Unsupported ingress$/);
});

test("capture complete bytes only once and honor withdrawal during upload",async()=>{
  const data=Buffer.from("Review submission");
  const headers={"content-length":String(data.length)};
  const post={...input,method:"POST",url:"/api/build/review",headers,
    rawHeaders:[...rawHeaders,"Content-Length",headers["content-length"]]};
  const intake=issue();
  const stream=source(post,[data.subarray(0,5),data.subarray(5)]);
  const result=await intake.receive(stream);
  assert.equal(result.port,3001);
  assert.deepEqual(result.bytes,data);
  const proof=verifyWire(verifier,result.token,post.rawHeaders,"POST https://estio.co/api/build/review",3001,Date.now());
  assert.equal(proof?.content,digest(data));
  await assert.rejects(intake.receive(stream));
  for(const payload of [data.subarray(1),Buffer.concat([data,Buffer.from("x")]),Buffer.alloc(0)])
    await assert.rejects(intake.receive(source(post,[payload])));
  for(const patch of [{url:"/studio/library"},{aborted:true},{rawTrailers:["Extra","trailer"]},
    {headers:{"content-length":"65537"}},{headers:{"content-length":"00"}},
    {rawHeaders:[...post.rawHeaders,"CF-Connecting-IP","127.0.0.1"]}])
    await assert.rejects(intake.receive(source({...post,...patch},[data])));
  const changing=source(post,[data]);
  const receipt=intake.receive(changing);
  changing.url="/studio/library";
  await assert.rejects(receipt);
  const last=intake.receive(source(post,[data]));
  intake.close();
  await assert.rejects(last);
  await assert.rejects(intake.receive(source(input)));
});
