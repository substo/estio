import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import { FormPage } from "@/components/form/content";
import { SettingsPage } from "../../settings/_components/settings-ui";
import { StudioSettings } from "../../settings/_components/settings-breadcrumb";
import { SubjectCrumbs } from "../(tenant)/knowledge/subjects/[subjectId]/subject-header";
import { SubjectSettingsHeading } from "../(tenant)/knowledge/subjects/[subjectId]/settings/subject-settings-heading";
import { StudioPageHeader } from "./studio-page-header";

test("Studio trails keep one edge, a current page, a keyboard return and the original Settings context", async t => {
  const browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route("**/*", route => route.abort());
  const globals = await postcss([tailwindcss]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
  const css = [globals.css, ...await Promise.all([
    "components/form/tokens.css", "components/form/form.css", "app/(main)/studio/(tenant)/knowledge/knowledge-form.css",
    "app/(main)/studio/_components/studio-pages.css",
  ].map(path => readFile(path, "utf8")))].join("\n");
  const long = "VeryLongSubjectName".repeat(12);
  const screens = [
    <FormPage key="overview" width="page"><StudioPageHeader><h1>Overview</h1></StudioPageHeader></FormPage>,
    <FormPage key="jobs" width="form"><StudioPageHeader items={[{ label: "Jobs" }]}><h1>Jobs</h1></StudioPageHeader></FormPage>,
    <FormPage key="detail" width="narrow"><StudioPageHeader items={[{ label: "Templates", href: "/studio/content/templates" }, { label: long }]}><h1>Template</h1></StudioPageHeader></FormPage>,
    <main key="knowledge" className="knowledge-form kf-home"><StudioPageHeader items={[{ label: "Knowledge" }]}><h1>Knowledge</h1></StudioPageHeader></main>,
    <main key="subject" className="knowledge-form knowledge-subject"><header className="knowledge-subject-header">
      <SubjectCrumbs subjectHref="/studio/knowledge/subjects/sample" subjectName={long} topicName="Topic" />
    </header></main>,
    <main key="subject-settings" className="knowledge-form mx-auto max-w-5xl p-4 md:p-8">
      <SubjectSettingsHeading subjectId="sample" subjectName={long} />
    </main>,
    <StudioSettings.Provider key="settings" value={true}><SettingsPage title="Devices" /></StudioSettings.Provider>,
    <StudioSettings.Provider key="nested" value={true}><SettingsPage title="Knowledge" crumbs={[{ label: "Settings", href: "/settings" }, { label: "Knowledge" }]} /></StudioSettings.Provider>,
  ];
  const markup = renderToStaticMarkup(<div className="form-scope">
    {screens.map(screen => <section key={screen.key} className="studio-pages">{screen}</section>)}
    <div id="crm"><SettingsPage title="Devices" /></div>
  </div>);
  await page.setContent('<!doctype html><style>' + css + '</style>' + markup);
  assert.equal(await page.locator('#crm nav a[href="/settings?from=crm"]').count(), 1);
  assert.equal(await page.getByRole("navigation", { name: "Breadcrumb" }).count(), screens.length + 1);
  assert.equal(await page.locator('.studio-pages [aria-current="page"]').count(), screens.length);
  assert.equal(await page.locator('.studio-pages a[href="/studio"]').count(), screens.length - 1);
  assert.equal(await page.getByRole("link", { name: "Settings", exact: true }).count(), 3);
  for (const [width, sidebar] of [[390, 0], [767, 0], [768, 0], [1280, 208], [1280, 64], [1920, 208]]) {
    await page.setViewportSize({ width, height: 844 });
    const details = await page.evaluate(left => {
      document.body.style.marginLeft = left + "px";
      return Array.from(document.querySelectorAll(".studio-pages"), screen => {
        const bounds = screen.getBoundingClientRect();
        const nav = screen.querySelector("nav")!.getBoundingClientRect();
        const title = screen.querySelector("h1")?.getBoundingClientRect();
        return { x: nav.left - bounds.left, y: nav.top - bounds.top, title: title && title.left - bounds.left,
          overflow: screen.scrollWidth - screen.clientWidth };
      });
    }, sidebar);
    const inset = width < 768 ? 16 : 24;
    for (const [i, info] of details.entries()) {
      assert.deepEqual(info, { x: inset, y: inset, title: i === 4 ? undefined : inset, overflow: 0 },
        screens[i].key + " at " + width + "px");
    }
  }
  await page.keyboard.press("Tab");
  assert.equal(await page.locator(":focus").getAttribute("href"), "/studio");
  assert.equal(await page.locator(":focus-visible").count(), 1);
});
