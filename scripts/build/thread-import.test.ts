import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {scanHistory,scanThreads,syncThreads} from "./thread-sync";
import {inspectTrackedThread} from "./tracked-threads";
import {analyzeThread} from "./thread-knowledge";
import {readThreadPage} from "./thread-pages";
import {parseThreadLink} from "../../lib/build/thread-identity";
import {syncRequest} from "../../lib/build/thread-sync";
const projectId=randomUUID(),id="mcp:launch:"+"a".repeat(64),environment=randomUUID(),updated=new Date().toISOString();
const thread={projectId,threadId:id,parentThreadId:null,createdBy:"agent",creationSource:"mcp",title:"Navigation "+"a".repeat(170),
  status:"completed",latestRunId:"run",activeRunId:null,runCount:1,updatedAt:updated,archived:false,model:"astra",branch:"work/current",
  pendingRequestCount:0,pendingBackgroundTasks:[],snoozed:false,pinned:false,settled:false,waitingForInput:false,blockedOnThreadWait:false,
  link:"t3-thread://v2/"+environment+"/"+id};
const config={projectId,directory:"",checkout:""};
const job={tracked:[],apps:[],sync:randomUUID(),instruction:null};
const listing=(patch={})=>({projectId,nextCursor:null,threads:[{...thread,...patch}]});
const launch={itemId:"start",type:"user_message",createdBy:"agent",creationSource:"mcp",sourceThreadId:id,senderThreadId:randomUUID(),
  position:0,text:"Unify navigation",textTruncated:false,visibility:"local",status:"completed",updatedAt:updated};
const reply={...launch,itemId:"end",senderThreadId:null,position:30,type:"assistant_message",text:"Implemented",creationSource:"provider"};
test("T3 desktop encodes launch IDs in both inventory and detail links",async()=>{
  const link="https://app.t3.codes/threads/"+environment+"/"+encodeURIComponent(id);
  const call=async(name:string)=>name==="t3_thread_list"?listing({link}):{thread:{...thread,link}};
  assert.deepEqual(parseThreadLink(link),{environment,threadId:id});
  assert.equal((await scanThreads(config,job,call))[0]?.id,id);
  assert.equal((await inspectTrackedThread(projectId,id,call))?.title,thread.title);
  for(const unsafe of [link+"%2Fchild",link.replace("%3A","%253A"),link+"?next",link.replace("app.t3.codes","other.invalid")])
    assert.equal(parseThreadLink(unsafe),undefined);
});
test("independent launch retains its ID, full title and environment but never grants organization",async()=>{
  for(const link of [thread.link,"[Title]("+thread.link+")",thread.link.replace("t3-thread://v2","https://app.t3.codes/threads")])
    assert.deepEqual(parseThreadLink(link),{environment,threadId:id});
  for(const link of [thread.link+"#bad",thread.link+"a",thread.link.replace("launch:","launch%3A")]) assert.equal(parseThreadLink(link),undefined);
  const call=async(name:string)=>name==="t3_thread_list"?listing():{thread};
  const [item]=await scanThreads(config,job,call);
  assert.equal(item.id,id);assert.equal(item.title,thread.title);
  assert.equal((await inspectTrackedThread(projectId,id,call))?.title,thread.title);
  assert.equal(await inspectTrackedThread(projectId,id,call,randomUUID()),null);
  assert.equal((await scanHistory(projectId,0,async()=>listing({settled:true}))).roots[0].id,id);
  const app={thread:id,id:randomUUID(),run:"run",task:true};
  assert.equal((await scanThreads(config,{...job,apps:[app]},call))[0].id,app.id);
  for(const patch of [{parentThreadId:id},{delegatedFrom:{}},{readOnly:true},{relationshipToParent:"fork"},{archived:true},
    {projectId:"other"},{createdBy:"user"},{creationSource:"server"},{title:"DearBuild task · 12345678"},{branch:"t3/dearbuild-123"}]){
    assert.deepEqual(await scanThreads(config,job,async()=>listing(patch)),[]);
    assert.equal(await inspectTrackedThread(projectId,id,async()=>listing(patch)),null);
  }
  assert.equal(syncRequest.safeParse({action:"threads",command:{kind:"settle",id,revision:randomUUID(),version:item.version}}).success,false);
  let writes=0;
  await syncThreads({...config,settle:async()=>{writes++;}},{...job,instruction:{item,revision:randomUUID(),operation:"settle"}},call,
    async input=>{assert.equal(input.action,"sync-result");});
  assert.equal(writes,0);
});
test("private page joins fragments before redaction and rejects changed identity or source revision",async()=>{
  const ticket={environment,updated,runs:1,cursor:-1,generation:randomUUID()};
  const first={...launch,text:"pass",textTruncated:true,nextTextOffset:4};
  const last={...launch,text:"word=do-not-show"};
  const read=(patch={})=>async(_name:string,a:Record<string,unknown>)=>a.itemId?
    {thread:{...thread,...patch},items:[last]}:{thread,items:[first,{...reply,position:20,visibility:"inherited"},reply],hasMore:true,nextPosition:30};
  const page=await readThreadPage(projectId,id,ticket,read());
  assert.equal(page.next,30);assert.equal(page.omitted,1);assert.deepEqual(page.messages.map(m=>m.text),["[private]","Implemented"]);
  await assert.rejects(readThreadPage(projectId,id,ticket,read({updatedAt:"changed"})));
  await assert.rejects(readThreadPage(projectId,id,ticket,read({parentThreadId:id})));
});
test("agent brief can supply the goal with no owner messages, never an owner decision",async()=>{
  const read=async()=>({thread,items:[launch,{...launch,position:3,text:"secret sender"},reply],hasMore:false});
  const intent={position:0,text:"Navigation"};
  const answer={intent,decisions:[],stages:[],open:[]};
  const result=await analyzeThread(projectId,id,environment,updated,read,async prompt=>{
    assert.match(prompt,/Unify navigation/);assert.doesNotMatch(prompt,/secret sender/);return answer;
  });
  assert.equal(result.ownerMessages,0);assert.equal(result.agentBrief,true);
  await assert.rejects(analyzeThread(projectId,id,environment,updated,read,async()=>({...answer,decisions:[{...intent,reason:null}]})));
});

test("owner-confirmed launch settlement rechecks the root, environment and complete family",async()=>{
  for(const scenario of ["idle","active child","active child run","nested","wrong environment","incomplete","new run","revoked","pinned","busy root"]){
    let current={...thread};
    const [item]=await scanThreads(config,job,async()=>listing());
    const instruction={operation:"settle" as const,revision:randomUUID(),item,independent:scenario==="wrong environment"?randomUUID():environment};
    const input={...job,tracked:[id],instruction};
    const child={...thread,threadId:randomUUID(),parentThreadId:id,activeRunId:scenario==="active child run"?"new":null,relationshipToParent:"subagent",settled:scenario!=="active child"};
    const children=scenario==="nested"?[child,{...child,parentThreadId:child.threadId,threadId:randomUUID(),settled:false}]:[child];
    let writes=0,confirmed=false;
    await syncThreads({...config,settle:async target=>{
      assert.equal(target,id);
      writes++;
      current={...current,settled:true};
    }},input,async name=>{
      if(name==="t3_thread_read")return {thread:{...current,activeRunId:scenario==="busy root"?"new":null}};
      return {projectId,threads:[{...current,latestRunId:scenario==="new run"?"new":current.latestRunId,pinned:scenario==="pinned"},...children],
        nextCursor:null,total:scenario==="incomplete"?99:children.length+1};
    },async message=>{
      if(message.action==="sync-check") return scenario==="revoked"?null:input;
      if(message.action==="sync-result") confirmed=message.verified;
    });
    assert.equal(writes,scenario==="idle"?1:0,scenario);
    assert.equal(confirmed,scenario==="idle",scenario);
  }
});

test("finish accepts only verified settled zero-run children and fences changes after the postcondition",async()=>{
  for(const root of [id,randomUUID()]){
    const external=root===id?thread:{...thread,threadId:root,createdBy:"user",creationSource:"web",link:thread.link.replace(id,root)};
    for(const scenario of ["idle","missing run count","pending request","unsettled","active","changed after settlement","changed during final scan"]){
      let writes=0,confirmed=false;
      const current={...external};
      const child={...thread,parentThreadId:root,relationshipToParent:"subagent",threadId:randomUUID(),
        settled:scenario!=="unsettled",status:"idle",latestRunId:null,runCount:0};
      const [item]=await scanThreads(config,job,async()=>listing(current));
      const input={...job,tracked:[root],instruction:{operation:"settle" as const,item,revision:randomUUID(),independent:environment}};
      await syncThreads({...config,settle:async target=>{
        assert.equal(target,root);writes++;current.settled=true;
        if(scenario==="changed after settlement") current.latestRunId="other";
      }},input,async(name,args)=>{
        if(name==="t3_thread_read")return {thread:args.threadId===root?current:{...child,
          runCount:scenario==="missing run count"?undefined:0,pendingRequestCount:scenario==="pending request"?1:0,
          activeRunId:scenario==="active"?"new":null}};
        if(!args.includeSubagents && scenario==="changed during final scan") current.latestRunId="third";
        return {projectId,threads:[{...current},child],nextCursor:null,total:2};
      },async message=>{
        if(message.action==="sync-check")return input;
        if(message.action==="sync-result")confirmed=message.verified;
      });
      assert.equal(writes,scenario==="idle"||scenario.startsWith("changed")?1:0,scenario);
      assert.equal(confirmed,scenario==="idle",scenario);
    }
  }
});
