import test, {type TestContext} from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { routeIds } from "../../lib/build/chat-task";
import { checkRelay } from "./chat-preflight";

const models = ["gpt-6.2-sol","gpt-6.3-astra"];
const base = {buildId:"new-build",taskProtocol:2,supportsAskInput:true,modelCheck:true,lateReceipt:true,completedRead:true,taskEvidenceVersion:2,models:models.slice(0,1),routes:routeIds,queued:0,sending:0,expired:0};
function fixture(t:TestContext) {
  const dir=mkdtempSync(path.join(tmpdir(),"dearbuild-check-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const calls:string[]=[];
  const run = (response:unknown=base, version="new-build", choices=routeIds.slice(), during?:()=>void) =>
    checkRelay("new-build",dir,base.models,models,{models,choices},async()=>{
      calls.push("version");
      return version;
    },async input=>{
      calls.push(input.action);
      assert.deepEqual(input,{action:"preflight",planner:true,taskProtocol:2,modelCheck:true,lateReceipt:true,completedRead:true,models,routes:routeIds});
      during?.();
      return response;
    });
  return {dir,run,calls};
}

test("Check both builds and all configured routes without advertising a heartbeat", async t=>{
  const {run,calls}=fixture(t);
  assert.deepEqual(await run(),base);
  assert.deepEqual(calls,["version","preflight"]);
  assert.equal((await run({...base,expired:2})).expired,2);
});

test("Astra questions require explicit high reasoning support and matching web permission", async t=>{
  const {dir}=fixture(t);
  const agree = (taskModels:string[], response:unknown)=>checkRelay("new-build",dir,base.models,taskModels,
    {models,choices:routeIds,astraInput:true},async()=>"new-build",async input=>{
      assert.equal(input.astraInput,true);
      return response;
    });
  await assert.rejects(agree(base.models,base),/high reasoning task route/);
  await assert.rejects(agree(models,base),/disagree/);
  assert.deepEqual(await agree(models,{...base,models}),{...base,models});
});

test("An old app, partial catalog or busy queue never passes preflight", async t=>{
  const {run,calls}=fixture(t);
  await assert.rejects(run(base,"old-build"),/public version/);
  await assert.rejects(run(base,"new-build",routeIds.slice(1)),/configured models/);
  assert.deepEqual(calls,["version"]);
  for(const delta of [{completedRead:undefined},{lateReceipt:undefined},{modelCheck:undefined},{taskEvidenceVersion:undefined},{taskEvidenceVersion:1},{taskEvidenceVersion:3},{supportsAskInput:undefined},{taskProtocol:1},{buildId:"old-build"},{buildId:null},{models:[]},{routes:routeIds.slice(1)},
    {routes:routeIds.map(()=>routeIds[0])},{queued:1},{sending:1},{sending:-1},{claim:"unexpected"}])
    await assert.rejects(run({...base,...delta}));
  await assert.rejects(run(null));
  assert.ok(calls.every(call=>call==="version" || call==="preflight"));
});

test("Keep local recovery records intact, including a receipt created during the check",async t=>{
  for (const name of ["active-chat.json","pending-chat-finish.json"]) {
    const {dir,run,calls}=fixture(t);
    const file=path.join(dir,name);
    await assert.rejects(run(base,"new-build",routeIds,()=>writeFileSync(file,"unreadable")),/unfinished/);
    await assert.rejects(run(),/unfinished/);
    assert.deepEqual(calls,["version","preflight"]);
    assert.equal(readFileSync(file,"utf8"),"unreadable");
  }
});
