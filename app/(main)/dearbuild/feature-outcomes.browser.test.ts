import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {open} from "./offline-browser";

const environment=randomUUID();
const title="Billing provider review";
const update="2026-12-24T11:00:00.000Z";
const first="2026-12-20T11:00:00.000Z";
const current="The billing screen now sends receipts through Aurora. Teams can inspect delivery status and retry failed receipts.";
const old="The billing screen sends receipts through Copper.";
const outcome={featureId:null,area:"Platform",feature:"Receipt delivery",topic:"Receipt provider",
  edition:"both",status:"implemented",summary:current,position:23,value:"Aurora",replaces:["Copper"],
  pages:["/admin/billing","/admin/unknown"]};
const base={environment,app:"estio",intent:{text:"Deliver receipts.",position:0},decisions:[],stages:[],partial:false,
  analyzed:update,updated:update,title,threadId:randomUUID(),outcomes:[outcome],messageDates:[{position:23,at:update}]};
const otherEdition={...outcome,edition:"substo",topic:"Secondary receipts",summary:"Send a separate Substo copy."};
const earlier={...base,threadId:randomUUID(),outcomes:[{...outcome,value:"Copper",replaces:[],summary:old},otherEdition],messageDates:[{position:23,at:first}]};
const graph={version:1,digest:"a".repeat(64),app:null,entries:[],nodes:[
  {file:"app/(main)/admin/billing/page.tsx",partial:false,layer:"Screen",edges:[["lib/billing.ts","import",4]]},
  {file:"lib/billing.ts",partial:false,layer:"Server",edges:[["Prisma/Receipt","model",15]]},
  {file:"Prisma/Receipt",partial:false,layer:"Data",edges:[]},
]};
const group={items:[],more:false};
const thread={threadId:earlier.threadId,revision:randomUUID(),app:"estio",analysis:null,
  note:"",outcome:"done",requested:null,checked:update,
  knowledge:{model:"gpt-6.2-sol",analyzed:update,updated:update,partial:false,runs:1,ownerMessages:1,messages:2,
    outcomes:earlier.outcomes,decisions:[],stages:[],open:[],intent:base.intent},
  snapshot:{environment,title,status:"completed",model:"gpt-6.2-sol",branch:null,pending:0,runs:1,settled:true,snoozed:false,updated:update}};

const settled=(name:string)=>({...thread,threadId:randomUUID(),snapshot:{...thread.snapshot,title:name}});
const empty={...thread.knowledge,outcomes:[]};
const delayed=settled("Late correction");
const short=settled("Short conversation");
const reopened=settled("Reopened conversation");
const explanation="No product change identified.";
const inventory=[short,reopened].map(row=>({id:row.threadId,source:"external",title:row.snapshot.title,updated:update,
  settled:row===short,state:"finished",version:"a".repeat(64)}));
const coverage=[
  thread,
  {...short,snapshot:{...short.snapshot,settled:false},knowledge:{...empty,messages:7,ownerMessages:3,
    decisions:[{position:1,text:"Use the old format",reason:null},
      {position:4,text:"Ask private@example.com about a replacement",reason:null}],
    open:[{position:6,text:"Check the last change before proceeding."}]}},
  {...settled("Sampled conversation"),app:"substo",knowledge:{...thread.knowledge,partial:true,
    outcomes:[{...outcome,edition:"estio"}]}},
  {...delayed,knowledge:empty,snapshot:{...delayed.snapshot,runs:2}},
  {...settled("Failed analysis"),analysis:"failed",knowledge:empty},
  {...settled("Refreshing conversation"),requested:update,knowledge:empty},
  {...settled("Queued analysis"),analysis:"queued",requested:new Date().toISOString(),knowledge:empty},
  {...settled("Active conversation"),knowledge:empty,snapshot:{...thread.snapshot,title:"Active conversation",pending:1}},
  {...settled("Older summary"),knowledge:{...empty,outcomes:undefined}},
  {...reopened,knowledge:empty},
  {...settled("Still open"),snapshot:{...thread.snapshot,title:"Still open",settled:false}},
  {...settled("Future timestamp"),knowledge:{...empty,updated:"2026-12-25T11:00:00.000Z"}},
];

for(const width of [390,1440]) test("Product links Work to the latest cross-thread outcome and verified source paths at "+width,async t=>{
  let graphs=0,deny=false,revision=randomUUID();
  const projectEdition=width===390?"substo":"estio";
  const project={...settled("Project receipts"),app:"project",knowledge:{...thread.knowledge,
    outcomes:[{...outcome,topic:"Regional receipts",summary:"Show the edition receipt in this account.",edition:projectEdition}]}};
  const toggles:boolean[]=[];
  const {page}=await open(t,{width,ownerDashboard:true,network:async route=>{
    const url=new URL(route.request().url());
    const input=route.request().postDataJSON();
    if(url.pathname==="/api/build") return route.fulfill({json:{mode:"lookup-only",products:[]}});
    // The debounced name lookup can finish before the search is cleared.
    if(url.pathname==="/api/build/product-link") return route.fulfill({json:{kind:"unknown"}});
    if(url.pathname==="/api/build/owner-panels"){
      const view=url.searchParams.get("view");
      if(view==="architecture") {
        assert.equal(url.searchParams.has("app"),false);
        graphs++;
        return route.fulfill(deny ? {status:403} : {json:graph});
      }
      const panel={mode:"lookup-only",app:url.searchParams.get("app"),view,attention:group,blockers:group};
      return route.fulfill({json:view==="work" ? {...panel,progress:group,results:group} : panel});
    }
    assert.equal(url.pathname,"/api/build/owner-chat");
    switch(input.action){
      case "list": return route.fulfill({json:{online:true,models:["gpt-6.2-sol"],routes:["sol-medium"],threads:[],thread:null}});
      case "threads": {
        if(input.command.kind==="backfill"){
          assert.equal(input.command.revision,revision);
          toggles.push(input.command.enabled);
          revision=randomUUID();
        } else assert.ok(["scan","read"].includes(input.command.kind));
        const enabled=toggles.at(-1)??false;
        const complete=width===1440 && toggles.length>0;
        const backfill={enabled,complete,scanned:toggles.length?20:0,imported:toggles.length?2:0,
          pending:enabled && !complete?2:0,failed:complete?1:0};
        return route.fulfill({json:{revision,pending:false,checked:update,result:"verified",items:inventory,apps:[],backfill}});
      }
      case "tracked":
        if(input.command.kind==="recent") return route.fulfill({json:[]});
        if(input.command.kind==="detail") return route.fulfill({json:{state:"none",updated:null,page:null,count:0,omitted:0,links:null}});
        if(input.command.kind==="list") return route.fulfill({json:[...coverage,project]});
        assert.equal(input.command.kind,"recall");
        if(input.command.app===projectEdition) return route.fulfill({json:[
          {...base,threadId:project.threadId,title:project.snapshot.title,app:"project",outcomes:project.knowledge.outcomes},
        ]});
        return route.fulfill({json:[
          {...base,questions:[{position:24,text:"Should receipts include the tax number?"}]},
          {...earlier,questions:[{position:14,text:"Unrelated edition question"}]},
          {...base,threadId:short.threadId,title:short.snapshot.title,outcomes:[],
            decisions:[{position:1,text:"Use the old format",reason:null}]},
          {...base,threadId:randomUUID(),outcomes:[{...outcome,topic:"Unrelated same title"}]},
        ]});
      default: assert.fail("Unexpected owner request "+input.action);
    }
  }});
  const press=async(name:string|RegExp)=>page.getByRole("button",{name,exact:typeof name==="string"}).press("Enter");
  const section=page.getByRole("region",{name:"Feature outcomes"});
  const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const results=page.getByRole("region",{name:"Product check"});
  const showResults=async()=>results.getByRole("heading",{name:/^Outcomes/}).waitFor();
  await press("Work");
  await page.getByText("Settled thread history",{exact:true}).press("Enter");
  await page.getByText(/This uses model allowance/).waitFor();
  await page.getByText("Feature outcomes in 2 of 11 settled T3 threads").waitFor({timeout:3000});
  const source=page.getByRole("combobox",{name:"Work source"});
  const tasks=page.getByRole("region",{name:"Active tasks"});
  const titles=()=>tasks.locator("li > button").allInnerTexts();
  assert.doesNotMatch((await titles()).join(" "),/Short conversation|Sampled conversation/);
  assert.match((await titles()).join(" "),/Still open/);
  await source.selectOption({label:"With outcomes (2)"});
  assert.equal((await titles()).length,2);
  assert.doesNotMatch((await titles()).join(" "),/Sampled conversation/);
  await source.selectOption({label:"Outside edition (1)"});
  assert.match((await titles()).join(" "),/Partial evidence/);
  await press(/Sampled conversation/);
  await showResults();
  await results.getByRole("heading",{name:"Receipt provider",exact:true}).waitFor();
  await page.getByText(/Work only · This thread is limited to Substo/).waitFor({timeout:3000});
  assert.equal(await page.getByRole("button",{name:/^View .*Product$/}).count(),0);
  await press(/Back to Work/);
  const edition=page.getByRole("combobox",{name:"Edition",exact:true});
  await edition.selectOption(projectEdition==="estio"?"substo":"estio");
  await source.selectOption("outside");
  await press(/Project receipts/);
  await showResults();
  await results.getByRole("heading",{name:"Regional receipts",exact:true}).waitFor();
  await page.getByText("Outside the selected edition.").waitFor({timeout:3000});
  assert.equal(await page.getByRole("button",{name:"View outcomes in Product"}).count(),0);
  await fits();
  await press(projectEdition==="estio"?"View in Estio Product":"View in Substo Product");
  await section.getByText("Show the edition receipt in this account.").waitFor({timeout:4000});
  assert.equal(await edition.inputValue(),projectEdition);
  await press("Work");
  await source.selectOption("outcomes");
  await press(/Project receipts/);
  await page.getByRole("button",{name:"View outcomes in Product"}).waitFor({timeout:3000});
  await press(/Back to Work/);
  await edition.selectOption({label:"All editions"});
  await press("Board");
  await source.selectOption({label:"Summary only (2)"});
  assert.match((await titles()).join(" "),/Short conversation/);
  await press(/Short conversation/);
  await page.getByText(explanation,{exact:false}).waitFor();
  await fits();
  await page.getByText("Continue work or add a note").press("Enter");
  await page.getByText(/Only your next step and thread ID carry over/).waitFor();
  await page.keyboard.press("Escape");
  await press(/Back to Work/);
  await tasks.locator("button:focus").filter({hasText:"Short conversation"}).waitFor({timeout:4000});
  const workQuery=page.getByRole("searchbox",{name:"Find a thread"});
  await workQuery.fill("Sampled conversation");
  await page.getByText("No matching work.").waitFor();
  await source.selectOption({label:"All settled (11)"});
  assert.equal((await titles()).length,1);
  await workQuery.fill("");
  await source.selectOption({label:"Waiting for updates (5)"});
  assert.deepEqual((await titles()).map(t=>t.split("\n")[0]).sort(),["Active conversation","Future timestamp","Late correction","Queued analysis","Refreshing conversation"]);
  await press(/Future timestamp/);
  await page.getByText(/Goal and decisions.*Earlier result/).waitFor();
  assert.equal(await page.getByRole("button",{name:"View outcomes in Product"}).count(),0);
  await press(/Back to Work/);
  await source.selectOption({label:"Analysis failed (1)"});
  assert.match((await titles()).join(" "),/Failed analysis/);
  await fits();
  await press("List");
  await source.selectOption({label:"All sources"});
  await fits();
  assert.deepEqual(toggles,[]);
  await page.getByText("Settled thread history",{exact:true}).press("Enter");
  await press("Analyze settled threads");
  await page.getByText("First scan · 20 project entries checked",{exact:true}).waitFor();
  await page.getByText("History · 2 linked threads",{exact:true}).waitFor();
  await page.getByText(width===390 ? "Settled thread history · 2 pending" : "Settled thread history · 1 failed",{exact:true}).waitFor();
  if (width===1440) await page.getByText(/The first scan count stays fixed/).waitFor();
  await fits();
  await press("Pause history analysis");
  await page.getByRole("button",{name:"Resume history analysis"}).waitFor();
  await page.getByText(/Settled thread history · Paused/).waitFor();
  assert.equal(await page.getByText(/The first scan count stays fixed/).count(),0);
  assert.deepEqual(toggles,[true,false]);
  await page.getByRole("checkbox",{name:"Show settled"}).check();
  for(const name of ["Older summary","Late correction","Refreshing conversation","Queued analysis",
    "Active conversation","Failed analysis","Reopened conversation","Sampled conversation"]){
    await press(new RegExp(name));
    await page.getByRole("region",{name:"Thread knowledge",exact:true}).waitFor();
    if(name==="Reopened conversation") {
      const overview=page.getByRole("region",{name:"Thread overview"});
      assert.equal(await overview.getByRole("heading",{name:"Settled"}).count(),0);
      assert.doesNotMatch(await overview.innerText(),/hidden from active lists/);
    } else assert.equal(await page.getByText(explanation,{exact:false}).count(),0,name);
    await press(/Back to Work/);
  }
  await press(/Short conversation/);
  await press("Find related decisions in Product");
  const history=page.getByRole("region",{name:"Thread knowledge",exact:true});
  await history.getByText("Use the old format",{exact:true}).waitFor();
  assert.equal(await section.count(),0);
  await press("Work");
  await press(/Back to Work/);
  await press(/Billing provider review/);
  await page.getByText("1 of 2 accounted for").waitFor();
  await showResults();
  await results.getByRole("heading",{name:"Receipt provider",exact:true}).waitFor();
  await results.getByRole("heading",{name:"Secondary receipts",exact:true}).waitFor();
  await results.getByText(/In history/).waitFor();
  assert.equal(await page.getByText(explanation,{exact:false}).count(),0);
  const excluded=results.getByRole("listitem").filter({hasText:otherEdition.summary});
  assert.match(await results.getByRole("listitem").first().innerText(),/Secondary receipts/);
  assert.equal(await results.locator("details").count(),0);
  const showSource=results.getByRole("button",{name:"Source for Secondary receipts"});
  await showSource.press("Enter");
  const sourceDialog=page.getByRole("dialog",{name:"Outcome source"});
  await sourceDialog.getByText(otherEdition.summary,{exact:true}).waitFor();
  await fits();
  await page.keyboard.press("Escape");
  await sourceDialog.waitFor({state:"hidden"});
  await page.waitForFunction(()=>document.activeElement?.getAttribute("aria-label")==="Source for Secondary receipts");
  assert.match(await excluded.innerText(),/Work only · This thread is limited to Estio/);
  assert.doesNotMatch(await page.getByRole("listitem").filter({hasText:old}).innerText(),/Work only/);
  await fits();
  await press("View outcomes in Product");
  await section.getByText(current).waitFor();
  await section.getByText("Open questions · 1").press("Enter");
  await section.getByText("Should receipts include the tax number?").waitFor();
  assert.equal(await section.getByText("Unrelated edition question").count(),0);
  await section.getByText("Open questions · 1").press("Enter");
  assert.equal(await section.getByText(otherEdition.summary).count(),0);
  assert.equal(await section.getByText(otherEdition.topic).count(),0);
  assert.equal(await section.getByText("Unrelated same title").count(),0);
  assert.ok(!(await section.innerText()).includes(old));
  await fits();
  assert.equal(graphs,0);
  await section.getByText("Sources and history").press("Enter");
  await section.getByText(old).waitFor();
  assert.ok(await section.locator('a[href$="'+earlier.threadId+'"]').count());
  await section.getByText("Sources and history").press("Enter");
  await press("Pages & backend");
  const dialog=page.getByRole("dialog");
  await dialog.getByText("Prisma/Receipt").waitFor();
  assert.equal(await dialog.getByRole("link").getAttribute("href"),"/admin/billing");
  assert.ok(!(await dialog.innerText()).includes("/admin/unknown"));
  await fits();
  await page.keyboard.press("Escape");
  const search=page.getByRole("searchbox",{name:"Name, alias or subject link"});
  await search.fill("Copper");
  await section.getByText(current).first().waitFor();
  assert.ok(!(await section.innerText()).includes(old));
  await search.fill("");
  await section.getByText(/Feature outcomes · 2/).press("Enter");
  await section.locator("summary").filter({hasText:"Receipt provider"}).press("Enter");
  await section.getByText(current).waitFor();
  deny=true;
  await press("Pages & backend");
  await page.getByText("DearBuild access denied").waitFor();
  assert.ok(!(await page.locator("body").innerText()).includes(current));
  assert.deepEqual(toggles,[true,false]);
});

test("A confirmed feature keeps its permanent ID across a rename and isolates each edition",async t=>{
  const product={id:"pilot-20261220-crm-contacts",name:"People",app:"both",kind:"feature",revision:2,primaryArea:"CRM"};
  const contacts={...outcome,featureId:product.id,area:"CRM",feature:"Contacts",topic:"Duplicates",pages:[]};
  const source={...base,app:"project",outcomes:[
    {...contacts,edition:"estio",summary:"Check the matching record first."},
    {...contacts,edition:"substo",summary:"Prompt the owner to keep both records.",position:28},
  ]};
  const {page}=await open(t,{width:390,ownerDashboard:true,network:async route=>{
    const url=new URL(route.request().url());
    const input=route.request().postDataJSON();
    if(url.pathname==="/api/build") return route.fulfill({json:{mode:"lookup-only",products:[product]}});
    if(url.pathname==="/api/build/product-link") return route.fulfill({json:{kind:"unknown"}});
    if(url.pathname==="/api/build/owner-panels") return route.fulfill({
      json:{mode:"lookup-only",app:null,view:"home",attention:group,blockers:group}});
    assert.equal(url.pathname,"/api/build/owner-chat");
    if(input.action==="list") return route.fulfill({json:{online:true,models:["gpt-6.2-sol"],routes:["sol-medium"],threads:[],thread:null}});
    if(input.command.kind==="recent") return route.fulfill({json:[]});
    assert.equal(input.command.kind,"recall");
    return route.fulfill({json:[source]});
  }});
  await page.getByRole("button",{name:"Product",exact:true}).click();
  const search=page.getByRole("searchbox",{name:"Name, alias or subject link"});
  await search.fill("NoSuchService123");
  await search.press("Enter");
  await page.getByText("No matching products or decisions in this view.").waitFor({timeout:4000});
  await search.fill("Copper");
  const response=page.waitForResponse(r=>r.url().endsWith("/api/build/product-link"),{timeout:4000});
  await search.press("Enter");
  await response;
  await page.getByText("Finding product…").waitFor({state:"hidden",timeout:4000});
  await page.getByRole("button",{name:"Open People"}).first().waitFor({timeout:4000});
  assert.doesNotMatch(await page.locator("body").innerText(),/No confirmed product matches|No matching products or decisions/);
  await search.fill("Contacts");
  const section=page.getByRole("region",{name:"Feature outcomes"});
  const edition=page.getByRole("combobox",{name:"Edition",exact:true});
  await edition.selectOption("substo");
  await section.getByText("Prompt the owner to keep both records.").waitFor();
  assert.ok(!(await section.innerText()).includes("matching record"));
  await edition.selectOption("");
  await section.getByText("Check the matching record first.").waitFor();
  await section.getByRole("button",{name:"Open People"}).first().press("Enter");
  await page.waitForFunction(()=>document.activeElement?.textContent==="People");
  const selected=page.locator("#lookup-product-details");
  await selected.getByText("Check the matching record first.").waitFor();
  await selected.getByText("Prompt the owner to keep both records.").waitFor();
  assert.equal(await search.inputValue(),"");
});

for(const width of [390,1440]) test("Product separates dated reports from plans and ideas at "+width,async t=>{
  const past={area:outcome.area,feature:outcome.feature,featureId:null,topic:"Receipt fallback",edition:"estio",
    position:7,summary:"Earlier receipts used a fallback queue.",at:first};
  const rows=[
    {...base,prior:[past,past]},
    {...base,threadId:randomUUID(),outcomes:[{...outcome,status:"planned",value:"Comet",summary:"Plan to try Comet."}]},
    {...base,threadId:randomUUID(),outcomes:[{...outcome,status:"idea",value:"Nova",summary:"Consider Nova later."}]}
  ];
  const {page}=await open(t,{width,ownerDashboard:true,network:async route=>{
    const url=new URL(route.request().url());
    const input=route.request().postDataJSON();
    if(url.pathname==="/api/build") return route.fulfill({json:{mode:"lookup-only",products:[]}});
    if(url.pathname==="/api/build/owner-panels") return route.fulfill({json:{mode:"lookup-only",app:null,view:"home",attention:group,blockers:group}});
    if(input.action==="list") return route.fulfill({json:{online:true,models:["gpt-6.2-sol"],routes:["sol-medium"],threads:[],thread:null}});
    if(input.command.kind==="recent") return route.fulfill({json:[]});
    assert.equal(input.command.kind,"recall");
    return route.fulfill({json:rows});
  }});
  await page.getByRole("button",{name:"Product",exact:true}).click();
  await page.getByRole("searchbox").fill("Receipt");
  const section=page.getByRole("region",{name:"Feature outcomes"});
  await section.getByText(current).waitFor();
  assert.equal(await section.getByRole("heading",{name:"Platform → Receipt delivery"}).count(),1);
  await section.getByRole("button",{name:"Earlier reports · 1"}).press("Enter");
  await section.getByText(/The latest analysis did not mention/).waitFor();
  assert.equal(await section.getByText(past.summary).count(),1);
  assert.equal(await section.getByRole("link",{name:/Message #7/}).getAttribute("href"),"t3-thread://v2/"+environment+"/"+base.threadId);
  assert.equal(await section.getByText(current).count(),0);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  for(const [name,expected] of [["Ideas","Consider Nova later."],["Next","Plan to try Comet."],["Reported",current]]){
    const button=section.getByRole("button",{name:name+" · 1"});
    await button.press("Enter");
    await section.getByText(expected).waitFor();
    assert.equal(await button.getAttribute("aria-pressed"),"true");
    assert.equal(await section.getByText(current).count(),name==="Reported"?1:0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
});

test("Product retains the dated deployment report after rollback removes the matching edit",async t=>{
  const task={app:"estio",area:"Platform",feature:"Receipt delivery",id:"receipt-delivery",revision:1,commit:"abcdef012345",
    at:first,what:"Added receipt retries",how:"Use the billing screen",why:"Recover missed receipts"};
  const report={...base,outcomes:[{...outcome,status:"deployed"}]};
  let included=true;
  const {page}=await open(t,{width:390,ownerDashboard:true,network:async route=>{
    const url=new URL(route.request().url());
    const input=route.request().postDataJSON();
    if(url.pathname==="/api/build") return route.fulfill({json:{mode:"lookup-only",products:[]}});
    if(url.pathname==="/api/build/product-link") return route.fulfill({json:{kind:"unknown"}});
    if(url.pathname==="/api/build/owner-panels") return route.fulfill({json:{mode:"lookup-only",app:null,view:"home",attention:group,blockers:group}});
    if(input.action==="list") return route.fulfill({json:{online:true,models:["gpt-6.2-sol"],routes:["sol-medium"],threads:[],thread:null}});
    if(input.command.kind==="recent") return route.fulfill({json:[]});
    assert.equal(input.command.kind,"recall");
    return route.fulfill({json:{sources:[report,earlier],tasks:included?[task]:[]}});
  }});
  for(const beforeRollback of [true,false]){
    included=beforeRollback;
    if(!included) await page.reload();
    await page.getByRole("button",{name:"Product",exact:true}).press("Enter");
    await page.getByRole("searchbox").fill("Receipt delivery");
    const section=page.getByRole("region",{name:"Feature outcomes"});
    await section.getByText(current).waitFor();
    assert.doesNotMatch(await section.innerText(),/Current ·|Reported live|Copper/);
    assert.match(await section.innerText(),/Deployment reported/);
    assert.equal(await section.locator("time").getAttribute("datetime"),update);
    assert.equal(await page.getByText(task.what,{exact:true}).count(),included?1:0);
    if(included){
      const edits=page.getByRole("region",{name:"Published task reports"});
      assert.match(await edits.innerText(),/included these commits at the last check/);
      assert.match(await edits.innerText(),/abcdef012345/);
    } else assert.doesNotMatch(await page.locator("body").innerText(),/abcdef012345/);
    await section.getByText("Sources and history").press("Enter");
    await section.getByText(old).waitFor();
    assert.equal(await section.locator('a[href$="'+base.threadId+'"]').first().innerText(),title+" · Message #23");
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
});

test("an unsent question shows a published task without unrelated release mentions",async t=>{
  const task={app:"estio",area:"Platform",feature:"Dashboard",id:"dashboard",revision:1,commit:"abcdef012345",
    at:update,what:"Added a Latest release link",how:"Open from Home",why:"Find recent changes"};
  const source={...base,outcomes:[{...outcome,summary:"This release updates receipt delivery."}]};
  const {page}=await open(t,{width:390,ownerDashboard:true,network:async route=>{
    const url=new URL(route.request().url());
    const input=route.request().postDataJSON();
    if(url.pathname==="/api/build") return route.fulfill({json:{mode:"lookup-only",products:[]}});
    if(url.pathname==="/api/build/owner-panels") return route.fulfill({
      json:{mode:"lookup-only",app:null,view:"home",attention:group,blockers:group}});
    if(input.action==="list") return route.fulfill({json:{online:true,models:["gpt-6.2-sol"],routes:["sol-medium"],threads:[],thread:null}});
    if(input.command.kind==="recent") return route.fulfill({json:[]});
    assert.equal(input.command.kind,"recall");
    return route.fulfill({json:{sources:[source],tasks:[task]}});
  }});
  await page.getByLabel("Chat edition").selectOption("estio");
  const input=page.getByRole("textbox",{name:"Question",exact:true});
  await input.fill("How does the Latest release link work on Home?");
  await page.getByText("Related published tasks · 1").click();
  await page.getByText(task.what,{exact:true}).waitFor();
  const topics=page.getByRole("region",{name:"Feature outcomes"});
  assert.equal(await topics.count(),0);
  await input.fill("release");
  await topics.getByText("Related feature outcomes · 1").waitFor();
  await input.fill("");
  await topics.waitFor({state:"detached"});
  assert.equal(await page.getByRole("region",{name:"Related published tasks"}).count(),0);
});

test("an unsent question shows why an old provider matched even without its original message",async t=>{
  const routing={...outcome,value:"Atlas and Aurora",replaces:["Atlas and Copper"]};
  const unrelated={...outcome,feature:"Receipt settings",topic:"Printer",value:null,replaces:[],pages:[],summary:"Choose a printer."};
  const {page}=await open(t,{width:390,ownerDashboard:true,network:async route=>{
    const url=new URL(route.request().url());
    const input=route.request().postDataJSON();
    if(url.pathname==="/api/build") return route.fulfill({json:{mode:"lookup-only",products:[]}});
    if(url.pathname==="/api/build/owner-panels") return route.fulfill({
      json:{mode:"lookup-only",app:null,view:"home",attention:group,blockers:group}});
    if(input.action==="list") return route.fulfill({json:{online:true,models:["gpt-6.2-sol"],routes:["sol-medium"],threads:[],thread:null}});
    if(input.command.kind==="recent") return route.fulfill({json:[]});
    assert.equal(input.command.kind,"recall");
    return route.fulfill({json:[{...base,outcomes:[unrelated,routing]}]});
  }});
  await page.getByLabel("Chat edition").selectOption("estio");
  await page.getByRole("textbox",{name:"Question",exact:true}).fill("Do we still use Copper for receipt delivery?");
  const topics=page.getByRole("region",{name:"Feature outcomes"});
  await topics.getByText(/Related feature outcomes/).click();
  await topics.getByText(current).waitFor();
  assert.equal(await topics.getByText("Printer").count(),0);
  assert.doesNotMatch(await topics.innerText(),/Copper/);
  await topics.getByText("Sources and history").press("Enter");
  await topics.getByText("Reported replacement · Atlas and Copper → Atlas and Aurora").waitFor();
  assert.match(await topics.innerText(),/Message #23/);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
});

test("Work verifies every report against Product and opens one exact topic even when message positions repeat",async t=>{
  const id="mcp:launch:"+"a".repeat(64);
  const outcomes=Array.from({length:12},(_,i)=>({...outcome,topic:"Receipt format "+i,summary:"Format "+i+" is available."}));
  const row={...thread,threadId:id,knowledge:{...thread.knowledge,outcomes},snapshot:{...thread.snapshot,settled:false}};
  const source={...base,threadId:id,outcomes};
  let reads=0;
  let mode:"fail"|"stale"|"latest"|"omitted"|"removed"|"denied"="fail";
  const {page}=await open(t,{width:390,ownerDashboard:true,network:async route=>{
    const url=new URL(route.request().url());
    const input=route.request().postDataJSON();
    if(url.pathname==="/api/build") return route.fulfill({json:{mode:"lookup-only",products:[]}});
    if(url.pathname==="/api/build/owner-panels"){
      const view=url.searchParams.get("view");
      const panel={mode:"lookup-only",app:url.searchParams.get("app"),view,attention:group,blockers:group};
      return route.fulfill({json:view==="work" ? {...panel,progress:group,results:group} : panel});
    }
    assert.equal(url.pathname,"/api/build/owner-chat");
    switch(input.action){
      case "list": return route.fulfill({json:{online:true,models:["gpt-6.2-sol"],routes:["sol-medium"],threads:[],thread:null}});
      case "threads": return route.fulfill({json:{revision:randomUUID(),pending:false,checked:update,result:"verified",items:[],apps:[]}});
      case "tracked":
        if(input.command.kind==="recent") return route.fulfill({json:[]});
        if(input.command.kind==="detail") return route.fulfill({json:{state:"none",updated:null,page:null,count:0,omitted:0,links:null}});
        if(input.command.kind==="list") return route.fulfill({json:[row]});
        assert.equal(input.command.kind,"recall");
        assert.equal(route.request().headers()["x-dearbuild-coverage"],"v2");
        reads++;
        if(mode==="fail") return route.fulfill({status:503});
        if(mode==="denied") return route.fulfill({status:403});
        if(mode==="omitted") return route.fulfill({json:[{...source,outcomes:[],prior:outcomes.map(
          ({area,feature,featureId,topic,edition,position,summary})=>({area,feature,featureId,topic,edition,position,summary}))}]});
        if(mode==="removed") return route.fulfill({json:[{...source,threadId:randomUUID()}]});
        return route.fulfill({json:{sources:[mode==="latest"?source:{...source,analyzed:first}],tasks:[]}});
      default: assert.fail("Unexpected owner request "+input.action);
    }
  }});
  const press=async(name:string|RegExp)=>page.getByRole("button",{name,exact:typeof name==="string"}).press("Enter");
  const check=page.getByRole("region",{name:"Product check"});
  const product=page.getByRole("region",{name:"Feature outcomes"});
  await press("Work");
  await press(/Billing provider review/);
  await page.getByText("Check failed").waitFor();
  mode="stale";
  await press("Retry Product check");
  await page.getByText("0 of 12 accounted for").waitFor();
  mode="latest";
  await press("Retry Product check");
  await page.getByText("12 of 12 accounted for").waitFor();
  assert.equal(await check.getByRole("listitem").count(),3);
  await press("Show all 12 outcomes");
  assert.equal(await check.getByRole("listitem").count(),12);
  await press("Open Receipt format 11 in Product");
  await product.getByText("Format 11 is available.").waitFor();
  assert.equal(await product.getByText("Format 1 is available.").count(),0);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.equal(reads,4);
  await press("Work");
  await page.getByText("12 of 12 accounted for").waitFor();
  if(!await check.getByRole("button",{name:"Open Receipt format 11 in Product"}).isVisible()) await press("Show all 12 outcomes");
  mode="omitted";
  await press("Open Receipt format 11 in Product");
  await product.getByText(/The latest analysis did not mention/).waitFor();
  await product.getByText("Format 11 is available.").waitFor();
  assert.equal(await product.getByText("Format 1 is available.").count(),0);
  mode="latest";
  await press("Work");
  await page.getByText("12 of 12 accounted for").waitFor();
  if(!await check.getByRole("button",{name:"Open Receipt format 11 in Product"}).isVisible()) await press("Show all 12 outcomes");
  mode="removed";
  await press("Open Receipt format 11 in Product");
  await page.getByText(/This outcome changed/).waitFor();
  assert.equal(await product.count(),0);
  mode="denied";
  await press("Work");
  await page.getByText("DearBuild access denied").waitFor();
  assert.doesNotMatch(await page.locator("body").innerText(),/Format 11 is available/);
});
