import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {analyzeThread} from "./thread-knowledge";
const projectId=randomUUID(),id=randomUUID(),env=randomUUID(),updated=new Date().toISOString();
const thread={projectId,threadId:id,parentThreadId:null,createdBy:"user",archived:false,status:"completed",runCount:25,
  updatedAt:updated,link:"t3-thread://v2/"+env+"/"+id};
const owner={updatedAt:"2025-01-03T00:00:00Z",sourceThreadId:id,position:0,createdBy:"user",creationSource:"mobile",type:"user_message",
  text:"Require approval for both apps user@example.com",textTruncated:false,status:"completed",visibility:"local"};
const reply={...owner,position:11,createdBy:"agent",creationSource:"provider",type:"assistant_message",text:"Implemented"};
const pages=[{thread,hasMore:true,nextPosition:11,items:[owner,{...owner,creationSource:"mcp",position:2,text:"ship receipt"},
  {...owner,visibility:"inherited",position:4,text:"private history"},reply]},
  {thread,hasMore:false,items:[{...owner,position:20,creationSource:"web",text:"Use SES for notifications"}]}];
const brief={intent:{text:"Control access",position:0},decisions:[{position:20,text:"Use SES",reason:null}],
  stages:[{position:11,text:"Implementation reported"}],open:[]};
test("read every page, separate owner follow-ups from agent runs, and send only a structured brief",async()=>{
  let model=0;
  const k=await analyzeThread(projectId,id,env,updated,async(name,args)=>{
    assert.equal(name,"t3_thread_read");
    return pages[args.afterPosition===-1?0:1];
  },async prompt=>{
    assert.match(prompt,/Require approval/);assert.match(prompt,/Use SES/);
    assert.doesNotMatch(prompt,/user@example|ship receipt|private history/);
    model++;return brief;
  });
  assert.equal(k.messageDates?.find(d=>d.position===20)?.at,owner.updatedAt);
  assert.equal(model,1);assert.equal(k.ownerMessages,2);assert.equal(k.messages,3);assert.equal(k.runs,25);
  assert.doesNotMatch(JSON.stringify(k),/Require approval|user@example/);
});
test("reject non-owner decisions, made-up sources, changed history, and other projects",async()=>{
  for(const position of [2,4,11,99]){
    await assert.rejects(analyzeThread(projectId,id,env,updated,async(_,a)=>pages[a.afterPosition===-1?0:1],
      async()=>({...brief,decisions:[{...brief.decisions[0],position}]})),/Invalid evidence/);
  }
  for(const bad of [{projectId:"other"},{updatedAt:"new"},{readOnly:true},{archived:true},{parentThreadId:id}]){
    let generated=false;
    await assert.rejects(analyzeThread(projectId,id,env,updated,async()=>({...pages[0],thread:{...thread,...bad}}),
      async()=>{generated=true;return brief;}));
    assert.equal(generated,false);
  }
  let changed=false;
  await assert.rejects(analyzeThread(projectId,id,env,updated,async(_,a)=>changed?{...pages[0],thread:{...thread,updatedAt:"new"}}:
    pages[a.afterPosition===-1?0:1],async()=>{changed=true;return brief;}),/Source changed/);
});

test("one analysis assigns a catalog feature, accepts new topics and keeps private URLs out",async()=>{
  const text="Implemented https://estio.co/admin/contacts?email=private@example.com and /admin/invoices.";
  const entry={area:"CRM",feature:"Invoices",topic:"Exports",featureId:null,pages:["/admin/invoices","/admin/unknown"],
    edition:"estio",position:11,summary:"Invoice exports now include totals.",status:"implemented",value:null,replaces:[]};
  const items=[owner,{...reply,text}];
  const analyze=(outcomes:unknown[])=>analyzeThread(projectId,id,env,updated,async()=>({
    thread:{...thread,readOnly:null},items,hasMore:false}),async prompt=>{
      assert.match(prompt,/pilot-20261220-crm-contacts/);
      assert.match(prompt,/Earlier subject/);
      assert.doesNotMatch(prompt,/example.com|https:/);
      return {...brief,decisions:[],outcomes};
    },[{area:"CRM",feature:"Invoices",topic:"Earlier subject"}]);
  const result=await analyze([entry,{...entry,featureId:"pilot-20261220-crm-contacts",pages:["/admin/contacts"]}]);
  assert.deepEqual(result.outcomes?.map(o=>[o.feature,o.pages]),[["Invoices",["/admin/invoices"]],["Contacts",["/admin/contacts"]]]);
  for(const change of [{featureId:"pilot-20261220-nonexistent"},{position:0},{position:400},{pages:["//bad"]}])
    await assert.rejects(analyze([{...entry,...change}]));
});

test("do not analyze a reopened or busy source, even on a later page",async()=>{
  for(const extra of [{waitingForInput:true},{queuedMessageCount:1},{activeRunId:"running"},{pendingBackgroundTasks:[1]}]){
    let generated=false;
    await assert.rejects(analyzeThread(projectId,id,env,updated,async(_,a)=>a.afterPosition===-1?pages[0]:
      {...pages[1],thread:{...thread,...extra}},async()=>{generated=true;return brief;}));
    assert.equal(generated,false);
  }
});

test("long histories retain an early correction and final result in one bounded call",async()=>{
  const last=2600;
  const text="更新済み ".repeat(440);
  const label="引き継ぎ".repeat(24);
  const hints=Array.from({length:32},(_,i)=>({area:label,feature:label,topic:label+i}));
  let calls=0;
  const result=await analyzeThread(projectId,id,env,updated,async(_,args)=>{
    const start=Number(args.afterPosition)+1;
    const items=Array.from({length:Math.min(100,last+1-start)},(_,i)=>{
      const position=start+i;
      if(position===0) return owner;
      if(position===20) return {...owner,position,text:text+"Keep existing accounts on the old path."};
      return {...reply,position,text:position===last?text+"Implemented separate paths for new and existing accounts.":text};
    });
    const nextPosition=items.at(-1)?.position;
    return {thread,items,nextPosition,hasMore:nextPosition!==last};
  },async prompt=>{
    calls++;
    assert.ok(Buffer.byteLength(prompt)<=64000);
    assert.doesNotMatch(prompt,/user@example/);
    assert.match(prompt,/Preserve conditions/);
    assert.ok(prompt.includes(label+"0"));
    assert.ok(!prompt.includes(label+"31"));
    const sent=JSON.parse(prompt.split("JSON messages follow.\n")[1]) as {position:number;text:string}[];
    assert.deepEqual(sent.slice(0,2).map(m=>m.position),[0,20]);
    assert.match(sent[1].text,/Keep existing accounts on the old path\.$/);
    assert.match(sent.at(-1)!.text,/Implemented separate paths for new and existing accounts\.$/);
    assert.ok(sent.every((m,i)=>!i || m.position>sent[i-1].position));
    return {intent:brief.intent,decisions:[{position:20,text:"Retain the existing path.",reason:null}],
      stages:[{position:last,text:"Added a separate path."}],open:[]};
  },hints);
  assert.equal(calls,1);
  assert.equal(result.messages,last+1);
  assert.equal(result.ownerMessages,2);
  assert.equal(result.partial,true);
  assert.deepEqual(result.messageDates?.map(item=>item.position),[0,20,last]);
});
