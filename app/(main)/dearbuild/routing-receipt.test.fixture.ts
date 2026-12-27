import assert from "node:assert/strict";
import {createHash,generateKeyPairSync,randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import test from "node:test";
import {preserveNotes} from "@/lib/build/test-fixtures/library-routing.test.data";
import {ownerLookup} from "@/lib/build/owner-lookup-api";
import {open} from "./offline-browser";
import {filing,keep,routingOwner,warn} from "./routing-choice-journey.test.fixture";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
export function receiptJourney(delayed:boolean){
  test(`Saved comments recovers one native reference after a lost response · ${delayed?"archive offline until a later visit":"automatic"}`,
  {skip:!bin,timeout:60000},async t=>{
  const owner=await routingOwner(t,bin!);
  const {db,run,event,entry,receipt,second}=owner;
  const {postgresRoutingReceiver,postgresRoutingArchive,routingPermitDigest}=await import("@/lib/build/routing-postgres");
  const {receiptFingerprint}=await import("@/lib/build/routing-destination");
  const {registerRoutingDestination}=await import("@/lib/build/routing-entry");
  for(const name of ["LOOKUP_ONLY","HISTORY_ENABLED","FILING_ENABLED","ROUTING_READ_ENABLED","ROUTING_WRITE_ENABLED"]){
    const key="DEARBUILD_OWNER_"+name;
    const saved=process.env[key];
    t.after(()=>{if(saved===undefined)delete process.env[key];else process.env[key]=saved;});
    process.env[key]="1";
  }
  run('UPDATE "BuildControl" SET paused=false');
  run(readFileSync("lib/build/test-fixtures/routing-host.sql","utf8"));
  run(readFileSync("scripts/postgres/dearbuild-routing-receiver.sql","utf8"));
  const generation=randomUUID();
  const {publicKey,privateKey}=generateKeyPairSync("ed25519");
  const permit={projectId:event.projectId,eventId:event.eventId,authorId:entry.actor.internalUserId,
    recordedAt:receipt.recordedAt,classificationRevision:1,policyRevision:7,talkId:second.id,threadId:second.threadId,
    assignmentId:"assignment-"+second.id,admission:"m1",workerId:"mac",previousRun:"run-1",profile:"approved",
    purposeRevision:1,purposeDigest:createHash("sha256").update(warn).digest("hex"),
    environment:"local",remoteProject:"project"};
  run(`INSERT INTO dearbuild_destination.enrollment(project,generation,signer,daily_limit,paused)
    VALUES ('estio-pilot','${generation}','${receiptFingerprint(publicKey)}',5,false);
    INSERT INTO dearbuild_host.permission(sender,generation,scope,proof,expires)
      VALUES(session_user,'${generation}','${routingPermitDigest(permit)}','${randomUUID()}',${Date.now()+55000});
    INSERT INTO dearbuild_host.discussion(thread,latest,assignment,admission,policy,purpose)
      VALUES('${second.threadId}','run-1','${permit.assignmentId}','m1',7,'${permit.purposeDigest}')`);
  let offline=delayed;
  const archive=postgresRoutingArchive(db,[publicKey]);
  const register=()=>registerRoutingDestination({readers:owner.issue(1),
    receiver:postgresRoutingReceiver(db,generation,privateKey),
    archive:{...archive,lookup:async key=>{
      if(offline) throw Error("Receipt archive unavailable");
      return archive.lookup(key);
    }}});
  const stop=register();
  t.after(stop);
  const operations:string[]=[];
  async function visit(width:number, mismatch?:"revision"|"edition"){
    const {page}=await open(t,{width,network:async route=>{
      const r=route.request(), url=new URL(r.url());
      const key=r.method()+" "+url.pathname;
      assert.ok(key==="GET /api/build" || key==="POST /api/build/product-memory" || key===filing);
      const response=await owner.dispatch(key,{method:r.method(),url:url.pathname+url.search,
        body:r.postData()??undefined,headers:r.headers()},200);
      if(key==="GET /api/build" && mismatch){
        // Simulate an outdated catalog without changing the saved filing or delivery history.
        const catalog=ownerLookup.parse(response.output);
        const feature=catalog.products.find(item=>item.id===owner.search.id)!;
        feature.name="Unrelated label";
        if(mismatch==="revision") feature.revision++;
        else feature.app="substo";
        return route.fulfill({json:ownerLookup.parse(catalog)});
      }
      if(key===filing && r.postDataJSON().operation){
        const {operation}=r.postDataJSON();
        operations.push(operation);
        if(operation==="confirm"){
          assert.equal(response.output,"queued");
          return route.abort("connectionreset");
        }
      }
      return route.fulfill({status:200,contentType:"application/json",body:response.text});
    }});
    const press=(name:string)=>page.getByRole("button",{name,exact:true}).press("Enter");
    await press("Saved comments");
    await page.getByRole("button",{name:/^Library page/}).press("Enter");
    await page.getByText(preserveNotes.comment,{exact:true}).waitFor();
    await press("Check delivery");
    const panel=page.getByRole("region",{name:"Delivery check"});
    await panel.getByText(/Change [12] · Request/).waitFor();
    return {page,press,panel};
  }
  const phone=await visit(390);
  await phone.panel.getByText("Import video · Product revision 3",{exact:true}).waitFor();
  await phone.press("Preview routing");
  await phone.panel.getByRole("button",{name:keep}).waitFor();
  await phone.press(warn);
  await phone.panel.getByText(warn,{exact:true}).waitFor();
  assert.equal(await db.buildRoutingAttempt.count(),0);
  await phone.press("Confirm and queue reference");
  await phone.panel.getByText(delayed?/Confirmation reply unavailable/:/Delivery was confirmed/).waitFor({timeout:5000});
  assert.equal(await phone.panel.getByRole("button",{name:"Find receipt"}).count(),delayed?1:0);
  await phone.page.close();
  assert.equal(await db.buildRoutingReceipt.count(),delayed?0:1);
  assert.equal(run("SELECT thread FROM dearbuild_host.native_run"),second.threadId);
  assert.deepEqual(JSON.parse(run("SELECT reference FROM dearbuild_host.native_run")),
    {kind:"library-request-reference",...event,classificationRevision:1});
  const correction=await visit(390);
  await correction.press("Review filing");
  await correction.page.getByRole("radio",{name:/^Search sources/}).check();
  await correction.page.getByRole("radio",{name:/^Request/}).check();
  await correction.press("Confirm filing");
  await correction.page.getByText("Change 2 was saved.").waitFor();
  await correction.page.close();
  stop();
  offline=false;
  t.after(register());
  const desktop=await visit(1280);
  if(delayed){
    await desktop.panel.getByText(/A reference may have been sent/).waitFor();
    await desktop.press("Find receipt");
  }
  await desktop.panel.getByText(/earlier classification 1.*Delivery was confirmed/).waitFor();
  await desktop.press("Show delivery history");
  await desktop.panel.getByText("Attempt 1 · Filing change 1 · Earlier filing").waitFor();
  await desktop.panel.getByText(/Change 2 · Request/).waitFor();
  assert.match(await desktop.panel.innerText(),/Search sources · Product revision 3/);
  assert.doesNotMatch(await desktop.panel.innerText(),/synthetic-search|Use Compare features|private-second/);
  assert.equal(await desktop.panel.getByRole("button",{name:"Find receipt"}).count(),0);
  for(const mismatch of ["revision","edition"] as const){
    const stale=await visit(390,mismatch);
    await stale.panel.getByText("Use Review filing to check the feature name.").waitFor();
    assert.doesNotMatch(await stale.panel.innerText(),/Unrelated label|Use Compare features/);
    await stale.press("Review filing");
    await stale.page.getByRole("radio",{name:/^Search sources/}).waitFor();
    await stale.page.close();
  }
  assert.deepEqual(operations,["compare","choose","confirm","recover",...(delayed?["recover"]:[])]);
  assert.equal(await db.buildRoutingAttempt.count(),1);
  assert.equal(await db.buildRoutingReceipt.count(),1);
  assert.equal(run("SELECT count(*) FROM dearbuild_host.native_run"),"1");
  assert.equal(await db.buildJob.count(),0);
  assert.deepEqual((await db.buildTalk.findUniqueOrThrow({where:{id:second.id}})).messages,second.messages);
  assert.ok(owner.probes.length>0);
  assert.equal(await desktop.panel.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
});
}
