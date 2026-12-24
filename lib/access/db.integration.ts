import { SESv2Client, type SendEmailCommand } from "@aws-sdk/client-sesv2";
import assert from "node:assert/strict";
import { test } from "node:test";
import db from "@/lib/db";
import { allowed, record, policy } from "./store";
import { sweep } from "./mail";
test("isolated PostgreSQL access and delivery", async (t) => {
  assert.match(process.env.DATABASE_URL || "", /host=\/tmp\/accesspg\./);
  assert.equal((await policy("estio")).mode, "approval");
  assert.equal(await allowed("estio", "user_admin"), true);
  assert.equal(await allowed("substo", "user_old"), true);
  await db.$executeRaw`update access_request set state='suspended' where realm='substo'`;
  assert.equal(await allowed("substo", "user_old"), false);
  assert.equal(await allowed("estio", "user_admin"), true);
  await db.$executeRaw`insert into access_request(realm,email,state,expires) values('estio','expired@example.org','invited',now()-interval '1 minute')`;
  await db.$transaction(async (tx) => {
    await record(tx, "estio", null, "mode");
    await record(tx, "substo", null, "mode");
  });
  process.env.ACCESS_SES_REGION = "eu-west-1";
  process.env.ACCESS_SES_KEY_ID = "fixture";
  process.env.ACCESS_SES_SECRET = "fixture";
  process.env.ACCESS_OWNER_EMAIL = "test@example.org";
  const sent: SendEmailCommand["input"][] = [];
  let unavailable = true;
  t.mock.method(
    SESv2Client.prototype,
    "send",
    async (command: SendEmailCommand) => {
      if (unavailable) throw Error("unavailable");
      sent.push(command.input);
      return { MessageId: "fixture" };
    },
  );
  assert.deepEqual(await sweep(), { checked: 4, failed: 4 });
  await db.$executeRaw`update access_delivery set due=now() where sent is null`;
  unavailable = false;
  assert.deepEqual(await sweep(), { checked: 4, failed: 0 });
  assert.equal(sent[0].FromEmailAddress, "Estio <notifications@estio.co>");
  assert.deepEqual(sent[0].Destination?.ToAddresses, ["test@example.org"]);
  assert.equal(sent[1].FromEmailAddress, "Substo <notifications@substo.com>");
  assert.deepEqual(sent[1].Destination?.ToAddresses, ["test@example.org"]);
  assert.equal(sent.length, 3);
  assert.deepEqual(await sweep(), { checked: 0, failed: 0 });
  await db.$disconnect();
});

import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import * as policyModule from "./policy";
import * as store from "./store";
import * as mail from "./mail";
import * as crypto from "node:crypto";
function load(file: string, admin = true) {
  const exports: Record<string, Function> = {};
  const deps: Record<string, unknown> = {
    "@/lib/db": db,
    "@/app/(main)/settings/_components/settings-ui": {
      SettingsPage: "main",
      SettingsCard: "section",
      SettingsRow: "div",
    },
    "@/lib/auth/clerk-runtime": { getClerkBrandKeys: () => null },
    "@/lib/notifications/push": { isWebPushConfigured: () => false },
    "@/components/form/button": { FormButtonLink: "a" },
    "@/lib/access/store": store,
    "@/lib/access/mail": mail,
    "@/lib/access/policy": policyModule,
    "@/lib/auth/platform-access": {
      getPlatformAdminContext: () => (admin ? { internalUserId: "a" } : null),
    },
    "next/cache": { revalidatePath: () => {} },
    "next/server": { after: () => {} },
    "node:crypto": crypto,
    "next/headers": { headers: () => new Headers({ host: "estio.co" }) },
    "@/lib/auth/host-brand": {
      getHostBrandConfig: () => ({}),
      resolveHostBrand: () => "estio",
    },
    "next/navigation": {
      notFound: () => {
        throw Error("denied");
      },
    },
    "react/jsx-runtime": jsx,
    "./filters": { Filters: "form" },
    "./confirm": {
      Confirm: ({ label }: { label: string }) =>
        jsx.jsx("button", { children: label }),
    },
    "@/components/form": { FormPage: "main" },
    "./actions": {},
    "../actions": {},
  };
  runInNewContext(
    ts.transpileModule(readFileSync("app/(main)/" + file, "utf8"), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    }).outputText,
    {
      exports,
      URLSearchParams,
      require: (k: string) => {
        assert.ok(k in deps, k);
        return deps[k];
      },
    },
  );
  return exports;
}
test("verified request, review, stale decisions and dashboard", async (t) => {
  assert.match(process.env.DATABASE_URL || "", /host=\/tmp\/accesspg\./);
  const request = load(
    "(auth)/sign-up/[[...sign-up]]/request.ts",
  ).requestAccess;
  let token = "";
  t.mock.method(
    SESv2Client.prototype,
    "send",
    async (command: SendEmailCommand) => {
      token =
        command.input.Content?.Simple?.Body?.Text?.Data?.match(
          /code is ([a-f0-9]+)/,
        )?.[1] || "";
      return { MessageId: "fixture" };
    },
  );
  const data = new FormData();
  data.set("email", "new@example.org");
  data.set("name", "Test");
  assert.equal(await request("", data), "sent");
  assert.ok(token);
  data.set("code", token);
  assert.equal(await request("", data), "done");
  assert.match(await request("", data), /Check the code/);
  const [r] = await db.$queryRaw<
    store.Entry[]
  >`select * from access_request where state='pending'`;
  assert.ok(r.verified);
  const decision = new FormData();
  decision.set("entry", r.id + ":1");
  decision.set("decision", "waitlisted");
  const path = "admin/platform/access/actions.ts";
  await assert.rejects(load(path, false).decide(decision), /administrator/);
  const actions = load(path);
  await actions.decide(decision);
  await assert.rejects(actions.decide(decision), /changed/);
  decision.set("entry", r.id + ":2");
  decision.set("decision", "invited");
  await actions.decide(decision);
  const view = load("admin/platform/access/page.tsx").default;
  const render = async (q: string) =>
    renderToStaticMarkup(await view({ searchParams: Promise.resolve({ q }) }));
  assert.match(await render("new@example.org"), /Invited/);
  assert.match(await render("missing"), /No matching/);
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({
    channel: "chrome",
    args: ["--disable-background-networking"],
  });
  try {
    const tab = await browser.newPage();
    await tab.route("**/*", (route) => route.abort());
    const postcss = (await import("postcss")).default;
    const tailwindcss = (await import("tailwindcss")).default;
    const css =
      (
        await postcss([tailwindcss]).process(
          readFileSync("app/globals.css", "utf8"),
          { from: "app/globals.css" },
        )
      ).css + readFileSync("components/form/form.css", "utf8");
    const path = "admin/platform/notifications/page.tsx";
    await assert.rejects(
      load(path, false).default({ searchParams: Promise.resolve({}) }),
      /denied/,
    );
    const overview = load(path).default;
    const pages = [await render("new@example.org"), await render("missing")];
    for (const app of ["estio", "substo"]) {
      const html = renderToStaticMarkup(
        await overview({ searchParams: Promise.resolve({ app }) }),
      );
      assert.ok(
        html.includes(
          "notifications@" + (app === "estio" ? "estio.co" : "substo.com"),
        ),
      );
      assert.ok(!html.includes("fixture"));
      pages.push(html);
    }
    const settingsView = load(
      "admin/platform/access/settings/page.tsx",
    ).default;
    const settingsHtml = renderToStaticMarkup(
      await settingsView({ searchParams: Promise.resolve({ app: "estio" }) }),
    );
    assert.match(settingsHtml, /Save Estio settings/);
    assert.equal(
      (settingsHtml.match(/name="digest"/g) || []).length,
      policyModule.notices.length,
    );
    for (const html of pages) {
      await tab.setContent(
        "<style>" +
          css +
          '</style><div style="padding:16px">' +
          html +
          "</div>",
      );
      for (const width of [320, 390, 1440]) {
        await tab.setViewportSize({ width, height: 800 });
        const summary = tab.locator("summary").first();
        await summary.focus();
        await tab.keyboard.press("Enter");
        assert.ok(
          await summary.evaluate((el) =>
            el.parentElement?.hasAttribute("open"),
          ),
        );
        assert.ok(
          await tab.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        await tab.keyboard.press("Enter");
      }
    }
  } finally {
    await browser.close();
  }
  const f = new FormData();
  f.set("realm", "substo");
  f.set("mode", "invite");
  f.set("digest", "active");
  await actions.settings(f);
  assert.deepEqual((await policy("substo")).digest, ["active"]);
  f.set("email", "invited@example.org");
  await actions.invite(f);
  const identity = async () => ({
    id: "new_user",
    firstName: "New",
    lastName: null,
    publicMetadata: {},
    primaryEmailAddressId: "address",
    emailAddresses: [
      {
        id: "address",
        emailAddress: "new@example.org",
        verification: { status: "verified" },
      },
    ],
  });
  assert.equal(await allowed("substo", "new_user", identity), false);
  assert.equal(
    await allowed("estio", "new_user", async () => ({
      ...(await identity()),
      primaryEmailAddressId: null,
    })),
    false,
  );
  assert.deepEqual(
    await Promise.all([
      allowed("estio", "new_user", identity),
      allowed("estio", "new_user", identity),
    ]),
    [true, true],
  );
  const [count] = await db.$queryRaw<
    { n: number }[]
  >`select count(*)::int n from access_event where request=${r.id}::uuid and kind='active'`;
  assert.equal(count.n, 1);
  decision.set("entry", r.id + ":4");
  decision.set("decision", "suspended");
  await actions.decide(decision);
  assert.equal(await allowed("estio", "new_user"), false);
  decision.set("entry", r.id + ":5");
  decision.set("decision", "pending");
  await actions.decide(decision);
  assert.equal(await allowed("estio", "new_user"), false);
  decision.set("entry", r.id + ":6");
  decision.set("decision", "invited");
  await assert.rejects(actions.decide(decision), /changed/);
  decision.set("decision", "restored");
  await actions.decide(decision);
  assert.equal(await allowed("estio", "new_user"), true);
  for (const [version, kind] of [
    [7, "revoked"],
    [8, "pending"],
    [9, "restored"],
    [10, "pending"],
  ] as const) {
    decision.set("entry", r.id + ":" + version);
    decision.set("decision", kind);
    await actions.decide(decision);
    assert.equal(await allowed("estio", "new_user"), kind === "restored");
  }
  const reviewHtml = await render("new@example.org");
  assert.match(reviewHtml, /Approve access/);
  assert.match(reviewHtml, /Pending review/);
  assert.doesNotMatch(reviewHtml, /Resend invitation/);
  const [delivery] = await db.$queryRaw<
    { n: number }[]
  >`select count(*)::int n from access_event e join access_delivery d on e.id=d.event where e.request=${r.id}::uuid and e.kind='pending' and e.actor is not null and d.audience='applicant'`;
  assert.equal(delivery.n, 0);
  await db.$disconnect();
});
