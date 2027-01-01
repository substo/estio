import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { after, test, type TestContext } from "node:test";
import type { Route } from "playwright";
import { chatRequest, type ChatRequest, type ChatSnapshot } from "@/lib/build/owner-chat-api";
import { trackingRequest } from "@/lib/build/tracked-threads";
import { syncRequest } from "@/lib/build/thread-sync";
import { defaults } from "@/lib/build/chat-task";
import { origin, prepareWorkspace } from "./offline-browser";

type Send = Extract<ChatRequest, { action: "send" }>;
type Turn = NonNullable<ChatSnapshot["thread"]>["turns"][number];
const endpoint = origin + "/api/build/owner-chat";
const models = ["model-a", "model-b"];
const product = { id: "video-import", revision: 3, app: "both", name: "Import video", kind: "feature", primaryArea: "Studio" };
const timestamp = "2026-12-20T13:00:00.000Z";
const firstQuestion = "  How should we handle a repeated video URL?\nKeep the original notes. 📎  ";

let fixture: ReturnType<typeof prepareWorkspace> | undefined;
after(async () => { await (await fixture)?.browser.close(); });

async function openChat(t: TestContext, width: number, navigation = false, delayedWork = false) {
  const { browser, css, js } = await (fixture ??= prepareWorkspace({
    launch: { channel: "chrome", args: ["--disable-background-networking"] },
    contents: `
      import { useState } from "react";
      import { createRoot } from "react-dom/client";
      import { FormScope } from "./components/form";
      import { DearBuildAccess } from "./app/(main)/dearbuild/access-boundary";
      import { OwnerChat } from "./app/(main)/dearbuild/owner-chat";
      function App() {
        const [view, setView] = useState("home");
        const navigate = useState(window.location.hash === "#with-navigation")[0] ? setView : undefined;
        const [app, setApp] = useState();
        const [draft, setDraft] = useState("");
        const [product, setProduct] = useState(${JSON.stringify(product)});
        return <FormScope>
          <nav aria-label="Workspace">
            {[["home", "Home"], ...(navigate ? [["work", "Work"]] : []), ["chats", "Chats"], ["settings", "Settings"]].map(([value, name]) =>
              <button key={value} onClick={() => setView(value)}>{name}</button>)}
            <label>Workspace edition <select value={app ?? ""} onChange={event => setApp(event.target.value || undefined)}>
              <option value="">All</option><option value="estio">Estio</option><option value="substo">Substo</option>
            </select></label>
            <button onClick={() => setProduct({ ...product, id: "other-context" })}>Change product</button>
          </nav>
          <OwnerChat navigate={navigate} view={view} app={app} draft={draft} setDraft={setDraft} product={product} />
        </FormScope>;
      }
      createRoot(document.querySelector("#root")).render(
        <DearBuildAccess current="Workspace" showNavigation={false}><App /></DearBuildAccess>
      );
    `,
  }));
  const context = await browser.newContext({ viewport: { width, height: width === 1280 ? 800 : 844 }, isMobile: width === 390, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors: string[] = [];
  const requests: Route[] = [];
  const events = new EventEmitter();
  const work = new Promise<Route>(resolve => events.once("work", resolve));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(5000);
  page.on("pageerror", error => errors.push(error.message));
  await context.route("**/*", route => {
    switch (route.request().url()) {
      case endpoint: {
        // The composer can read authorized history while a draft is open.
        // Match only the strict read shape. Any wording or mutation still
        // enters the action trace and must be expected by the test.
        const tracked = trackingRequest.safeParse(route.request().postDataJSON());
        if (delayedWork && route.request().method() === "POST") {
          if (tracked.success && tracked.data.command.kind === "list") return route.fulfill({ json: [] });
          const sync = syncRequest.safeParse(route.request().postDataJSON());
          if (sync.success && sync.data.command.kind === "read") {
            return route.fulfill({ json: { revision: crypto.randomUUID(), pending: false,
              checked: timestamp, result: null, apps: [], items: [] } });
          }
        }
        if (route.request().method() === "POST" && tracked.success && ["recall","recent"].includes(tracked.data.command.kind)) {
          return route.fulfill({ json: [] });
        }
        requests.push(route);
        events.emit("request");
        return;
      }
      case origin + "/api/build/owner-panels?view=work&app=estio": {
        assert.equal(route.request().method(), "GET");
        if (delayedWork) {
          events.emit("work", route);
          return;
        }
        const empty = { items: [], more: false };
        return route.fulfill({ json: { mode: "lookup-only", view: "work", app: "estio",
          attention: empty, progress: empty, blockers: empty, results: empty } });
      }
      case origin + "/fixture.js": return route.fulfill({ contentType: "text/javascript", body: js });
      case origin + "/fixture.css": return route.fulfill({ contentType: "text/css", body: css });
      case origin + "/dearbuild": return route.fulfill({ contentType: "text/html", body: `
        <!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>` });
      default:
        errors.push(route.request().url());
        return route.abort();
    }
  });
  await page.clock.install();
  await page.goto(origin + "/dearbuild" + (navigation ? "#with-navigation" : ""));
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  let index = 0;
  async function next<T extends ChatRequest["action"]>(action: T) {
    if (requests.length <= index) {
      await once(events, "request", { signal: AbortSignal.timeout(6500) }).catch(() => {
        throw Error("No " + action + " request at position " + (index + 1));
      });
    }
    const route = requests[index++];
    const request = route.request();
    assert.equal(request.method(), "POST");
    assert.equal(await request.headerValue("origin"), origin);
    assert.equal(await request.headerValue("content-type"), "application/json");
    const input = chatRequest.parse(request.postDataJSON());
    assert.equal(input.action, action);
    return {
      input: input as Extract<ChatRequest, { action: T }>,
      send: (value: ChatSnapshot) => route.fulfill({ json: value }),
      fail: (status: number) => route.fulfill({ status, json: { error: "Ask AI unavailable" } }),
      disconnect: () => route.abort(),
    };
  }
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
  return { page, button, next, work, count: () => requests.length };
}

function snapshot(send?: Send, turns: Turn[] = [], online = true): ChatSnapshot {
  return {
    online, models: online ? models : [],
    threads: send ? [{
      id: send.threadId, title: "Video import plan", app: send.app, model: send.model,
      productId: send.product?.id ?? null, updated: timestamp,
    }] : [],
    thread: send && turns.length ? { id: send.threadId, turns } : null,
  };
}

function turn(send: Send, answer: string | null): Turn {
  return { id: send.turnId, question: send.question, answer, status: answer === null ? "queued" : "answered", created: timestamp };
}

test("New questions and plans prefer Astra regardless of the model list order", async t => {
  const { page, button, next, count } = await openChat(t, 390);
  await (await next("list")).send({...snapshot(),models:["gpt-6.2-sol","gpt-6.3-astra"],routes:["sol-medium","astra-high"]});
  const chat = page.getByRole("combobox",{name:"Ask AI model"});
  const mode = page.getByRole("combobox",{name:"Task mode"});
  await chat.waitFor();
  assert.equal(await chat.inputValue(),"gpt-6.3-astra");
  await chat.selectOption("gpt-6.2-sol");
  await page.getByRole("textbox",{name:"Question",exact:true}).fill("https://estio.co/admin/platform\nImprove the mobile overview.");
  for (const choice of ["review","auto"]) {
    await mode.selectOption(choice);
    await page.getByText("Planner · Astra 6.3 · high",{exact:true}).waitFor({timeout:3000});
    assert.ok(await button(choice==="review"?"Create plan":"Start autonomous task").isEnabled());
  }
  await mode.selectOption("ask");
  assert.equal(await chat.inputValue(),"gpt-6.2-sol");
  assert.equal(count(),1);
});

test("Home can recover the Mac connection without sending or losing the phone draft", async t => {
  const { page, button, next, count } = await openChat(t, 390);
  const draft = "https://estio.co/admin/platform\nMake this work on phones.";
  await (await next("list")).send({ ...snapshot(undefined, [], false), routes: [] });
  const question = page.getByRole("textbox", { name: "Question", exact: true });
  await question.fill(draft);
  const check = button("Check connection");
  await check.press("Enter");
  await (await next("list")).disconnect();
  await page.getByText(/Couldn’t check the Mac connection/).waitFor();
  await check.press("Enter");
  await (await next("list")).send({ ...snapshot(), routes: ["astra-high"] });
  await page.getByRole("combobox", { name: "Task mode" }).selectOption("review");
  assert.ok(await button("Create plan").isEnabled());
  assert.equal(await check.count(), 0);
  assert.equal(await question.inputValue(), draft);
  assert.equal(count(), 3);
});

test("the Home composer sends only on request and Chats keeps the original edition and model", { timeout: 90_000 }, async t => {
  const { page, button, next, count } = await openChat(t, 390);
  const question = page.getByRole("textbox", { name: "Question" });
  await (await next("list")).send(snapshot(undefined, [], false));
  await question.fill(firstQuestion);
  assert.equal(await button("Send question").isDisabled(), true);
  await button("Settings").press("Enter");
  await page.getByText("Mac offline", { exact: true }).waitFor();
  await button("Check connection").and(page.locator(":enabled")).press("Enter");
  await (await next("list")).send(snapshot());
  await page.getByRole("combobox", { name: "Model for new chats" }).selectOption(models[0]);
  await button("Home").press("Enter");
  assert.equal(await question.inputValue(), firstQuestion);
  const edition = page.getByRole("combobox", { name: "Chat edition" });
  assert.equal(await button("Send question").isEnabled(), true);
  await button("Send question").and(page.locator(":enabled")).press("Enter");
  assert.ok(await edition.evaluate(el => el === document.activeElement));
  for (const input of ["https://estio.co.evil.example", "https://substo.com@other.example", "https://other.example/?url=https://estio.co",
    "https://estio.co/ https://substo.com/"]) {
    await question.fill(input);
    assert.equal(await edition.inputValue(), "");
  }
  await question.fill("https://substo.com/admin/platform");
  assert.equal(await edition.inputValue(), "substo");
  await edition.selectOption("estio");
  await question.fill("https://substo.com/");
  assert.equal(await edition.inputValue(), "estio");
  await question.fill(firstQuestion);
  assert.equal(count(), 2);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await button("Send question").and(page.locator(":enabled")).press("Enter");
  const sent = await next("send");
  assert.partialDeepStrictEqual(sent.input, {
    question: firstQuestion, app: "estio", product: { id: product.id, revision: product.revision }, model: models[0], previous: null,
  });
  await sent.send(snapshot(sent.input, [turn(sent.input, null)]));
  await page.getByText("Waiting for the Mac…").waitFor();
  assert.equal(await question.inputValue(), "");

  await button("Settings").press("Enter");
  await page.getByRole("combobox", { name: "Model for new chats" }).selectOption(models[1]);
  await page.getByRole("combobox", { name: "Workspace edition" }).selectOption("substo");
  await button("Change product").and(page.locator(":enabled")).press("Enter");
  await page.clock.runFor(3500);
  const check = await next("read");
  assert.equal(check.input.threadId, sent.input.threadId);
  const answered = turn(sent.input, "Reuse the source and preserve the notes.");
  await check.send(snapshot(sent.input, [answered]));
  await button("Home").press("Enter");
  await page.getByText(answered.answer!, { exact: true }).waitFor();
  await page.clock.fastForward(95_000);
  assert.equal(count(), 4);

  await button("Chats").press("Enter");
  const row = button(/^Video import plan/);
  await row.press("Enter");
  const opened = await next("read");
  await opened.send(snapshot(sent.input, [answered]));
  await page.waitForFunction(() => document.activeElement?.textContent === "Video import plan");
  const reply = page.getByRole("textbox", { name: "Reply" });
  await reply.fill("  What should the owner see?  ");
  await button("Send reply").and(page.locator(":enabled")).press("Enter");
  const replied = await next("send");
  assert.partialDeepStrictEqual(replied.input, {
    threadId: sent.input.threadId, previous: sent.input.turnId, model: models[0], app: "estio",
    product: null, question: "  What should the owner see?  ",
  });
  assert.notEqual(replied.input.turnId, sent.input.turnId);
  await replied.fail(409);
  const refreshed = await next("read");
  assert.equal(refreshed.input.threadId, sent.input.threadId);
  const external = { ...answered, id: "31943567-3535-449e-87b4-9a7fb638f5a1", question: "Another session changed this chat." };
  await refreshed.send(snapshot(sent.input, [answered, external]));
  await page.getByText(/conversation or product changed/).waitFor();
  assert.equal(await reply.inputValue(), "  What should the owner see?  ");
  await button("Send reply").and(page.locator(":enabled")).press("Enter");
  const followup = await next("send");
  assert.equal(followup.input.previous, external.id);
  await followup.send(snapshot(sent.input, [answered, external, turn(followup.input, null)]));
  await page.getByText("Waiting for the Mac…").waitFor();
  await page.clock.fastForward(125_000);
  await button("Check for answer").waitFor();
  assert.equal(await button("Check latest update").count(), 0);
  assert.equal(count(), 8);
  await button("Check for answer").press("Enter");
  await (await next("read")).send(snapshot(sent.input, [answered, external, {...turn(followup.input,null),status:"blocked"}]));
  await page.getByText("T3 did not receive this question. You can ask again from Home.").waitFor();
  assert.equal(await button("Check for answer").count(),0);
  assert.equal(count(),9);
  await button("Back to chats").press("Enter");
  await page.waitForFunction(() => document.activeElement?.textContent?.includes("Video import plan"));
});

test("Home and Chats check an uncertain answer without resending the question", async t => {
  const { page, button, next, count } = await openChat(t, 390);
  await (await next("list")).send(snapshot());
  await button("Settings").press("Enter");
  await page.getByRole("combobox", { name: "Model for new chats" }).selectOption(models[0]);
  await button("Home").press("Enter");
  await page.getByRole("combobox", { name: "Chat edition" }).selectOption("estio");
  const field = page.getByRole("textbox", { name: "Question" });
  await field.fill(firstQuestion);
  await button("Send question").press("Enter");
  const {input,send} = await next("send");
  const waiting = snapshot(input, [{...turn(input,null),status:"uncertain"}]);
  await send(waiting);
  await button("Check for answer").waitFor();
  await field.fill("Keep this draft");
  await button("Check for answer").press("Enter");
  const check = await next("read");
  assert.equal(check.input.threadId,input.threadId);
  await check.send(waiting);
  await button("Chats").press("Enter");
  await button(/^Video import plan/).and(page.locator(":enabled")).press("Enter");
  await (await next("read")).send(waiting);
  await button("Check for answer").and(page.locator(":enabled")).press("Enter");
  const retry = await next("read");
  assert.equal(retry.input.threadId,input.threadId);
  await retry.send(snapshot(input,[turn(input,"Reuse the video and keep the original notes.")]));
  await page.getByText("Reuse the video and keep the original notes.").waitFor();
  await button("Home").press("Enter");
  assert.equal(await field.inputValue(),"Keep this draft");
  assert.equal(await button("Check for answer").count(),0);
  assert.equal(count(),5);
});

test("a missing receipt triggers reads and an explicit retry keeps its request IDs", { timeout: 60_000 }, async t => {
  const { page, button, next, count } = await openChat(t, 1440);
  await (await next("list")).fail(404);
  await button("Settings").press("Enter");
  await page.getByText(/To launch Ask AI/).waitFor();
  await button("Check connection").and(page.locator(":enabled")).press("Enter");
  await (await next("list")).send(snapshot());
  await page.getByRole("combobox", { name: "Model for new chats" }).selectOption(models[0]);
  await button("Chats").press("Enter");
  await page.getByText("No conversations yet", { exact: true }).waitFor();
  await button("Home").press("Enter");
  await page.getByRole("combobox", { name: "Chat edition" }).selectOption("substo");
  await button(/^Remove product context/).press("Enter");
  const question = page.getByRole("textbox", { name: "Question" });
  await question.fill(firstQuestion);
  await button("Send question").and(page.locator(":enabled")).press("Enter");
  const sent = await next("send");
  assert.equal(sent.input.product, null);
  await sent.disconnect();
  const check = await next("read");
  assert.equal(check.input.threadId, sent.input.threadId);
  await check.fail(409);
  await (await next("list")).send(snapshot());
  await page.getByText(/latest check did not find your question/).waitFor();
  assert.equal(await question.inputValue(), firstQuestion);
  await page.clock.fastForward(95_000);
  assert.equal(count(), 5);
  assert.ok(await button("Send question").isDisabled());
  await button("Check connection").press("Enter");
  await (await next("list")).send(snapshot());
  assert.equal(await question.inputValue(),firstQuestion);
  await button("Send question").and(page.locator(":enabled")).press("Enter");
  const retry = await next("send");
  assert.deepEqual(retry.input, sent.input);
  await question.fill("Draft for another question");
  await retry.send(snapshot(sent.input, [turn(sent.input, "Separate the import from its notes.")]));
  await page.getByText("Separate the import from its notes.").waitFor();
  assert.equal(await question.inputValue(), "Draft for another question");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 1440);
  await button("Chats").press("Enter");
  await button(/^Video import plan/).press("Enter");
  await (await next("read")).fail(403);
  await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
  assert.doesNotMatch(await page.locator("body").innerText(), /Separate the import|Draft for another question/);
});

test("a timed-out send stays blocked until a read confirms the saved question", { timeout: 60_000 }, async t => {
  const { page, button, next, count } = await openChat(t, 390);
  await (await next("list")).send(snapshot());
  await button("Settings").press("Enter");
  await page.getByRole("combobox", { name: "Model for new chats" }).selectOption(models[0]);
  await button("Home").press("Enter");
  await page.getByRole("combobox", { name: "Chat edition" }).selectOption("estio");
  const question = page.getByRole("textbox", { name: "Question" });
  await question.fill(firstQuestion);
  await button("Send question").and(page.locator(":enabled")).press("Enter");
  const sent = await next("send");
  await page.clock.runFor(12_100);
  const check = await next("read");
  assert.equal(check.input.threadId, sent.input.threadId);
  await check.disconnect();
  await page.getByText(/send result is unknown/).waitFor();
  assert.equal(await button("Send question").isDisabled(), true);
  await page.clock.fastForward(95_000);
  assert.equal(count(), 3);
  await button("Chats").press("Enter");
  await button("Check sent question").press("Enter");
  const recovered = await next("read");
  assert.equal(recovered.input.threadId, sent.input.threadId);
  await recovered.send(snapshot(sent.input, [turn(sent.input, "The original question was saved.")]));
  await button("Home").press("Enter");
  await page.getByText("The original question was saved.").waitFor();
  assert.equal(await question.inputValue(), "");
  assert.equal(count(), 4);
});

function otherDeviceTask(): ChatSnapshot {
  return {
    ...snapshot(undefined, [], false), routes: [],
    threads: [{ id: crypto.randomUUID(), title: "Platform overview", app: "estio", model: models[0],
      productId: null, updated: timestamp, task: { state: "running", label: "Waiting for a Mac update" } }],
  };
}

test("Work checks the Mac before expiry and recovers a pending finish without replaying it",async t=>{
  const {page,button,next,count}=await openChat(t,390,true);
  const id="mcp:launch:"+"b".repeat(64), title="Finish this record";
  const knowledge={updated:timestamp,analyzed:timestamp,runs:27,messages:4,ownerMessages:1,partial:false,
    model:"gpt-6.2-sol",intent:{position:0,text:"Check the layout"},decisions:[],stages:[],open:[],outcomes:[],
    coverage:{source:5,owner:1,assistant:3,agent:1,system:0,excluded:1,included:4,shortened:0,
      section:2,sections:2,fingerprint:"a".repeat(64),unmatched:[],limited:false,releases:[],commits:[]}};
  const row={threadId:id,revision:crypto.randomUUID(),app:"estio",note:"",outcome:"open",knowledge,
    requested:null,analysis:null,checked:timestamp,snapshot:{
      environment:crypto.randomUUID(),title,model:"astra",branch:null,status:"completed",pending:0,
      runs:27,settled:false,snoozed:false,updated:timestamp}};
  const item={id,title,source:"external",state:"finished",settled:false,updated:timestamp,version:"a".repeat(64)};
  const live:ChatSnapshot={...snapshot(),routes:["astra-high"],relayRemainingMs:45000};
  let submissions=0, settled=false;
  await page.route(endpoint,route=>{
    const {action,command}=route.request().postDataJSON();
    if(action==="tracked" && command.kind==="detail" && command.threadId===id)
      return route.fulfill({json:{state:"none",updated:null,page:null,count:0,omitted:0,links:null}});
    if(action==="tracked" && command.kind==="list")
      return route.fulfill({json:[{...row,snapshot:{...row.snapshot,settled}}]});
    if(action!=="threads") return route.fallback();
    if(command.kind==="finish") {
      assert.equal(command.background,false);
      assert.equal(command.id,id);
      submissions++;
    }
    else if(!["read","scan"].includes(command.kind)) return route.fulfill({status:403});
    return route.fulfill({json:{revision:crypto.randomUUID(),pending:!!submissions&&!settled,
      checked:timestamp,result:settled?"verified":null,apps:[],items:[{...item,settled}]}});
  });
  await (await next("list")).send(live);
  await page.getByLabel("Workspace edition").selectOption("estio");
  await button("Work").click();
  // The initial T3 scan also refreshes the session.
  await (await next("list")).send(live);
  await button(new RegExp(title)).click();
  const finish=button("Finish & settle");
  await finish.and(page.locator(":enabled")).waitFor();
  await page.clock.runFor(35000);
  await (await next("list")).send(live);
  await page.clock.runFor(11000);
  await finish.press("Enter");
  const dialog=page.getByRole("dialog",{name:"Finish & settle"});
  await dialog.getByRole("button",{name:"Finish & settle",exact:true}).press("Enter");
  await page.getByText("The Mac is checking T3 before settlement.").waitFor();
  await page.clock.runFor(22000);
  await (await next("list")).send({...snapshot(undefined,[],false),routes:[]});
  await page.getByText("Settlement is unconfirmed. Check the Mac connection before trying again.").waitFor();
  assert.ok(await finish.isDisabled());
  await button("Home").click();
  const before=count();
  await page.clock.runFor(31000);
  assert.equal(count(),before,"No Work connection checks while away");
  await button("Work").click();
  await finish.and(page.locator(":disabled")).waitFor();
  settled=true;
  await page.clock.runFor(31000);
  await (await next("list")).send(live);
  await page.getByRole("heading",{name:"Settled",exact:true}).waitFor();
  assert.equal(submissions,1);
});

test("Work keeps saved T3 threads available during a missed heartbeat without sending work",async t=>{
  const {page,button,next,count}=await openChat(t,390,true);
  const threadId=crypto.randomUUID();
  const appId=crypto.randomUUID();
  const reads:string[]=[];
  let failed=false;
  const data={revision:crypto.randomUUID(),pending:false,checked:timestamp,result:null,
    apps:[{id:appId,title:"Other device",app:"estio",kind:"task"}],
    items:[{id:appId,title:"Other device",source:"app",state:"finished",
      settled:false,updated:timestamp,version:"a".repeat(64)}]};
  await page.route(endpoint,route=>{
    const {action,command}=route.request().postDataJSON();
    if(action!=="tracked" && action!=="threads") return route.fallback();
    if(action==="tracked" && command.kind==="recent") return route.fulfill({json:[]});
    if(action==="tracked" && command.kind==="detail" && command.threadId===threadId)
      return route.fulfill({json:{state:"none",updated:null,page:null,count:0,omitted:0,links:null}});
    reads.push(action+"."+command.kind);
    if(action==="threads" && command.kind==="read") return route.fulfill({json:data});
    if(action==="tracked" && command.kind==="list") return route.fulfill({json:[{
      threadId,revision:crypto.randomUUID(),analysis:failed?"failed":null,app:"project",note:"Check the heading",outcome:"open",
      requested:null,checked:timestamp,snapshot:{
        environment:crypto.randomUUID(),title:"Saved on the Mac",model:"gpt-6.2-sol",branch:null,
        status:"completed",pending:0,runs:2,settled:false,snoozed:false,updated:timestamp,
        context:{run:2,partial:false,estio:"returned"}
      }
    }]});
    return route.fulfill({status:403,json:{}});
  });
  await (await next("list")).send({...snapshot(undefined,[],false),routes:[]});
  await page.getByLabel("Workspace edition").selectOption("estio");
  await button("Work").click();
  await button(/Saved on the Mac/).waitFor();
  await page.getByText("Other device",{exact:true}).waitFor();
  await page.getByText(/Showing saved T3 status/).waitFor();
  await button("Board").click();
  await button(/Saved on the Mac/).click();
  await page.getByText("Thread details and settings").click();
  await page.getByText("DearBuild context · Run 2 · Context returned").waitFor();
  assert.ok(await button("Check T3 status").isDisabled());
  await page.keyboard.press("Escape");
  await page.getByText("Continue work or add a note").click();
  assert.equal(await page.getByLabel("Next step").inputValue(),"Check the heading");
  await page.keyboard.press("Escape");
  await page.clock.runFor(65000);
  assert.deepEqual(reads.sort(),["threads.read","tracked.list"]);
  assert.equal(count(),1);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await button(/Back to Work/).click();
  await button(/Saved on the Mac/).waitFor();
  failed=true;
  await page.evaluate(id=>{location.hash="#!work/"+id;},threadId);
  await page.getByText("The last check failed. Earlier results are saved.").waitFor();
  assert.ok(await button("Process next").isDisabled());
  assert.ok(await button("Finish & settle").isDisabled());
  assert.deepEqual(reads.sort(),["threads.read","tracked.list","tracked.list"]);
  await button("Check connection").click();
  await (await next("list")).fail(403);
  await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
  assert.equal(await page.getByText(/Saved on the Mac/).count(),0);
});

test("Work checks a task changed on another device without waiting for T3 or repeating the request", async t => {
  const { page, button, next, count } = await openChat(t, 390, true);
  const old: ChatSnapshot = { ...otherDeviceTask(), online: true, routes: ["astra-high"] };
  const task = old.threads[0];
  await page.route(endpoint, route => {
    const { action, command } = route.request().postDataJSON();
    if (action === "tracked" && command.kind === "list") return route.fulfill({ json: [] });
    if (action === "threads" && command.kind === "scan") return route.fulfill({ json: {
      revision: crypto.randomUUID(), pending: true, checked: timestamp, result: null,
      apps: [{ id: task.id, title: task.title, app: task.app, kind: "task" }],
      items: [{ id: task.id, title: task.title, source: "app", state: "finished",
        settled: false, updated: timestamp, version: "a".repeat(64) }],
    } });
    return route.fallback();
  });
  await (await next("list")).send({ ...old, threads: [{ ...task,
    task: { state: "attention", label: "Review deployment request" } }] });
  await page.getByLabel("Workspace edition").selectOption("estio");
  await button("Work").click();
  const check = await next("list");
  await check.send({ ...old, threads: [{ ...task, updated: "2026-12-20T13:02:00.000Z",
    task: { state: "running", label: "Awaiting publication", awaitingPublication: true } }] });
  await page.getByText("Awaiting publication", { exact: true }).waitFor();
  assert.equal(await page.getByText("Review deployment request", { exact: true }).count(), 0);
  await page.getByText("Checking T3…", { exact: true }).waitFor();
  const row=button(/Platform overview.*Awaiting publication/);
  await row.press("Enter");
  await button("Open chat").waitFor();
  const read=await next("read");
  assert.equal(read.input.threadId,task.id);
  const turns:Turn[] = (["implement","verify","verify"] as const).map((stage,i)=>({
    id:crypto.randomUUID(),question:task.title,answer:"Report",status:"answered",created:timestamp,
    workflow:{stage,options:{execution:"adaptive",mode:i===2?"review":"auto",push:i!==2,models:defaults},
      route:"sol-low",automatic:i!==2,index:0,steps:[{title:"Layout",difficulty:"easy"}],head:"a".repeat(40),
      result:{ok:i!==1,what:"Mobile layout",why:"Fit phones",how:"Stack cards",checks:"Check "+i,steps:[]}}
  }));
  await read.send({...old,thread:{id:task.id,turns}});
  const history=page.getByRole("region",{name:"Task history"});
  await history.getByText(/Owner review · Started in Autonomous/).waitFor();
  await history.getByText("Stage · Verify · 0 follow-ups").waitFor();
  await history.getByText("Passed · Mobile layout").waitFor();
  await history.getByText("Last reported change").press("Enter");
  await history.getByText("Conversation",{exact:true}).press("Enter");
  await history.getByText("DearBuild · Report",{exact:true}).waitFor();
  await history.getByText("2 verification attempts · Latest passed",{exact:true}).waitFor();
  await history.getByText("Verify · Failed").click();
  await history.getByText(/Check 1/).waitFor();
  await history.getByText("Verify · Passed").waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const refreshHistory=button("Refresh task history");
  await refreshHistory.press("Enter");
  const pendingHistory=await next("read");
  await page.getByText("Loading task history…").waitFor();
  assert.ok(await refreshHistory.evaluate(el=>el===document.activeElement));
  // A revised plan can keep the same head. Its checks have not run yet.
  const revised:Turn={...turns[2],id:crypto.randomUUID(),workflow:{...turns[2].workflow!,stage:"plan",revising:true}};
  await pendingHistory.send({...old,thread:{id:task.id,turns:[...turns,revised]}});
  await history.getByText("2 verification attempts",{exact:true}).waitFor();
  await history.getByText(/1 follow-up$/).waitFor();
  assert.equal(await history.getByText(/Latest passed/).count(),0);
  assert.ok(await refreshHistory.evaluate(el=>el===document.activeElement));
  await refreshHistory.press("Enter");
  await (await next("read")).send({...old,thread:{id:crypto.randomUUID(),turns}});
  await page.getByText(/Couldn’t load task history/).waitFor();
  assert.equal(await history.count(),0);
  assert.ok(await refreshHistory.evaluate(el=>el===document.activeElement));
  assert.equal(await page.getByText("Run finished", { exact: true }).count(), 0);
  await button(/Back to Work/).click();
  assert.ok(await row.evaluate(el=>el===document.activeElement));
  await button("Board").click();
  await page.getByText("Awaiting publication", { exact: true }).waitFor();
  assert.equal(count(), 5);
  await page.setViewportSize({width:1280,height:840});
  await row.click();
  const head="a".repeat(40);
  const shipped:Turn={...turns[2],id:crypto.randomUUID(),workflow:{...turns[2].workflow!,stage:"ship"}};
  await (await next("read")).send({...old,thread:{id:task.id,turns:[...turns,shipped],
    publication:{head,revision:"b".repeat(40),included:"no",at:timestamp}}});
  await history.getByText(/Outside the current release/).waitFor();
  await history.getByText(/Owner review · Started in Autonomous/).waitFor();
  await history.getByText("Stage · Request deployment · 0 follow-ups").waitFor();
  await history.getByText("Requested · Mobile layout").waitFor();
  await history.getByText("Last reported change").press("Enter");
  await history.getByText("Conversation",{exact:true}).press("Enter");
  await history.getByText("DearBuild · Report",{exact:true}).waitFor();
  await history.getByText("2 verification attempts · Latest passed",{exact:true}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await button("Refresh task history").click();
  await (await next("read")).fail(403);
  await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
  assert.equal(await page.getByText(/Mobile layout|Platform overview/).count(),0);
});

test("reopening Home during a missed heartbeat finds the plan without another submission", async t => {
  const { page, button, next, count } = await openChat(t, 390, true);
  const data = otherDeviceTask();
  await (await next("list")).send(data);
  await button(/Platform overview.*Waiting for a Mac update/).waitFor();
  const draft = page.getByRole("textbox", { name: "Question", exact: true });
  await draft.fill("Keep my new idea");
  await page.clock.runFor(30_000);
  const status = await next("list");
  assert.deepEqual(status.input, { action: "list" });
  await status.send({ ...snapshot(), routes: ["sol-medium"], threads: [
    { ...data.threads[0], task: { state: "attention", label: "Review plan and models" } }
  ] });
  await button(/Platform overview.*Review plan and models/).waitFor();
  assert.equal(await draft.inputValue(), "Keep my new idea");
  await page.clock.runFor(120_000);
  assert.equal(count(), 2);
});

test("an explicit open takes priority over a slow Mac status check", async t => {
  const { page, button, next, count } = await openChat(t, 390, true);
  const data = otherDeviceTask();
  await (await next("list")).send({ ...data, busy: true });
  const open = button(/Platform overview.*Waiting for a Mac update/);
  await open.waitFor();
  await page.clock.runFor(12_000);
  const late = await next("list");
  assert.ok(await open.isEnabled());
  await open.click();
  const detail = await next("read");
  assert.equal(detail.input.threadId, data.threads[0].id);
  await detail.fail(403);
  await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
  await late.send(data);
  assert.equal(await open.count(), 0);
  assert.equal(count(), 3);
});

test("status checks back off, stop after three failures and accept a manual retry", { timeout: 25_000 }, async t => {
  const { page, button, next, count } = await openChat(t, 390, true);
  const data = otherDeviceTask();
  await (await next("list")).send(data);
  await button(/Platform overview.*Waiting for a Mac update/).waitFor();
  await button("Chats").click();
  for (const delay of [30_000, 60_000, 120_000]) {
    await page.clock.runFor(delay - 1);
    const before = count();
    await page.clock.runFor(1);
    const check = await next("list");
    assert.equal(count(), before + 1);
    const failure = page.waitForEvent("requestfailed", request => request.url() === endpoint);
    await check.disconnect();
    await failure;
    // Flush the fetch continuation while the browser clock stays paused.
    await page.evaluate(() => document.readyState);
  }
  await page.getByText(/Couldn’t update these results/).waitFor();
  await page.clock.runFor(180_000);
  assert.equal(count(), 4);
  await button("Check again").click();
  await (await next("list")).send(snapshot());
  await page.getByText("No conversations yet").waitFor();
  assert.equal(count(), 5);
});

test("a delayed Ask-only summary cannot expose a stale question and a denied check clears Home", async t => {
  const { page, button, next, count } = await openChat(t, 390, true);
  const data = otherDeviceTask();
  await (await next("list")).send({ ...data, threads: [{ ...data.threads[0], task: undefined, pending: "delayed" }] });
  await button(/Waiting for a Mac update.*Platform overview/).waitFor();
  assert.equal(await button(/Answer in DearBuild/).count(), 0);
  await page.clock.runFor(30_000);
  await (await next("list")).fail(403);
  await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
  assert.equal(await page.getByText(/Platform overview/).count(), 0);
  await page.clock.runFor(120_000);
  assert.equal(count(), 2);
});

test("a completed plan rechecks an expired heartbeat once without sending another turn", async t => {
  const { page, button, next, count } = await openChat(t, 390);
  await (await next("list")).send(snapshot());
  await page.getByRole("combobox", { name: "Chat edition" }).selectOption("estio");
  await page.getByRole("combobox", { name: "Ask AI model" }).selectOption(models[0]);
  await page.getByRole("textbox", { name: "Question" }).fill(firstQuestion);
  await button("Send question").click();
  const sent = await next("send");
  await sent.send(snapshot(sent.input, [turn(sent.input, null)]));
  await page.getByText("Waiting for the Mac…").waitFor();
  await page.clock.runFor(3500);
  const completed = turn(sent.input, "Studio header plan");
  await (await next("read")).send(snapshot(sent.input, [completed], false));
  await page.getByText("Studio header plan", { exact: true }).waitFor();
  await page.clock.runFor(12000);
  await (await next("list")).send(snapshot(sent.input));
  await page.getByText("New chat uses " + models[0] + ".", { exact: true }).waitFor();
  await page.clock.runFor(30000);
  assert.equal(count(), 4);
  assert.ok(await page.getByText("Studio header plan", { exact: true }).isVisible());
});

test("the phone recovers a dropped status read and rechecks access on return without another send", async t => {
  const { page, button, next, count } = await openChat(t, 390);
  await (await next("list")).send(snapshot());
  await page.getByRole("combobox", { name: "Chat edition" }).selectOption("estio");
  await page.getByRole("combobox", { name: "Ask AI model" }).selectOption(models[0]);
  const question = page.getByRole("textbox", { name: "Question" });
  await question.fill(firstQuestion);
  await button("Send question").click();
  const sent = await next("send");
  await sent.send(snapshot(sent.input, [turn(sent.input, null)]));
  await page.getByText("Waiting for the Mac…").waitFor();
  await question.fill("Keep this draft");
  await page.clock.runFor(3500);
  await (await next("read")).disconnect();
  await button("Check latest update").waitFor();
  await page.clock.runFor(4000);
  assert.equal(count(), 3);
  await page.clock.runFor(2500);
  const retry = await next("read");
  assert.equal(retry.input.threadId, sent.input.threadId);
  await retry.send(snapshot(sent.input, [turn(sent.input, "The original answer")]));
  await page.getByText("The original answer", {exact:true}).waitFor();
  assert.equal(await button("Check latest update").count(), 0);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  const back = await next("read");
  assert.equal(back.input.threadId, sent.input.threadId);
  await back.send(snapshot(sent.input, [turn(sent.input,"The original answer"),
    { ...turn(sent.input, "Another device continued"), id: crypto.randomUUID() }]));
  await page.getByText("Another device continued", {exact:true}).waitFor();
  assert.equal(await question.inputValue(), "Keep this draft");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await (await next("read")).fail(403);
  await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
  assert.equal(await question.count(), 0);
  assert.equal(await page.getByText("Another device continued").count(), 0);
  assert.equal(count(), 6);
});

test("Home follows a release after reload and shows its outcome without sending a task", async t => {
  const { page, button, next, count } = await openChat(t, 390, true);
  const input:Send={action:"send", threadId:crypto.randomUUID(), turnId:crypto.randomUUID(),
    question:"Review the platform", model:models[0], app:"estio", product:null, previous:null};
  const item = snapshot(input).threads[0];
  const change = { thread:item.id, app:input.app, at:timestamp, revision:"a".repeat(40),
    what:"Mobile layout", why:"Keep headings visible", how:"Group related fields", checks:"Phone and desktop" };
  const pending:ChatSnapshot = { ...snapshot(), routes:["sol-high"],
    threads:[{...item,task:{state:"running",label:"Awaiting publication",awaitingPublication:true}}],
    changes:[] };
  await (await next("list")).send(pending);
  const active = page.getByRole("region",{name:"Active tasks"});
  await active.getByText("Awaiting publication").waitFor();
  const question = page.getByRole("textbox",{name:"Question",exact:true});
  await question.fill("Keep my unsent question");
  await page.clock.runFor(61_000);
  await (await next("list")).send({...pending,
    threads:[{...item,task:{state:"done",label:"Published"}}],
    changes:[{...change,state:"published",publishedIn:"b".repeat(40),serving:true}] });
  const published = button(/Published · Video import plan/);
  await published.waitFor();
  assert.equal(await active.count(),0);
  assert.equal(await question.inputValue(),"Keep my unsent question");
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  await page.clock.runFor(180_000);
  assert.equal(count(),2);
  await published.press("Enter");
  const read = await next("read");
  assert.equal(read.input.threadId,item.id);
  await read.fail(403);
  await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
  assert.equal(count(),3);
});

async function openHandoff(t: TestContext) {
  const ui = await openChat(t, 390);
  const input:Send={action:"send", threadId:crypto.randomUUID(), turnId:crypto.randomUUID(),
    question:"Publish the approved change", model:models[0], app:"estio", product:null, previous:null};
  const head="a".repeat(40);
  const receipt:Turn={...turn(input,"Release requested"),workflow:{
    stage:"ship", automatic:false, route:"sol-high",head, index:0, steps:[],
    options:{mode:"review",execution:"adaptive",push:false,models:{
      plan:"sol-medium",easy:"sol-low",standard:"astra-low",hard:"astra-high",verify:"sol-high"}},
    result:{ok:true,what:"Requested release",why:"Approved",how:"Keeper",checks:"Waiting",steps:[]}
  }};
  const pending:ChatSnapshot={...snapshot(input,[receipt]),routes:["sol-high"],changes:[]};
  const approved:ChatSnapshot={...pending,thread:{...pending.thread!,publication:{
    head,revision:"b".repeat(40),at:timestamp,included:"yes"}}};
  await (await ui.next("list")).send({...pending,thread:null});
  await ui.button("Chats").click();
  await ui.button(/^Video import plan/).click();
  await (await ui.next("read")).send(pending);
  const region = ui.page.getByRole("region",{name:"Release status"});
  await region.getByText(/Checking for publication every minute/).waitFor();
  const check=async()=>{
    await ui.page.clock.runFor(61_000);
    const status=await ui.next("read");
    assert.equal(status.input.threadId,input.threadId);
    return status;
  };
  return {...ui,region,check,pending,approved};
}

test("a dropped release check recovers the exact published head without replaying the request",async t=>{
  const {check,region,page,count,approved}=await openHandoff(t);
  await (await check()).disconnect();
  await region.getByText(/Couldn’t check publication/).waitFor();
  await (await check()).send(approved);
  await region.getByText("Published in bbbbbbbbbbbb").waitFor();
  await page.clock.runFor(180_000);
  assert.equal(count(),4);
});

test("automatic release checks stop on an unexpected turn and protect a revoked workspace",async t=>{
  const {check,region,page,count,button,next,approved}=await openHandoff(t);
  const swapped=structuredClone(approved);
  swapped.thread!.turns[0].id=crypto.randomUUID();
  await (await check()).send(swapped);
  await region.getByText(/Automatic checks stopped/).waitFor();
  assert.equal(await region.getByText(/Published in/).count(),0);
  await page.clock.runFor(180_000);
  assert.equal(count(),3);
  await button("Refresh task").click();
  await (await next("read")).fail(403);
  await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
  assert.equal(await region.count(),0);
});

test("a release check loses to manual refresh and a delayed response cannot replace newer evidence",async t=>{
  const {check,region,button,next,approved,pending}=await openHandoff(t);
  const older=await check();
  await button("Refresh task").click();
  await (await next("read")).send(approved);
  await region.getByText("Published in bbbbbbbbbbbb").waitFor();
  await older.send(pending);
  await region.getByText("Published in bbbbbbbbbbbb").waitFor();
});

test("the release timer expires without a write and revocation also closes an automatic read",async t=>{
  const {page,region,count,button,check}=await openHandoff(t);
  await page.clock.fastForward(46*60_000);
  await region.getByText(/Automatic checks ended/).waitFor();
  assert.equal(count(),2);
  await button("Home").click();
  await button("Chats").click();
  await region.getByText(/Checking for publication every minute/).waitFor();
  await (await check()).fail(403);
  await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
  assert.equal(await region.count(),0);
});

test("Ask only formats a local file citation without activating model links on Home and in Chats", async t => {
  const { page, button, next, count } = await openChat(t, 390);
  await (await next("list")).send(snapshot());
  await page.getByRole("combobox",{name:"Chat edition"}).selectOption("estio");
  await page.getByRole("combobox",{name:"Ask AI model"}).selectOption(models[0]);
  await page.getByRole("textbox",{name:"Question",exact:true}).fill(firstQuestion);
  await button("Send question").click();
  const {input,send}=await next("send");
  const answer = [
    "The check kept **one source** at `abcd1234`.",
    "Source: [library-import.test.ts](/Users/test/Projects/example/lib/studio/library-import.test.ts:91)",
    "![external](https://example.invalid/pixel) [other](https://example.invalid/path)",
    "<button>Run code</button> [action](javascript:alert(1))",
  ].join("\n\n");
  const reply=snapshot(input,[turn(input,answer)]);
  await send(reply);
  async function check() {
    const article=page.getByRole("article").filter({hasText:"one source"});
    await article.waitFor();
    assert.doesNotMatch(await article.innerText(),/\/Users\/|\*\*one source/);
    assert.equal(await article.locator("strong").getByText("one source",{exact:true}).count(),1);
    assert.match(await article.innerText(),/library-import\.test\.ts:91/);
    assert.equal(await article.locator("a,img,script,iframe").count(),0);
    assert.equal(await article.getByRole("button",{name:"Run code"}).count(),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await check();
  await button("Chats").click();
  await button(/^Video import plan/).click();
  await (await next("read")).send(reply);
  await check();
  assert.equal(count(),3);
});

test("Only the cited decision shows its dated import check in a phone chat", async t => {
  const { page, button, next, count } = await openChat(t, 390);
  await (await next("list")).send(snapshot());
  await page.getByRole("combobox",{name:"Chat edition"}).selectOption("estio");
  await button(/^Remove product context/).click();
  await page.getByRole("combobox",{name:"Ask AI model"}).selectOption(models[0]);
  await page.getByRole("textbox",{name:"Question"}).fill(firstQuestion);
  await button("Send question").click();
  const {input,send}=await next("send");
  assert.equal(input.product,null);
  const decision={recordId:"duplicates",revision:2}, feedback={recordId:"original",revision:1};
  const guidance:NonNullable<Turn["guidance"]>={
    id:"pilot-20261220-studio-source-import",name:"Import video",app:"estio",match:"advisory",revision:1,
    rules:[
      {app:"estio",kind:"decision",text:"Review unrelated material.",decision:{...decision,recordId:"another"},feedback},
      {app:"estio",kind:"decision",text:"Reuse the original source.",decision,feedback},
    ],
    check:{scenario:"library-video-import",status:"sampled",checkedAt:timestamp,edition:"estio",scope:"estio",
      release:"a".repeat(40),test:"b".repeat(40),decision,feedback,
      criteria:{source:"reuse",notes:"unspecified",retry:"unspecified"},
      observed:{source:"reuse",notes:"retained",retry:"unchanged"}},
  };
  await send(snapshot(input,[{...turn(input,"Read the linked decision."),guidance}]));
  await page.getByText("Guidance used · Import video").press("Enter");
  const check=page.getByRole("region",{name:"Library import check"});
  await check.getByText("Matches the specified criteria").waitFor();
  assert.equal(await check.count(),1);
  assert.ok(await check.evaluate(el=>el.parentElement?.firstElementChild?.textContent==="Reuse the original source."));
  await check.getByText("Compare rule and result").press("Enter");
  await check.getByText("Result · Reused the source").waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  assert.equal(count(),2);
});

const releaseRow = {
  thread: null, app: "estio", state: "published", at: timestamp, revision: "a".repeat(40),
  what: "Updated search", why: "Find results", how: "Filter results", checks: "Checked search",
} as const;

const workRows = Array.from({ length: 16 }, (_, index) => ({
  title: "Delayed task " + (index + 1), updatedAt: new Date(timestamp).toISOString(),
  outcome: "Synthetic work", acceptance: ["Checked synthetic work"],
}));

async function sendWork(route: Route) {
  const lane = (status: string) => ({
    items: workRows.map(row => ({ ...row, status, title: row.title + " " + status })), more: false,
  });
  await route.fulfill({ json: { mode: "lookup-only", view: "work", app: "estio",
    attention: lane("review"), progress: lane("working"), blockers: lane("external-blocked"),
    results: lane("done") } });
}

const releaseSnapshot = (): ChatSnapshot => ({ ...snapshot(), routes: [], releaseHistoryPartial: true, changes: [
  { ...releaseRow, app: "platform" as const, publishedIn: "b".repeat(40) },
  { ...releaseRow, publishedIn: "c".repeat(40) },
  { ...releaseRow, app: "substo" as const },
  { ...releaseRow, app: "substo" as const, state: "requested" as const },
] });

for (const width of [390, 1280]) test(`Latest release stays visible after delayed Work rows at ${width}px`, async t => {
  const { page, button, next, work, count } = await openChat(t, width, true, true);
  await (await next("list")).send(releaseSnapshot());
  const latest = button("Latest release");
  await latest.waitFor();
  const edition = page.getByLabel("Workspace edition");
  await edition.selectOption("substo");
  await latest.waitFor({ state: "detached" });
  await edition.selectOption("estio");
  const question = page.getByRole("textbox", { name: "Question", exact: true });
  await question.fill(firstQuestion);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await latest.press("Enter");
  const heading = page.getByRole("heading", { name: "Recent changes" });
  await heading.waitFor();
  assert.ok(await heading.evaluate(h => h === document.activeElement));
  await sendWork(await work);
  await page.getByText("Delayed task 16 done", { exact: true }).first().waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollHeight > 3 * innerHeight));
  const release = page.getByRole("region", { name: "Recent changes" }).locator("summary");
  assert.equal(await release.count(), 1);
  await release.getByText(releaseRow.what, { exact: true }).waitFor();
  // The rows can be visible before Work's ResizeObserver restores the scroll position.
  await heading.evaluate(node => new Promise<void>(resolve => {
    const observer = new ResizeObserver(() => { observer.disconnect(); resolve(); });
    observer.observe(node);
  }));
  for (const target of [heading, release]) {
    const rect = await target.evaluate(node => ({ top: node.getBoundingClientRect().top,
      bottom: node.getBoundingClientRect().bottom, height: innerHeight }));
    assert.ok(rect.top >= 0 && rect.bottom <= rect.height, JSON.stringify(rect));
  }
  assert.ok(await heading.evaluate(h => h === document.activeElement));
  await button("Home").click();
  assert.equal(await question.inputValue(), firstQuestion);
  assert.equal(await edition.inputValue(), "estio");
  assert.equal(count(), 1);
});

for (const action of ["scroll", "leave Work", "ordinary Work"]) test(`Delayed Work rows respect ${action}`, async t => {
  const { page, button, next, work } = await openChat(t, 390, true, true);
  await (await next("list")).send(releaseSnapshot());
  await page.getByLabel("Workspace edition").selectOption("estio");
  const heading = page.getByRole("heading", { name: "Recent changes" });
  await button(action === "ordinary Work" ? "Work" : "Latest release").press("Enter");
  await heading.waitFor();
  const pending = await work;
  if (action === "leave Work") {
    await button("Home").click();
    await sendWork(pending);
    await button("Latest release").waitFor();
    assert.equal(await heading.count(), 0);
    assert.ok(await button("Home").evaluate(b => b === document.activeElement));
    return;
  }
  if (action === "scroll") {
    await page.keyboard.press("Control+Home");
    await page.waitForFunction(() => window.scrollY === 0, undefined, { polling: 20 });
  }
  await sendWork(pending);
  await page.getByText("Delayed task 16 done", { exact: true }).first().waitFor();
  assert.ok(await heading.evaluate(h => h.getBoundingClientRect().top >= innerHeight));
  assert.equal(await heading.evaluate(h => h === document.activeElement), action === "scroll");
});

test("Latest release checks a full summary in the selected edition and hides failed reads", async t => {
  const { page, button, next } = await openChat(t, 390, true);
  await (await next("list")).send({ ...snapshot(), routes: [], changes: Array(24).fill(releaseRow) });
  const edition = page.getByLabel("Workspace edition");
  const latest = button("Latest release");
  await edition.selectOption("substo");
  const scoped = await next("changes");
  assert.equal(scoped.input.app, "substo");
  assert.equal(await latest.count(), 0);
  await scoped.send({ ...snapshot(), history: { app: "substo", index: 0, version: "a".repeat(64), more: false },
    changes: [{ ...releaseRow, app: "both", publishedIn: "b".repeat(40) }] });
  await latest.waitFor();
  await edition.selectOption("estio");
  const failed = await next("changes");
  assert.equal(failed.input.app, "estio");
  await failed.fail(500);
  assert.equal(await latest.count(), 0);
});
