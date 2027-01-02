import snapshotGraph from "@/lib/build/architecture-source.json";
import {pageFeatureNode} from "@/lib/build/pilot/page-feature-node";
import {writeFile} from "node:fs/promises";
import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID,createHash} from "node:crypto";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {StreamableHTTPClientTransport} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {taskWorkspace} from "./owner-task.test.fixture";
import {contextView,contextUrl} from "@/lib/build/context-api";
import { releaseGuidance, releasePreferences } from "@/lib/build/release-preferences";
import {studioNavigationPreference} from "@/lib/build/studio-preferences";
import {defaults} from "@/lib/build/chat-task";
import {dearBuildRoute} from "@/lib/auth/host-routing-policy";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("owner pairs the read-only T3 context tool on a phone, checks both editions and revokes an open client",
  {skip:!bin,timeout:90000},async t=>{
  Object.assign(snapshotGraph,{version:1,digest:"b".repeat(64),entries:[],nodes:[
    {file:"app/(main)/mail/page.tsx",heading:"Mail",layer:"Screen",partial:false,edges:[]},
    {file:"app/(main)/receipts/page.tsx",heading:"Payment receipts",layer:"Screen",partial:false,
      edges:[["Prisma/Receipt","model",7]]},
    {file:"Prisma/Receipt",layer:"Data",partial:false,edges:[]},
  ]});
  const {post,relay,poll,session,sql,prepare,digest,decisions,secret,web,model,plannerModel,db}=await taskWorkspace(t,bin!);
  for(const name of ["20261224090000_dearbuild_tracked_threads","20261224150000_dearbuild_thread_sync",
    "20261224170000_dearbuild_project_threads","20261224180000_dearbuild_thread_knowledge",
    "20261226090000_dearbuild_history","20261231160000_dearbuild_launch_import","20261231170000_dearbuild_launch_outcomes","20261231190000_dearbuild_thread_review","20261231200000_dearbuild_background","20261226100000_dearbuild_context"])
    sql("-f","prisma/migrations/"+name+"/migration.sql");
  const {POST}=await import("../../api/build/context/route");
  const probe=(key:string,extra:Record<string,string>={})=>POST(new Request(contextUrl,{method:"POST",
    headers:{host:"estio.co","content-type":"application/json","accept":"application/json, text/event-stream",
      authorization:"Bearer "+key,...extra},body:JSON.stringify({jsonrpc:"2.0",id:2,method:"tools/list"})}));
  assert.equal(dearBuildRoute("/api/build/context"),"api");
  assert.equal(dearBuildRoute("/api/build/context/child"),"blocked");
  assert.equal((await probe(secret)).status,404);
  const grant=(command:unknown)=>post({action:"project-context",command});
  const state=async()=>contextView.parse(await (await grant({kind:"status"})).json());
  const first=await state();
  assert.equal(first.expires,null);
  const input={app:"estio",topic:"Notification routing"};
  assert.equal((await grant({kind:"preview",revision:first.revision,input})).status,409);
  await relay(poll);
  const {page}=await session(390);
  page.setDefaultTimeout(11000);
  // Keep the synthetic key off the actual system clipboard.
  await page.evaluate(()=>Object.defineProperty(navigator,"clipboard",{value:{async writeText(s:string){
    (window as Window & {scratch?:string}).scratch=s;
  }}}));
  await page.getByRole("button",{name:"Work",exact:true}).click();
  await page.getByText("Context for new T3 chats",{exact:true}).press("Enter");
  await page.getByRole("button",{name:"Enable and copy key"}).click();
  await page.getByText(/Key copied/).waitFor();
  const key=await page.evaluate(()=>(window as Window & {scratch?:string}).scratch??"");
  assert.match(key,/^dbctx_[0-9a-f]{64}$/);
  assert.equal((await page.content()).includes(key),false);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const live=await state();
  assert.ok(live.expires);
  assert.equal((await grant({kind:"revoke",revision:first.revision})).status,409);
  const rejected:Record<string,string>[]=[{host:"substo.com"},{cookie:"x"},{origin:"https://estio.co"}];
  for(const headers of rejected) assert.equal((await probe(key,headers)).status,404);
  const updated="2026-12-01T10:00:00Z";
  const snapshot={environment:randomUUID(),title:"Invoice exports",model:"gpt-6.2-sol",branch:null,status:"completed",pending:0,runs:1,settled:true,snoozed:false,updated};
  const knowledge={updated,analyzed:updated,runs:1,model:"gpt-6.2-sol",partial:false,messages:2,ownerMessages:1,
    intent:{text:"Offer invoice export",position:0},decisions:[],stages:[],open:[],
    outcomes:[{featureId:null,feature:"Invoices",area:"Sales",topic:"Export",pages:[],edition:"estio",
      status:"implemented",summary:"Invoices use the documented CSV layout.",position:1,value:"CSV",replaces:[]}]};
  sql("-c",`INSERT INTO "BuildTrackedThread" ("projectId","userId","ownerVersion","accountVersion","threadId",app,requested,checked,snapshot,knowledge,note)
    SELECT "projectId","userId","ownerVersion","accountVersion",gen_random_uuid(),'estio',NULL,now(),
      '${JSON.stringify(snapshot)}','${JSON.stringify(knowledge)}','private draft' FROM "BuildContextGrant"`);
  // A report mentioning both editions still belongs to the source edition.
  // A different project topic shares only the generic word "routing".
  const privateReport={...knowledge,messageDates:[{position:1,at:updated}],outcomes:[{...knowledge.outcomes[0],feature:"Mail",area:"Platform",screens:["Mail"],
    edition:"both",topic:"Notification routing",value:"Dispatcher",replaces:["Mailbox"],summary:"The dispatcher sends the access alert."}]};
  const earlierReport={...privateReport,messageDates:[{position:1,at:"2026-11-01T10:00:00Z"}],
    outcomes:[{...privateReport.outcomes[0],value:"Mailbox",status:"uncertain",replaces:[],summary:"Mailbox delivery is unclear."}]};
  const publicReport={...knowledge,outcomes:[{...knowledge.outcomes[0],feature:"Web paths",area:"Website",
    edition:"both",topic:"Redirect rules",value:null,summary:"Public routing sends old links to the home page."}]};
  for(const [app,report] of [["estio",privateReport],["project",publicReport],["estio",earlierReport]] as const){
    sql("-c",`INSERT INTO "BuildTrackedThread" ("projectId","userId","ownerVersion","accountVersion","threadId",app,requested,checked,snapshot,knowledge,note)
      SELECT "projectId","userId","ownerVersion","accountVersion",gen_random_uuid(),'${app}',NULL,now(),
        '${JSON.stringify({...snapshot,title:"Maintenance"})}','${JSON.stringify(report)}','' FROM "BuildContextGrant"`);
  }
  const rule="Use one shared Location for CRM and Studio.";
  assert.equal((await prepare({action:"approve-decision",digest,decisionId:decisions[0].id,text:rule,
    reason:"Keep business access consistent across the customer workspace."})).status,200);

  const client=new Client({name:"synthetic-t3",version:"1.0"});
  const transport=new StreamableHTTPClientTransport(new URL(contextUrl),{
    requestInit:{headers:{authorization:"Bearer "+key}},
    fetch:async(url,options)=>{
      const req=new Request(url,options);
      assert.equal(req.url,contextUrl);
      if(req.method!=="POST") return new Response(null,{status:405});
      req.headers.set("host","estio.co");
      const res=await POST(req);
      assert.match(res.headers.get("cache-control")??"",/no-store/);
      return res;
    }
  });
  await client.connect(transport);
  t.after(()=>client.close());
  assert.deepEqual((await client.listTools()).tools.map(x=>x.name),["dearbuild_context"]);
  const query=async(app:string,topic:string)=>JSON.stringify((await client.callTool({name:"dearbuild_context",arguments:{app,topic}})).content);
  const limited=await query("substo","Notification routing");
  assert.doesNotMatch(limited,/access alert|old links|featurePage/);
  assert.match(limited,/No matching shareable thread outcomes/);
  const known=await query("estio","Notification routing");
  assert.match(known,/access alert/);
  assert.doesNotMatch(known,/old links|Mailbox delivery/);
  assert.match(JSON.parse(known)[0].text,/"status":"implemented"/);
  assert.match(await query("substo","routing"),/old links/);
  const check=page.getByRole("button",{name:"Preview context"});
  const result=page.getByRole("region",{name:"Context preview"});
  const topic=page.getByRole("textbox",{name:"Preview topic"});
  const edition=page.getByRole("combobox",{name:"Preview edition"});
  // Only the confirmed page remains. No matching thread history is available.
  const receiptPage=pageFeatureNode("estio-pilot",{app:"estio",area:"CRM",name:"Payment receipts",page:"/receipts"},
    "private-admin",updated,"c".repeat(64));
  await db.buildNode.create({data:{...receiptPage,projectId:"estio-pilot"}});
  const receiptText=JSON.parse(await query("estio","Payment receipts"))[0].text;
  assert.match(receiptText,/No matching shareable thread outcomes/);
  assert.match(receiptText,/receipts\/page\.tsx.*Prisma\/Receipt/);
  assert.doesNotMatch(await query("substo","Payment receipts"),/receipts\/page\.tsx|Prisma\/Receipt/);
  await topic.fill("Payment receipts");
  await topic.press("Enter");
  await result.getByText("Product match · Payment receipts",{exact:true}).waitFor();
  assert.equal(await result.locator("pre").textContent(),receiptText);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  // The replacement does not repeat either search term. The preview
  // and a fresh reader must return it together with the original decision.
  const summary={...knowledge,outcomes:[],intent:{text:"Choose a format",position:0},decisions:[
    {position:1,text:"Use tabular markup",reason:null},
    {position:2,text:"Keep headings",reason:null},
    {position:3,text:"Keep the footer",reason:null},
    {position:9,text:"Replace that choice with plain text",reason:"Support older clients"},
  ],stages:Array.from({length:5},(_,i)=>({position:i+4,text:"Reviewed sample "+i})),messages:10,ownerMessages:5};
  sql("-c",`INSERT INTO "BuildTrackedThread" ("projectId","userId","ownerVersion","accountVersion","threadId",app,requested,checked,snapshot,knowledge,note)
    SELECT "projectId","userId","ownerVersion","accountVersion",gen_random_uuid(),'estio',NULL,now(),
      '${JSON.stringify({...snapshot,title:"Message format"})}','${JSON.stringify(summary)}','' FROM "BuildContextGrant"`);
  const related=JSON.parse(await query("estio","tabular markup"))[0].text;
  assert.match(related,/Replace that choice with plain text/);
  assert.doesNotMatch(await query("substo","tabular markup"),/plain text|Support older clients/);
  await topic.fill("tabular markup");
  await check.click();
  await result.getByText("Support older clients",{exact:true}).waitFor();
  await result.getByText("Message format · Message #9",{exact:true}).waitFor();
  assert.equal(await result.locator("pre").textContent(),related);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.setViewportSize({width:1280,height:800});
  await check.click();
  await result.getByText("Replace that choice with plain text",{exact:true}).waitFor();
  assert.equal(await result.locator("pre").textContent(),related);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.setViewportSize({width:390,height:844});
  // Capture an isolated Ask AI delivery. No provider receives this request.
  assert.equal((await post({action:"send",threadId:randomUUID(),turnId:randomUUID(),previous:null,
    model,app:"estio",product:null,question:"Why use tabular markup?"})).status,200);
  const {id,claim}=await relay(poll);
  const ticket={id,claim,thread:"format-check"};
  const {prompt}=await relay({...ticket,action:"release"});
  assert.match(prompt,/Use tabular markup/);
  assert.match(prompt,/Replace that choice with plain text/);
  assert.match(prompt,/Support older clients/);
  await relay({...ticket,action:"finish",run:"format-test",answer:"Test only."});
  await topic.fill(input.topic);
  await topic.press("Enter");
  await result.getByText("The dispatcher sends the access alert.",{exact:true}).waitFor();
  await result.getByText("Page in this build · /mail",{exact:true}).waitFor();
  await result.getByText(/Linked by page/).waitFor();
  await result.getByText("Full response for T3").press("Enter");
  assert.equal(await result.locator("pre").textContent(),JSON.parse(known)[0].text);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await edition.selectOption("substo");
  assert.equal(await result.count(),0);
  await check.click();
  await result.getByText(/No matching history/).waitFor();
  assert.equal(await result.locator("pre").textContent(),JSON.parse(limited)[0].text);
  assert.doesNotMatch(await result.textContent()??"",/access alert|old links|private draft|dbctx_/);
  // An owner can search by the retired service without naming the feature.
  // Only an eligible confirmed record can supply advisory guidance.
  const mail=pageFeatureNode("estio-pilot",{app:"estio",area:"Platform",name:"Mail",page:"/mail"},
    "private-admin",updated,"c".repeat(64));
  await db.buildNode.create({data:{...mail,projectId:"estio-pilot"}});
  const oldName=JSON.parse(await query("estio","Mailbox"))[0].text;
  assert.match(oldName,/"name":"Mail"/);
  assert.match(oldName,/The dispatcher sends the access alert/);
  assert.doesNotMatch(await query("substo","Mailbox"),/dispatcher|Mail\b/);
  await edition.selectOption("estio");
  await topic.fill("Mailbox");
  await check.click();
  await result.getByText("Product match · Mail",{exact:true}).waitFor();
  assert.equal(await result.locator("pre").textContent(),oldName);
  assert.ok(!known.includes(studioNavigationPreference));
  assert.ok(!known.includes(releaseGuidance));
  for(const app of ["estio","substo"] as const){
    const navigation="Studio breadcrumb page navigation header spacing";
    await edition.selectOption(app);
    await topic.fill(navigation);
    await check.click();
    await result.getByText("Project guidance · Studio navigation",{exact:true}).waitFor({timeout:4000});
    await result.getByText(studioNavigationPreference,{exact:true}).waitFor();
    const answer=JSON.parse(await query(app,navigation))[0].text;
    assert.equal(answer.split(studioNavigationPreference).length,2);
    assert.equal(await result.locator("pre").textContent(),answer);
    assert.ok(!answer.includes(releaseGuidance));
    await topic.fill("Deployment safety");
    await check.click();
    await result.getByText("Project guidance · Releases",{exact:true}).waitFor();
    for(const text of releasePreferences) await result.getByText(text,{exact:true}).waitFor();
    const release=JSON.parse(await query(app,"Deployment safety"))[0].text;
    assert.equal(release.split(releaseGuidance).length,2);
    assert.equal(await result.locator("pre").textContent(),release);
  }
  await topic.fill("https://example.test");
  assert.equal(await result.count(),0);
  await check.click();
  await page.getByText(/Enter a short topic/).waitFor();
  assert.equal((await grant({kind:"preview",revision:live.revision,input:{...input,topic:"https://example.test"}})).status,400);
  assert.deepEqual(await state(),live);
  await edition.selectOption("estio");
  await topic.fill("Account and Location access");
  await check.click();
  await result.getByText(/Product match · Account and Location access/).waitFor();
  await result.getByText(rule,{exact:true}).waitFor();
  const context=await query("estio","Invoice exports");
  assert.match(context,/documented CSV layout/);
  assert.doesNotMatch(context,/private draft|dbctx_/);
  assert.doesNotMatch(await query("substo","Invoice exports"),/documented CSV layout/);
  assert.match(await query("estio","Account and Location access"),/Use one shared Location/);
  // A new task after connection contributes only stage counts until the edit
  // is published. A rollback must withdraw the text of the report again.
  const product={id:"pilot-20261220-studio-source-import",revision:1};
  const source=randomUUID();
  assert.equal((await post({action:"send",threadId:source,turnId:randomUUID(),previous:null,model,
    app:"estio",product,question:"Private owner request."})).status,200);
  const options={execution:"adaptive",mode:"review",models:defaults,push:false};
  const edit={stage:"implement",head:"b".repeat(40),options,route:defaults.easy,index:0,automatic:false,
    steps:[{title:"Preserve notes",difficulty:"easy"}],result:{ok:true,checks:"Retry",steps:[],
      what:"Import video retained the original notes.",how:"Reuse the record.",why:"Keep human edits."}};
  sql("-c",`UPDATE "BuildChatTurn" SET status='answered', answer='Private response.', "t3Thread"='test-thread', "t3Run"='test-run',
    workflow='${JSON.stringify(edit)}'::jsonb WHERE "threadId"='${source}'`);
  const pending=await query("estio","Import video");
  assert.ok(pending.includes(studioNavigationPreference));
  assert.match(pending,/Other Ask AI tasks .*implement.*:1/);
  assert.doesNotMatch(pending,/Private owner request|Private response|retained the original notes|test-thread|test-run/);
  assert.ok(!pending.includes(source));
  assert.doesNotMatch(await query("estio","Account and Location access"),/Other Ask AI tasks/);
  const release={revision:edit.head,buildId:"task-report",fingerprint:"a".repeat(64),
    slot:"blue" as const,at:"2026-12-25T10:00:00+00:00"};
  const previous={...release,revision:"c".repeat(40),buildId:"previous",slot:"green" as const,at:"2026-12-25T09:00:00+00:00"};
  await web.publish(release,previous);
  await writeFile(web.artifact("dearbuild-parents.json"),JSON.stringify({
    head:release.revision,buildId:release.buildId,fingerprint:release.fingerprint,
    parents:[release.revision+" "+previous.revision,previous.revision].join("\n")
  }));
  const receipt={head:release.revision,buildId:release.buildId,fingerprint:release.fingerprint,test:"repeat-video-v1"};
  const path=web.artifact("dearbuild-import-check.json");
  for(const change of [{head:previous.revision},{fingerprint:"d".repeat(64)},{buildId:"other"},{test:"unrelated"}]){
    await writeFile(path,JSON.stringify({...receipt,...change}));
    assert.doesNotMatch(await query("estio","Import video"),/Isolated import check/);
  }
  await writeFile(path,JSON.stringify(receipt));
  assert.doesNotMatch(await query("estio","Library search"),/Isolated import check/);
  assert.match(await query("substo","Import video"),/Isolated import check.*substo.*kept the original notes/);
  const task=await query("estio","Import video");
  assert.match(task,/Isolated import check.*estio.*not a live measurement/);
  assert.match(task,/retained the original notes/);
  const ask="Improve how we add videos";
  for(const question of [ask,"Add source","Adding videos"])
    assert.match(await query("estio",question),/retained the original notes/,question);
  // "Imported" and "Saved sources" on Studio Library tie "Import source".
  // The published edit must never break that tie or supply a work count.
  const ambiguous=await query("estio","Import source");
  assert.match(ambiguous,/No confirmed subject match.*review/);
  assert.doesNotMatch(ambiguous,/Other Ask AI tasks|retained the original notes/);
  await topic.fill("Import video");
  await check.click();
  await result.getByText(edit.result.what,{exact:true}).waitFor();
  await result.getByText("Isolated import check · bbbbbbbbbbbb",{exact:true}).waitFor();
  assert.equal(await result.locator("pre").textContent(),JSON.parse(task)[0].text);
  assert.doesNotMatch(task,/Private owner request|Private response/);
  assert.doesNotMatch(await query("substo","Import video"),/retained the original notes|Other Ask AI tasks/);
  await web.publishAfter({...previous,at:"2026-12-25T11:00:00+00:00"},previous.revision);
  assert.doesNotMatch(await query("estio","Import video"),/retained the original notes|Isolated import check/);
  await check.click();
  await result.getByText(/No matching history/).waitFor();
  assert.doesNotMatch(await result.textContent()??"",/retained the original notes/);
  const missing="No verified repeat-import result is available for this build.";
  await result.getByText(missing,{exact:true}).waitFor();
  assert.ok((await query("estio","Import video")).includes(missing));
  assert.ok(!(await query("estio","Library search")).includes(missing));
  // No accepted rules or published edits. The matching outcome has no
  // query words. A different feature in the same settled thread has both.
  const outcome={...knowledge.outcomes[0],featureId:product.id,area:"Studio",feature:"Import video",
    topic:"Duplicates",summary:"Repeated links keep the existing research.",value:"Paperbox"};
  const other={...outcome,featureId:null,feature:"Library search",topic:"Results",
    summary:"Improve how we add videos to search results."};
  sql("-c",`INSERT INTO "BuildTrackedThread" ("projectId","userId","ownerVersion","accountVersion","threadId",app,requested,checked,snapshot,knowledge,note)
    SELECT "projectId","userId","ownerVersion","accountVersion",gen_random_uuid(),'estio',NULL,now(),
      '${JSON.stringify({...snapshot,title:"Research workflow"})}','${JSON.stringify({...knowledge,outcomes:[other,outcome]})}','' FROM "BuildContextGrant"`);
  const checkHistory=(text:string)=>{
    assert.ok(text.includes(missing));
    assert.match(text,/"match":"advisory"/);
    assert.match(text,/"reason":"no-accepted-memory"/);
    assert.match(text,/Other Ask AI tasks .*"implement":1/);
    assert.match(text,/Repeated links keep the existing research/);
    assert.match(text,/"title":"Research workflow","position":1/);
    assert.doesNotMatch(text,/to search results|retained the original notes|Private owner request|Private response/);
  };
  for(const question of [ask,"Import video","Add source","Adding videos"]){
    const text=JSON.parse(await query("estio",question))[0].text;
    checkHistory(text);
    const response=await grant({kind:"preview",revision:live.revision,input:{app:"estio",topic:question}});
    assert.deepEqual((await response.json()).preview,{app:"estio",topic:question,text,subject:"Import video",hasHistory:true});
    assert.doesNotMatch(await query("substo",question),/Repeated links|Other Ask AI tasks/);
  }
  assert.match(await query("estio","Search sources"),/to search results/);
  const service=await query("estio","Paperbox");
  assert.match(service,/Repeated links keep the existing research/);
  assert.match(service,/to search results/);
  assert.match(service,/No confirmed subject match/);
  assert.doesNotMatch(service,/Other Ask AI tasks/);
  for(const [question,plan] of [[ask,false],["Add source",false],["Adding videos",false],[ask,true]] as const){
    const turnId=randomUUID();
    await relay(poll);
    assert.equal((await post({action:"send",threadId:randomUUID(),turnId,previous:null,app:"estio",product:null,
      question,model:plan?plannerModel:model,...(plan?{task:{stage:"plan",planner:true,options}}:{})})).status,200,question);
    const {id,claim}=await relay(poll);
    const delivery={id,claim,thread:randomUUID()};
    const {prompt}=await relay({...delivery,action:"release"});
    checkHistory(prompt);
    assert.ok(prompt.endsWith("--- Owner message ---\n"+question));
    assert.equal((await db.buildChatTurn.findUniqueOrThrow({where:{id:turnId}})).productId,null);
    if(!plan) await relay({...delivery,action:"finish",run:randomUUID(),answer:"Test only."});
  }
  // Use the real owner editor in separate sessions. A connected reader must
  // pick up corrections without a new grant, including for a natural query.
  const original="Retain a duplicate video as a separate source.";
  const corrected="Reuse the existing video and preserve the original notes.";
  process.env.DEARBUILD_OWNER_PRODUCT_RULES_ENABLED="1";
  for(const entry of [original,corrected]){
    const {page:owner}=await session(390);
    owner.setDefaultTimeout(7000);
    const button=(name:string)=>owner.getByRole("button",{name,exact:true});
    await owner.getByRole("combobox",{name:"Edition",exact:true}).selectOption("estio");
    await button("Product").click();
    await owner.getByRole("button",{name:/^Import video/}).first().click();
    if(entry===corrected) await button("Decisions and feedback").click();
    await button(entry===original?"Add decision or goal":"Correct decision").click();
    const dialog=owner.getByRole("dialog");
    await dialog.getByLabel("Your decision").fill(entry);
    await dialog.getByLabel("Your reason").fill("Keep research accessible.");
    await button("Review decision").click();
    const approve=button(entry===original?"Approve decision":"Approve correction");
    await approve.waitFor();
    const before=await query("estio",ask);
    assert.ok(!before.includes(entry));
    if(entry===corrected) assert.ok(before.includes(original));
    await approve.click();
    await button("Done").click();
    await owner.close();
    const current=JSON.parse(await query("estio",ask))[0].text;
    assert.ok(current.includes(entry));
    if(entry===corrected) assert.ok(!current.includes(original));
    assert.ok(!(await query("substo",ask)).includes(entry));
    assert.ok(!(await query("estio","Library search")).includes(entry));
    await topic.fill(ask);
    await check.click();
    await result.getByText(entry,{exact:true}).waitFor();
    assert.equal(await result.locator("pre").textContent(),current);
  }
  delete process.env.DEARBUILD_OWNER_PRODUCT_RULES_ENABLED;
  assert.ok((await query("estio",ask)).includes(corrected));
  await page.getByRole("button",{name:"Revoke key"}).click();
  await page.getByText(/Key revoked/).waitFor();
  assert.equal((await state()).expires,null);
  assert.equal(await result.count(),0);
  assert.equal(await check.count(),0);
  assert.equal((await grant({kind:"preview",revision:live.revision,input})).status,409);
  await assert.rejects(query("estio","Invoice exports"));
  await assert.rejects(query("estio",ask));
  const newKey="dbctx_"+randomUUID().replaceAll("-","").repeat(2);
  const fresh=await state();
  assert.equal((await grant({kind:"enable",revision:fresh.revision,digest:createHash("sha256").update(newKey).digest("hex")})).status,200);
  assert.equal((await probe(key)).status,404);
  assert.equal((await probe(newKey)).status,200);
  sql("-c",`UPDATE "BuildProjectMember" SET "revokedAt"=clock_timestamp()`);
  assert.equal((await probe(newKey)).status,404);
  sql("-c",`UPDATE "BuildProjectMember" SET "revokedAt"=NULL`);
  assert.equal((await probe(newKey)).status,404);
});
