import test from "node:test";
import {randomUUID} from "node:crypto";
import assert from "node:assert/strict";
import {libraryPicker} from "./library-picker.test.fixture";
import {origin} from "./offline-browser";
import {taskWorkspace} from "./owner-task.test.fixture";
import {libraryDraftLabel,libraryQuestionTarget,libraryLocateTarget} from "@/lib/build/library-draft";
import {libraryDraftProducts,matchesLibraryChat} from "./library-target-draft";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
const id="pilot-20261220-studio-source-import";

test("the selection suggests only current Library identities and cannot carry arbitrary page data",()=>{
  const feature={id,app:"both",kind:"feature",primaryArea:"Studio",name:"Import renamed",revision:2} as const;
  assert.deepEqual(libraryDraftProducts([feature,{...feature,id:"matching-name-only"},{...feature,app:"substo"},
    {...feature,primaryArea:"CRM"},{...feature,kind:"process"}]),[feature]);
  const same={id:randomUUID(),app:"estio",productId:id,productRevision:2,title:"Similar discussion",
    model:"gpt-6.2-sol",updated:"2026-12-19T13:00:00Z"} as const;
  assert.ok(matchesLibraryChat(same,feature));
  assert.ok(!matchesLibraryChat({...same,productRevision:1},feature));
  assert.ok(!matchesLibraryChat({...same,productRevision:undefined},feature));
  assert.ok(!matchesLibraryChat({...same,askWaiting:"native"},feature));
  assert.ok(!matchesLibraryChat({...same,pending:"active"},feature));
  assert.ok(!matchesLibraryChat({...same,task:{label:"Task",state:"done"}},feature));
  assert.equal(libraryDraftLabel("#plan-studio.library.search?private"),undefined);
  assert.equal(libraryDraftLabel("#plan-studio.library.top-left#anything"),undefined);
  const page="Studio Library · Library page (reviewer-reported)";
  assert.equal(libraryQuestionTarget(page+"\n\nprivate detail"),"studio.library");
  assert.equal(libraryQuestionTarget("quoted\n"+page),undefined);
  assert.equal(libraryQuestionTarget(page+"?private"),undefined);
  assert.equal(libraryLocateTarget("#locate-studio.library.search/anything"),undefined);
  assert.equal(libraryLocateTarget("#locate-__proto__"),undefined);
});

test("pick a Library control or area and send only explicit review context", {skip:!bin,timeout:90000},async t=>{
  const {session,relay,poll,db,prepare}=await taskWorkspace(t,bin!);
  process.env.DEARBUILD_OWNER_PRODUCT_RULES_ENABLED="1";
  const rule="Retain research notes when adding a video again.";
  const ruleDraft={requestId:randomUUID(),target:{subjectId:id,kind:"feature",app:"estio",nodeRevision:1},
    name:"Import video",kind:"decision",text:rule,reason:"Keep the edits made by the researcher.",replaces:null};
  const review=await prepare({action:"review-rule",draft:ruleDraft});
  assert.equal(review.status,200);
  assert.equal((await prepare({action:"approve-rule",draft:ruleDraft,version:(await review.json()).version})).status,200);
  assert.equal(await relay(poll),null);
  process.env.DEARBUILD_OWNER_HISTORY_ENABLED="1";
  process.env.DEARBUILD_REVIEW_ENVIRONMENT="production";
  const openPicker=await libraryPicker(t);
  for(const width of [390,1440]) {
    const {page}=await session(width);
    const original=page.getByRole("textbox",{name:"Question",exact:true});
    await original.fill("Private unsent draft");
    const context=page.context();
    const dialog=page.getByRole("dialog",{name:"Saved comments"});
    if(width===390) {
      // The history reader must never imply permission to save a new comment.
      await page.getByRole("button",{name:"Saved comments",exact:true}).click();
      await dialog.getByText(/private Review session on your Mac/).waitFor();
      assert.equal(await dialog.getByRole("button",{name:/save comment/i}).count(),0);
      assert.equal(await db.buildChatTurn.count(),0);
    }
    const draftTab=await openPicker(page,width===390 ? dialog : page);
    if(width===390) {
      await page.keyboard.press("Escape");
      await dialog.waitFor({state:"hidden"});
    }
    await draftTab.getByText("PRIVATE_LOCATION",{exact:true}).waitFor();
    await draftTab.getByText(/Substo Brand content/).waitFor();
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
    const reported="A repeated import keeps notes on the original video.";
    const at="2026-12-20T11:00:00.000Z";
    const outcome={featureId:id,feature:"Import video",area:"Studio",topic:"Duplicates",edition:"estio",
      status:"implemented",summary:reported,position:1,value:null,replaces:[],pages:[]};
    const source={environment:randomUUID(),app:"estio",intent:{text:"Improve imports.",position:0},decisions:[],
      stages:[],partial:false,analyzed:at,updated:at,title:"Library update",threadId:randomUUID(),
      outcomes:[outcome,{...outcome,featureId:null,area:"Media",summary:"Different record with the same label."},
        {...outcome,edition:"substo",summary:"Other edition only."}],
      messageDates:[{position:1,at:at}]};
    await draftTab.route(origin+"/api/build/owner-chat",route=>{
      const input=route.request().postDataJSON();
      if(input.action!=="tracked" || input.command.kind!=="recall") return route.fallback();
      if(!input.command.app) return route.fulfill({status:200,json:{sources:[],tasks:[]}});
      assert.equal(input.command.app,"estio");
      return route.fulfill({status:200,json:{sources:[source],tasks:[]}});
    });
    await feature.selectOption({label:"Import video · revision 1"});
    const selection=draftTab.getByRole("region",{name:"Library selection"});
    const check=selection.getByRole("button",{name:"Check decisions and work"});
    await check.waitFor({timeout:3000});
    await check.press("Enter");
    await selection.getByText(rule,{exact:true}).waitFor();
    await selection.getByText(reported,{exact:true}).waitFor();
    assert.doesNotMatch(await selection.innerText(),/Different record|Other edition/);
    await selection.getByText("No open Ask AI tasks linked to this product in this edition.").waitFor();
    await selection.getByText("Reason and citations",{exact:true}).press("Enter");
    const citation=selection.getByRole("button",{name:/Open Accepted revision/});
    await citation.press("Enter");
    await selection.getByRole("heading",{name:"Estio decisions and feedback"}).waitFor();
    await selection.getByRole("button",{name:"Close history"}).press("Enter");
    assert.ok(await citation.evaluate(el=>document.activeElement===el));
    // History must stay scoped even when the dashboard shows all editions.
    await selection.getByRole("button",{name:"Linked chats and changes"}).press("Enter",{timeout:3000});
    await draftTab.getByRole("heading",{name:"Import video · Estio"}).waitFor({timeout:5000});
    const historyRead=draftTab.waitForRequest(request=>request.url()===origin+"/api/build/owner-chat" &&
      request.method()==="POST" && request.postDataJSON().action==="changes",{timeout:5000});
    await draftTab.getByRole("button",{name:"View linked changes"}).press("Enter");
    const request=(await historyRead).postDataJSON();
    assert.equal(request.app,"estio");
    assert.deepEqual(request.product,{id,revision:1});
    await draftTab.getByText(/No completed edits linked to this product/).waitFor({timeout:5000});
    await draftTab.getByRole("button",{name:"Home",exact:true}).click();
    await selection.waitFor({timeout:5000});
    assert.equal(await feature.inputValue(),id+":1");
    assert.ok(await draftTab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.equal(await db.buildChatTurn.count(),0);
    if(width===390) {
      await feature.selectOption({label:"Library search · revision 1"});
      assert.equal(await selection.getByText(rule,{exact:true}).count(),0);
      assert.equal(await selection.getByText(reported,{exact:true}).count(),0);
      await check.click();
      await selection.getByText(/No accepted guidance was found/).waitFor();
      await feature.selectOption({label:"No feature"});
      assert.equal(await check.count(),0);
    }
    await draftTab.getByRole("button",{name:"Prepare review plan"}).click();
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
    assert.ok(await draftTab.getByText("Describe what should change before creating your plan.", { exact: true }).isVisible());
    const mode = draftTab.getByLabel("Task mode");
    await mode.selectOption("auto");
    assert.ok(await draftTab.getByText("Describe what should change before starting your task.", { exact: true }).isVisible());
    assert.ok(await draftTab.getByRole("button", { name: "Start autonomous task" }).isDisabled());
    await mode.selectOption("review");
    await question.fill(draft+"Make the button easier to find.");
    assert.ok(await submit.isEnabled());
    const browseCompanies=async()=>{
      await draftTab.getByRole("button",{name:"Product",exact:true}).click();
      await draftTab.getByRole("region",{name:"Confirmed products"}).getByRole("button",{name:/^Companies/}).click();
      await draftTab.getByRole("heading",{name:"Companies",exact:true}).waitFor({timeout:5000});
      assert.equal(await draftTab.getByRole("textbox",{name:"Question",exact:true}).inputValue(),"");
      await draftTab.getByRole("button",{name:"Home",exact:true}).click();
      assert.equal(await question.inputValue(),draft+"Make the button easier to find.");
      const chip=draftTab.getByRole("button",{name:/^Remove product context:/});
      assert.deepEqual(await chip.allTextContents(),width===390?[]:["Import video"]);
    };
    const locate = async (from:typeof page, key:string) => {
      const link=from.getByRole("link",{name:"Find in Library",exact:true});
      const href="/studio/library?dearbuild=plan#locate-"+key;
      assert.equal(await link.getAttribute("href",{timeout:3000}),href);
      const opened=context.waitForEvent("page");
      await link.press("Enter");
      const result=await opened;
      result.setDefaultTimeout(5000);
      await result.waitForURL(origin+href);
      await result.getByRole("heading",{name:label,exact:true}).waitFor();
      assert.ok(await result.getByRole("link",{name:"Exit preview"}).evaluate(el=>el===document.activeElement));
      assert.equal(await result.evaluate(()=>window.opener),null);
      assert.ok(await result.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.equal(await result.getByRole("button",{name:"Pick an area"}).count(),0);
      return result;
    };
    if(width===390) {
      await browseCompanies();
      const region=await locate(draftTab,"studio.library.top-left");
      await region.getByText(/current screen/).waitFor();
      await region.route(origin+"/studio/library",route=>route.fulfill({contentType:"text/html",body:"Library"}));
      await region.keyboard.press("Escape");
      await region.waitForURL(origin+"/studio/library");
      await region.close();
      const edition=draftTab.getByLabel("Chat edition");
      await edition.selectOption("substo");
      assert.ok(await submit.isDisabled());
      await draftTab.getByText(/Choose Estio or remove the Library target/).waitFor();
      await edition.selectOption("estio");
      assert.ok(await submit.isEnabled());
    }
    assert.equal(await relay(poll),null);
    assert.equal(await original.inputValue(),"Private unsent draft");
    assert.ok(await draftTab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(width===1440) {
      const preview=draftTab.getByRole("region",{name:"Feature outcomes"});
      await preview.getByText("Related feature outcomes · 1",{exact:true}).click();
      await preview.getByText(reported,{exact:true}).waitFor();
      assert.doesNotMatch(await preview.innerText(),/Different record|Other edition/);
      await browseCompanies();
      await preview.getByText("Related feature outcomes · 1",{exact:true}).waitFor();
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
      assert.equal(await question.inputValue(),"");
      const {prompt}=await relay({id:assignment.id,claim:assignment.claim,thread:"picker-thread",action:"release"});
      assert.match(prompt,/Import video/);
      assert.ok(prompt.includes(rule));
      assert.match(prompt,/Make the button easier to find/);
      assert.doesNotMatch(prompt,/PRIVATE_SOURCE|PRIVATE_QUERY|PRIVATE_LOCATION|Private unsent draft/);
      // Returning to the same target should reveal the open task. Reading
      // its details must neither start another plan nor lose the selection.
      await page.evaluate(()=>location.hash="#plan-studio.library.add-source");
      const revisit=page.getByRole("region",{name:"Library selection"});
      const chosen=revisit.getByRole("combobox",{name:"Product context"});
      await chosen.selectOption({label:"Import video · revision 1"});
      await revisit.getByRole("button",{name:"Check decisions and work"}).click();
      const tasks=revisit.getByRole("region",{name:"Open Ask AI tasks"});
      await tasks.getByRole("button",{name:/Studio Library/}).press("Enter",{timeout:7000});
      await page.getByRole("heading",{name:/Studio Library/}).waitFor({timeout:5000});
      const found=await locate(page,"studio.library.add-source");
      const outline=found.locator("[data-library-highlight]");
      await outline.waitFor();
      const current=found.locator("[data-dearbuild-placement]");
      assert.deepEqual(await outline.boundingBox(),await current.boundingBox());
      await current.evaluate(el=>el.setAttribute("data-dearbuild-placement-version","2"));
      await outline.waitFor({state:"detached"});
      await current.evaluate(el=>el.setAttribute("data-dearbuild-placement-version","1"));
      await outline.waitFor();
      await found.evaluate(()=>{
        const control=document.querySelector("[data-dearbuild-placement]")!;
        control.after(control.cloneNode(true));
      });
      await found.getByText(/Cannot identify this control/).waitFor();
      assert.equal(await outline.count(),0);
      assert.equal(await found.evaluate(()=>localStorage.getItem("clicked")),null);
      await found.close();
      await page.getByRole("button",{name:"Home",exact:true}).click();
      assert.equal(await chosen.inputValue(),id+":1");
      assert.ok(await revisit.getByRole("button",{name:"Finish the open draft first"}).isDisabled());
      assert.equal(await revisit.getByText(rule,{exact:true}).count(),0);
      assert.equal(await original.inputValue(),"Private unsent draft");
      assert.equal(await db.buildChatTurn.count(),1);
    } else {
      await draftTab.evaluate(()=>location.hash="#plan-studio.library.search");
      await draftTab.getByRole("button",{name:"Finish the open draft first"}).waitFor();
      await draftTab.getByRole("button",{name:"Dismiss target"}).click();
      assert.equal(await question.inputValue(),draft+"Make the button easier to find.");
      await question.fill("");
      await question.fill("An unrelated new task");
      assert.equal(await draftTab.getByRole("button",{name:/^Remove product context:/}).count(),0);
      await question.fill("");
      await draftTab.evaluate(()=>location.hash="#plan-studio.library.search");
      await feature.selectOption({label:"Library search · revision 1"});
      await draftTab.getByRole("button",{name:"Prepare review plan"}).click();
      const search=(await question.inputValue())+"Check keyboard access.";
      await question.fill(search);
      await draftTab.getByRole("button",{name:"Product",exact:true}).click();
      await draftTab.getByRole("region",{name:"Confirmed products"}).getByRole("button",{name:/^Companies/}).click();
      await draftTab.getByRole("button",{name:"Return to Library draft"}).click();
      await draftTab.getByRole("button",{name:"Remove product context: Library search"}).waitFor();
      assert.ok(await submit.isEnabled());
      await draftTab.route(origin+"/api/build/product-memory",route=>route.fulfill({status:409,json:{error:"Product memory conflict"}}));
      await draftTab.route(origin+"/api/build",route=>route.fulfill({json:{mode:"lookup-only",products:[
        {id:"pilot-20261220-studio-source-search",name:"Library search",primaryArea:"Studio",kind:"feature",app:"both",revision:2}
      ]}}));
      await draftTab.getByRole("button",{name:"Product",exact:true}).click();
      await draftTab.getByRole("region",{name:"Confirmed products"}).getByRole("button",{name:/^Import video/}).click();
      await draftTab.getByText(/Product refreshed/).waitFor();
      await draftTab.getByRole("button",{name:"Home",exact:true}).click();
      assert.equal(await question.inputValue(),search);
      assert.ok(await submit.isDisabled());
      await draftTab.getByRole("button",{name:"Use Library search · revision 2"}).press("Enter");
      assert.equal(await question.inputValue(),search);
      assert.ok(await submit.isEnabled());
      await draftTab.getByRole("button",{name:"Remove product context: Library search"}).click();
      assert.equal(await draftTab.getByRole("button",{name:/^Remove product context:/}).count(),0);
      assert.ok(await submit.isEnabled());
      await question.fill("");
      await draftTab.getByRole("link",{name:"Find in Library",exact:true}).waitFor({state:"detached"});
      assert.equal(await db.buildChatTurn.count(),0);
    }
    await draftTab.close();
    await page.close();
  }
});
