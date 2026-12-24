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
