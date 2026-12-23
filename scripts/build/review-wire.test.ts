import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { IncomingMessage } from "node:http";
import test from "node:test";
import { Socket } from "node:net";
import { TLSSocket } from "node:tls";
import { digest, publicVerifier, verifyWire, wireHeader } from "../../lib/auth/review-wire";
import { checkMessage, checkReceipt, verifyCheck } from "../../lib/auth/review-check";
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

test("only the private listener accepts the fixed loopback port and the public Estio authority", async () => {
  function request(changes: Record<string, unknown> = {}, host = "estio.co") {
    const fields = { localPort: 18443, localAddress: "127.0.0.1", remoteAddress: "127.0.0.1",
      servername: "estio.co", ...changes };
    const tls = Object.defineProperties(new TLSSocket(new Socket(), { isServer: true }),
      Object.fromEntries(Object.entries(fields).map(([field, value]) => [field, { value }])));
    return source({ ...input, socket: tls, rawHeaders: ["Host", host] });
  }
  const intake = reviewIntake(line, 3001, privateKey, () => true, "private");
  await assert.rejects(issue().receive(request()));
  for (const fields of [{ localPort: 443 }, { localPort: 18444 }, { localAddress: "0.0.0.0" },
    { remoteAddress: "127.0.0.2" }, { remoteAddress: undefined }, { servername: "substo.com" }]) {
    await assert.rejects(intake.receive(request(fields)));
  }
  await assert.rejects(intake.receive(request({}, "estio.co:18443")));
  const { token } = await intake.receive(request());
  assert.ok(verifyWire(verifier, token, ["Host", "estio.co"], "GET https://estio.co/dearbuild", 3001, Date.now()));
});

test("the private web check has a separate purpose, short lifetime and exact slot", () => {
  const now = 1798044274000;
  const challenge = now + "." + "a".repeat(32);
  const proof = challenge + "." + sign(null, checkMessage(3001, challenge), privateKey).toString("base64url");
  assert.equal(verifyCheck(verifier, 3001, proof, now), challenge);
  assert.equal(verifyCheck(verifier, 3001, proof, now + 10000), challenge);
  assert.equal(verifyCheck(verifier, 3001, proof, now - 1), undefined);
  assert.equal(verifyCheck(verifier, 3001, proof, now + 10001), undefined);
  assert.equal(verifyCheck(verifier, 3002, proof, now), undefined);
  assert.equal(verifyCheck(verifier, 3001, proof, now, true), undefined);
  assert.equal(verifyCheck(verifier, 3001, proof + "=", now), undefined);
  assert.equal(verifyWire(verifier, proof, rawHeaders, "GET https://estio.co/dearbuild", 3001, now), null);
  const receipt = checkReceipt(challenge, route.generation, route.routed);
  assert.match(receipt, /^[0-9a-f]{64}$/);
  assert.notEqual(checkReceipt(challenge, "d".repeat(32), route.routed), receipt);
  for (const field of Object.keys(route.routed)) {
    assert.notEqual(checkReceipt(challenge, route.generation, {...route.routed, [field]:"changed"}), receipt);
  }
});
