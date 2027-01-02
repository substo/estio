import test from "node:test";
import assert from "node:assert/strict";
import { encodeWav16 } from "@/lib/studio/voices/clone-sample";
import { build } from "esbuild";
import { chromium } from "playwright";
import { readFile } from "node:fs/promises";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

test("Shoot records, compares, downloads and selects exact audio without automatic paid requests", async t => {
  const bundle = await build({
    stdin: { loader:"tsx", resolveDir:process.cwd()+"/app/(main)/studio/_components/shoot", contents:`
      import {createRoot} from "react-dom/client";
      import {VoiceRecorder} from "./voice-recorder";
      import {StudioTenantProvider} from "../studio-tenant-context";
      createRoot(document.querySelector("main")).render(<StudioTenantProvider locationId="fixture">
        <VoiceRecorder recordId="44444444-4444-4444-8444-444444444444" version={2}
          line={{index:1,narration:"A test line."}} setup={{models:["restore","level","isolated"],preferenceKey:"fixture",ready:false,installed:true,canRestore:false,message:"The Mac is waiting for more free memory.",hosted:true,finish:"restore"}} />
        <VoiceRecorder recordId="44444444-4444-4444-8444-444444444444" version={2}
          line={{index:2,narration:"A saved line."}} setup={{models:[],preferenceKey:"other",finish:"original"}}
          selected={{id:"55555555-5555-4555-8555-555555555555",original:"66666666-6666-4666-8666-666666666666",finish:"original",beat:2}} />
      </StudioTenantProvider>);` },
    write:false, bundle:true, jsx:"automatic", define:{"process.env.NODE_ENV":'"production"'},
    plugins:[{name:"offline",setup(b){
      b.onResolve({filter:/^(next\/navigation|\.\/recording-actions)$/},a=>({path:a.path,namespace:"fixture"}));
      b.onLoad({filter:/.*/,namespace:"fixture"},()=>({contents:`
        export const useRouter=()=>({refresh(){}});
        export const selectRecording=async take=>{document.body.dataset.saved=JSON.stringify(take);return true};`}));
    }}],
  });
  const browser=await chromium.launch({channel:"chrome",args:["--disable-background-networking","--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"]});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:700}});
  page.setDefaultTimeout(20000);
  const requests:string[]=[];
  const outputId="55555555-5555-4555-8555-555555555555";
  let length=48000;
  const audio=()=>Buffer.from(encodeWav16(Float32Array.from({length},(_,i)=>0.12*Math.sin(i/15)),48000));
  await page.route("**/*",route=>{
    const url = new URL(route.request().url());
    if(url.pathname==="/") return route.fulfill({contentType:"text/html",body:"<main></main>"});
    if (url.pathname==="/studio/uploads/api") {
      const data=route.request().postDataJSON(); requests.push(data.action + " " + data.input.contentType);
      length=(data.input.byteSize-44)/2;
      return route.fulfill({json:{status:"uploaded",uploadId:data.uploadId}});
    }
    if (url.pathname==="/api/studio/voices/take") {
      const data=route.request().postDataJSON(); requests.push(data.action);
      if (data.action==="start") return route.fulfill({json:{jobId:"job"}});
      return route.fulfill({body:audio(),headers:{"X-Upload":data.uploadId||outputId,"Content-Type":"audio/wav"}});
    }
    if (url.pathname==="/api/studio/voices/enhance") {
      requests.push("paid "+route.request().headers()["x-confirm-isolation"]);
      return route.fulfill({status:502,json:{error:"unconfirmed"}});
    }
    requests.push(url.pathname); return route.abort();
  });
  await page.goto("https://voice.test/");
  const css = await postcss([tailwindcss]).process(await readFile("app/globals.css","utf8"),{from:"app/globals.css"});
  await page.addStyleTag({content:css.css});
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  const button=(name:string)=>page.getByRole("button",{name});
  const open=button("Record voice for shot 1");
  await open.press("Enter");
  await button("Start recording").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({state:"detached"});
  await page.waitForFunction(()=>document.activeElement?.getAttribute("aria-label")==="Record voice for shot 1");
  await open.click();
  await button("Start recording").click();
  await page.getByRole("timer").filter({hasText:/^[1-9]\d* s$/}).waitFor();
  await button("Stop recording").click();
  await page.locator("audio").waitFor();
  assert.equal(await page.locator("select").inputValue(),"restore");
  assert.equal(await page.getByRole("checkbox").isChecked(),true);
  await button("B · Enhanced").waitFor();
  assert.deepEqual([...requests],["start_take audio/wav","start","poll"]);
  assert.equal(await button("B · Enhanced").getAttribute("aria-pressed"),"true");
  for(const width of [390,1280]){
    await page.setViewportSize({width,height:700});
    assert.ok(await page.getByRole("dialog").evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth+1));
  }
  await page.locator("audio").evaluate(async (el:HTMLAudioElement)=>{el.currentTime=0.25;await el.play();});
  await button("A · Original").click();
  await page.waitForFunction(()=>{const a=document.querySelector("audio")!;return a.currentTime>=0.24&&!a.paused;});
  await button("Use original").waitFor();
  await button("B · Enhanced").click();
  const [download]=await Promise.all([page.waitForEvent("download"),page.getByText("Download enhanced audio").click()]);
  assert.equal(download.suggestedFilename(),"shot-1-enhanced.wav");
  assert.deepEqual(await readFile(await download.path()),audio());
  await button("Use enhanced").click();
  await page.waitForFunction(()=>document.body.dataset.saved);
  const take=JSON.parse((await page.locator("body").getAttribute("data-saved"))!);
  assert.notEqual(take.id,take.original);
  assert.equal(take.id,outputId);
  assert.equal(take.finish,"original");
  assert.deepEqual([...requests],["start_take audio/wav","start","poll"]);
  requests.length=0;
  await open.click();
  await page.locator("select").selectOption("isolated");
  await page.keyboard.press("Escape");
  await open.click();
  assert.equal(await page.locator("select").inputValue(),"isolated");
  await button("Start recording").click();
  await page.getByRole("timer").filter({hasText:/^[1-9]\d* s$/}).waitFor();
  await button("Stop recording").click();
  await button("Enhance").waitFor();
  assert.deepEqual([...requests],[]);
  await button("Enhance").click();
  await page.getByRole("alert").waitFor();
  assert.equal(await button("Enhance").isDisabled(),true);
  assert.deepEqual([...requests],["paid elevenlabs-paid"]);
  await page.locator("select").selectOption("level");
  await page.getByRole("checkbox").uncheck();
  await button("Enhance").click();
  await button("Stop waiting").click();
  await button("Use original").click();
  await page.getByRole("dialog").waitFor({state:"detached"});
  await open.click();
  assert.equal(await page.getByRole("checkbox").isChecked(),false);
  assert.equal(await page.locator("select").inputValue(),"level");
  await page.keyboard.press("Escape");
  await button("Review voice for shot 2").click();
  await button("B · Enhanced").waitFor();
  assert.equal(await page.locator("select").count(),0);
  assert.equal(requests.filter(x=>x==="read").length,2);
  assert.equal(requests.filter(x=>x.startsWith("paid")).length,1);
});
