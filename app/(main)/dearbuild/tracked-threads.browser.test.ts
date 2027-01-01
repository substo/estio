import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { defaults } from "@/lib/build/chat-task";
import { taskWorkspace } from "./owner-task.test.fixture";
import { inspectTrackedThread } from "../../../scripts/build/tracked-threads";
import { parseThreadLink, retainRunLookups, trackingHeader, trackingList } from "@/lib/build/tracked-threads";

const projectId=randomUUID(),threadId=randomUUID(),environment=randomUUID();
const thread={projectId,threadId,title:"Review navigation",link:`[Review navigation](t3-thread://v2/${environment}/${threadId})`,
  createdBy:"user",parentThreadId:null,model:"gpt-6.2-sol",branch:"work/current",archived:false,
  settled:false,pinned:true,snoozed:false,status:"completed",runCount:4,pendingRequestCount:0,updatedAt:new Date().toISOString()};
const list={projectId,nextCursor:null,threads:[thread]};
const snapshot=()=>inspectTrackedThread(projectId,threadId,async(name,args)=>{
  if(name==="t3_thread_list") return list;
  assert.equal(name,"t3_thread_read");
  assert.deepEqual(args,{threadId,view:"activity",limit:100,runLimit:12,maxCharsPerItem:1});
  return {thread,items:[{text:"private"}]};
});

const run={...thread,latestRunId:"current"};
const lookup={itemId:"estio",sourceThreadId:threadId,runId:run.latestRunId,position:2,
  type:"dynamic_tool",visibility:"local",title:"dearbuild context",status:"completed"};
const miss="No confirmed subject match. Check approved rules before changing behavior. Match status: unknown.\n";
const answer=(app:string)=>JSON.stringify({toolName:"dearbuild.dearbuild_context",
  input:{app,topic:"secret topic"},output:[{type:"text",text:miss+(app==="estio"
    ?"Private feature outcomes. secret result":"No matching shareable thread outcomes. Keep existing constraints.")}]});
const lookupSnapshot=(items:unknown[]=[lookup,{...lookup,itemId:"substo",position:1}],
  patch:Record<string,unknown>={},update:Record<string,unknown>={},reads:string[]=[]) =>
  inspectTrackedThread(projectId,threadId,async(name,args)=>{
    if(name==="t3_thread_list") return list;
    if(!args.itemId) return {thread:run,items,hasMore:false};
    const id=String(args.itemId);
    reads.push(id);
    return {thread:{...run,...update},items:[{...lookup,itemId:id,position:id==="substo"?1:2,
      textTruncated:false,text:answer(id),...patch}]};
  });

test("report only latest-run, local context responses and never the topic or output",async()=>{
  const reads:string[]=[];
  const item=await lookupSnapshot(undefined,{},{},reads);
  assert.deepEqual(reads,["estio","substo"]);
  assert.deepEqual(item?.context,{run:4,partial:false,estio:"returned",substo:"empty"});
  assert.doesNotMatch(JSON.stringify(item),/secret topic|secret result/);
  const subject=JSON.parse(answer("estio"));
  for(const app of ["estio","substo"]){
    subject.output[0].text="Guidance\n<dearbuild-evidence>\n"+JSON.stringify({subject:{id:"navigation",app}})+"\n</dearbuild-evidence>";
    const check=await lookupSnapshot([lookup],{text:JSON.stringify(subject)});
    assert.equal(check?.context?.estio,app==="estio"?"returned":undefined);
  }
  const ignored=[{runId:"earlier"},{senderThreadId:"sender"},{subagentId:"other"},
    {type:"message"},{visibility:"inherited"},{sourceThreadId:"other"},{status:"failed"}];
  const ignoredReads:string[]=[];
  const unknown=await lookupSnapshot(ignored.map(other=>({...lookup,...other})),{},{},ignoredReads);
  assert.deepEqual(ignoredReads,[]);
  assert.deepEqual(unknown?.context,{run:4,partial:true});
  const bounded:string[]=[];
  const partial=await lookupSnapshot(Array(5).fill(lookup),{},{},bounded);
  assert.equal(bounded.length,3);
  assert.equal(partial?.context?.partial,true);
});

test("incomplete, changed and failed reads cannot establish a context match",async()=>{
  for(const other of [{textTruncated:true},{status:"failed"},{text:"invalid"},
    {text:answer("estio").replace("dearbuild_context","other_tool")},
    {text:answer("estio").replace("Private feature outcomes.","not authorized")}])
    assert.deepEqual((await lookupSnapshot([lookup],other))?.context,{run:4,partial:true});
  for(const other of [{itemId:"other"},{position:3},{runId:"old"},{sourceThreadId:"another"}])
    assert.equal((await lookupSnapshot([lookup],other))?.context,undefined);
  for(const other of [{latestRunId:"next"},{projectId:"another"},{updatedAt:"later"},{runCount:5}])
    assert.equal((await lookupSnapshot([lookup],{},other))?.context,undefined);
});

test("partial checks preserve only the same run and honor newer edition results",async()=>{
  const existing=await lookupSnapshot();
  assert.ok(existing);
  const recent=[{ordinal:4,status:"running",at:thread.updatedAt}];
  const before={...existing,recent,status:"running" as const};
  const next={...before,context:undefined,updated:new Date(Date.parse(before.updated)+1000).toISOString()};
  const result=retainRunLookups(before,next);
  assert.deepEqual(result.context,{run:4,partial:true,estio:"returned",substo:"empty"});
  assert.equal(result.updated,next.updated);
  const changed=retainRunLookups(result,{...next,context:{run:4,partial:true,estio:"empty"}});
  assert.deepEqual(changed.context,{run:4,partial:true,estio:"empty",substo:"empty"});
  // An exhausted activity page can still omit results already seen on this run.
  const missing=retainRunLookups(before,{...next,context:{run:4,partial:false}});
  assert.deepEqual(missing.context,result.context);
  const one=retainRunLookups(missing,{...next,context:{run:4,partial:false,estio:"empty"}});
  assert.deepEqual(one.context,{run:4,partial:true,estio:"empty",substo:"empty"});
  const both={run:4,partial:false,estio:"empty",substo:"returned"} as const;
  assert.deepEqual(retainRunLookups(one,{...next,context:both}).context,both);
  const noEvidence={run:4,partial:false};
  assert.deepEqual(retainRunLookups(undefined,{...next,context:noEvidence}).context,noEvidence);
  for(const other of [
    {...next,runs:5}, {...next,environment:randomUUID()}, {...next,recent:undefined},
    {...next,recent:[...recent,...recent]}, {...next,recent:[{...recent[0],at:next.updated}]},
    {...next,status:"rolled_back" as const}, {...next,recent:[{...recent[0],status:"rolled_back"}]},
    {...next,updated:new Date(0).toISOString()},
  ]) assert.equal(retainRunLookups(before,other).context,undefined);
});

test("only owner-selected project metadata passes through the Mac",async()=>{
  assert.equal(parseThreadLink(thread.link)?.threadId,threadId);
  assert.equal(parseThreadLink("https://example.com/"+threadId),undefined);
  const item=await snapshot();
  assert.equal(item?.runs,4);
  assert.equal(item?.pinned,true);
  assert.ok(!JSON.stringify(item).includes("private"));
  for(const other of [{projectId:"other"},{createdBy:"agent"},{parentThreadId:"child"},{readOnly:true}]) {
    const result=await inspectTrackedThread(projectId,threadId,async name=>{
      assert.equal(name,"t3_thread_list");
      return {...list,threads:[{...thread,...other}]};
    });
    assert.equal(result,null);
  }
  for(const other of [{threadId:randomUUID()},{projectId:"other"},{link:"javascript:alert(1)"}])
    assert.equal(await inspectTrackedThread(projectId,threadId,async name=>name==="t3_thread_list"?list:{thread:{...thread,...other}}),null);
});

test("the Mac reads the exact T3 HTTPS thread link and rejects lookalikes",async()=>{
  const read=(link:string)=>inspectTrackedThread(projectId,threadId,async name=>
    name==="t3_thread_list" ? list : {thread:{...thread,link}});
  const url=`https://app.t3.codes/threads/${environment}/${threadId}`;
  assert.deepEqual(await read(url),await snapshot());
  for(const other of [url.replace("https:", "http:"),url.replace("codes/", "codes.invalid/"),
    url.replace("threads/", "other/"),url+"?other",url.replace(threadId,randomUUID())]) {
    assert.equal(await read(other),null);
  }
});

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("track outside work, verify receipt, save a blocker and draft a separate Review plan", {skip:!bin,timeout:90000},async t=>{
  const {post,relay,session,poll,sql,secret,plannerModel}=await taskWorkspace(t,bin!);
  const {libraryDraftOwner}=await import("@/lib/build/library-draft-owner");
  assert.equal(await libraryDraftOwner("clerk"),true);
  assert.equal(await libraryDraftOwner("other"),false);
  sql("-f","prisma/migrations/20261224090000_dearbuild_tracked_threads/migration.sql");
  sql("-f","prisma/migrations/20261224150000_dearbuild_thread_sync/migration.sql");
  sql("-f","prisma/migrations/20261224170000_dearbuild_project_threads/migration.sql");
  sql("-f","prisma/migrations/20261224180000_dearbuild_thread_knowledge/migration.sql");
  sql("-f","prisma/migrations/20261226090000_dearbuild_history/migration.sql");
  sql("-f","prisma/migrations/20261231160000_dearbuild_launch_import/migration.sql");
  sql("-f","prisma/migrations/20261231170000_dearbuild_launch_outcomes/migration.sql");
  sql("-f","prisma/migrations/20261231190000_dearbuild_thread_review/migration.sql");
  sql("-f","prisma/migrations/20261231200000_dearbuild_background/migration.sql");
  const {POST}=await import("../../api/build/chat-relay/route");
  const inspect=async(analysis=false)=>await (await POST(new Request("https://estio.co/api/build/chat-relay",{
    method:"POST",headers:{host:"estio.co",authorization:"Bearer "+secret,"content-type":"application/json",[trackingHeader]:"v1",...(analysis?{"x-dearbuild-analysis":"v1"}:{})},
    body:JSON.stringify(poll)
  }))).json();
  const track=(command:unknown)=>post({action:"tracked",command});
  const read=async()=>trackingList.parse(await (await track({kind:"list"})).json());
  assert.equal(await relay(poll),null);
  const {page}=await session(390);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("Work").click();
  await button("Import T3 thread").press("Enter");
  await page.getByLabel("T3 thread ID or link").fill(thread.link);
  await button("Import and open").click();
  await page.getByRole("heading",{name:threadId}).waitFor();
  await page.getByText("Checking with the Mac…").waitFor();
  assert.equal((await track({kind:"add",threadId,app:"project"})).status,200);
  assert.equal((await track({kind:"add",threadId,app:"substo"})).status,409);
  assert.equal((await read()).length,1);
  assert.equal(await relay(poll),null);
  const ticket=await inspect();
  assert.equal(ticket.inspect,threadId);
  assert.equal(await inspect(),null);
  const checked=await lookupSnapshot();
  assert.ok(checked);
  const recent=[{ordinal:4,status:"completed",at:thread.updatedAt}];
  const receipt={...ticket,action:"tracked-result",snapshot:{...checked,recent}};
  assert.equal(await relay({...receipt,claim:randomUUID()}),null);
  const wrongRun=await POST(new Request("https://estio.co/api/build/chat-relay",{
    method:"POST",headers:{host:"estio.co",authorization:"Bearer "+secret,"content-type":"application/json",[trackingHeader]:"v1"},
    body:JSON.stringify({...receipt,snapshot:{...receipt.snapshot,runs:5}})
  }));
  assert.equal(wrongRun.status,400);
  assert.deepEqual(await relay(receipt),{ok:true});
  assert.equal(await relay(receipt),null);
  assert.equal(await inspect(),null,"metadata-only relays cannot claim analysis");
  const automatic=await inspect(true);
  assert.equal(automatic.analyze,thread.updatedAt);
  assert.equal(await inspect(true),null);
  const knowledge={updated:automatic.analyze,analyzed:new Date().toISOString(),runs:4,model:"gpt-6.2-sol",partial:false,
    messages:7,ownerMessages:3,intent:{text:"Make navigation consistent",position:0},
    decisions:[{position:12,text:"Keep breadcrumbs",reason:"Help visitors go back"},
      {position:16,text:"Replace that trail with a single return link",reason:"Reduce clutter"}],stages:[],open:[]};
  // An analysis refresh can inspect the same run without a stable activity
  // page. Reopening Work must still show the observed results for both apps.
  const analysis={...receipt,...automatic,knowledge,snapshot:{...receipt.snapshot,context:undefined}};
  assert.equal(await relay({...analysis,knowledge:{...knowledge,runs:5}}),null);
  assert.deepEqual(await relay(analysis),{ok:true});
  assert.equal(await relay(analysis),null);
  assert.equal(await inspect(true),null,"unchanged history cannot trigger another model call");
  assert.equal((await track({kind:"analyze",threadId,revision:(await read())[0].revision})).status,409);

  await button("← Back to Work").click();
  await button("Refresh T3").click();
  await page.getByLabel("Find a thread").fill("breadcrumbs");
  await page.getByRole("button",{name:/Review navigation/}).click();
  await page.getByText(/Goal and decisions ·/).click();
  await page.getByText("Keep breadcrumbs",{exact:true}).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.getByRole("link",{name:"Open in T3 Code"}).getAttribute("href"),`t3-thread://v2/${environment}/${threadId}`);
  await page.getByText("Thread details and settings").click();
  assert.equal(await button("Board").isVisible(),false);
  await page.getByRole("dialog").getByText(/Run finished/).waitFor();

  await page.getByText("DearBuild context · Run 4 · Context returned").click({timeout:4000});
  await page.getByText(/Earlier results from this run/).waitFor({timeout:4000});
  await page.getByText("Estio · Context returned",{exact:true}).waitFor();
  await page.getByText("Substo · No match",{exact:true}).waitFor();
  const original=(await read())[0];
  assert.equal(original.snapshot?.context,undefined,"older clients retain their original contract");
  await page.keyboard.press("Escape");
  await page.getByText("Continue work or add a note").click();
  assert.equal(await page.getByLabel("Task status").inputValue(),"open");
  await page.getByLabel("Task status").selectOption("blocked");
  await page.getByLabel("Next step").fill("Check layout on phones");
  await button("Save status").click();
  await page.getByText("Project · Blocked",{exact:true}).waitFor();
  assert.equal((await track({kind:"remove",threadId,revision:original.revision})).status,409);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.getByLabel("Follow-up edition").selectOption("estio");
  await button("Draft follow-up plan").click();
  await button("Create plan").waitFor();
  const followUpDraft=await page.getByRole("textbox",{name:"Question",exact:true}).inputValue();
  assert.match(followUpDraft,/Check layout on phones/);
  assert.match(followUpDraft,/Keep breadcrumbs/);
  assert.equal(await page.getByRole("combobox",{name:"Task mode"}).inputValue(),"review");
  assert.equal((await read())[0].outcome,"blocked");
  assert.equal(await relay(poll),null);
  const {page:desktop}=await session(1440);
  await desktop.getByRole("button",{name:"Work",exact:true}).click();
  await desktop.getByRole("button").filter({hasText:"Review navigation"}).press("Enter");
  await desktop.getByText("Thread details and settings").press("Enter");
  await desktop.getByText("Project · Blocked",{exact:true}).waitFor();
  await desktop.getByText("DearBuild context · Run 4 · Context returned").press("Enter");
  await desktop.getByText("Estio · Context returned",{exact:true}).waitFor();
  const {page:phone}=await session(390);
  phone.setDefaultTimeout(7500);
  const click=(name:string)=>phone.getByRole("button",{name,exact:true}).click();
  await click("Work");
  await phone.getByRole("button").filter({hasText:"Review navigation"}).click();
  await phone.getByText("Thread details and settings").click();
  await phone.getByText(/This older summary has no feature outcomes yet/).waitFor();
  await phone.getByText("DearBuild context · Run 4 · Context returned").waitFor();
  await desktop.getByRole("button",{name:"Check T3 status"}).click();
  await desktop.getByRole("dialog").getByText("Checking with the Mac…").waitFor();
  const emptyWindow=await inspect();
  assert.equal(emptyWindow.analyze,undefined);
  assert.deepEqual(await relay({...receipt,...emptyWindow,snapshot:{
    ...receipt.snapshot,context:{run:4,partial:false}
  }}),{ok:true});
  await desktop.getByText("DearBuild context · Run 4 · Context returned").waitFor({timeout:7500});
  assert.equal(await inspect(true),null,"Analyze again skips an unchanged run");
  // A refresh must hide stale evidence without making the owner expand the
  // same run again every time the live status check finishes.
  assert.ok(await desktop.getByText("Estio · Context returned",{exact:true}).isVisible(),
    "the open run should remain expanded after a status check");
  await desktop.getByRole("button",{name:"Check T3 status"}).click();
  await desktop.getByRole("dialog").getByText("Checking with the Mac…").waitFor();
  assert.equal(await desktop.getByText(/Context returned/).count(),0);
  assert.ok(await desktop.getByText("Waiting for the latest T3 status.",{exact:true}).isVisible());
  const again=await inspect();
  assert.equal(again.inspect,threadId);
  assert.deepEqual(await relay({...receipt,...again,snapshot:{...await snapshot(),settled:true}}),{ok:true});
  assert.equal(await inspect(true),null,"settlement alone must not trigger analysis");
  // The phone still has the desktop's old revision. Read the new status
  // once instead of queuing the same inspection twice.
  const conflict=phone.waitForResponse(r=>r.request().postDataJSON()?.command?.kind==="refresh");
  await click("Check T3 status");
  assert.equal((await conflict).status(),409);
  await phone.getByText("DearBuild context · Run 4 · Not checked").waitFor();
  assert.equal(await phone.getByText(/Context returned/).count(),0);
  assert.equal(await phone.getByText(/Check the edition and existing tasks/).count(),0);
  assert.equal(await inspect(),null);
  await phone.keyboard.press("Escape");
  await click("Find related decisions in Product");
  const search=phone.getByRole("searchbox",{name:"Name, alias or subject link"});
  const found=phone.getByRole("region",{name:"Thread knowledge"});
  await found.getByText("Make navigation consistent").waitFor();
  await found.getByText("Keep breadcrumbs").waitFor();
  await search.fill("unrelated");
  await found.waitFor({state:"detached"});
  await search.fill("breadcrumbs");
  await found.getByText("Keep breadcrumbs").waitFor();
  await found.getByText("Help visitors go back").waitFor();
  assert.match(await found.getByRole("link").first().innerText(),/Message #12/);
  await found.getByText("Replace that trail with a single return link").waitFor();
  await found.getByText("Reduce clutter").waitFor();
  assert.ok(await phone.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await click("Home");
  await phone.getByLabel("Chat edition").selectOption("estio");
  await phone.getByLabel("Task mode").selectOption("ask");
  await phone.getByRole("textbox",{name:"Question",exact:true}).fill("Why keep breadcrumbs?");
  await phone.getByText(/Related thread history ·/).waitFor();
  await phone.getByText(/Related thread history ·/).click();
  await phone.getByRole("region",{name:"Related thread history"}).getByText("Replace that trail with a single return link").waitFor();
  const sent=phone.waitForResponse(r=>r.request().postDataJSON()?.action==="send");
  await click("Send question");
  assert.equal((await sent).status(),200);
  const delivered=async(thread:string)=>{
    const {id,claim}=await relay(poll);
    const ticket={id,claim,thread};
    const {prompt}=await relay({...ticket,action:"release"});
    assert.match(prompt,/Keep breadcrumbs/);
    assert.match(prompt,/Help visitors go back/);
    assert.match(prompt,/"position":12/);
    assert.match(prompt,/Replace that trail with a single return link/);
    assert.match(prompt,/"position":16/);
    assert.doesNotMatch(prompt,/Check layout on phones/);
    return ticket;
  };
  const ask=await delivered("ask-recall");
  await relay({...ask,action:"finish",run:"run-recall",answer:"See the navigation source."});
  await phone.close();
  const options={execution:"adaptive",mode:"review",models:defaults,push:false};
  const plan={action:"send",threadId:randomUUID(),turnId:randomUUID(),previous:null,model:plannerModel,app:"estio",
    product:null,question:"Improve breadcrumbs on phones",task:{stage:"plan",planner:true,options}};
  assert.equal((await post(plan,"v2")).status,200);
  await delivered("plan-recall");
  const metadata=async(runs:number,status:string,updated=new Date().toISOString())=>{
    const revision=(await read())[0].revision;
    assert.equal((await track({kind:"refresh",threadId,revision})).status,200);
    const next=await inspect();
    const snapshot={...receipt.snapshot,context:undefined,runs,status,updated};
    assert.deepEqual(await relay({...receipt,...next,snapshot}),{ok:true});
    return snapshot;
  };
  const recall=async()=>await (await track({kind:"recall",app:"estio"})).json();
  assert.equal((await recall()).length,1);
  assert.ok(!JSON.stringify(await recall()).includes("Check layout on phones"));
  await metadata(5,"running");
  assert.deepEqual(await recall(),[]);
  assert.equal(await inspect(true),null,"no analysis mid-run");
  const latest=await metadata(5,"completed");
  const update=await inspect(true);
  assert.equal(update.analyze,latest.updated);
  assert.equal(await inspect(true),null);
  const updated={...knowledge,runs:5,updated:latest.updated,ownerMessages:4};
  assert.deepEqual(await relay({...receipt,...update,snapshot:latest,knowledge:updated}),{ok:true});
  assert.equal((await read())[0].knowledge?.ownerMessages,4);
  assert.equal((await read())[0].note,"Check layout on phones");
  assert.equal(await inspect(true),null);
  await metadata(4,"completed");
  assert.equal(await inspect(true),null,"a lower run count cannot replace the saved analysis");
  assert.deepEqual(await recall(),[]);
  await metadata(6,"completed","2020-01-01T00:00:00Z");
  assert.equal(await inspect(true),null,"an older observation cannot replace the saved analysis");
  assert.equal((await read())[0].knowledge?.runs,5);
  const last=await metadata(6,"completed");
  assert.deepEqual(await recall(),[]);
  const interrupted=await inspect(true);
  assert.deepEqual(await relay({...receipt,...interrupted,snapshot:last}),{ok:true});
  assert.equal((await read())[0].analysis,"failed");
  assert.equal((await read())[0].knowledge?.runs,5);
  assert.deepEqual(await recall(),[]);
  assert.equal(await inspect(true),null,"do not repeat lost analysis");
  assert.equal((await track({kind:"file",threadId,revision:(await read())[0].revision,app:"estio"})).status,200);
  assert.equal((await track({kind:"analyze",threadId,revision:(await read())[0].revision})).status,200);
  const retry=await inspect(true);
  assert.equal(retry.analyze,last.updated);

  // Save the original draft with the ordinary plan request. The browser
  // recovers both directions from the ledger without a T3 delivery receipt.
  const followUp={...plan,threadId:randomUUID(),turnId:randomUUID(),question:followUpDraft};
  assert.equal((await post(followUp,"v2")).status,200);
  const otherEdition={...followUp,threadId:randomUUID(),turnId:randomUUID(),app:"substo"};
  assert.equal((await post(otherEdition,"v2")).status,200);
  const {page:fresh}=await session(390);
  await fresh.evaluate(id=>{location.hash="#!work/"+id;},threadId);
  const overview=fresh.getByRole("region",{name:"Thread overview"});
  await overview.getByRole("heading",{name:"Review navigation",exact:true}).waitFor();
  await overview.getByText("Linked follow-up work",{exact:true}).press("Enter");
  const linked=overview.getByRole("link",{name:/Check layout on phones/});
  assert.equal(await linked.getAttribute("href"),"#!work/chat/"+followUp.threadId);
  assert.equal(await overview.getByRole("link",{name:/Improve breadcrumbs on phones/}).count(),0);
  await linked.press("Enter");
  await fresh.reload();
  const history=overview.getByRole("region",{name:"Task history"});
  const source=history.getByRole("link",{name:"Review navigation",exact:true});
  assert.equal(await source.getAttribute("href"),"#!work/"+threadId);
  await source.press("Enter");
  await overview.getByRole("heading",{name:"Review navigation",exact:true}).waitFor();
  await fresh.evaluate(id=>{location.hash="#!work/chat/"+id;},otherEdition.threadId);
  await history.getByText(/^Substo · Review plan$/).waitFor();
  assert.equal(await source.count(),0);

  sql("-c",`UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='private-admin'`);
  assert.equal(await libraryDraftOwner("clerk"),false);
  assert.equal(await relay({...receipt,...retry,snapshot:last,knowledge:{...updated,runs:6,updated:last.updated}}),null);
  assert.equal((await track({kind:"list"})).status,403);
  assert.equal((await track({kind:"recall"})).status,403);
});

test("metadata lookup checks later pages and rejects loops",async()=>{
  const lookup=(advance:boolean)=>inspectTrackedThread(projectId,threadId,async(name,args)=>{
    if(name==="t3_thread_read") return {thread};
    const cursor=Number(args.cursor);
    return cursor===2200 ? list : {projectId,threads:[],nextCursor:advance?cursor+100:cursor};
  });
  assert.equal((await lookup(true))?.runs,4);
  assert.equal(await lookup(false),null);
  const sparse={...thread,pinned:null,readOnly:null,activeRunId:null};
  const check=(patch:Record<string,unknown>)=>inspectTrackedThread(projectId,threadId,async name=>
    name==="t3_thread_list"?{...list,threads:[{...sparse,archived:undefined,pendingRequestCount:undefined}]}:
      {thread:{...sparse,...patch}});
  assert.equal((await check({}))?.pending,0);
  assert.equal((await check({waitingForInput:true}))?.waiting,true);
  assert.equal((await check({pendingBackgroundTasks:[{}]}))?.background,1);
  assert.equal((await check({pendingRequestCount:1}))?.pending,1);
  await assert.rejects(check({archived:true}));
  await assert.rejects(check({readOnly:true}));
});
