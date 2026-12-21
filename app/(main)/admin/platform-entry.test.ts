import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import ts from "typescript";

function loadPage(file: string, deps: Record<string, unknown>) {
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
  return page.default;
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
    assert.equal(html.includes('href="https://estio.co/admin/platform" target="_blank" rel="noopener noreferrer"'),
      app === "substo" && admin && !actor);
    assert.doesNotMatch(html, /private-location|secret-user/);
  }
});

test("Platform filters the directory and preserves the edition and query on the next page", async () => {
  for (const edition of ["substo","estio","unknown"]) {
    const expected = edition === "unknown" ? undefined : edition;
    const page = loadPage("./platform/page.tsx", {
      "@/lib/db": { location: { count: (input?: {where: {authRealm?:string}}) => {
        if (input) assert.equal(input.where.authRealm,expected);
        return 40;
      }, findMany: (input: {where: {authRealm?:string;name:{contains:string}}}) => {
        assert.equal(input.where.authRealm,expected);
        assert.equal(input.where.name.contains,"A&B");
        return [{ id:"1",name:"Team",authRealm: expected ?? "substo",users:[],_count:{users:0,contacts:0,properties:0} }];
      } }, userLocationRole:{ count:()=>1 },contact:{ count:()=>1 },property:{ count:()=>1 },
      locationSessionActivity:{ groupBy:()=>[] } },
      "@/components/form":{ FormPage:"main" },"@/components/form/button":{ FormButtonLink:"a" },
      "@/app/(main)/studio/_components/studio-time":{}, "./_components/delete-location-dialog":{DeleteLocationDialog:()=>null},
    });
    const html = renderToStaticMarkup(await page({ searchParams: Promise.resolve({edition,q:"A&B"}) }));
    assert.ok(html.includes('href="/admin/platform?page=2'+(expected ? '&amp;edition='+expected : '')+'&amp;q=A%26B"'));
    assert.ok(html.includes('class="fm-tag ml-2">'+(expected === "estio" ? "Estio" : "Substo")));
  }
});
