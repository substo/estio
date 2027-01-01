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
test("background consent never follows a later run with an identical timestamp",async()=>{
  let calls=0;
  await assert.rejects(analyzeThread(projectId,id,env,updated,async(_,a)=>pages[a.afterPosition===-1?0:1],
    async()=>{calls++;return brief;},[],undefined,thread.runCount-1),/Source changed/);
  assert.equal(calls,0);
});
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

test("account for each local message and more than eight topics without sending agent announcements",async()=>{
  const launchId="mcp:launch:"+"a".repeat(64);
  const started={...thread,threadId:launchId,createdBy:"agent",creationSource:"mcp",runCount:17,link:"t3-thread://v2/"+env+"/"+launchId};
  const item={...owner,sourceThreadId:launchId};
  const agent={...item,createdBy:"agent",creationSource:"mcp",senderThreadId:randomUUID()};
  const records=[{...agent,text:"Help with the reports. ".repeat(200)+"Keep the full original intent."},
    ...Array.from({length:8},(_,n)=>({...item,text:"Owner request "+n})),
    ...Array.from({length:8},(_,n)=>({...agent,text:"Announcer only. Published a1234567"+n+"."})),
    {...item,creationSource:"server",text:"System receipt."},
    ...Array.from({length:65},(_,n)=>({...reply,sourceThreadId:launchId,text:"Response "+n}))].map((m,n)=>({...m,position:n*8}));
  const read=async(_:string,a:Record<string,unknown>)=>a.afterPosition===-1
    ? {thread:started,items:records.slice(0,51),hasMore:true,nextPosition:400}
    : {thread:started,items:records.slice(51),hasMore:false};
  const findings=Array.from({length:10},(_,i)=>({area:"Reports",feature:"Billing",topic:"Invoice type "+i,featureId:null,pages:[],
    edition:"estio",position:656,summary:"Invoice exports now include totals.",status:"implemented",value:null,replaces:[]}));
  const result=await analyzeThread(projectId,launchId,env,updated,read,async prompt=>{
    assert.doesNotMatch(prompt,/Announcer only|System receipt|a1234567/);
    assert.match(prompt,/Keep the full original intent/);
    assert.equal(JSON.parse(prompt.split("JSON messages follow.\n")[1]).length,74);
    return {intent:brief.intent,decisions:[],stages:[],open:[],outcomes:findings,unmatched:[32],resolved:[]};
  });
  assert.equal(result.runs,17);
  assert.equal(result.messages,74);
  assert.equal(result.outcomes?.length,10);
  assert.equal(result.partial,false);
  assert.match(result.coverage!.fingerprint,/^[a-f0-9]{64}$/);
  assert.deepEqual(result.coverage,{owner:8,assistant:65,agent:9,system:1,source:83,included:74,shortened:0,
    excluded:9,limited:false,section:1,sections:1,fingerprint:result.coverage!.fingerprint,unmatched:[32],
    commits:Array.from({length:8},(_,n)=>"a1234567"+n),releases:[72,80,88,96,104,112,120,128]});
  await assert.rejects(analyzeThread(projectId,launchId,env,updated,read,async()=>({
    intent:brief.intent,decisions:[],stages:[],open:[],unmatched:[72]
  })),/Invalid evidence/);
});

test("join a split secret before redaction and refuse drift in fragment, source or cursor",async()=>{
  const first={...owner,itemId:"one",text:"Keep both sides. pass",textTruncated:true,nextTextOffset:21};
  const last={...owner,itemId:"one",text:"word=do-not-show\nUse the full final instruction."};
  const read=(patch={},threadPatch={})=>async(_:string,args:Record<string,unknown>)=>args.itemId?
    {thread:{...thread,...threadPatch},items:[{...last,...patch}]}:{thread,items:[first,reply],hasMore:false};
  let calls=0;
  const generate=async(prompt:string)=>{
    calls++;
    assert.doesNotMatch(prompt,/do-not-show|password=/);
    assert.match(prompt,/Keep both sides.*full final instruction/);
    return {...brief,decisions:[]};
  };
  const result=await analyzeThread(projectId,id,env,updated,read(),generate);
  assert.equal(result.coverage?.included,2);assert.equal(result.partial,false);
  for(const patch of [{itemId:"two"},{updatedAt:updated},{subagentId:"other"},{position:4},{creationSource:"server"},
    {textTruncated:true,nextTextOffset:1}]){
    await assert.rejects(analyzeThread(projectId,id,env,updated,read(patch),generate));
  }
  await assert.rejects(analyzeThread(projectId,id,env,updated,read({},{runCount:26}),generate));
  await assert.rejects(analyzeThread(projectId,id,env,updated,async()=>({...pages[0],nextPosition:7}),generate));
  assert.equal(calls,1);
});

test("resume only an unchanged source, with one call per section and no prior summary in the prompt",async()=>{
  const records=[{...owner,text:"How should we do it?"},{...owner,position:1,text:"Retain the original path."},
    ...Array.from({length:40},(_,i)=>({...reply,position:i+2,text:"message "+i+" "+"Invoices. ".repeat(180)})),
    {...owner,position:42,text:"Replace the original choice with the revised path."},{...reply,position:43,text:"Revised path delivered."}];
  const read=async()=>({thread,items:records,hasMore:false});
  let calls=0;
  const all=new Set<number>();
  const generate=async(prompt:string)=>{
    calls++;
    assert.ok(Buffer.byteLength(prompt)<=64000);
    assert.doesNotMatch(prompt,/private prior summary/);
    const sent=JSON.parse(prompt.split("JSON messages follow.\n")[1]) as {position:number;text:string}[];
    const positions=new Set(sent.map(m=>m.position));
    for(const n of positions) all.add(n);
    const first=positions.has(1);
    const item={area:"Billing",feature:"Invoices",topic:"Export",featureId:null,pages:[],edition:"estio",
      summary:"The invoice export includes the tax.",status:"deployed",position:43,value:null,replaces:[]};
    return {intent:{...brief.intent,text:"private prior summary"},stages:[],open:[],
      decisions:[{position:42,text:"Revised path.",reason:null},...(first?[{position:1,text:"Retain original.",reason:null}]:[])],
      resolved:first?[{earlier:1,later:42}]:[],outcomes:[item,...(first?[{...item,topic:"Import",position:2}]:[])]};
  };
  let saved=await analyzeThread(projectId,id,env,updated,read,generate);
  assert.equal(calls,1);assert.equal(saved.partial,true);
  assert.equal(saved.coverage?.section,1);
  assert.ok(saved.coverage!.sections>=3);
  assert.equal(saved.coverage?.included,all.size);
  records[1].text="An earlier edit with the same timestamp.";
  await assert.rejects(analyzeThread(projectId,id,env,updated,read,generate,[],saved),/Source changed/);
  records[1].text="Retain the original path.";
  assert.equal(calls,1);
  while(saved.coverage!.section<saved.coverage!.sections){
    const previous=saved;
    saved=await analyzeThread(projectId,id,env,updated,read,generate,[],JSON.parse(JSON.stringify(previous)));
    assert.equal(saved.coverage?.section,calls);
    assert.equal(saved.coverage?.included,all.size);
    assert.ok(calls<=4);
  }
  assert.equal(saved.partial,false);
  assert.equal(saved.coverage?.included,records.length);
  assert.equal(all.size,records.length);
  assert.equal(saved.outcomes?.length,2);
  assert.deepEqual(saved.decisions.map(d=>d.position),[42]);
  await assert.rejects(analyzeThread(projectId,id,env,updated,read,generate,[],saved),/Invalid continuation/);
});

test("every part of one large response reaches the model before the message counts as included",async()=>{
  const text="Feature changes. ".repeat(4800)+"Complete.";
  const read=async(_:string,a:Record<string,unknown>)=>{
    const offset=Number(a.textOffset??0);
    const part={...reply,itemId:"large",text:text.slice(offset,offset+20000),textTruncated:offset+20000<text.length,
      nextTextOffset:offset+20000};
    return {thread,items:offset?[part]:[owner,part],hasMore:false};
  };
  const sent=new Map<number,string>();
  const generate=async(prompt:string)=>{
    const rows=JSON.parse(prompt.split("JSON messages follow.\n")[1]) as {position:number;part?:number;text:string}[];
    for(const row of rows) if(row.part){
      assert.ok(!sent.has(row.part));
      sent.set(row.part,row.text);
    }
    return {...brief,decisions:[]};
  };
  let saved=await analyzeThread(projectId,id,env,updated,read,generate);
  assert.equal(saved.coverage?.included,1);
  assert.equal(saved.coverage?.shortened,1);
  while(saved.coverage!.section<saved.coverage!.sections) saved=await analyzeThread(projectId,id,env,updated,read,generate,[],saved);
  assert.equal([...sent.entries()].sort(([a],[b])=>a-b).map(([,s])=>s).join(""),text);
  assert.equal(saved.partial,false);
  assert.equal(saved.coverage?.included,2);
  assert.equal(saved.coverage?.shortened,0);
});

test("a full milestone summary is independent of outcome and message coverage",async()=>{
  const outcomes=Array.from({length:17},(_,i)=>({area:"Work",feature:"Tracking",topic:"Change "+i,
    position:11,summary:"Change "+i,status:"implemented",edition:"estio",featureId:null,pages:[],value:null,replaces:[]}));
  const run=(incomplete=false)=>analyzeThread(projectId,id,env,updated,async(_,a)=>a.afterPosition===-1?
    {...pages[0],items:[owner,reply,...(incomplete?[{...reply,position:12,text:null}]:[])],nextPosition:incomplete?12:11}:pages[1],
    async prompt=>{
      assert.match(prompt,/all distinct product capabilities/);
      return {...brief,stages:Array.from({length:10},(_,i)=>({position:11,text:"Milestone "+i})),outcomes};
    });
  const result=await run();
  assert.equal(result.coverage?.included,result.messages);
  assert.equal(result.partial,false);
  assert.equal(result.outcomes?.length,17);
  const gap=await run(true);
  assert.equal(gap.partial,true);
  assert.deepEqual(gap.notices,["source"]);
});

test("repeat references cannot displace distinct reports sharing a source position",async()=>{
  const {mergeReports,threadKnowledge,sectionKnowledge}=await import("../../lib/build/thread-knowledge");
  const report={area:"Work",feature:"Tracking",topic:"Progress",featureId:null,pages:[],edition:"estio",position:11,
    summary:"Work shows a progress indicator.",status:"implemented",value:null,replaces:[]};
  const source=await analyzeThread(projectId,id,env,updated,async(_,a)=>pages[a.afterPosition===-1?0:1],
    async()=>({...brief,outcomes:[report]}));
  const section=threadKnowledge.parse({...source,coverage:{...source.coverage,sections:2},partial:true});
  const next=threadKnowledge.parse({...source,coverage:{...source.coverage,section:2,sections:2},
    outcomes:[report,{...report,summary:"Work shows a count for each section."}]});
  const merged=mergeReports(section,next);
  assert.deepEqual(merged.outcomes?.map(o=>o.summary),next.outcomes?.map(o=>o.summary));
  assert.equal(merged.messageDates?.filter(d=>d.position===11).length,1);
  assert.throws(()=>mergeReports(section,{...next,messageDates:[{position:11,at:"2024-01-01T10:00:00Z"}]}),/date changed/);
  const large={...merged,outcomes:Array.from({length:129},(_,i)=>({...report,topic:"Topic "+i}))};
  assert.ok(threadKnowledge.safeParse(large).success);
  assert.equal(sectionKnowledge.safeParse(large).success,false);
});
