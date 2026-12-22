import test from "node:test";
import assert from "node:assert/strict";
import { libraryFixture } from "@/lib/build/library-check.test.fixture";
import { libraryReadHeader } from "@/lib/build/library-owner-check-api";
import { open } from "./offline-browser";
import { ownerSession } from "./offline-owner.test.fixture";
import { ownerRecords } from "./owner-lookup-journey.test.fixture";
import { libraryForm } from "./library-import-form.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;

test("A repeated Studio import and lost reply reach the current Library comparison on Home", {skip:!bin}, async t => {
  const submit=await libraryForm(t,"estio","east",390);
  const owner = await ownerSession(t, () => libraryFixture(t, bin!,submit));
  const {web, release, previous, sql, session, item} = owner.fixture;
  const before = ownerRecords(sql);
  for (const width of [390, 1440]) {
    const reads: unknown[] = [];
    const {page} = await open(t, {width, ownerDashboard:true, network: async route => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      const headers = request.headers();
      const input = request.postDataJSON();
      if (url.pathname === "/api/build/owner-chat") {
        assert.deepEqual(input, {action:"list", preferences:true});
        return route.fulfill({json:{online:true, models:["gpt-6"], threads:[], thread:null}});
      }
      const path = url.pathname;
      assert.ok(path === "/api/build" || path === "/api/build/owner-panels" || path === "/api/build/product-memory");
      const overview = path === "/api/build/product-memory";
      assert.equal(method, overview ? "POST" : "GET");
      if (path !== "/api/build") assert.equal(headers[libraryReadHeader], "v1");
      if (overview) {
        assert.deepEqual(input, {action:"overview", target:{id:item.id, revision:1, app:"estio"}});
        reads.push(input);
      }
      const result = await owner.dispatch(overview ? "POST /api/build/product-memory" :
        path === "/api/build" ? "GET /api/build" : "GET /api/build/owner-panels",
        {method, url:path+url.search, headers, body:request.postData() ?? undefined}, session.sessionStatus === "expired" ? 403 : 200);
      return route.fulfill({status:result.status, contentType:"application/json", body:result.text});
    }});
    const button = (name:string) => page.getByRole("button", {name, exact:true});
    const hint = button("Check Estio result");
    const card = page.getByRole("region", {name:"Library import check"});
    await hint.waitFor();
    assert.equal(reads.length,0);
    assert.equal(await button("Check Substo result").count(),0);
    const draft = page.getByRole("textbox",{name:"Question",exact:true});
    await draft.fill("Keep my unsent question");
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    await hint.press("Enter");
    await card.getByText("Differs from the rule · Duplicate video URL").waitFor();
    assert.equal(await page.evaluate(()=>document.activeElement?.id),"lookup-selection-title");
    await card.getByText("Compare rule and result").press("Enter");
    await card.getByText("Result · Reused the source").waitFor();
    await card.getByText("Result · Kept the notes").waitFor();
    await card.getByText("Result · No change").waitFor();
    await card.getByText("Release "+release.revision.slice(0,12)+" · Test "+owner.fixture.sample.test.slice(0,12)).waitFor();
    assert.doesNotMatch(await card.innerText(),/My notes for east|user_local|Fixture0001|d34db001/);
    assert.equal(await draft.inputValue(),"Keep my unsent question");
    assert.equal(reads.length,1);
    await button("Home").press("Enter");
    await hint.waitFor();
    await web.publish({...release,at:new Date(Date.now()+60_000).toISOString().replace(/\.\d+Z$/,"+00:00")},previous);
    await hint.press("Space");
    await page.getByText("The latest check does not confirm the earlier difference.").waitFor();
    assert.equal(reads.length,2);
    assert.equal(await card.count(),0);
    assert.equal(await draft.inputValue(),"Keep my unsent question");
    await button("Home").press("Enter");
    await page.getByText("No other results or blockers to review.").waitFor();
    assert.equal(await hint.count(),0);
    await web.publish(release,previous);
    await button("Product").press("Enter");
    await button("Home").press("Enter");
    await hint.waitFor();
    session.sessionStatus="expired";
    await hint.press("Enter");
    await page.getByText("DearBuild access denied").waitFor();
    assert.equal(await draft.count(),0);
    assert.equal(await hint.count(),0);
    session.sessionStatus="active";
    await page.close();
    assert.deepEqual(ownerRecords(sql),before);
  }
});
