import test from "node:test";
import assert from "node:assert/strict";
import { encodeWav16 } from "./clone-sample";
import { defaultFinish, takeDuration, MAX_TAKE_BYTES } from "./takes";
import { boundedBytes, isolateVoice } from "./isolation";
import { safeDeviceCapabilities } from "../devices-policy";
import { containsRecording } from "../companion/recorded-voice";
import { readVideoAssemblyOptions } from "../video-assembly-policy";
import { groupAssets } from "../workspace/assets";

const wave = encodeWav16(Float32Array.from({ length: 48000 }, (_,i) => 0.1 * Math.sin(i / 11)),48000);

test("only fixed mono PCM with an honest size and signal is admitted",async () => {
  assert.equal(takeDuration(wave),1);
  assert.throws(()=>takeDuration(encodeWav16(new Float32Array(48000),48000)),/quiet/);
  assert.throws(()=>takeDuration(wave.slice(0,-2)),/PCM/);
  assert.throws(()=>takeDuration(new Uint8Array(MAX_TAKE_BYTES+2)),/60/);
  await assert.rejects(boundedBytes(new Blob([wave]).stream(),1024),/oversize/);
  assert.equal(defaultFinish("isolated"),"restore");
  assert.equal(defaultFinish(undefined),"restore");
});

test("isolation uses the dedicated endpoint and sends just the confirmed audio", async()=>{
  const audio = new Uint8Array(1000); audio.set([73,68,51]);
  const result = await isolateVoice(wave,"fixture",async (url,options)=>{
    assert.equal(url,"https://api.elevenlabs.io/v1/audio-isolation");
    assert.equal(new Headers(options?.headers).get("xi-api-key"),"fixture");
    assert.equal(options?.redirect,"error");
    const form = options?.body as FormData;
    assert.deepEqual([...form.keys()],["audio"]);
    assert.deepEqual(new Uint8Array(await (form.get("audio") as Blob).arrayBuffer()),wave);
    return new Response(audio,{headers:{"Content-Type":"audio/mpeg"}});
  });
  assert.equal(result.length,audio.length);
  await assert.rejects(isolateVoice(wave,"fixture",async()=>new Response("bad",{status:429})),/isolation_failed/);
  await assert.rejects(isolateVoice(wave,"fixture",async()=>new Response("bad",{headers:{"Content-Type":"audio/mpeg"}})),/invalid_audio/);
});

test("recorded selection cannot use a TTS voice and saved takes are not generated footage",()=>{
  const form=new FormData();
  form.set("recorded","on");form.set("voiceover","on");form.set("voiceId","44444444-4444-4444-8444-444444444444");
  form.append("take","one");form.append("take","two");
  assert.deepEqual(readVideoAssemblyOptions(form),{voiceover:true,music:false,portrait:false,takeIds:["one","two"]});
  const grouped=groupAssets([{name:"Narration take.wav",id:"a",createdAt:"",contentType:"audio/wav",byteSize:96044,status:"uploaded"}],[]);
  assert.equal(grouped.footage.length,0);
  assert.match(grouped.narration[0].provenance,/Recorded/);
  const capabilities=safeDeviceCapabilities({videoAssembly:{ready:true,recordings:1,reuse:1,privatePath:"private"}}) as {videoAssembly:unknown};
  assert.deepEqual(capabilities.videoAssembly,{ready:true,recordings:1,reuse:1,missing:[]});
});

test("export verification rejects absent and unrelated sound even after a successful editor exit",()=>{
  const reference=Buffer.from(wave.subarray(44,16044));
  assert.equal(containsRecording(reference,Buffer.alloc(reference.length)),false);
  const other=Buffer.from(encodeWav16(Float32Array.from({length:8000},(_,i)=>Math.sin(i/23)),8000).subarray(44));
  assert.equal(containsRecording(reference,other),false);
  assert.equal(containsRecording(reference,Buffer.concat([Buffer.alloc(500),reference])),true);
});
