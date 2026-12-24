import test from "node:test";
import assert from "node:assert/strict";
import {prepareWorkspace,origin} from "./offline-browser";
import {taskWorkspace} from "./owner-task.test.fixture";
import {libraryDraftLabel} from "@/lib/build/library-draft";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("pick a visible Library control without activating it and prepare a review-only task", {skip:!bin,timeout:60000},async t=>{
  const {session,relay,poll}=await taskWorkspace(t,bin!);
  assert.equal(await relay(poll),null);
  const {browser,js,css}=await prepareWorkspace({launch:{channel:"chrome",args:["--disable-background-networking"]},contents:`
    import {createRoot} from "react-dom/client";
    import {LibraryPlanPicker} from "./app/(main)/studio/_components/library-plan-picker";
    createRoot(document.getElementById("picker")).render(<LibraryPlanPicker/>);
  `});
  t.after(()=>browser.close());
  for(const width of [390,1440]) {
    const {page}=await session(width);
    const launch=page.getByRole("link",{name:/Pick a Library control/});
    await launch.waitFor();
    assert.equal(await launch.getAttribute("href"),"/studio/library?dearbuild=plan");
    const demo=await browser.newPage({viewport:{width,height:844}});
    const requests:string[]=[];
    await demo.route("**/*",route=>{
      const url=new URL(route.request().url());
      requests.push(url.pathname);
      if(url.pathname==="/studio/library") return route.fulfill({contentType:"text/html",body:`<!doctype html>
        <style>${css}</style><main data-library-view="sources">
        <button type="button" data-dearbuild-placement="studio.library.add-source" data-dearbuild-placement-version="1"
          onclick="localStorage.setItem('clicked','yes')" style="margin:30px;padding:12px">PRIVATE_SOURCE</button>
        <input value="PRIVATE_QUERY"/><div id="picker"></div></main><script src="/picker.js"></script>`});
      if(url.pathname==="/picker.js") return route.fulfill({contentType:"text/javascript",body:js});
      if(url.pathname==="/dearbuild") return route.fulfill({contentType:"text/html",body:"ok"});
      return route.abort();
    });
    await demo.goto(origin+"/studio/library?dearbuild=plan");
    const pick=demo.getByRole("button",{name:"Pick Add source in the Library header"});
    await pick.waitFor({timeout:5000});
    if(width===390) await pick.click(); else await pick.press("Enter");
    await demo.waitForURL(origin+"/dearbuild#plan-studio.library.add-source");
    assert.equal(await demo.evaluate(()=>localStorage.getItem("clicked")),null);
    assert.deepEqual(requests,["/studio/library","/picker.js","/dearbuild"]);
    await page.evaluate(hash=>location.hash=hash,new URL(demo.url()).hash);
    await page.getByRole("button",{name:"Use selected target"}).click();
    const question=page.getByRole("textbox",{name:"Question",exact:true});
    const draft=await question.inputValue();
    assert.equal(draft.trim(),"Studio Library · Add source in the Library header (reviewer-reported)");
    assert.equal(await page.getByLabel("Task mode").inputValue(),"review");
    assert.equal(await page.getByLabel("Chat edition").inputValue(),"estio");
    const submit=page.getByRole("button",{name:"Create plan",exact:true});
    assert.ok(await submit.isDisabled());
    await question.fill(draft+"Make the button easier to find.");
    assert.ok(await submit.isEnabled());
    assert.equal(await relay(poll),null);
    await demo.close();
    if(width===1440) {
      await submit.click();
      await page.getByText("Waiting for the Mac…").first().waitFor({timeout:8000});
      const assignment=await relay(poll);
      assert.equal(assignment.workflow.stage,"plan");
      assert.equal(assignment.workflow.options.mode,"review");
      assert.equal(assignment.workflow.options.push,false);
    }
    await page.close();
  }
  assert.equal(libraryDraftLabel("#plan-studio.library.search?private"),undefined);
});
