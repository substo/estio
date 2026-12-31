import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {taskWorkspace} from "./owner-task.test.fixture";
import {trackingHeader} from "@/lib/build/tracked-threads";
import {rootHeader,workLink} from "@/lib/build/thread-identity";
import {syncHeader} from "@/lib/build/thread-sync";
const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("independent roots survive a full legacy queue, replay, refresh, private history and removal",{skip:!bin,timeout:95000},async t=>{
  const {post,relay,session,poll,sql,secret,web,db}=await taskWorkspace(t,bin!);
  for(const name of ["20261224090000_dearbuild_tracked_threads","20261224150000_dearbuild_thread_sync",
    "20261224170000_dearbuild_project_threads","20261224180000_dearbuild_thread_knowledge","20261226090000_dearbuild_history",
    "20261231160000_dearbuild_launch_import"]) sql("-f","prisma/migrations/"+name+"/migration.sql");
  const {POST}=await import("../../api/build/chat-relay/route");
  const worker=async(sync=false,legacy=false,analysis=false)=>{
    const response=await POST(new Request("https://estio.co/api/build/chat-relay",{method:"POST",
      headers:{host:"estio.co",authorization:"Bearer "+secret,"content-type":"application/json",[trackingHeader]:"v1",
        ...(analysis?{"x-dearbuild-analysis":"v1"}:{}),...(!legacy?{[rootHeader]:"v1"}:{}),...(sync?{[syncHeader]:"v1"}:{})},body:JSON.stringify(poll)}));
    assert.equal(response.status,200);return response.json();
  };
  const id="mcp:launch:"+"d".repeat(64),environment=randomUUID(),updated="2026-12-30T12:00:00Z";
  const title="Review project navigation",entry={id,source:"external",title,updated,settled:false,state:"finished",version:"e".repeat(64)};
  const snapshot={environment,title,updated,model:"gpt-6.3-astra",branch:"work/project",status:"completed",runs:3,pending:0,settled:false,snoozed:false};
  const release={revision:"7".repeat(40),buildId:"blue",slot:"blue",fingerprint:"a".repeat(64),at:"2026-12-21T11:00:00+00:00"} as const;
  await web.publish(release,{...release,revision:"8".repeat(40),slot:"green",buildId:"green",at:"2026-12-21T10:00:00+00:00"});
  await relay(poll);
  const sync=async()=>{
    assert.equal((await post({action:"threads",command:{kind:"scan"}})).status,200);
    const job=await worker(true);
    assert.ok(job.sync);
    const result={action:"sync-result",sync:job.sync,items:[entry],verified:false};
    assert.deepEqual(await relay(result),{ok:true});
    assert.equal(await relay(result),null);
  };
  await post({action:"threads",command:{kind:"scan"}});
  sql("-c",`INSERT INTO "BuildTrackedThread" ("projectId","userId","ownerVersion","accountVersion","threadId",app,requested)
    SELECT "projectId","userId","ownerVersion","accountVersion",gen_random_uuid(),'project',NULL FROM "BuildThreadSync",generate_series(1,50)`);
  await sync();
  assert.equal(await worker(false,true),null);
  const ticket=await worker();
  assert.equal(ticket.inspect,id);
  assert.deepEqual(await relay({action:"tracked-result",...ticket,snapshot}),{ok:true});
  await sync();
  assert.equal(await worker(false,false,true),null,"Discovery does not send an agent brief to Sol");
  const legacy=await (await post({action:"tracked",command:{kind:"list"}})).json();
  assert.equal(legacy.length,50);
  const {page}=await session(390);
  page.setDefaultTimeout(11000);
  const command=(command:Record<string,unknown>)=>page.evaluate(async command=>{
    const response=await fetch("/api/build/owner-chat",{method:"POST",headers:{"Content-Type":"application/json","x-dearbuild-roots":"v1"},
      body:JSON.stringify({action:"tracked",command})});
    return {status:response.status,data:await response.json()};
  },command);
  const listed=await command({kind:"add",threadId:id,app:"project",environment});
  assert.equal(listed.status,200);
  assert.equal(listed.data.length,51);
  const {revision}=listed.data.find((r:{threadId:string})=>r.threadId===id);
  assert.equal((await command({kind:"add",threadId:id,app:"project",environment:randomUUID()})).status,409);
  await page.getByRole("link",{name:new RegExp(title)}).click();
  await page.getByRole("heading",{name:title}).waitFor();
  assert.equal(new URL(page.url()).hash,workLink(id));
  assert.equal(await page.getByText("Close and settle").count(),0);
  await page.getByText(/Message history ·/).click();
  await page.getByText("Import message history",{exact:true}).click();
  await page.getByText(/Message history · Importing/).waitFor();
  const first=await worker();
  assert.equal(first.archive.cursor,-1);
  const send=(ticket:object,position:number,next:number|null)=>relay({action:"tracked-result",...ticket,snapshot:null,
    page:{next,omitted:0,messages:[{role:"assistant",position,at:updated,text:"Private report "+position}]}});
  assert.deepEqual(await send(first,2,2),{ok:true});
  assert.equal(await send(first,2,2),null);
  const second=await worker();
  assert.equal(second.archive.cursor,2);
  assert.deepEqual(await send(second,18,null),{ok:true});
  assert.doesNotMatch(JSON.stringify(await command({kind:"list"})),/Private report/);
  const link={kind:"link",threadId:id,app:"estio",revision,links:{commit:release.revision,rules:[]}};
  assert.equal((await command({...link,links:{...link.links,commit:"9".repeat(40)}})).status,409);
  assert.equal((await command(link)).status,200);
  await page.getByText(/Message history · Imported/).waitFor();
  await page.getByText("Private report 2",{exact:true}).waitFor();
  await page.getByText("Next messages",{exact:true}).click();
  await page.getByText("Private report 18",{exact:true}).waitFor();
  await page.getByText(/Published in 777777777/).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.getByRole("button",{name:/Back to Work/}).click();
  await page.getByLabel("Find a thread").fill(title);
  assert.equal(await page.getByRole("button",{name:new RegExp(title)}).count(),1);
  const filed=(await command({kind:"list"})).data.find((r:{threadId:string})=>r.threadId===id);
  assert.equal((await command({kind:"analyze",threadId:id,revision:filed.revision})).status,200);
  const analysis=await worker(false,false,true);
  assert.equal(analysis.inspect,id);
  const knowledge={updated,analyzed:updated,runs:3,messages:2,agentBrief:true,ownerMessages:0,partial:false,
    model:"gpt-6.2-sol",intent:{position:0,text:"Project navigation"},decisions:[],stages:[],open:[],outcomes:[]};
  assert.deepEqual(await relay({action:"tracked-result",...analysis,snapshot,knowledge}),{ok:true});
  const recall=await command({kind:"recall",app:"estio"});
  assert.equal(recall.data[0].threadId,id);
  assert.doesNotMatch(JSON.stringify(recall.data),/Private report/);
  assert.deepEqual((await command({kind:"recall",app:"substo"})).data,[]);
  const saved=(await command({kind:"list"})).data.find((r:{threadId:string})=>r.threadId===id);
  assert.equal(saved.app,"estio");
  assert.deepEqual((await command({kind:"recent",app:"substo"})).data,[]);
  assert.equal((await command({kind:"remove",threadId:id,revision:saved.revision})).status,200);
  await sync();
  assert.equal((await command({kind:"list"})).data.length,50);
  assert.deepEqual(await db.$queryRaw`SELECT count(*)::int AS n FROM "BuildThreadPage"`,[{n:0}]);
  assert.equal((await command({kind:"add",threadId:id,app:"estio",environment})).status,200);
  const late=await worker();
  assert.equal(late.inspect,id);
  sql("-c",`INSERT INTO "BuildChatTurn" (id,"threadId","projectId","userId","ownerVersion","accountVersion",ordinal,app,model,policy,question,evidence,status,"t3Thread")
    SELECT gen_random_uuid(),gen_random_uuid(),"projectId","userId","ownerVersion","accountVersion",1,'estio','gpt-6.2-sol',repeat('a',64),'Task','','uncertain','${id}' FROM "BuildThreadSync"`);
  assert.equal(await relay({action:"tracked-result",...late,snapshot}),null);
  assert.equal((await command({kind:"list"})).data.length,50);
  assert.equal((await command({kind:"add",threadId:id,app:"project"})).status,409);
  assert.equal(await worker(),null);
});
