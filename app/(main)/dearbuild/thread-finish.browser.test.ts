import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {taskWorkspace,trackingTables} from "./owner-task.test.fixture";
import {backgroundHeader,coverageHeader,trackingHeader} from "@/lib/build/tracked-threads";
import {rootHeader} from "@/lib/build/thread-identity";
import {rootSettlementHeader,syncHeader} from "@/lib/build/thread-sync";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("finish binds one background allowance to the confirmed root, with no open browser",
  {skip:!bin,timeout:90000},async t=>{
  const {request,relay,poll,sql,secret,db,session}=await taskWorkspace(t,bin!);
  trackingTables(sql);
  const mac=await import("../../api/build/chat-relay/route");
  const owner=await import("../../api/build/owner-chat/route");
  const worker=async(input:object=poll,version="v2",tracking=false)=>{
    const response=await mac.POST(new Request("https://estio.co/api/build/chat-relay",{method:"POST",
      headers:{host:"estio.co",authorization:"Bearer "+secret,"content-type":"application/json",
        [rootHeader]:"v1",[rootSettlementHeader]:version,...(tracking?{[trackingHeader]:"v1",[backgroundHeader]:"v1",
          "x-dearbuild-analysis":"v1",[coverageHeader]:"v1"}:{[syncHeader]:"v1"})},body:JSON.stringify(input)}));
    assert.equal(response.status,200);return response.json();
  };
  const submit=(command:object,version="v2")=>owner.POST(request({url:"https://estio.co/api/build/owner-chat",
    headers:{"sec-fetch-site":"same-origin","x-forwarded-host":"estio.co","x-forwarded-proto":"https",
      "x-forwarded-port":"443","x-studio-tenant":null,cookie:"__session=fixture",[rootHeader]:version},
    body:JSON.stringify({action:"threads",command})}));
  const read=async()=>await (await submit({kind:"read"})).json();
  await relay(poll);
  await submit({kind:"scan"});
  const empty=await worker();
  await worker({action:"sync-result",sync:empty.sync,items:[],verified:false});
  const environment=randomUUID(),updated="2026-12-30T12:00:00Z",after="2026-12-30T12:00:01Z",title="Review work";
  const snapshot={environment,title,updated,model:"astra",branch:null,status:"completed",runs:3,pending:0,settled:false,snoozed:false};
  for(const id of [randomUUID(),"mcp:launch:"+"c".repeat(64)]){
    sql("-c",`DELETE FROM "BuildTrackedThread";
      INSERT INTO "BuildTrackedThread" ("projectId","userId","ownerVersion","accountVersion","threadId",app,requested)
      SELECT "projectId","userId","ownerVersion","accountVersion",gen_random_uuid(),'project',NULL
      FROM "BuildThreadSync",generate_series(1,50)`);
    const key=id.startsWith("mcp")?randomUUID():id;
    const entry={id,source:"external",title,version:"e".repeat(64),state:"finished",settled:false,updated};
    sql("-c",`INSERT INTO "BuildTrackedThread" ("projectId","userId","ownerVersion","accountVersion","threadId","launchId",app,requested,checked,snapshot)
      SELECT "projectId","userId","ownerVersion","accountVersion",'${key}',${key===id?"NULL":"'"+id+"'"},
        'estio',NULL,clock_timestamp(),'${JSON.stringify(snapshot)}' FROM "BuildThreadSync"`);
    const row=async()=>(await db.$queryRaw<{background:number|null;revision:string;snapshot:typeof snapshot;outcome:string}[]>`
      SELECT background,revision,snapshot,outcome FROM "BuildTrackedThread" WHERE "threadId"=${key}::uuid`)[0];
    const scan=async()=>{
      assert.equal((await submit({kind:"scan",focus:id})).status,200);
      const job=await worker();
      assert.equal(job.instruction,null);
      assert.equal(job.tracked[0],id,"The selected thread has priority even outside the first 50");
      assert.deepEqual(await worker({action:"sync-result",sync:job.sync,items:[entry],verified:false}),{ok:true});
      return {kind:"finish",id,threadRevision:(await row()).revision,version:entry.version,background:true,revision:(await read()).revision};
    };
    const first=await scan();
    assert.equal((await submit(first,"v1")).status,400);
    assert.equal((await submit({...first,threadRevision:randomUUID()})).status,409);
    assert.equal((await submit(first)).status,200);
    assert.equal(await worker(poll,"v1"),null,"old relay does not receive finish");
    assert.equal((await read()).result,"review");
    assert.equal((await row()).background,null);

    const uncertain=await scan();
    assert.equal((await submit(uncertain)).status,200);
    const check=await worker();
    assert.equal((await worker({action:"sync-check",sync:check.sync})).sync,check.sync);
    assert.deepEqual(await worker({action:"sync-result",sync:check.sync,items:[entry],verified:false}),{ok:true});
    assert.equal((await row()).background,null);
    assert.equal((await row()).outcome,"open");

    const finish=await scan();
    sql("-c",`UPDATE "BuildTrackedThread" SET requested=clock_timestamp(),claim=gen_random_uuid(),"claimAt"=clock_timestamp(),analysis='queued'
      WHERE "threadId"='${key}'`);
    assert.equal((await submit(finish)).status,409,"active claim");
    sql("-c",`UPDATE "BuildTrackedThread" SET claim=NULL,"claimAt"=NULL WHERE "threadId"='${key}'`);
    if(id.startsWith("mcp")){
      const {page}=await session(390);
      page.setDefaultTimeout(12000);
      await page.getByRole("link",{name:new RegExp(title)}).click();
      await page.getByRole("heading",{name:title}).waitFor();
      await submit({kind:"scan",focus:id});
      const fresh=await worker();
      assert.deepEqual(await worker({action:"sync-result",sync:fresh.sync,items:[entry],verified:false}),{ok:true});
      const button=page.getByRole("button",{name:"Finish & settle",exact:true});
      await button.click();
      const dialog=page.getByRole("dialog",{name:"Finish & settle"});
      await dialog.getByText(/up to 8 analyses/).waitFor();
      assert.equal(await dialog.getByText(/Settle only/).count(),0,"the queued request cannot be abandoned by settlement");
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      const sent=page.waitForResponse(r=>r.request().postData()?.includes('"kind":"finish"')===true);
      await dialog.getByRole("button",{name:"Finish & settle",exact:true}).press("Enter");
      const response=await sent;
      assert.equal(response.status(),200);
      assert.equal(response.request().postDataJSON().command.background,true);
      await page.close();
    }else assert.equal((await submit(finish)).status,200,"adopt a queued, unclaimed request");
    assert.equal((await submit(finish)).status,409);
    assert.equal(await worker(poll,"v2",true),null,"analysis cannot race the pending settlement");
    const job=await worker();
    assert.equal(job.instruction.independent,environment);
    assert.equal("background" in job.instruction,false,"owner consent remains server-side");
    assert.deepEqual((await worker({action:"sync-check",sync:job.sync})).instruction,job.instruction);
    const receipt={action:"sync-result",sync:job.sync,items:[{...entry,settled:true,updated:after}],verified:true};
    assert.deepEqual(await worker(receipt),{ok:true});
    assert.equal(await worker(receipt),null);
    const saved=await row();
    assert.equal(saved.outcome,"done");
    assert.equal(saved.snapshot.settled,true);
    assert.equal(saved.snapshot.updated,after);
    assert.equal(saved.background,8);
    const section=await worker(poll,"v2",true);
    assert.equal(section.inspect,id);
    assert.equal(section.analyze,after);
    assert.equal(section.analysisRuns,3);
    assert.equal(await worker(poll,"v2",true),null);
    const knowledge={updated:after,analyzed:after,runs:3,messages:2,ownerMessages:1,partial:false,
      model:"gpt-6.2-sol",intent:{position:0,text:"Analyze this conversation"},decisions:[],stages:[],open:[],
      outcomes:[{area:"Studio",feature:"Media",topic:"Library layout",featureId:null,pages:[],edition:"estio",
        status:"implemented",summary:"Show the source above the transcript.",position:1,value:null,replaces:[]}],
      coverage:{source:2,owner:1,assistant:1,agent:0,system:0,excluded:0,included:2,shortened:0,
        section:1,sections:1,fingerprint:"a".repeat(64),unmatched:[],limited:false,releases:[],commits:[]}};
    const report={action:"tracked-result",inspect:id,claim:section.claim,analyze:after,analysisRuns:3,
      snapshot:saved.snapshot,knowledge};
    assert.deepEqual(await relay(report),{ok:true});
    assert.equal(await relay(report),null);
    assert.equal((await row()).background,null);
    assert.equal(await worker(poll,"v2",true),null,"no automatic extra call");
    if(id.startsWith("mcp")){
      const {page}=await session(1280);
      page.setDefaultTimeout(11000);
      await page.getByRole("button",{name:"Work",exact:true}).click();
      await page.getByRole("checkbox",{name:"Show settled"}).waitFor();
      const record=page.getByRole("button",{name:new RegExp(title)});
      assert.equal(await record.count(),0);
      await page.getByLabel("Find a thread").fill(title);
      await record.click();
      await page.getByRole("heading",{name:"Settled",exact:true}).waitFor();
      await page.getByText("1 of 1 accounted for").waitFor();
      await page.reload();
      await page.getByText("1 of 1 accounted for").waitFor();
      await page.getByRole("button",{name:"Open Library layout in Product"}).click();
      const product=page.getByRole("region",{name:"Feature outcomes"});
      await product.getByText("Show the source above the transcript.",{exact:true}).waitFor();
      assert.equal(await product.getByText("Show the source above the transcript.",{exact:true}).count(),1);
    }
  }
});
