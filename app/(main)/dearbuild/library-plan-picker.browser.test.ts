import test from "node:test";
import assert from "node:assert/strict";
import {prepareWorkspace,origin} from "./offline-browser";
import {taskWorkspace} from "./owner-task.test.fixture";
import {libraryDraftLabel} from "@/lib/build/library-draft";
import {libraryDraftProducts} from "./library-target-draft";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
const id="pilot-20261220-studio-source-import";

test("the selection suggests only current Library identities and cannot carry arbitrary page data",()=>{
  const feature={id,app:"both",kind:"feature",primaryArea:"Studio",name:"Import renamed",revision:2} as const;
  assert.deepEqual(libraryDraftProducts([feature,{...feature,id:"matching-name-only"},{...feature,app:"substo"},
    {...feature,primaryArea:"CRM"},{...feature,kind:"process"}]),[feature]);
  assert.equal(libraryDraftLabel("#plan-studio.library.search?private"),undefined);
  assert.equal(libraryDraftLabel("#plan-studio.library.top-left#anything"),undefined);
});

test("pick a Library control or area and send only explicit review context", {skip:!bin,timeout:90000},async t=>{
  const {session,relay,poll,db}=await taskWorkspace(t,bin!);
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
    const original=page.getByRole("textbox",{name:"Question",exact:true});
    await original.fill("Private unsent draft");
    const context=page.context();
    await context.addInitScript("window.useBrowserBuildRequests = true; window.ownerDashboardFixtures = true");
    await context.route(origin+"/studio/library?dearbuild=plan",route=>route.fulfill({contentType:"text/html",body:`<!doctype html>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>${css}</style><main data-library-view="sources">
      <button type="button" data-dearbuild-placement="studio.library.add-source" data-dearbuild-placement-version="1"
        onclick="localStorage.setItem('clicked','yes')" style="margin:30px;padding:12px">PRIVATE_SOURCE</button>
      <input value="PRIVATE_QUERY"/><div id="picker"></div></main><script src="/picker.js"></script>`}));
    await context.route(origin+"/picker.js",route=>route.fulfill({contentType:"text/javascript",body:js}));
    const popup=context.waitForEvent("page");
    await launch.click();
    const draftTab=await popup;
    draftTab.setDefaultTimeout(7000);
    const area=draftTab.getByRole("button",{name:"Pick an area"});
    await area.click();
    const upperLeft=draftTab.getByRole("button",{name:"Top left of the visible Library"});
    await upperLeft.waitFor();
    if(width===390) {
      await upperLeft.click();
      await draftTab.waitForURL(origin+"/dearbuild#plan-studio.library.top-left");
    } else {
      await draftTab.getByRole("button",{name:"Back to controls"}).press("Enter");
      assert.ok(await area.evaluate(e=>document.activeElement===e));
      await draftTab.getByRole("button",{name:"Pick Add source in the Library header"}).press("Enter");
      await draftTab.waitForURL(origin+"/dearbuild#plan-studio.library.add-source");
    }
    assert.equal(await draftTab.evaluate(()=>localStorage.getItem("clicked")),null);
    const feature=draftTab.getByRole("combobox",{name:"Product context"});
    await feature.waitFor();
    assert.equal(await feature.inputValue(),"");
    if(width===1440) await feature.selectOption({label:"Import video · revision 1"});
    await draftTab.getByRole("button",{name:"Use selected target"}).click();
    const question=draftTab.getByRole("textbox",{name:"Question",exact:true});
    const draft=await question.inputValue();
    const label=width===390?"Top left of the visible Library":"Add source in the Library header";
    assert.equal(draft.trim(),"Studio Library · "+label+" (reviewer-reported)");
    assert.ok(await question.evaluate(e=>document.activeElement===e));
    assert.equal(await draftTab.getByLabel("Task mode").inputValue(),"review");
    if(width===390) assert.equal(await draftTab.getByLabel("Chat edition").inputValue(),"estio");
    else await draftTab.getByRole("button",{name:"Remove product context: Import video"}).waitFor();
    const submit=draftTab.getByRole("button",{name:"Create plan",exact:true});
    assert.ok(await submit.isDisabled());
    await question.fill(draft+"Make the button easier to find.");
    assert.ok(await submit.isEnabled());
    assert.equal(await relay(poll),null);
    assert.equal(await original.inputValue(),"Private unsent draft");
    assert.ok(await draftTab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(width===1440) {
      await submit.click();
      await draftTab.getByText("Waiting for the Mac…").first().waitFor({timeout:8000});
      const assignment=await relay(poll);
      assert.equal(assignment.workflow.stage,"plan");
      assert.equal(assignment.workflow.options.mode,"review");
      assert.equal(assignment.workflow.options.push,false);
      const turn=await db.buildChatTurn.findUniqueOrThrow({where:{id:assignment.id}});
      assert.equal(turn.productId,id);
      assert.equal(turn.revision,1);
      assert.equal(turn.app,"estio");
      const {prompt}=await relay({id:assignment.id,claim:assignment.claim,thread:"picker-thread",action:"release"});
      assert.match(prompt,/Import video/);
      assert.match(prompt,/Make the button easier to find/);
      assert.doesNotMatch(prompt,/PRIVATE_SOURCE|PRIVATE_QUERY|Private unsent draft/);
    } else {
      await draftTab.evaluate(()=>location.hash="#plan-studio.library.search");
      await draftTab.getByRole("button",{name:"Finish the open draft first"}).waitFor();
      await draftTab.getByRole("button",{name:"Dismiss target"}).click();
      assert.equal(await question.inputValue(),draft+"Make the button easier to find.");
      assert.equal(await db.buildChatTurn.count(),0);
    }
    await draftTab.close();
    await page.close();
  }
});
