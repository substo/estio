import {randomUUID} from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import {destination,conversationLink,pastedDestination} from "./conversation-links";
import {queueState} from "./thread-queue";
import type {TrackedThread} from "./tracked-threads";
import type {SyncView} from "./thread-sync";

const id=randomUUID(),launch="mcp:launch:"+"d".repeat(64),origin="https://estio.co";
test("links keep identical native and external UUIDs separate and reject unsafe alternatives",()=>{
  for(const source of ["chat","t3"] as const) for(const view of ["work","chats"] as const){
    const target={id,source,view};
    const hash=conversationLink(target,view);
    assert.deepEqual(destination(hash),target);
    assert.deepEqual(pastedDestination(origin+"/dearbuild"+hash,origin),target);
  }
  assert.equal(destination("#!chats/t3/"+encodeURIComponent(launch))?.id,launch);
  for(const value of ["#!chats/"+launch,"#!work/chat/"+launch,"#!work/"+id+"/extra","#!work/"+id+"%2fother",
      "https://foreign.invalid/dearbuild#!work/"+id,"https://other@estio.co/dearbuild#!work/"+id,
      "/dearbuild?query=1#!chats/"+id,"/other#!chats/"+id]) assert.equal(pastedDestination(value,origin),undefined);
});
test("queue separates eligible outcomes, held work, active runs, metadata reads and stale claims",()=>{
  const now=Date.now(),updated=new Date(now).toISOString();
  const sync={launchAnalysis:true,backfill:{enabled:true}} as SyncView;
  const row={threadId:launch,snapshot:{runs:2,updated,status:"completed",pending:0}} as TrackedThread;
  const k={runs:2,updated,outcomes:[]} as unknown as NonNullable<TrackedThread["knowledge"]>;
  const classify=(fields:Partial<TrackedThread>)=>queueState({...row,...fields},sync,false,now);
  assert.equal(classify({}),"waiting");
  assert.equal(classify({knowledge:k}),"processed");
  assert.equal(classify({knowledge:{...k,runs:1}}),"waiting");
  assert.equal(classify({snapshot:{...row.snapshot!,status:"running"}}),"active");
  assert.equal(classify({requested:updated}),"checking");
  assert.equal(classify({requested:updated,analysis:"queued"}),"waiting");
  assert.equal(classify({requested:updated,analysis:"queued",processing:true}),"processing");
  assert.equal(classify({requested:new Date(now-181000).toISOString(),analysis:"queued"}),"failed");
  assert.equal(classify({analysis:"failed",knowledge:k}),"failed");
  assert.equal(queueState(row,{...sync,launchAnalysis:null}),"manual");
  assert.equal(queueState(row,{...sync,launchAnalysis:false}),"paused");
  assert.equal(queueState({...row,historical:true},{...sync,backfill:{...sync.backfill!,enabled:false}}),"paused");
  assert.equal(queueState({...row,knowledge:k},sync,true),"checking");
});
