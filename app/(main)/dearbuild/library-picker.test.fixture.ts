import type {TestContext} from "node:test";
import type {Locator,Page} from "playwright";
import assert from "node:assert/strict";
import {prepareWorkspace,origin} from "./offline-browser";

export async function libraryPicker(t:TestContext) {
  const {browser,js,css}=await prepareWorkspace({launch:{channel:"chrome",args:["--disable-background-networking"]},contents:`
    import {createRoot} from "react-dom/client";
    import {LibraryPlanPicker} from "./app/(main)/studio/_components/library-plan-picker";
    createRoot(document.getElementById("picker")).render(<LibraryPlanPicker locationName="PRIVATE_LOCATION"/>);
  `});
  t.after(()=>browser.close());
  return async (page:Page,source:Page|Locator=page)=>{
    const launch=source.getByRole("link",{name:/Pick a Library control/});
    await launch.waitFor();
    assert.equal(await launch.getAttribute("href"),"/studio/library?dearbuild=plan");
    assert.equal(await launch.getAttribute("rel"),"noopener noreferrer");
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
    return draftTab;
  };
}
