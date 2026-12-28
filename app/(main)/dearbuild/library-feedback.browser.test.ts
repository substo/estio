import assert from "node:assert/strict";
import test from "node:test";
import { origin, prepareWorkspace } from "./offline-browser";
import { release } from "./compare-owner-journey.test.fixture";
import { scanSources } from "@/lib/build/scanner";
import { locationId, origin as host } from "@/lib/build/review-authority.test.fixture";
import { randomBytes } from "node:crypto";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const feedbackPath = "/studio/library?dearbuild=feedback";
const target = "Add source in the Library header";
const comment = "Make the source format clear before I open the import form.";
const goal = "Help a first-time owner choose a supported source.";

test("an owner saves and locates Library feedback on a 390px phone", { skip: !bin, timeout: 90000 }, async t => {
  const { session, db, relay, poll, web, request, prepare, sql, admin } = await taskWorkspace(t, bin!);
  Object.assign(process.env, {
    DEARBUILD_OWNER_PIN_CORRECTIONS_ENABLED:"1", DEARBUILD_OWNER_HISTORY_ENABLED:"1", DEARBUILD_OWNER_FEEDBACK_ENABLED:"1", DEARBUILD_OWNER_FILING_ENABLED:"1",
    DEARBUILD_ASSOCIATION_REVIEW_KEY:randomBytes(32).toString("hex"), DEARBUILD_OWNER_LIBRARY_LINKS_ENABLED:"1",
  });
  await web.publish(release, {...release, revision:"c".repeat(40), slot:"green"});
  sql("-f","prisma/migrations/20261223030000_dearbuild_library_link_removal/migration.sql");
  const {reconcile} = await import("@/lib/build/store");
  await reconcile(admin.project, scanSources(release.revision, ["app/(main)/studio/(tenant)/library/page.tsx"],
    () => "export default function Library(){return null}"));
  const {fingerprint} = await (await prepare({action:"review-library-links", manage:true})).json();
  assert.equal((await prepare({action:"confirm-library-link", fingerprint, manage:true,
    id:"pilot-20261220-studio-source-import"})).status,200);
  const {feedbackPage} = await import("@/lib/build/library-feedback");
  const {POST} = await import("../../api/build/library-feedback/route");
  const stamp = await feedbackPage(admin.clerkUserId,locationId);
  assert.ok(stamp);
  const { page } = await session(390,false,true);
  const savedComments = page.getByRole("button", { name: "Saved comments", exact: true });
  const history = page.getByRole("dialog", { name: "Saved comments" });
  const launch = page.getByRole("link", { name: /^Leave feedback(?: ↗)?$/ });
  await savedComments.waitFor();
  assert.equal(await launch.count(),1);
  await launch.waitFor({ timeout: 3000 });
  assert.equal(await launch.getAttribute("href"), feedbackPath);

  const { browser, js, css } = await prepareWorkspace({
    launch: { channel: "chrome", args: ["--disable-background-networking"] },
    contents: `
      import { createRoot } from "react-dom/client";
      import { LibraryPlanPicker } from "./app/(main)/studio/_components/library-plan-picker";
      import { LibraryBrowse } from "./app/(main)/studio/_components/library-browse";
      document.addEventListener("click", event=>{
        if(event.target.closest("[data-dearbuild-placement]")) localStorage.setItem("clicked","yes");
      },true);
      createRoot(document.getElementById("picker")).render(
        <LibraryBrowse picking locationId="fixture" records={location.hash ? [] : [{
          id:"example",title:"A sample video",kind:"reference",source_url:"https://www.youtube.com/watch?v=abcdefghijk",
          approved:false,archived:false,summary:null
        }]} view="sources" platform="" page={0} hasNext={false}>
        <LibraryPlanPicker locationName="PRIVATE_LOCATION"
          feedback={new URLSearchParams(location.search).get("dearbuild") === "feedback" ? "${stamp}" : undefined} />
        </LibraryBrowse>
      );
    `,
  });
  await browser.close(); // Only the standalone bundle is needed. Use the signed-in test context below.

  const context = page.context();
  const headers = {"sec-fetch-site":"same-origin", "x-forwarded-host":"estio.co","x-forwarded-proto":"https",
    "x-forwarded-port":"443","x-studio-tenant":null,cookie:"__session=fixture"};
  let imports = 0;
  await context.route(origin + "/api/studio/library/import",route=>{ imports++; return route.abort(); });
  let lost = false;
  await context.route(origin + "/api/build/library-feedback", async route => {
    const incoming = route.request();
    if (incoming.postDataJSON().action==="inspect")
      assert.deepEqual(Object.keys(incoming.postDataJSON()).sort(),["action","page"]);
    const response = await POST(request({url:host+"/api/build/library-feedback", headers, body:incoming.postData()}));
    assert.equal(response.status,200,incoming.postDataJSON().action);
    if (!lost && incoming.postDataJSON().action==="save") {
      lost=true;
      return route.abort("connectionreset");
    }
    await route.fulfill({status:response.status,body:await response.text(),contentType:"application/json"});
  });
  await context.addInitScript("window.useBrowserBuildRequests = true; window.ownerDashboardFixtures = true");
  await context.route(url => url.origin === origin && url.pathname === "/studio/library", route =>
    route.fulfill({ contentType: "text/html", body: `<!doctype html>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>${css}</style><div id="picker"></div><script src="/picker.js"></script>` }));
  await context.route(origin + "/picker.js", route => route.fulfill({ contentType: "text/javascript", body: js }));

  const opening = context.waitForEvent("page");
  await launch.click();
  const library = await opening;
  library.setDefaultTimeout(5000);
  await library.waitForURL(origin + feedbackPath);
  await library.getByText("PRIVATE_LOCATION", { exact: true }).waitFor();
  const pick=(name:string)=>library.getByRole("button",{name,exact:true});
  await pick("Whole page").press("Enter");
  await library.getByText(/Library page · Reviewer-reported/).waitFor();
  await library.goBack();
  await library.waitForFunction(()=>document.activeElement?.textContent==="Whole page");
  await pick("Pick an area").press("Enter");
  await pick("Center of the visible Library").press("Enter");
  await library.getByText(/Center of the visible Library · Reviewer-reported/).waitFor();
  await library.keyboard.press("Escape");
  await library.waitForFunction(()=>document.activeElement?.getAttribute("aria-label")==="Center of the visible Library");
  await pick("Back to controls").press("Enter");
  await pick("Pick " + target).tap();
  assert.equal(await library.evaluate(()=>localStorage.getItem("clicked")),null);
  const commentField = library.getByRole("textbox", { name: "Comment", exact: true });
  const goalField = library.getByRole("textbox", { name: /Goal/ });
  await library.setViewportSize({width:390,height:464});
  await commentField.fill(comment);
  assert.notEqual(await goalField.getAttribute("aria-required"), "true");
  assert.equal(await goalField.getAttribute("required"), null);
  const save = library.getByRole("button", { name: "Save feedback", exact: true });
  const assign=library.getByRole("checkbox",{name:/File under Import video/});
  await assign.waitFor();
  assert.ok(!await assign.isChecked());
  await assign.check();
  assert.ok(await save.isEnabled());
  await goalField.fill("contactId=example");
  await save.press("Enter");
  await library.getByText(/Remove links/).waitFor();
  assert.equal(await db.buildReviewNote.count(),0);
  await goalField.fill(goal);
  assert.ok(await library.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.ok(!library.url().includes(encodeURIComponent(comment)));
  await save.dblclick();
  await library.getByRole("alert").waitFor();
  assert.equal(await commentField.inputValue(),comment);
  assert.equal(await goalField.inputValue(),goal);
  assert.equal(await db.buildReviewNote.count(),1);
  await library.getByRole("button",{name:"Retry save"}).press("Enter");
  await library.getByText("Feedback saved",{exact:true}).waitFor();
  await library.close();
  await page.reload();
  await savedComments.click();
  await history.getByRole("button", { name: new RegExp("^" + target) }).click();
  await history.getByText(comment, { exact: true }).waitFor();
  await history.getByText(goal, { exact: true }).waitFor();
  const filing=await db.buildReviewNoteAssociation.findFirstOrThrow();
  assert.equal(filing.featureId,"pilot-20261220-studio-source-import");
  assert.equal(await db.buildReviewNoteAssociation.count(),1);

  const locating = context.waitForEvent("page");
  await history.getByRole("link", { name: /Find in Library|Locate in Library/ }).click();
  const preview = await locating;
  preview.setDefaultTimeout(5000);
  await preview.getByRole("heading", { name: target, exact: true }).waitFor();
  const outline = preview.locator("[data-library-highlight]");
  await outline.waitFor();
  assert.deepEqual(await outline.boundingBox(), await preview.locator('[data-dearbuild-placement="studio.library.add-source"]').boundingBox());
  assert.equal(await preview.evaluate(() => localStorage.getItem("clicked")), null);
  await preview.setViewportSize({width:1280,height:844});
  await preview.locator('[data-dearbuild-placement="studio.library.add-source"]').evaluate(node => {node.textContent="Renamed";});
  await outline.waitFor();
  await preview.locator('[data-dearbuild-placement="studio.library.add-source"]').evaluate(node => node.after(node.cloneNode(true)));
  await preview.getByText(/Cannot identify this control/).waitFor();
  assert.equal(await outline.count(),0);
  await preview.close();
  await history.getByRole("button",{name:"Check placement"}).press("Enter");
  await history.getByRole("combobox",{name:"Reattach to a Library control"}).selectOption("studio.library.search");
  await history.getByRole("button",{name:"Confirm placement"}).press("Enter");
  const corrected=history.getByRole("link",{name:"Locate corrected control in Library"});
  assert.equal(await corrected.getAttribute("href"),feedbackPath+"#locate-studio.library.search");
  assert.equal(await db.buildReviewPinCorrection.count(),1);
  assert.equal((await db.buildReviewNote.findFirstOrThrow()).placementKey,"studio.library.add-source");
  await page.close();
  const {page:fresh}=await session(1280);
  const press=(name:string)=>fresh.getByRole("button",{name,exact:true}).press("Enter");
  await press("Product");
  const edition=fresh.getByRole("combobox",{name:"Edition",exact:true});
  await edition.selectOption("estio");
  await fresh.getByRole("button",{name:/^Import video/}).first().press("Enter");
  await press("Filed comments");
  const filed=fresh.getByRole("dialog",{name:"Filed comments"});
  await filed.locator("li button").first().press("Enter");
  await filed.getByText(comment,{exact:true}).waitFor();
  await filed.getByText("Reviewer-reported",{exact:true}).waitFor();
  await filed.getByRole("link",{name:"Locate in Library"}).waitFor();
  await fresh.keyboard.press("Escape");
  await edition.selectOption("substo");
  assert.equal(await fresh.getByRole("button",{name:"Filed comments"}).count(),0);
  assert.equal(await db.buildReviewNote.count(), 1);
  assert.deepEqual(await Promise.all([db.buildRoutingInbox.count(),db.buildRoutingAttempt.count(),db.buildRoutingReceipt.count(),
    db.buildTalk.count(),db.buildGuidancePermit.count(),db.buildMemoryEvent.count()]),[0,0,0,0,0,0]);
  assert.equal(await db.buildChatTurn.count(), 0);
  assert.equal(imports,0);
  assert.equal(await db.buildJob.count(), 0);
  assert.equal(await relay(poll), null);
});
