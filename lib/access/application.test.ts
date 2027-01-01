import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as jsx from "react/jsx-runtime";
import * as react from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as application from "./application";
import type { Realm } from "./store";

const base = "app/(main)/(auth)/sign-up/";
function load<T>(file: string, deps: Record<string, unknown>): T {
  const exports = {};
  const source = ts.transpileModule(readFileSync(base + file, "utf8"), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
  });
  const modules: Record<string, unknown> = {
    react,
    "react/jsx-runtime": jsx,
    "@/lib/access/application": application,
    ...deps,
  };
  runInNewContext(source.outputText, {
    exports,
    require: (id: string) => {
      assert.ok(id in modules, id);
      return modules[id];
    },
  });
  return exports as T;
}

test("only the application collects a name, goal and separate opt-in", () => {
  const forms = load<typeof import("@/app/(main)/(auth)/sign-up/[[...sign-up]]/form")>(
    "[[...sign-up]]/form.tsx",
    {
      "@clerk/nextjs": {},
      "./request": { requestAccess: () => assert.fail("GET must never submit") },
    },
  );
  const screen = load<typeof import("@/app/(main)/(auth)/sign-up/screen")>("screen.tsx", {
    "next/headers": {},
    "next/navigation": {},
    "@/lib/auth/host-brand": {},
    "@/components/wrapper/brand-experience": { BrandExperience: "div" },
    "@/components/wrapper/auth-frame": { AuthFrame: "main" },
    "@/components/form": { FormScope: "section" },
    "./[[...sign-up]]/form": forms,
  });
  const render = (realm: Realm, purpose: application.Purpose, mode = "approval") =>
    renderToStaticMarkup(jsx.jsx(screen.AccessScreen, { realm, purpose, mode }));
  for (const realm of ["estio", "substo"] as const) {
    const html = render(realm, "apply");
    assert.match(html, /Full name/);
    assert.match(html, /name="email"/);
    assert.match(html, /type="checkbox"/);
    assert.doesNotMatch(html, /checked=""|name="(business|website|country|code|answer)"/);
    assert.ok(html.includes(application.appName[realm] + " product news"));
    assert.equal(html.includes("Save a contact"), realm === "estio");
    assert.equal(html.includes("Write a script"), realm === "substo");
    for (const url of [
      "/support",
      "/privacy-policy",
      "/terms-of-service",
      "/sign-up/status",
      "/sign-in",
    ])
      assert.ok(html.includes('href="' + url + '"'));
    for (const mode of ["closed", "invite"])
      assert.doesNotMatch(render(realm, "apply", mode), /<form /);
    for (const purpose of ["status", "reply"] as const) {
      const recovery = render(realm, purpose);
      assert.match(recovery, /name="email"/);
      assert.doesNotMatch(
        recovery,
        /name="(name|answer|goal|code)"|type="checkbox"|Resend invitation|Send reply/,
      );
    }
  }
});

test("ticket conflicts, Clerk continuation, legacy question link and tenant boundaries", async () => {
  let realm = "estio";
  const request = {
    "next/headers": { headers: () => new Headers() },
    "@/lib/auth/host-brand": { getHostBrandConfig: () => ({}), resolveHostBrand: () => realm },
  };
  const { default: page } = load<
    typeof import("@/app/(main)/(auth)/sign-up/[[...sign-up]]/page")
  >("[[...sign-up]]/page.tsx", {
    ...request,
    "next/navigation": {
      redirect: (path: string) => {
        throw Error(path);
      },
    },
    "@clerk/nextjs/server": { auth: () => ({ userId: "signed-in" }) },
    "@/components/wrapper/brand-experience": { BrandExperience: "div" },
    "@/lib/access/store": { policy: () => ({ mode: "approval" }) },
    "../screen": { AccessScreen: "section" },
    "./signup": { __esModule: true, default: "aside" },
  });
  const render = async (query: Record<string, string>, path?: string[]) =>
    await page({
      searchParams: Promise.resolve(query),
      params: Promise.resolve({ "sign-up": path }),
    });
  await assert.rejects(render({ reply: "1" }), /sign-up\/reply/);
  const ticket = await render({ __clerk_ticket: "synthetic", reply: "1" });
  assert.equal(ticket.props.children.props.switchAccount, true);
  assert.equal((await render({}, ["verify-email-address"])).props.children.type, "aside");
  assert.equal(
    (await render({ ref: "bad&ref=1", utm_source: "launch_1" })).props.referral,
    "launch_1",
  );
  realm = "tenant";
  assert.equal((await render({})).props.recovery, undefined);
  const { requestAccess } = load<
    typeof import("@/app/(main)/(auth)/sign-up/[[...sign-up]]/request")
  >("[[...sign-up]]/request.ts", {
    ...request,
    "next/server": {},
    "@/lib/access/mail": {},
    "@/lib/access/recovery": { handleRequest: () => assert.fail("tenant") },
  });
  assert.equal(await requestAccess("", new FormData()), "Unavailable");
});
