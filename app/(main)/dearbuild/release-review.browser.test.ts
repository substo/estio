import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {libraryFixture} from "@/lib/build/library-check.test.fixture";
import {libraryReadHeader} from "@/lib/build/library-owner-check-api";
import {open} from "./offline-browser";
import {ownerSession} from "./offline-owner.test.fixture";
import {ownerRecords} from "./owner-lookup-journey.test.fixture";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("Work checks the matching current rule and removes obsolete release evidence", {skip:!bin},async t=>{
  const owner=await ownerSession(t,()=>libraryFixture(t,bin!,true));
  const {web,release,previous,sql,session,item}=owner.fixture;
  const before=ownerRecords(sql);
  const edit={what:"Library import update",why:"Keep notes",how:"Reuse the source",checks:"Import tested",
    revision:release.revision,at:new Date(release.at).toISOString(),state:"published",app:"estio",thread:randomUUID(),
    serving:true,publishedIn:release.revision,product:{id:item.id,revision:1}};
  for(const width of [390,1440]){
    let reads=0;
    const {page}=await open(t,{width,ownerDashboard:true,network:async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname,headers=req.headers();
      if(path==="/api/build/owner-chat"){
        assert.equal(req.postDataJSON().action,"list");
        return route.fulfill({json:{online:true,models:["gpt-6"],threads:[],thread:null,
          changes:[edit,{...edit,thread:randomUUID(),serving:false,what:"Excluded change"}]}});
      }
      const overview=path==="/api/build/product-memory";
      assert.ok(overview||path==="/api/build"||path==="/api/build/owner-panels");
      if(overview) {
        reads++;
        assert.equal(headers[libraryReadHeader],"v1");
        assert.deepEqual(req.postDataJSON(),{action:"overview",target:{id:item.id,revision:1,app:"estio"}});
      }
      const result=await owner.dispatch(overview?"POST /api/build/product-memory":path==="/api/build"?"GET /api/build":"GET /api/build/owner-panels",
        {method:req.method(),url:path+url.search,headers,body:req.postData()??undefined},session.sessionStatus==="expired"?403:200);
      return route.fulfill({status:result.status,contentType:"application/json",body:result.text});
    }});
    const button=(name:string)=>page.getByRole("button",{name,exact:true});
    await button("Work").click();
    await page.locator("summary").filter({hasText:"Excluded change"}).press("Enter");
    await page.getByText(/outside the current release. Check the replacement/).waitFor();
    assert.equal(reads,0);
    await page.locator("summary").filter({hasText:edit.what}).press("Enter");
    const sample=page.getByRole("region",{name:"Library import check"});
    await sample.getByText("Differs from the rule · Duplicate video URL").waitFor();
    await sample.getByText("Compare rule and result").press("Enter");
    await sample.getByText("Result · Reused the source").waitFor();
    assert.equal(reads,1);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await web.publish({...release,at:new Date(Date.now()+60_000).toISOString().replace(/\.\d+Z$/,"+00:00")},previous);
    await button("Recheck evidence").click();
    await page.getByText("No current behavior sample for these decisions.").waitFor();
    assert.equal(await sample.count(),0);
    await web.publish(release,previous);
    session.sessionStatus="expired";
    await button("Recheck evidence").click();
    await page.getByText("DearBuild access denied").waitFor();
    assert.ok(!(await page.locator("body").innerText()).includes(edit.what));
    session.sessionStatus="active";
    await page.close();
    assert.deepEqual(ownerRecords(sql),before);
  }
});
