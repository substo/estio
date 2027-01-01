import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { Page } from "playwright";
import { ownerLookup, type OwnerLookup } from "@/lib/build/owner-lookup-api";
import type { OwnerPanel } from "@/lib/build/owner-panels-api";
import { setupPreview, type SetupPreview } from "@/lib/build/pilot/setup-api";
import { open } from "./offline-browser";
import { architecture, scopeArchitecture } from "@/lib/build/architecture-api";

type Product = OwnerLookup["products"][number];
const products: Product[] = [
  { id: "import-video", name: "Import video", primaryArea: "Studio", app: "both", kind: "feature", revision: 1 },
  { id: "watch-channels", name: "Watch channels", primaryArea: "Studio", app: "both", kind: "feature", revision: 1 },
  { id: "op-8c979594-56c4-48b0-8855-feddd36e4e6d", name: "Review source captions", primaryArea: "Studio", app: "substo", kind: "process", revision: 1 },
  { id: "video-export", name: "Export video", primaryArea: "Studio", app: "substo", kind: "feature", revision: 2 },
  { id: "property-listings", name: "Property listings", primaryArea: "Website", app: "estio", kind: "feature", revision: 1 },
];
const reviewTitle = "Review feed changes";
const date = "2026-12-20T08:00:00.000Z";
const emptyGroup = { items: [], more: false };
const review = { title: reviewTitle, outcome: "Check the feed changes", acceptance: ["Review feed behavior"], updatedAt: date, status: "review" } as const;
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
const map = (page: Page) => page.getByRole("region", { name: "Confirmed products" });
const studio = (page: Page) => map(page).getByRole("region", { name: "Studio", exact: true });
const edition = (page: Page) => page.getByRole("combobox", { name: "Edition", exact: true });

const setup: SetupPreview = {
  status: "confirmed", digest: "b".repeat(64), release: "a".repeat(40),
  features: [{
    id: products[0].id, name: products[0].name, area: products[0].primaryArea, app: "both", aliases: [],
    purpose: "Bring videos into Library", observed: "Imports a video", source: "app/library/page.tsx", docs: "documentation/knowledge-base.md",
  }],
  decisions: [{
    id: "verify-source", subjectId: products[0].id, app: "both", text: "Verify the source URL before import.",
    reason: "Keep each source traceable.", reference: "documentation/knowledge-base.md",
  }],
  approved: [],
};

async function dashboard(t: TestContext, width: number, items = products, history = false, comparison = false, routing = false,
  source?: () => Promise<{status?:number; json?:unknown}>) {
  const catalog = ownerLookup.parse({ mode: "lookup-only", products: items, ...(history ? {savedComments:true} : {}), ...(routing ? {commentRouting:true} : {}), ...(comparison ? {publicationComparison:true} : {}) });
  const calls: { path: string; input: unknown }[] = [];
  const browser = await open(t, {
    width, search: "?pilot-setup-fixture", ownerDashboard: true,
    network: async route => {
      const request = route.request();
      const url = new URL(request.url());
      const input: unknown = request.postDataJSON();
      calls.push({ path: url.pathname, input });
      switch (url.pathname) {
        case "/api/build":
          assert.equal(request.method(), "GET");
          return route.fulfill({ json: catalog });
        case "/api/build/owner-chat":
          assert.deepEqual(input, { action: "list", preferences: true });
          return route.fulfill({ json: { online: true, models: ["gpt-6"], threads: [], thread: null } });
        case "/api/build/owner-panels": {
          assert.equal(request.method(), "GET");
          const app = url.searchParams.get("app");
          const attention = { items: [{ ...review, acceptance: [...review.acceptance] }], more: false };
          const base = { mode: "lookup-only", app: app === "estio" || app === "substo" ? app : null } as const;
          const view = url.searchParams.get("view");
          switch (view) {
            case "architecture":
              assert.ok(source);
              return route.fulfill(await source());
            case "home":
              return route.fulfill({ json: { ...base, view, attention, blockers: emptyGroup } satisfies OwnerPanel });
            case "work":
              return route.fulfill({ json: { ...base, view, attention, blockers: emptyGroup, progress: emptyGroup, results: emptyGroup } satisfies OwnerPanel });
            case "playbook":
              return route.fulfill({ json: { ...base, view, approved: { status: "complete", items: [] },
                instructions: (["talk", "task", "review"] as const).map(name => ({ name, source: "default", text: "Read approved guidance." })),
                repositoryGuidance: [] } satisfies OwnerPanel });
            default:
              assert.equal(view, "settings");
              if (!routing) return route.fulfill({ status: 404 });
              return route.fulfill({ json: { ...base, view:"settings", queue:"paused", dailyReview:"off", autopilot:"off",
                worker:{lastSeenAt:null}, inventory:source?{scannedAt:"2020-01-01T00:00:00.000Z",head:"b".repeat(40)}:null,
                project:{ name:"Estio", editions:["estio","substo"], repositories:[] },
                permissions:{role:"owner", execution:"off", externalReports:"off", reviewCapture:"off",
                  workflowActions:"off", pilotSetup:"available"} } satisfies OwnerPanel });
          }
        }
        case "/api/build/product-memory": {
          if (comparison) {
            assert.deepEqual(input,{action:"publication-summary",edition:"estio"});
            return route.fulfill({ json:{edition:"estio", status:"missing-comparison",deployment:"unknown",behavior:"unknown",
              linksAtPublication:"unknown",ownerIntent:"unassessed"} });
          }
          assert.ok(history);
          const eventId = "abcdef01-2345-4678-9abc-000000000001";
          if ((input as {action:string}).action === "recent-review-notes")
            return route.fulfill({ json:{ items:[{eventId,recordedAt:date,kind:"page",placementKey:null}],partial:false } });
          const delivery = {state:"unknown",reason:"no-evidence"};
          if (routing && (input as {action:string}).action==="read-review-note-routing") {
            assert.deepEqual(input,{action:"read-review-note-routing",eventId});
            return route.fulfill({json:{eventId,current:null,delivery}});
          }
          if (routing && (input as {action:string}).action==="preview-review-note-routing") {
            assert.deepEqual(input,{action:"preview-review-note-routing",eventId,classificationRevision:0});
            return route.fulfill({json:{eventId,classificationRevision:0,delivery,advice:"unfiled"}});
          }
          assert.deepEqual(input,{action:"read-review-note",eventId});
          return route.fulfill({ json:{eventId, recordedAt:date, comment:"Keep the original video notes.",
            edition:"estio",environment:"production",origin:"https://estio.co",
            release:{revision:"a".repeat(40),buildId:"fixture_A-1"},selectionSource:"reviewer-reported",
            selection:{kind:"page",routeTemplate:"/studio/library",viewportClass:"wide"}} });
        }
        case "/api/build/pilot-setup":
          assert.deepEqual(input, { action: "preview" });
          return route.fulfill({ json: setupPreview.parse(setup) });
        default:
          assert.fail("Unexpected dashboard request " + url.pathname);
      }
    },
  });
  const { page } = browser;
  await page.getByRole("heading", { name: "Needs you", level: 2 }).waitFor();
  return { page, calls };
}

test("An authorized pilot owner can check earlier source observations in Product on request",async t => {
  const {page,calls} = await dashboard(t,390,products,false,true);
  await button(page,"Product").click();
  await button(page,"Compare source changes").click();
  const dialog = page.getByRole("dialog",{name:"Compare source changes"});
  await dialog.getByRole("combobox").selectOption("estio");
  assert.equal(calls.filter(c=>c.path.endsWith("product-memory")).length,0);
  await button(page,"Read comparison").click();
  await dialog.getByText(/We could not compare these observations/).waitFor();
  assert.equal(calls.filter(c=>c.path.endsWith("product-memory")).length,1);
});

test("A separate history grant shows only the original on the Estio dashboard", async t => {
  const {page,calls} = await dashboard(t,390,products,true);
  await button(page,"Saved comments").click();
  const dialog = page.getByRole("dialog",{name:"Saved comments"});
  await dialog.locator("li button").first().click();
  await dialog.getByText("Keep the original video notes.").waitFor();
  await dialog.getByText("Reviewer-reported",{exact:true}).waitFor();
  assert.equal(await dialog.getByRole("button",{name:/file|compare|routing|delivery|share/i}).count(),0);
  await page.keyboard.press("Escape");
  await edition(page).selectOption("substo");
  assert.equal(await button(page,"Saved comments").count(),0);
  assert.equal(calls.filter(c=>c.path.endsWith("product-memory")).length,2);
});

for (const width of [390, 1440]) test(`Home groups confirmed records and keeps a scoped draft at ${width}px`, async t => {
  const { page, calls } = await dashboard(t, width);
  const platform = page.getByRole("link", { name: "Platform", exact: true });
  assert.equal(await platform.getAttribute("href"), "/platform");
  assert.ok(await platform.isVisible());
  assert.equal(await page.getByRole("navigation", {name: "DearBuild"}).getByRole("button").count(), 5);
  const home = button(page, "Home");
  assert.equal(await home.getAttribute("aria-current"), "page");
  const needsYou = page.locator('section[aria-labelledby="owner-needs-you"]');
  await needsYou.getByText(reviewTitle, { exact: true }).waitFor();
  const ask = page.getByRole("region", { name: "Ask AI", exact: true });
  const question = "What guidance is approved for this edition?";
  await ask.getByRole("textbox", { name: "Question", exact: true }).fill(question);
  await map(page).getByRole("region", { name: "Website", exact: true }).waitFor();
  const productTop = (await page.getByRole("heading", { name: "Product", exact: true }).boundingBox())!.y;
  assert.ok(productTop < 844, `Product starts at y=${productTop} on a ${width} × 844 viewport`);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  await studio(page).getByText("4 records", { exact: true }).waitFor();
  assert.equal(await button(page, /^Export video /).count(), 0);

  await button(page, "View all 4 Studio records").press("Enter");
  await button(page, /^Export video /).waitFor();
  assert.equal(await button(page, "Product").getAttribute("aria-current"), "page");
  await page.waitForFunction(() => document.activeElement?.textContent === "Studio");
  const draft = page.getByRole("region", { name: "Ask a question" }).getByRole("textbox", { name: "Question", exact: true });
  assert.equal(await draft.inputValue(), question);

  await button(page, /^Import video /).press("Enter");
  await page.waitForFunction(() => document.activeElement?.textContent === "Import video");
  await page.getByText("Choose an edition for this shared product.", { exact: true }).waitFor();
  await home.press("Enter");
  assert.equal(await ask.getByRole("button", { name: /^Remove product context/ }).count(),0);
  assert.equal(await ask.getByRole("textbox", { name: "Question", exact: true }).inputValue(), question);
  await button(page, "Product").press("Enter");
  await button(page, "Ask AI about this").press("Enter");
  const remove = ask.getByRole("button", { name: "Remove product context: Import video" });
  await remove.click();
  assert.equal(await remove.count(), 0);
  await button(page, "Product").press("Enter");
  await button(page, "Ask AI about this").press("Enter");
  await remove.waitFor();
  await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA");
  assert.equal(await ask.getByRole("textbox", { name: "Question", exact: true }).inputValue(), question);
  await button(page, "Product").press("Enter");
  await button(page, "Close product").press("Enter");

  await edition(page).selectOption("estio");
  await studio(page).getByText("2 records", { exact: true }).waitFor();
  assert.equal(await button(page, /^Export video /).count(), 0);
  await button(page, "Chats").press("Enter");
  assert.equal(await button(page, "Chats").getAttribute("aria-current"), "page");
  await button(page, "Work").press("Enter");
  await page.getByRole("region", { name: "Active tasks" }).getByText(reviewTitle, { exact: true }).filter({ visible: true }).waitFor();
  await button(page, "Playbook").press("Enter");
  await page.getByRole("heading", { name: "Playbook", exact: true }).waitFor();
  await button(page, "Settings").press("Enter");
  assert.equal(await button(page, "Settings").getAttribute("aria-current"), "page");
  const guide = page.locator("summary").filter({ hasText: "How DearBuild works" });
  await guide.waitFor();
  await page.getByText("Couldn’t load Settings.").waitFor();
  const before = calls.length;
  const explanation = page.getByText(/Approving a rule does not approve an implementation plan/);
  assert.equal(await explanation.isVisible(), false);
  await guide.press("Enter");
  await explanation.waitFor();
  await page.getByText(/Open Needs you on Home/).waitFor();
  await page.getByText(/Open Change models for this plan/).waitFor();
  await page.getByText(/A fresh reviewer checks the same commit/).waitFor();
  await page.getByText(/choose Open existing task/).waitFor();
  await page.getByText(/Only T3 Code can accept command permissions/).waitFor();
  await page.getByText(/Your answer does not approve the plan/).waitFor();
  await page.getByText(/Choose an edition and open Linked chats and changes/).waitFor();
  await page.getByText(/A release request alone does not confirm publication/).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await guide.press("Space");
  await explanation.waitFor({ state: "hidden" });
  assert.equal(calls.length, before);
  await button(page, "Product").press("Enter");
  assert.equal(await draft.inputValue(), question);
  assert.equal(await edition(page).inputValue(), "estio");
  assert.ok(calls.every(call => call.path !== "/api/build/pilot-setup"));
});

test("pilot proposals open only on request and return focus when closed", async t => {
  const { page, calls } = await dashboard(t, 390);
  const needsYou = page.locator('section[aria-labelledby="owner-needs-you"]');
  const rules=page.getByRole("region",{name:"Product guidance",exact:true});
  await rules.getByText("Product rules").waitFor();
  assert.equal(await needsYou.getByRole("button",{name:"View suggestions"}).count(),0);
  assert.equal(calls.filter(call => call.path === "/api/build/pilot-setup").length, 0);
  const opener = rules.getByRole("button", { name: "View suggestions" });
  await opener.press("Enter");
  await rules.getByText("1 suggestion left · 0 recorded").waitFor();
  await rules.getByText(/Approving a rule starts no work/).waitFor();
  await rules.locator("summary").filter({ hasText: "Import video · Shared" }).press("Enter");
  await rules.getByText(setup.decisions[0].text, { exact: true }).waitFor();
  assert.equal(await button(page, "Approve my decision").count(), 0);
  assert.deepEqual(calls.filter(call => call.path === "/api/build/pilot-setup").map(call => call.input), [{ action: "preview" }]);
  await button(page, "Close suggestions").press("Enter");
  await page.waitForFunction(() => document.activeElement?.textContent === "View suggestions");
  await button(page,"Playbook").press("Enter");
  await rules.getByRole("button",{name:"View suggestions"}).waitFor();
  assert.equal(calls.filter(call=>call.path==="/api/build/pilot-setup").length,1);
});

test("an empty dashboard keeps setup available without an empty search form", async t => {
  const { page } = await dashboard(t, 390, []);
  await page.getByText("No confirmed products yet.", { exact: true }).waitFor();
  assert.equal(await page.getByRole("searchbox").count(), 0);
  await page.getByRole("region", { name: "Product guidance" }).getByRole("button", { name: "Set up pilot" }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
});

for(const width of [390,1440]) test("Settings opens the current source map independently of the saved worker inventory at "+width,async t=>{
  let reads=0;
  const graph=architecture.parse({version:1,app:null,digest:"c".repeat(64),
    entries:[{id:"pilot-20261220-example",app:"both",area:"Studio",name:"Example",files:["app/source/page.tsx"]}],
    nodes:[{file:"app/source/page.tsx",layer:"Screen",partial:false,edges:[]}]});
  const {page}=await dashboard(t,width,products,true,false,true,async()=>({json:++reads===1?graph:scopeArchitecture(graph,"estio")}));
  await button(page,"Settings").press("Enter");
  const project=page.getByRole("region",{name:"Project",exact:true});
  await project.waitFor();
  assert.match(await project.innerText(),/5 confirmed records/);
  const saved=page.locator("summary").filter({hasText:"Build worker and queue"});
  await saved.press("Enter");
  const previous=page.getByRole("region",{name:"Worker and inventory"});
  assert.match(await previous.innerText(),/Saved inventory\s+Old/);
  assert.match(await previous.innerText(),/bbbbbbbbbbbb/);
  await saved.press("Enter");
  assert.equal(reads,0);
  const trigger=project.getByRole("button",{name:"App architecture"});
  const dialog=page.getByRole("dialog",{name:"App architecture"});
  for(const count of [1,2]){
    await trigger.press("Enter");
    await dialog.getByText(/Build scan cccccccc/).waitFor();
    assert.doesNotMatch(await dialog.innerText(),/bbbbbbbbbbbb/);
    assert.equal(reads,count);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
    await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==="App architecture");
    if(count===1){
      await edition(page).selectOption("estio");
      await project.getByText(/3 confirmed records/).waitFor();
    }
  }
});

test("Lookup routing checks historical delivery without starting work", async t=>{
  const {page,calls} = await dashboard(t,390,products,true,false,true);
  await button(page,"Saved comments").press("Enter");
  const dialog = page.getByRole("dialog",{name:"Saved comments"});
  await dialog.locator("li button").first().press("Enter");
  await button(page,"Check delivery").press("Enter");
  await dialog.getByText(/Delivery is unknown/).waitFor();
  await button(page,"Preview routing").press("Enter");
  await dialog.getByText(/Which feature does this comment concern/).waitFor();
  assert.equal(await dialog.getByRole("button",{name:/file|send|share|approve/i}).count(),0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({state:"hidden"});
  await button(page, "Settings").press("Enter");
  const tools = page.getByRole("region", {name: "Estio Library tools"});
  await tools.waitFor();
  assert.match(await tools.innerText(), /Saved comments\s+Available/);
  assert.match(await tools.innerText(), /Check delivery\s+Read only/);
  assert.match(await tools.innerText(), /Save comments under a feature\s+Off/);
  assert.match(await tools.innerText(), /Propose and review guidance\s+Off/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  assert.equal(calls.filter(c=>c.path.endsWith("product-memory")).length,4);
});

for (const width of [390,1440]) test("Product traces the real Import video chain and rejects a late denial at "+width, async t => {
  const snapshot = require("../../../scripts/build/source-graph.cjs").graph(process.cwd());
  const graph = architecture.parse({...snapshot,app:null});
  let attempts = 0;
  let finish!: () => void;
  const wait = new Promise<void>(resolve => { finish = resolve; });
  const {page} = await dashboard(t,width,products,false,false,false,async () => {
    attempts++;
    if (attempts === 1) return {json:scopeArchitecture(graph,"substo")};
    if (attempts === 2) return {json:graph};
    await wait;
    return {status:403};
  });
  await button(page,"Product").click();
  assert.equal(attempts,0);
  const trigger = button(page,"App architecture");
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog",{name:"App architecture"});
  await dialog.getByRole("alert").waitFor();
  await button(page,"Try again").click();
  await dialog.getByRole("searchbox").fill("Prisma/BuildGuidancePermit");
  await dialog.getByRole("button",{name:/Schema only.*BuildGuidancePermit/}).press("Enter");
  await dialog.getByText("The schema defines this model. The scan found no direct use in application code.").waitFor();
  assert.equal(await dialog.locator("summary").filter({hasText:/^Linked features/}).count(),0);
  assert.equal(await dialog.getByRole("region",{name:"Used by"}).getByRole("button").count(),0);
  await dialog.getByRole("searchbox").fill("Prisma/ScheduledMessage");
  await dialog.getByRole("button",{name:/Data.*Prisma\/ScheduledMessage$/}).press("Enter");
  await dialog.getByRole("region",{name:"Used by"}).getByRole("button",{
    name:/Prisma · line \d+.*lib\/conversations\/scheduled-messages\.ts$/,
  }).waitFor();
  assert.ok(await dialog.evaluate(el=>el.scrollWidth <= el.clientWidth+1));
  await button(page,"All features").click();
  await dialog.getByRole("region",{name:"System layers"}).getByRole("button",{name:/Back end/}).click();
  await dialog.getByText(/files and data nodes/).waitFor();
  await button(page,"All features").click();
  await dialog.getByRole("button",{name:/^Studio\s*\d+ features/}).click();
  // A new interaction can start before the next paint. A previous selection
  // must not take keyboard focus back from the search field.
  const selected = dialog.getByRole("button",{name:/^Import video/});
  assert.equal(await selected.evaluate(async (el: HTMLButtonElement) => {
    el.click();
    await Promise.resolve();
    const search = document.querySelector<HTMLInputElement>('[aria-label="Find a feature or file"]')!;
    search.focus();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    return document.activeElement === search;
  }), true, "the search field retained focus after selection");
  const chain = dialog.getByRole("region",{name:"Source path"});
  assert.match(await chain.innerText(),/library-import-form[\s\S]*API[\s\S]*library-import[\s\S]*studio_records/);
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth+1));
  const forward = dialog.locator("summary").filter({hasText:"API routes and data"});
  await forward.press("Enter");
  const results = dialog.getByRole("region",{name:"Reachable destinations"});
  const filter = results.getByRole("textbox",{name:"Filter destinations"});
  await filter.fill("no-such-route");
  await results.getByText("No matching route or data reference.").waitFor();
  await filter.fill("studio/studio_records");
  const layer = results.getByRole("combobox",{name:"Destination layer"});
  await layer.selectOption("API");
  await results.getByText("No matching route or data reference.").waitFor();
  await layer.selectOption("Data");
  await results.getByRole("checkbox",{name:"Main implementation only"}).check();
  await results.getByRole("button",{name:/Show path.*studio\/studio_records$/}).press("Enter");
  const toData = results.getByRole("list",{name:"Path to studio/studio_records"});
  assert.match(await toData.innerText(),/library-import-form[\s\S]*Request · line \d+[\s\S]*import\/route.ts[\s\S]*Import · line \d+[\s\S]*library-import.ts[\s\S]*SQL · line \d+[\s\S]*studio_records/);
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth+1));
  assert.equal(attempts,2);
  await toData.getByRole("button",{name:/library-import\.ts/}).press("Enter");
  await dialog.getByRole("heading",{name:"library-import",exact:true}).waitFor();
  await dialog.getByRole("button",{name:"Back",exact:true}).press("Enter");
  await dialog.getByRole("heading",{name:"Import video",exact:true}).waitFor();
  assert.equal(await toData.isVisible(),false);
  await chain.getByRole("button",{name:/API/}).click();
  await dialog.locator("code").getByText("app/api/studio/library/import/route.ts",{exact:true}).waitFor();
  await dialog.getByRole("region",{name:"Used by"}).getByRole("button",{name:/Request.*library-import-form/}).click();
  await dialog.locator("code").getByText(/library-import-form/).waitFor();
  await dialog.getByRole("searchbox").fill("Watched channels");
  await dialog.getByRole("button",{name:/^Watched channels/}).press("Enter");
  const heading = dialog.getByRole("heading",{name:"Watched channels",exact:true});
  assert.ok(await heading.evaluate(el => document.activeElement === el));
  assert.match(await chain.innerText(),/trends-monitor[\s\S]*monitors[\s\S]*studio_trends_monitor_consents/);
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
  await dialog.getByRole("searchbox").fill("studio-upload-form.tsx");
  await dialog.getByRole("button",{name:/studio-upload-form\.tsx/}).press("Enter");
  await chain.getByRole("button",{name:/API.*uploads/}).press("Enter");
  await dialog.getByRole("heading",{name:"uploads",exact:true}).waitFor();
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
  await dialog.getByRole("searchbox").fill("no-such-source-file");
  await dialog.getByText("0 files and data nodes").waitFor();
  await dialog.getByRole("searchbox").fill("studio/studio_records");
  await dialog.getByRole("button",{name:/Data.*studio_records/}).click();
  await dialog.locator("code").getByText("studio/studio_records",{exact:true}).waitFor();
  await forward.press("Enter");
  await results.getByText("No API route or data reference found.").waitFor();
  await forward.press("Enter");
  await dialog.locator("summary").filter({hasText:"Linked features"}).press("Enter");
  const show = dialog.locator("summary").filter({hasText:/Show path from Import video/});
  const route = dialog.getByRole("list",{name:"Path from Import video"});
  assert.equal(await route.isVisible(),false);
  await show.press("Enter");
  await route.waitFor();
  assert.match(await route.innerText(),/library-import-form[\s\S]*Request · line \d+[\s\S]*import\/route.ts[\s\S]*Import · line \d+[\s\S]*library-import.ts[\s\S]*SQL · line \d+[\s\S]*studio_records/);
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth+1));
  assert.equal(attempts,2);
  await route.getByRole("button",{name:/import\/route.ts/}).press("Enter");
  await dialog.locator("code").getByText("app/api/studio/library/import/route.ts",{exact:true}).waitFor();
  await dialog.getByRole("button",{name:"Back",exact:true}).press("Enter");
  await dialog.locator("code").getByText("studio/studio_records",{exact:true}).waitFor();
  assert.equal(await route.isVisible(),false);
  await page.keyboard.press("Escape");
  await dialog.waitFor({state:"hidden"});
  await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==="App architecture");
  assert.ok(await trigger.evaluate(el=>document.activeElement===el));
  await trigger.click();
  await dialog.getByRole("status").waitFor();
  await page.keyboard.press("Escape");
  finish();
  await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
});

test("a phone can inspect a secondary catalog path, page results and retain it only after a fresh owner read", async t => {
  const sources = Array.from({length:10},(_,i) => "Prisma/Record"+i);
  const primary = "app/source/page.tsx", secondary = "lib/other.ts";
  const sample = architecture.parse({
    version:1, app:null, digest:"c".repeat(64),
    entries:[{id:"pilot-20261220-example",app:"both",area:"Studio",name:"Example",files:[primary,secondary]}],
    nodes:[
      {file:primary,layer:"Screen",partial:false,edges:[[secondary,"type",1]]},
      {file:secondary,layer:"Server",partial:true,edges:sources.map((file,i)=>[file,"model",i+8])},
      ...sources.map(file=>({file,layer:"Data",partial:false,edges:[]})),
    ],
  });
  let reads=0;
  const {page} = await dashboard(t,390,products,false,false,false,async () => ++reads <= 2 ? {json:sample} : {status:403});
  await button(page,"Product").press("Enter");
  await button(page,"App architecture").press("Enter");
  const dialog = page.getByRole("dialog",{name:"App architecture"});
  await dialog.getByRole("searchbox").fill("Example");
  await dialog.getByRole("button",{name:/^Example/}).press("Enter");
  await dialog.locator("summary").filter({hasText:"API routes and data"}).press("Enter");
  const results = dialog.getByRole("region",{name:"Reachable destinations"});
  await results.getByText(/10 data references.*catalog reference/).waitFor();
  await results.getByText(/could not be resolved/).waitFor();
  const primaryOnly = results.getByRole("checkbox",{name:"Main implementation only"});
  await primaryOnly.press("Space");
  await results.getByText("No API route or data reference found.").waitFor();
  assert.equal(await results.getByText(/could not be resolved/).count(),0);
  await primaryOnly.press("Space");
  await results.getByText(/10 data references.*catalog reference/).waitFor();
  assert.equal(await results.getByRole("button",{name:/Show path/}).count(),8);
  await results.getByRole("button",{name:"Show more destinations (2)"}).press("Enter");
  await results.getByRole("button",{name:/Show path.*Record9/}).press("Enter");
  const path = results.getByRole("list",{name:"Path to Prisma/Record9"});
  await path.waitFor();
  assert.deepEqual(await path.locator("code").allTextContents(),[secondary,sources[9]]);
  assert.match(await path.innerText(),/Prisma · line 17/);
  assert.equal(reads,1);
  await visibility(page,true);
  assert.equal(await path.isVisible(),false);
  await visibility(page,false);
  await path.waitFor();
  assert.equal(reads,2);
  await visibility(page,true);
  await visibility(page,false);
  await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
  assert.equal(await path.count(),0);
});

const smallGraph = architecture.parse({
  version:1, app:null, digest:"a".repeat(64), entries:[],
  nodes:[{ file:"lib/example.ts", layer:"Module", partial:false, edges:[] }],
});

async function visibility(page: Page, hidden: boolean) {
  await page.evaluate(value => {
    Object.defineProperty(document,"hidden",{ configurable:true, value });
    document.dispatchEvent(new Event("visibilitychange"));
  },hidden);
}

test("a phone returning to the chart must regain access before showing the previous search", async t => {
  let reads = 0;
  let resume!: () => void;
  const wait = new Promise<void>(resolve => { resume = resolve; });
  const {page} = await dashboard(t,390,products,false,false,false,async () => {
    reads++;
    if (reads === 2) await wait;
    return reads <= 2 ? {json:smallGraph} : {status:403};
  });
  await button(page,"Product").click();
  await button(page,"App architecture").click();
  const dialog = page.getByRole("dialog",{name:"App architecture"});
  const search = dialog.getByRole("searchbox");
  await search.fill("example");
  await dialog.getByText("1 file or data node").waitFor();
  await visibility(page,true);
  assert.equal(await search.isVisible(),false);
  assert.equal(reads,1);
  await visibility(page,false);
  await dialog.getByText("Checking access to source links…").waitFor();
  assert.equal(await search.isVisible(),false);
  resume();
  await search.waitFor();
  assert.equal(await search.inputValue(),"example");
  assert.ok(await search.evaluate(el=>document.activeElement===el));
  assert.equal(reads,2);
  await visibility(page,true);
  await visibility(page,false);
  await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
  assert.equal(await dialog.count(),0);
  assert.equal(reads,3);
});

test("restoring a chart discards superseded reads, resets changed sources and honors late denial", async t => {
  let reads = 0;
  let finish!: () => void;
  const wait = new Promise<void>(resolve => { finish = resolve; });
  const {page} = await dashboard(t,1440,products,false,false,false,async () => {
    switch (++reads) {
      case 1: return {json:smallGraph};
      case 2: return {json:{...smallGraph,digest:"b".repeat(64)}};
      case 3: return {status:503};
      case 4: await wait; return {status:401};
      default: return {json:smallGraph};
    }
  });
  const restore = () => page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true}));
    window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true}));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await button(page,"Product").click();
  await restore();
  assert.equal(reads,0);
  await button(page,"App architecture").click();
  const dialog = page.getByRole("dialog",{name:"App architecture"});
  const search = dialog.getByRole("searchbox");
  await search.fill("example");
  await restore();
  await dialog.getByText(/Build scan bbbbbbbb/).waitFor();
  await dialog.getByText(/Source links changed/).waitFor();
  assert.equal(await search.inputValue(),"");
  assert.equal(reads,2);
  await restore();
  await dialog.getByRole("alert").waitFor();
  assert.equal(await dialog.locator("input").count(),0);
  assert.equal(reads,3);
  const started = page.waitForRequest(r=>r.url().includes("view=architecture"));
  await button(page,"Try again").click();
  await started;
  await restore();
  await dialog.getByText(/Build scan aaaaaaaa/).waitFor();
  assert.equal(reads,5);
  finish();
  await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
  assert.equal(await dialog.count(),0);
});
