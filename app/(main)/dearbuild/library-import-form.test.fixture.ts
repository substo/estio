import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import type { Route } from "playwright";
import { input, type LibrarySubmission } from "@/lib/build/library-import-observation.test.fixture";
import { libraryBrowserStep } from "@/scripts/build/library-browser";
import { prepareWorkspace } from "./offline-browser";

// Keep Chrome and Next's POST handler on the same isolated database. Only the
// operator sees the second response. The form must recover it with the same key.
export async function libraryForm(t:TestContext, edition:"estio"|"substo", location:string, width:number) {
  const origin=edition==="estio" ? "https://estio.co" : "https://substo.com";
  const {browser,js,css}=await prepareWorkspace({
    launch:{channel:"chrome",args:["--disable-background-networking","--host-resolver-rules=MAP * ~NOTFOUND","--no-proxy-server"]},
    contents:`
      import {createRoot} from "react-dom/client";
      import {LibraryAddDialog} from "./app/(main)/studio/_components/library-add-dialog";
      window.dearBuildFixture={refreshes:0};
      createRoot(document.querySelector("#root")).render(<LibraryAddDialog locationId={${JSON.stringify(location)}} />);
    `,
  });
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:"block",offline:true});
  const page=await context.newPage();
  page.setDefaultTimeout(5000);
  const url=origin+"/studio/library";
  const endpoint=origin+"/api/studio/library/import";
  const buildId=edition==="estio" ? "sample_1" : "green";
  const requests:string[]=[];
  await context.route("**/*",route=>route.request().url()===url && route.request().isNavigationRequest()
    ? route.fulfill({contentType:"text/html",body:'<div id="root"></div>'})
    : route.abort());
  await page.goto(url);
  await page.addStyleTag({content:css});
  await page.addScriptTag({type:"module",content:js});
  const dialog=page.getByRole("dialog");
  const field=dialog.getByLabel("Source URL or @handle");
  const save=dialog.getByRole("button",{name:"Save and add another"});
  const transcriptions:string[]=[];
  function stub(name:string,exports:object) {
    const id=require.resolve(name), previous=require.cache[id];
    require.cache[id]={exports} as NodeModule;
    t.after(()=>{ if(previous) require.cache[id]=previous; else delete require.cache[id]; });
  }
  const submit:LibrarySubmission=async stage=>{
    if(stage==="original") {
      // The real route still checks origin, tenant header and database membership.
      stub("@/lib/runtime/build-id",{getRuntimeBuildId:async()=>buildId});
      stub("@/lib/auth/tenant-context",{resolveTenantContext:async()=>({locationId:location})});
      const {videoRequestKey}=await import("@/lib/studio/video-transcription");
      stub("@/lib/studio/video-transcription",{videoRequestKey,
        enqueueVideoTranscription:async (tenant:string,command:{requestKey:string})=>{
          transcriptions.push(tenant+"/"+command.requestKey);
          return {status:"not_queued",reason:"no_mac",message:"No Mac connected."};
        }});
    }
    if(stage!=="retry") {
      await page.getByRole("button",{name:"Add source",exact:true}).press("Enter");
      await field.fill(input);
    }
    assert.equal(await field.inputValue(),input);
    let take!:(route:Route)=>void;
    const pending=new Promise<Route>(resolve=>{take=resolve;});
    await page.route(endpoint,take,{times:1});
    await Promise.all([page.waitForRequest(endpoint),save.press("Enter")]);
    const route=await pending, browserRequest=route.request();
    const headers=await browserRequest.allHeaders();
    assert.equal(browserRequest.method(),"POST");
    assert.equal(headers.origin,origin);
    assert.equal(headers["x-studio-tenant"],location);
    const body=browserRequest.postData()!;
    const {idempotencyKey}=JSON.parse(body);
    assert.deepEqual(JSON.parse(body),{input,transcribe:true,idempotencyKey});
    if(stage==="retry") assert.equal(body,requests[1]);
    requests.push(body);
    const {POST}=await import("@/app/api/studio/library/import/route");
    const send=(extra:Record<string,string>)=>POST(new Request(endpoint,{method:"POST",body,
      headers:{...headers,...extra}}),{params:Promise.resolve({})});
    if(stage==="original") {
      assert.equal((await send({"x-studio-tenant":"stale"})).status,409);
      assert.equal((await send({origin:"https://other.invalid"})).status,403);
      assert.equal(transcriptions.length,0);
    }
    const response=await send({});
    const text=await response.text();
    assert.equal(response.status,200,text);
    assert.equal(response.headers.get("cache-control"),"no-store");
    const {recordId,transcription}=JSON.parse(text);
    const scope={edition,location,videoId:"Fixture0001",buildId};
    const observed={url:()=>endpoint,headers:()=>Object.fromEntries(response.headers.entries()),
      status:()=>response.status,text:async()=>text};
    const browser=await libraryBrowserStep(scope,browserRequest,observed);
    assert.equal(browser.returned_id,recordId);
    if(stage==="original") {
      for(const delta of [{location:"other"},{buildId:"other"},{videoId:"Fixture0002"}])
        await assert.rejects(libraryBrowserStep({...scope,...delta},browserRequest,observed),/Discard/);
      await assert.rejects(libraryBrowserStep(scope,browserRequest,{...observed,url:()=>origin+"/redirect"}),/Discard/);
    }
    assert.equal(transcription.reason,"no_mac");
    assert.equal(transcriptions.length,requests.length);
    if(stage==="repeat") {
      await route.abort("connectionreset");
      await dialog.getByRole("alert").waitFor();
      assert.equal(await field.inputValue(),input);
      assert.equal(await dialog.getByRole("link").count(),0);
    } else {
      await route.fulfill({contentType:"application/json",body:text});
      const link=dialog.getByRole("link",{name:"Open source"});
      await link.waitFor();
      const href=await link.getAttribute("href");
      assert.ok(href);
      assert.equal(new URL(href,origin).pathname,"/studio/library/"+recordId);
      assert.equal(await field.inputValue(),"");
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      await field.press("Escape");
      await dialog.waitFor({state:"detached"});
      if(stage==="retry") {
        assert.notEqual(transcriptions[0],transcriptions[1]);
        assert.equal(transcriptions[1],transcriptions[2]);
        assert.equal(await page.evaluate(()=>window.dearBuildFixture.refreshes),2);
        await context.close();
      }
    }
    return {recordId,idempotencyKey,browser};
  };
  return submit;
}
