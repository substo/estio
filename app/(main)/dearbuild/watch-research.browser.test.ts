import assert from "node:assert/strict";
import test from "node:test";
import { open, call, reply, denied } from "./offline-browser";

test("closing expired research sends only stopped evidence and never approves a retry",async t=>{
  const {page}=await open(t,{width:390});
  const now=new Date().toISOString();
  const job={id:"research",key:"research-"+"a".repeat(64),state:"blocked-lease-expired",revision:3,
    spec:{title:"Check imports",outcome:"One question",scope:[],nodeIds:[],acceptance:[],taskType:"review",tools:["git-read"]},
    checkpoint:null,attempt:null,createdAt:now,updatedAt:now};
  const data={jobs:[job],control:{revision:1,paused:true,profiles:[],worker:{}},nodes:[],edges:[]};
  await call(page,0);
  await reply(page,0,200,data);
  const close=page.getByRole("button",{name:"Close stopped research"});
  await close.waitFor();
  assert.equal(await page.getByRole("button",{name:/Try again|Request changes|Restart attempt/}).count(),0);
  await close.press("Enter");
  await page.getByRole("button",{name:"It stopped, close attempt"}).press("Enter");
  await call(page,1,"/api/build",{action:"resume",id:job.id,revision:3,stoppedEvidence:"Owner confirmed the research worker stopped"});
  await reply(page,1,200,{});
  await call(page,2);
  await reply(page,2,200,{...data,jobs:[]});
  await close.waitFor({state:"detached"});
  assert.equal(await page.evaluate(()=>window.dearBuildFixture.calls.length),3);
});

for (const width of [390,1440]) test("one watched question uses a selected link at "+width,async t=>{
  const {page}=await open(t,{width});
  const profile={id:"read",enabled:true,model:"test",taskTypes:["review"],tools:["git-read"],quality:2};
  const item={revision:1,spec:{purpose:"Test",product:"studio",app:"estio"}};
  const data={jobs:[],control:{revision:1,paused:true,profiles:[profile],worker:{}},nodes:[
    {...item,id:"feature",spec:{...item.spec,kind:"feature",name:"Add source",primaryArea:"Studio"}},
    {...item,id:"page",spec:{...item.spec,kind:"page",name:"Library",route:"/studio/library"}},
    {...item,id:"source",spec:{...item.spec,kind:"reference",name:"Reference",watch:{status:"watching",url:"https://github.com/example/library"}}},
  ],edges:[{fromId:"source",toId:"page",kind:"inspires"},{fromId:"page",toId:"feature",kind:"contains"}]};
  await call(page,0);
  await reply(page,0,200,data);
  await page.getByRole("button",{name:"Settings",exact:true}).press("Enter");
  await page.getByText("Research one question",{exact:true}).press("Enter");
  const save = page.getByRole("button",{name:"Use daily review for this question"});
  const prompt = "How do we check repeated URLs?";
  await page.getByLabel("What evidence is missing?").fill(prompt);
  assert.equal(await save.isEnabled(),false);
  const links = page.getByLabel("Feature and watched source");
  assert.equal(await links.locator("option").count(),2);
  await links.selectOption({index:1});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await save.press("Enter");
  const gap = {source:"source",page:"page",feature:"feature",app:"estio"};
  await call(page,1,"/api/build",{action:"daily",enabled:true,profileId:"read",gap:{...gap,question:prompt}});
  await reply(page,1,200,{});
  await call(page,2);
  await reply(page,2,200,{...data,control:{...data.control,worker:{daily:{gap,enabled:false,profileId:"read"}}}});
  const daily=page.getByRole("combobox",{name:/^Daily review/});
  await page.getByText(/Only the selected question/).waitFor();
  assert.equal(await daily.inputValue(),"gap");
  await daily.selectOption("off");
  await call(page,3,"/api/build",{action:"daily",enabled:false,profileId:"read"});
  await reply(page,3,403,{});
  await denied(page);
});
