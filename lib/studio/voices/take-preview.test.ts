import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { createDeviceStudioQueue } from "../companion/http-queue";
import { enhanceRecording } from "../companion/take-preview";
import { readDeviceCommand, safeDeviceCapabilities } from "../devices-policy";
import * as takes from "./takes";
import * as isolation from "./isolation";
import { encodeWav16 } from "./clone-sample";

const recordId=crypto.randomUUID(), sourceId=crypto.randomUUID(), outputId=crypto.randomUUID(), jobId=crypto.randomUUID();
const wave=encodeWav16(Float32Array.from({ length:48000 },(_,i)=>0.12*Math.sin(i/11)),48000);

test("the scheduled worker advertises enhancement separately from TTS and returns only the reserved output ID", async()=>{
  const videoAssembly = {ready:false,recordings:1,enhance:1,reuse:1,missing:[]};
  assert.deepEqual(safeDeviceCapabilities({videoAssembly}).videoAssembly,videoAssembly);
  const queue=createDeviceStudioQueue({origin:"https://substo.com",token:"studio_device_"+"a".repeat(43)},{
    enhanceReady:()=>true,fetcher:async(_,init)=>{
      const claim=readDeviceCommand("claim_scheduled",JSON.parse(String(init?.body)));
      assert.equal(claim.enhanceReady,true);
      assert.equal(claim.previewReady,false);
      return Response.json({ok:true,data:{jobs:[],maintenanceAllowed:true}});
    },
  });
  assert.deepEqual(await queue.claim("mac",1,120,"normal"),[]);
  const complete=(preview:object)=>readDeviceCommand("complete",{workerId:"mac",jobId,leaseToken:crypto.randomUUID(),result:{preview}});
  assert.deepEqual(complete({outputId}).result,{preview:{outputId}});
  assert.throws(()=>complete({outputId,url:"private"}));
  assert.throws(()=>complete({outputId:"bad"}));
});

test("Mac rejects oversized or silent input before running a model or writing an object", async()=>{
  const request = {enhance:"restore",outputId,bytes:wave.length,inputUrl:"https://fixture.invalid/a",outputUrl:"https://fixture.invalid/b"};
  for (const body of [new Uint8Array(wave.length+1),encodeWav16(new Float32Array(48000),48000)]) {
    let calls=0;
    await assert.rejects(enhanceRecording(request,new AbortController().signal,async()=>{
      calls++;return new Response(body);
    },async()=>assert.fail("invalid input ran the model")),/quiet|oversize/);
    assert.equal(calls,1);
  }
});

test("preview route verifies access, never accepts a paid model and serves only a completed private WAV",async()=>{
  let authorized=false, actor=false, found=true, verified=false, state="queued";
  const events:string[]=[];
  const ports:Record<string,unknown>={
    zod:{z}, "@prisma/client":{Prisma}, "@clerk/nextjs/server":{auth:async()=>({actor})},
    "@/lib/studio/route-context":{studioRouteParams:async()=>({locationId:"fixture"}),withStudioRoute:(fn:unknown)=>fn},
    "@/lib/studio/access":{getStudioAccess:async()=>({userId:"owner",app:"substo"})},
    "@/lib/studio/ai-settings-policy":{canManageStudioAi:()=>authorized},
    "@/lib/studio/voices/route-origin":{originVerified:()=>true},
    "@/lib/studio/voices/takes":takes,"@/lib/studio/voices/isolation":isolation,
    "@/lib/studio/media-r2":{readStudioR2Config:()=>({bucket:"bucket"}),createStudioR2Store:()=>({presignWorkerRead:()=>{events.push("read");return "https://fixture.invalid";}})},
    "@/lib/studio/studio-db":{studioDb:{
      call:async(name:string)=>{events.push(name);return jobId;},
      one:async(q:Prisma.Sql)=>{
        assert.ok(q.values.includes("owner") && q.values.includes(recordId) && q.values.includes("fixture"));
        if (!found) return null;
        if (q.values.includes(jobId)) return {status:state,output:outputId,expired:false};
        assert.ok(q.values.includes(outputId));return {bytes:wave.length,key:"private"};
      },
    }},
    "@/lib/studio/uploads":{executeStudioUploadCommand:async(_:string,input:{uploadId:string})=>{
      assert.equal(input.uploadId,outputId); events.push("verify"); return {status:verified?"uploaded":"ready"};
    }},
  };
  const code=ts.transpileModule(readFileSync("app/api/studio/voices/take/route.ts","utf8"),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
  }).outputText;
  const route={} as {POST:(req:Request,context:object)=>Promise<Response>};
  runInNewContext(code,{require:(id:string)=>ports[id],exports:route,Response,Uint8Array,AbortSignal,fetch:async()=>new Response(wave)});
  const post=(data:object)=>route.POST(new Request("https://voice.test/",{method:"POST",body:JSON.stringify({recordId,...data})}),{});
  const start={action:"start",sourceId,model:"restore"}, poll={action:"poll",jobId};
  assert.equal((await post(start)).status,403);
  authorized=true; actor=true;
  assert.equal((await post(poll)).status,403);
  actor=false;
  assert.equal((await post({...start,model:"isolated"})).status,400);
  found=false;
  assert.equal((await post(poll)).status,404);
  assert.deepEqual(events,[]);
  found=true;
  assert.equal((await (await post(start)).json()).jobId,jobId);
  assert.equal((await (await post(poll)).json()).status,"queued");
  state="succeeded";
  assert.equal((await post(poll)).status,409);
  verified=true;
  const played=await post(poll);
  assert.equal(played.headers.get("X-Upload"),outputId);
  assert.equal(played.headers.get("Cache-Control"),"private, no-store");
  assert.deepEqual(new Uint8Array(await played.arrayBuffer()),wave);
  assert.deepEqual(events,["studio_request_take_preview","verify","verify","read"]);
});
