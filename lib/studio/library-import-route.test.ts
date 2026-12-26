import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';
import { isAllowedRequestOrigin } from '../auth/request-origin-policy';
import { libraryImportTarget, LibraryImportError } from './library-import-metadata';
import { canonicalYoutubeVideo } from './video-transcription-policy';
import { isLibraryVideo, videoDestinationConfirmation, type VideoDestinationConfirmation } from './video-destination-policy';
import { StudioCommandError } from './command-error';
function route(transcriptionBlocked = false, getRuntimeBuildId: () => Promise<string | null> = async () => "build_1") {
  let tenants = 0; const imports: string[] = []; const queued: Array<{recordId:string;origin:string;requestKey:string}> = [];
  const needsTranscription: string[] = [];
  const notified: string[] = [];
  const afterResponse: Array<() => Promise<void>> = [];
  const extraction: Array<{recordId:string;transcriptionId?:string;confirmation:VideoDestinationConfirmation}> = [];
  const module = {exports:{} as any};
  const dependencies: Record<string,unknown> = {
    '@/lib/runtime/build-id': { getRuntimeBuildId },
    'next/server': { after: (callback: () => Promise<void>) => { afterResponse.push(callback); } },
    '@/lib/studio/import-notifications': { deliverImportNotifications: async ({recordId}: {recordId:string}) => { notified.push(recordId); } },
    zod:{z}, '@/lib/auth/request-origin-policy':{isAllowedRequestOrigin},
    '@/lib/studio/route-context':{withStudioRoute:(handler:unknown)=>handler,studioRouteParams:async()=>{tenants++;return {locationId:'active-location'};}},
    '@/lib/studio/library-import':{importStudioLibrary:async(location:string,command:{input:string})=>{assert.equal(location,'active-location');imports.push(libraryImportTarget(command.input).url);return {recordId:'saved'};}},
    '@/lib/studio/library-import-metadata':{LibraryImportError}, '@/lib/studio/db':{toStudioDbError:()=>({status:503})},
    '@/lib/studio/video-transcription':{videoRequestKey:(...parts:string[])=>parts.join('|'),enqueueVideoTranscription:async(location:string,command:{recordId:string;origin:string;requestKey:string})=>{assert.equal(location,'active-location');queued.push(command);return transcriptionBlocked ? {status:'not_queued',reason:'no_mac'} : {status:'queued',transcriptionId:'t1'};}},
    '@/lib/studio/video-transcription-policy':{canonicalYoutubeVideo},
    '@/lib/studio/command-error': { StudioCommandError },
    '@/lib/studio/video-destination-policy': { isLibraryVideo, videoDestinationConfirmation },
    '@/lib/studio/video-destinations': { confirmVideoDestination: async (location: string, recordId: string,
      confirmation: VideoDestinationConfirmation, transcription?: { transcriptionId?: string; status: string; reason?: string }) => {
      assert.equal(location, 'active-location');
      if (transcription?.status === 'not_queued') needsTranscription.push(`${recordId}:${transcription.reason}`);
      extraction.push({ recordId, transcriptionId: transcription?.transcriptionId, confirmation });
      return { state: 'waiting' };
    }},
  };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('app/api/studio/library/import/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,{module,exports:module.exports,Response,URL,Buffer,require:(name:string)=>{assert.ok(name in dependencies,name);return dependencies[name];}});
  return {post:module.exports.POST,queued,extraction,needsTranscription,notified,afterResponse,counts:()=>({tenants,imports})};
}
const urls = ['https://www.youtube.com/watch?v=KD71g4TK6Sg&pp=ugUHEgVlbi1HQg%3D%3D','https://youtu.be/KD71g4TK6Sg?si=8nMJitcBYy60x4B_'];
function request(origin: string | null, host='substo.com', input=urls[0], site='same-origin') {
  const headers:Record<string,string>={'content-type':'application/json','host':'localhost:3001','x-forwarded-host':host,'x-forwarded-proto':'https','sec-fetch-site':site,'X-Studio-Tenant':'active-location'};
  if(origin !== null) headers.origin=origin;
  return new Request('http://localhost:3001/api/studio/library/import',{method:'POST',headers,body:JSON.stringify({input,idempotencyKey:'03ac0352-c927-4f10-908c-1e87f4d3fa32'})});
}
test('public Substo and Estio origins pass behind internal Next origin and forwarded headers',async()=>{
  for(const host of ['substo.com','estio.co']) for(const input of urls) {
    const api=route(); const response=await api.post(request(`https://${host}`,host,input),{params:Promise.resolve({})});
    assert.equal(response.status,200);assert.deepEqual(api.counts(),{tenants:1,imports:['https://www.youtube.com/watch?v=KD71g4TK6Sg']});
  }
});
test('a saved video reports its build when available and still succeeds without release evidence',async()=>{
  for (const build of ["build_1", null, "invalid header", "unavailable"]) {
    const api=route(false,async()=>{if(build==="unavailable") throw new Error("offline");return build;});
    const original=request("https://substo.com");
    const body=JSON.stringify({...await original.json(),transcribe:true});
    const response=await api.post(new Request(original.url,{method:"POST",headers:original.headers,body}),{params:Promise.resolve({})});
    assert.equal(response.status,200);
    assert.equal((await response.json()).recordId,"saved");
    assert.equal(response.headers.get("x-estio-build-id"),build==="build_1" ? build : null);
    assert.equal(api.counts().imports.length,1);
  }
});
test('both exact reported URLs identify the same video',()=>{
  for(const input of urls) {const target=libraryImportTarget(input);assert.equal(target.videoId,'KD71g4TK6Sg');assert.equal(target.url,'https://www.youtube.com/watch?v=KD71g4TK6Sg');}
});
test('missing, malformed, unrelated and cross-site origins stop before tenant or import work',async()=>{
  for(const [origin,site] of [[null,'same-origin'],['not an origin','same-origin'],['null','same-origin'],['https://substo.com/path','same-origin'],['https://substo.com.evil.test','same-origin'],['https://evil.example','same-origin'],['https://substo.com','cross-site']] as const) {
    const api=route();const response=await api.post(request(origin,'substo.com',urls[0],site),{params:Promise.resolve({})});
    assert.equal(response.status,403);assert.deepEqual(api.counts(),{tenants:0,imports:[]});assert.match((await response.json()).error,/origin could not be verified/);
  }
});

function body(origin:string,input:string,extra:Record<string,unknown>){
  return new Request('http://localhost:3001/api/studio/library/import',{method:'POST',headers:{'content-type':'application/json','host':'localhost:3001','x-forwarded-host':'substo.com','x-forwarded-proto':'https','sec-fetch-site':'same-origin','X-Studio-Tenant':'active-location',origin},body:JSON.stringify({input,idempotencyKey:'03ac0352-c927-4f10-908c-1e87f4d3fa32',...extra})});
}
test('only an explicit paste of a YouTube video queues Mac transcription; enrichment, refresh and other sources never do',async()=>{
  const api=route();
  const paste=await api.post(body('https://substo.com',urls[0],{transcribe:true}),{params:Promise.resolve({})});
  assert.equal(paste.status,200);const result=await paste.json();assert.equal(result.transcription.status,'queued');
  assert.equal(JSON.stringify(api.queued),JSON.stringify([{recordId:'saved',origin:'paste',requestKey:'paste|saved|03ac0352-c927-4f10-908c-1e87f4d3fa32'}]));
  await api.post(body('https://substo.com',urls[0],{}),{params:Promise.resolve({})});          // background enrichment / refresh
  await api.post(body('https://substo.com','https://example.com/post',{transcribe:true}),{params:Promise.resolve({})}); // not a YouTube video
  await api.post(body('https://substo.com',urls[0],{transcribe:true,sourceId:'1b4e28ba-2fa1-4d2a-83f4-0b6f1f3d2b11',sourceVersion:1}),{params:Promise.resolve({})}); // channel link action
  assert.equal(api.queued.length,1);
});

const destination = {
  requestId: "7d7ac19c-87ee-460e-8396-b9c13dbe22be",
  choice: { kind: "existing", id: "585791ca-7eda-4e16-9c64-15f19593378c", expectedPath: "Library / Archives / Storage" },
  mode: "ask",
};

test("old import clients keep video work in Library even if they send a subject", async () => {
  const api = route();
  const ctx = { params: Promise.resolve({}) };
  const origin = "https://substo.com";
  for (const extra of [{transcribe:true, extractKnowledge:true}, {extractKnowledge:true, subjectId:destination.choice.id}, {}]) {
    const response = await api.post(body(origin, urls[0], extra), ctx);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).knowledgeDestination, undefined);
  }
  assert.deepEqual(api.extraction, []);
  assert.deepEqual(api.afterResponse, []);
});

test("only explicit confirmation carries the selected path and current capture into Knowledge", async () => {
  const api = route();
  const response = await api.post(body("https://substo.com", urls[0], { transcribe: true, videoDestination: destination }), { params: Promise.resolve({}) });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).knowledgeDestination, { state: "waiting" });
  assert.deepEqual(api.extraction, [{ recordId: "saved", transcriptionId: "t1", confirmation: destination }]);
});

test("a missing Mac does not add legacy video work and keeps the new confirmed path pending", async () => {
  const api = route(true);
  const ctx = { params: Promise.resolve({}) };
  await api.post(body("https://substo.com", urls[0], { transcribe: true, extractKnowledge: true }), ctx);
  assert.deepEqual(api.extraction, []);
  const response = await api.post(body("https://substo.com", urls[0], { transcribe: true, videoDestination: destination }), ctx);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).knowledgeDestination, { state: "waiting" });
  assert.deepEqual(api.needsTranscription, ["saved:no_mac"]);
  await Promise.all(api.afterResponse.map(callback => callback()));
  assert.deepEqual(api.notified, ["saved"]);
});

test("saving a search or related YouTube result requests transcription and leaves Knowledge untouched", async () => {
  const calls: string[] = [];
  class YoutubeError extends Error {}
  const dependencies: Record<string, unknown> = {
    "@/lib/studio/route-context": { withStudioRoute: (handler: unknown) => handler,
      studioRouteParams: async () => ({ locationId: "active-location" }) },
    "@/lib/google/youtube-request": { readYoutubeRequestText: (request: Request) => request.text() },
    "@/lib/platform/profile": { getPlatformProfile: async () => ({ origin: "https://substo.com" }) },
    "@/lib/google/youtube-api": { YoutubeError },
    "@/lib/studio/youtube": {
      saveStudioRelatedYoutube: async () => { calls.push("related"); return "saved"; },
      saveStudioYoutubeLink: async () => { calls.push("search"); return "saved"; },
    },
    "@/lib/studio/video-transcription": {
      videoRequestKey: (...parts: string[]) => parts.join("|"),
      enqueueVideoTranscription: async (_location: string, command: { requestKey: string }) => {
        calls.push(command.requestKey);
        return { status: "queued", transcriptionId: "capture" };
      },
    },
  };
  const module = { exports: {} as { POST: (request: Request, context: object) => Promise<Response> } };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync("app/(main)/studio/(tenant)/youtube/api/route.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { module, exports: module.exports, Response, URL, require: (name: string) => {
    assert.ok(name in dependencies, name);
    return dependencies[name];
  } });
  for (const action of ["save", "saveRelated"]) {
    const response = await module.exports.POST(new Request("https://substo.com/studio/youtube/api", {
      method: "POST", headers: { origin: "https://substo.com" },
      body: JSON.stringify({ action, ticket: "ticket", extractKnowledge: true, subjectId: destination.choice.id }),
    }), { params: Promise.resolve({}) });
    assert.deepEqual(await response.json(), { recordId: "saved", transcription: { status: "queued", transcriptionId: "capture" } });
  }
  assert.deepEqual(calls, ["search", "search|saved|ticket", "related", "search|saved|ticket"]);
});
