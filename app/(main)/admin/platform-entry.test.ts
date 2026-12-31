import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import ts from "typescript";

function loadModule(file: string, deps: Record<string, unknown>) {
  const page = { default: undefined as unknown as (props: unknown) => Promise<ReactNode> };
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  runInNewContext(code, { exports: page, require(name: string) {
    if (name === "react/jsx-runtime") return jsx;
    if (name === "lucide-react") return new Proxy({}, { get: () => () => null });
    assert.ok(Object.hasOwn(deps, name), name);
    return deps[name];
  } });
  return page;
}
function loadPage(file: string, deps: Record<string, unknown>) {
  return loadModule(file,deps).default;
}

test("only a non-impersonating Substo admin gets the cross-site shortcut and it transfers no session or Location", async () => {
  for (const app of ["estio", "substo"]) for (const admin of [false,true]) for (const actor of [null,{}]) {
    const page = loadPage("./page.tsx", {
      "@/lib/auth/request-realm": { getRequestAuthRealm: () => app },
      "@/lib/branding/app-identity": { appIdentity: () => ({name: app}) },
      "next/link": "a", "./_components/global-ai-usage-widget": { GlobalAiUsageWidget: () => null },
      "@/components/form/content": { FormPage: "main" },
      "@clerk/nextjs/server": { auth: () => ({ userId:"secret-user", actor }) },
      "@/lib/auth/location-context": { getLocationContext: () => ({id:"private-location"}) },
      "@/lib/auth/permissions": { verifyUserIsLocationAdmin: (...args: string[]) => {
        assert.deepEqual(args,["secret-user","private-location",app]); return admin;
      } },
      "@/lib/auth/platform-access": { getPlatformAdminContext: () => null },
      "next/navigation": {}, "@/lib/onboarding/auto-open": { onboardingRedirectFor: () => null },
    });
    const html = renderToStaticMarkup(await page({}));
    assert.equal(html.includes('href="https://estio.co/platform" target="_blank" rel="noopener noreferrer"'),
      app === "substo" && admin && !actor);
    assert.doesNotMatch(html, /private-location|secret-user/);
  }
});

test("Platform filters the directory and preserves the edition and query on the next page", async () => {
  for (const edition of ["substo","estio","unknown"]) {
    const expected = edition === "unknown" ? undefined : edition;
    const page = loadPage("../platform/page.tsx", {
      "@/lib/auth/platform-access": { getPlatformAdminContext: () => ({}) }, "next/navigation": {},
      "@/lib/db": { $queryRaw:()=>[{pending:0}], location: { count: (input?: {where: {authRealm?:string}}) => {
        if (input) assert.equal(input.where.authRealm,expected);
        return 40;
      }, findMany: (input: {where: {authRealm?:string;name:{contains:string}}}) => {
        assert.equal(input.where.authRealm,expected);
        assert.equal(input.where.name.contains,"A&B");
        return [{ id:"1",name:"Team",authRealm: expected ?? "substo",users:[],_count:{users:0,contacts:0,properties:0} }];
      } }, userLocationRole:{ count:()=>1 },contact:{ count:()=>1 },property:{ count:()=>1 },
      locationSessionActivity:{ groupBy:()=>[] } },
      "./_components/member-lookup":{MemberLookup:()=>null},
      "@/components/form":{ FormPage:"main" },"@/components/form/button":{ FormButtonLink:"a" },
      "@/app/(main)/studio/_components/studio-time":{}, "./_components/delete-location-dialog":{DeleteLocationDialog:()=>null},
    });
    const html = renderToStaticMarkup(await page({ searchParams: Promise.resolve({edition,q:"A&B"}) }));
    assert.ok(html.includes('href="/platform?page=2'+(expected ? '&amp;edition='+expected : '')+'&amp;q=A%26B"'));
    assert.ok(html.includes('class="fm-tag ml-2">'+(expected === "estio" ? "Estio" : "Substo")));
  }
});

test("member lookup requires platform authority, scopes each side by edition and projects only locations", async () => {
  let allowed = false;
  const calls: any[] = [];
  const {findMemberships} = loadModule("../platform/find-memberships.ts", {
    "@/lib/auth/platform-access": { getPlatformAdminContext: () => allowed ? {} : null },
    "@/lib/db": { userLocationRole: { findMany: (input: unknown) => {
      calls.push(input);
      return [{ location: {id:"location",name:"Team",authRealm:"estio"} }];
    } } }, zod:require("zod"),
  }) as unknown as typeof import("../platform/find-memberships");
  const email = "test_user@example.com";
  assert.ok((await findMemberships(email,"estio")).error);
  allowed = true;
  assert.ok((await findMemberships("test","all")).error);
  assert.ok((await findMemberships(email,"other")).error);
  assert.equal(calls.length,0);
  for (const edition of ["substo","estio","all"]) {
    const result = await findMemberships(email,edition);
    assert.equal(result.matches?.length,1);
    assert.ok(!JSON.stringify(result).includes(email));
    const input = calls.at(-1);
    assert.equal(input.where.OR.length,edition === "all" ? 2 : 1);
    for(const filter of input.where.OR) {
      assert.equal(filter.user.authRealm,filter.location.authRealm);
      if(edition !== "all") assert.equal(filter.user.authRealm,edition);
      assert.equal(filter.user.email.equals,"test\\_user@example.com");
    }
    assert.equal(input.select.user,undefined);
  }
});

test("Platform directory fits phone and desktop, including long names, and keeps one action per Location", async t => {
  const { chromium } = await import("playwright");
  const postcss = (await import("postcss")).default;
  const tailwindcss = (await import("tailwindcss")).default;
  const css = (await postcss([tailwindcss]).process(readFileSync("app/globals.css","utf8"),{from:"app/globals.css"})).css
    + readFileSync("components/form/tokens.css","utf8") + readFileSync("components/form/form.css","utf8");
  const browser = await chromium.launch({channel:"chrome",args:["--disable-background-networking"]});
  t.after(()=>browser.close());
  const tab = await browser.newPage();
  await tab.route("**/*",route=>route.abort());
  const count = () => 1;
  let populated = true;
  const page = loadPage("../platform/page.tsx",{
    "@/lib/auth/platform-access": { getPlatformAdminContext: () => ({}) }, "next/navigation": {},
    "@/lib/db": {$queryRaw:()=>[{pending:0}],location:{count,findMany:()=>populated?[{
      id:"1",name:"LongName".repeat(25),users:[],authRealm:"estio",_count:{users:25,contacts:1200,properties:3}
    }]:[]}, userLocationRole:{count},contact:{count},property:{count},locationSessionActivity:{groupBy:()=>[]}},
    "@/components/form":{FormPage:"main",EmptyState:({title}:{title:string})=>jsx.jsx("p",{children:title})},
    "@/components/form/button":{FormButtonLink:"a"},
    "@/app/(main)/studio/_components/studio-time":{},
    "./_components/member-lookup":{MemberLookup:()=>null},
    "./_components/delete-location-dialog":{DeleteLocationDialog:()=>jsx.jsx("button",{children:"Delete"})},
  });
  const render = async () => tab.setContent('<!doctype html><style>'+css+'</style><div style="padding:16px">'+
    renderToStaticMarkup(await page({searchParams: Promise.resolve({})}))+"</div>");
  await render();
  for(const width of [320,390,768,1440]) {
    await tab.setViewportSize({width,height:844});
    assert.ok(await tab.evaluate(()=>document.documentElement.scrollWidth <= innerWidth &&
      [...document.querySelectorAll(".fm-platform-directory, .fm-platform-directory td")].every(e=>e.scrollWidth<=e.clientWidth+1)),String(width));
    assert.equal(await tab.getByRole("button",{name:"Delete"}).count(),1);
    assert.equal(await tab.locator(".fm-mobile-label").first().isVisible(),width<800);
    await tab.getByRole("searchbox").focus();
    await tab.keyboard.press("Tab");
    assert.equal(await tab.evaluate(()=>document.activeElement?.textContent),"Search");
  }
  populated=false;
  await render();
  assert.equal(await tab.getByText("No locations yet").count(),1);
});

test("Platform layout and overview recheck authority before reading data, without requiring a Location", async () => {
  let allowed = true;
  let reads = 0;
  const gate = {
    "@/lib/auth/platform-access": { getPlatformAdminContext: () => allowed ? {} : null },
    "next/navigation": { notFound() { throw Error("denied"); } },
  };
  const layout = loadPage("../platform/layout.tsx", {
    ...gate, "@/components/form/scope": { FormScope: "div" }, "./navigation": { PlatformNavigation: "nav" },
  });
  const overview = loadPage("../platform/page.tsx", {
    ...gate, "@/lib/db": { $queryRaw() { reads++; throw Error("unexpected query"); } },
    "@/components/form": {}, "@/components/form/button": {}, "@/app/(main)/studio/_components/studio-time": {},
    "./_components/member-lookup": {}, "./_components/delete-location-dialog": {},
  });
  assert.match(renderToStaticMarkup(await layout({ children: "directory" })), /directory/);
  allowed = false;
  await assert.rejects(layout({ children: "private" }), /denied/);
  await assert.rejects(overview({ searchParams: Promise.resolve({}) }), /denied/);
  assert.equal(reads, 0);
});
