import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright";
import { readFile } from "node:fs/promises";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

test("mobile recording, keyboard recovery, explicit upload and paid consent", async t => {
  const bundle = await build({
    stdin: { loader:"tsx", resolveDir:process.cwd()+"/app/(main)/studio/_components/shoot", contents:`
      import {createRoot} from "react-dom/client";
      import {VoiceRecorder} from "./voice-recorder";
      import {StudioTenantProvider} from "../studio-tenant-context";
      createRoot(document.querySelector("main")).render(<StudioTenantProvider locationId="fixture">
        <VoiceRecorder recordId="44444444-4444-4444-8444-444444444444" version={2}
          line={{index:1,narration:"A test line."}} setup={{ready:false,installed:true,canRestore:false,message:"The Mac is waiting for more free memory.",hosted:true,finish:"restore"}} />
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
  await page.route("**/*",route=>{
    const url = new URL(route.request().url());
    if(url.pathname==="/") return route.fulfill({contentType:"text/html",body:"<main></main>"});
    if (url.pathname==="/studio/uploads/api") {
      const data=route.request().postDataJSON(); requests.push(data.action + " " + data.input.contentType);
      return route.fulfill({json:{status:"uploaded",uploadId:data.uploadId}});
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
  await page.getByText(/waiting for more free memory.*save the take/).waitFor();
  await page.getByText("Optional paid isolation").click();
  assert.equal(await button("Send to ElevenLabs").isDisabled(),true);
  assert.deepEqual(requests,[]);
  for(const width of [390,1280]){
    await page.setViewportSize({width,height:700});
    assert.ok(await page.getByRole("dialog").evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth+1));
  }
  await button("Use this take").click();
  await page.waitForFunction(()=>document.body.dataset.saved);
  const take=JSON.parse((await page.locator("body").getAttribute("data-saved"))!);
  assert.deepEqual(requests,["start_take audio/wav"]);
  assert.equal(take.id,take.original);
  assert.equal(take.finish,"restore");
});
