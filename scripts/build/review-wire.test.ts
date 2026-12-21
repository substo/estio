import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import type { IncomingMessage } from "node:http";
import test from "node:test";
import { TLSSocket } from "node:tls";
import { publicVerifier, verifyWire, wireHeader } from "../../lib/auth/review-wire";
import { attestOriginal } from "./review-wire";

const {privateKey, publicKey}=generateKeyPairSync("ed25519");
const verifier=publicVerifier(publicKey.export({format:"der",type:"spki"}).toString("base64url"));
const route={generation:"1".repeat(32),routed:{revision:"a".repeat(40),buildId:"build",
  fingerprint:"b".repeat(64),slot:"blue",at:"2026-12-20T14:00:00+00:00"}} as const;
const socket=Object.create(TLSSocket.prototype,{
  encrypted:{value:true},localPort:{value:443},servername:{value:"estio.co"},
});
const rawHeaders=["Host","estio.co","Cookie","active_location_id=sample"];
const input={method:"GET",url:"/dearbuild",socket,complete:true,headers:{},httpVersion:"1.1",rawHeaders};
const token=(req:object)=>attestOriginal(req as IncomingMessage,Buffer.alloc(0),route,privateKey);

test("only the unmodified original at the TLS listener can be signed",()=>{
  for (const patch of [{socket:{}},{method:"HEAD"},{url:"/dearbuild?"},{url:"/%64earbuild"},{complete:false},
    {rawHeaders:[...rawHeaders,"coOkie","another"]},{rawHeaders:[...rawHeaders,"X-Forwarded-Host","estio.co"]},
    {rawHeaders:[...rawHeaders,wireHeader,"forged"]},{rawHeaders:["host","www.estio.co"]}]) {
    assert.throws(()=>token({...input,...patch}));
  }
});

test("verify the route and exact browser fields without disclosing cookies to the next hop in the proof",()=>{
  const proof=token(input);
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
