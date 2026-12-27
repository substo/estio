import test from "node:test";
import assert from "node:assert/strict";
import {randomBytes,randomUUID} from "node:crypto";
import {libraryFixture} from "@/lib/build/library-check.test.fixture";
import {contextView} from "@/lib/build/context-api";
import {studioNavigationPreference} from "@/lib/build/studio-preferences";
import {libraryForm} from "./library-import-form.test.fixture";
import {open} from "./offline-browser";
import {ownerSession} from "./offline-owner.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Work shows the signed difference T3 receives and clears it on a rollback", {skip:!bin,timeout:60000}, async t=>{
  const submit=await libraryForm(t,"estio","east",390);
  const owner=await ownerSession(t,()=>libraryFixture(t,bin!,submit));
  const {web,release,previous,sample,sql}=owner.fixture;
  sql("-f","prisma/migrations/20261226100000_dearbuild_context/migration.sql");
  const chat="POST /api/build/owner-chat";
  const grant=(command:object)=>owner.post(chat,{action:"project-context",command});
  const {revision}=contextView.parse(await grant({kind:"status"}));
  await grant({kind:"enable",revision,digest:randomBytes(32).toString("hex")});
  const sync={revision:randomUUID(),pending:false,result:"verified",items:[],apps:[]};
  const {page}=await open(t,{width:390,ownerDashboard:true,network:async route=>{
    const incoming=route.request();
    const url=new URL(incoming.url());
    const method=incoming.method();
    const body=incoming.postData()??undefined;
    if(url.pathname==="/api/build/owner-chat" && incoming.postDataJSON().action!=="project-context") {
      if(incoming.postDataJSON().action==="tracked") return route.fulfill({json:[]});
      if(incoming.postDataJSON().action==="threads") return route.fulfill({json:sync});
      assert.equal(incoming.postDataJSON().action,"list");
      return route.fulfill({json:{online:true,models:["gpt-6.2-sol"],routes:["sol-medium"],threads:[],thread:null}});
    }
    const path=url.pathname;
    assert.ok(path==="/api/build" || path==="/api/build/owner-panels" || path==="/api/build/owner-chat");
    const result=await owner.dispatch(path==="/api/build"?"GET /api/build":
      path==="/api/build/owner-panels"?"GET /api/build/owner-panels":chat,
      {method,url:path+url.search,body,headers:incoming.headers()},200);
    return route.fulfill({status:200,contentType:"application/json",body:result.text});
  }});
  page.setDefaultTimeout(7500);
  await page.getByRole("button",{name:"Work",exact:true}).click();
  await page.getByText("Context for new T3 chats",{exact:true}).press("Enter");
  const topic=page.getByRole("textbox",{name:"Preview topic"});
  const preview=page.getByRole("region",{name:"Context preview"});
  const check=page.getByRole("button",{name:"Preview context"});
  await topic.fill("Import video");
  await check.click();
  const rule=preview.getByText(/^Use a separate source/);
  await rule.waitFor();
  const response=await preview.locator("pre").textContent()??"";
  assert.equal(response.split(studioNavigationPreference).length,2);
  assert.match(response,/"differences":\["source"\]/);
  assert.doesNotMatch(response,/No verified repeat-import result|Isolated import check/);
  const card=preview.getByRole("region",{name:"Library import check"});
  await card.getByText("Differs from the rule · Duplicate video URL").waitFor();
  await card.getByText("Compare rule and result").press("Enter");
  await card.getByText("Rule · Create a separate source").waitFor();
  await card.getByText("Result · Reused the source").waitFor();
  await card.getByText("Release "+release.revision.slice(0,12)+" · Test "+sample.test.slice(0,12)).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.getByRole("combobox",{name:"Preview edition"}).selectOption("substo");
  assert.equal(await preview.count(),0);
  await check.click();
  await preview.getByText(/Substo · Import video/).waitFor();
  assert.doesNotMatch(await preview.textContent()??"",/Use a separate source|Differs from the rule|sampled/);
  await web.publish(previous,release);
  await page.getByRole("combobox",{name:"Preview edition"}).selectOption("estio");
  await check.click();
  await rule.waitFor();
  assert.equal(await card.count(),0);
  assert.doesNotMatch(await preview.textContent()??"",/sampled|Private project feedback|textDigest|Signature/);
  await preview.getByText("No verified repeat-import result is available for this build.",{exact:true}).waitFor();
  assert.equal(await owner.db.buildChatTurn.count(),0);
});
