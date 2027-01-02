import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { z } from "zod";
import * as crypto from "node:crypto";
import * as takes from "./takes";
import * as isolation from "./isolation";
import { encodeWav16 } from "./clone-sample";

test("the paid isolation route checks permission, consent, bytes and a durable reservation before dispatch", async () => {
  const events:string[] = [];
  const attempts = new Set<string>();
  let admin = false;
  const ports:Record<string,unknown> = {
    zod:{z}, "node:crypto":crypto,
    "@/lib/db":{user:{findFirst:async()=>null},aiUsage:{
      create: async ({data}:{data:{id:string;estimatedCostUsd:number}})=>{
        if (attempts.has(data.id)) throw Error("duplicate");
        assert.equal(data.estimatedCostUsd,0.002);
        attempts.add(data.id); events.push("reserve");
      },
      update:async()=>events.push("received"),
    }},
    "@/lib/studio/route-context":{studioRouteParams:async()=>({locationId:"fixture"}),withStudioRoute:(fn:unknown)=>fn},
    "@/lib/studio/voices/keys":{
      requireVoiceManager:async()=>admin?{userId:"owner",app:"estio"}:null,
      resolveVoiceKey:async()=>"fixture",
    },
    "@/lib/studio/voices/route-origin":{originVerified:()=>true},
    "@/lib/studio/content":{getStudioContentRecord:async()=>({record:{archived:false}})},
    "@/lib/studio/voices/takes":takes,
    "@/lib/studio/voices/isolation":{...isolation,isolateVoice:async()=>{events.push("send"); return new Uint8Array(512);}},
  };
  const code = ts.transpileModule(readFileSync("app/api/studio/voices/enhance/route.ts","utf8"),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
  }).outputText;
  const route = {} as {POST:(req:Request,context:object)=>Promise<Response>};
  runInNewContext(code,{require:(id:string)=>ports[id],exports:route,Response,Uint8Array});
  const body = encodeWav16(Float32Array.from({ length:48000 },(_,i)=>0.12*Math.sin(i/11)),48000);
  const attempt = crypto.randomUUID(), record = crypto.randomUUID();
  const post = (consent=true, audio=body)=>route.POST(new Request("https://voice.test/",{method:"POST",body:audio,
    headers:{"Content-Type":"audio/wav","X-Attempt":attempt,"X-Record":record,"X-Confirm-Isolation":consent?"elevenlabs-paid":""}}),{});
  assert.equal((await post()).status,403);
  admin = true;
  assert.equal((await post(false)).status,403);
  assert.equal((await post(true,body.slice(0,128))).status,400);
  assert.deepEqual(events,[]);
  const responses = await Promise.all([post(),post()]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  assert.deepEqual(events,["reserve","send","received"]);
});
