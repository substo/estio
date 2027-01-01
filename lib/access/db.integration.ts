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
import * as launch from "./launch";
import * as recovery from "./recovery";
import * as reporting from "./reporting";
import * as teamReview from "./team-review";
import {
  verifyUserHasAccessToLocation,
  verifyUserIsLocationAdmin,
} from "@/lib/auth/permissions";
import * as provision from "./provision";
import { inviteMember, revokeMemberInvite } from "./team-invitations";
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
    "@/lib/access/team-review": teamReview,
    "@/lib/access/provision": provision,
    "@/lib/access/launch": launch,
    "@/lib/access/recovery": recovery,
    "@/lib/access/reporting": reporting,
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
    "@/components/form": { FormPage: "main", Crumbs: "nav" },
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
  const path = "platform/access/actions.ts";
  await assert.rejects(load(path, false).decide(decision), /administrator/);
  const actions = load(path);
  await actions.decide(decision);
  await assert.rejects(actions.decide(decision), /changed/);
  decision.set("entry", r.id + ":2");
  decision.set("decision", "invited");
  await actions.decide(decision);
  const view = load("platform/access/page.tsx").default;
  const render = async (q: string) =>
    renderToStaticMarkup(await view({ searchParams: Promise.resolve({ q }) }));
  assert.match(await render("new@example.org"), /Invited/);
  assert.match(await render("missing"), /No matching/);
  if (process.env.ACCESS_TEST_BROWSER === "1") {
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
      const path = "platform/notifications/page.tsx";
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
      const settingsView = load("platform/access/settings/page.tsx").default;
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

function person(id: string, email: string) {
  return {
    id,
    firstName: null,
    lastName: null,
    publicMetadata: {},
    primaryEmailAddressId: "primary",
    emailAddresses: [
      {
        id: "primary",
        emailAddress: email,
        verification: { status: "verified" },
      },
    ],
  };
}

async function entry(realm: store.Realm, email: string) {
  const [r] = await db.$queryRaw<
    store.Entry[]
  >`select * from access_request where realm=${realm} and email=${email}`;
  return r;
}

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

const review = () => load("platform/access/actions.ts");
const approve = (r: store.Entry, teamId = "") =>
  form({ entry: r.id + ":" + r.version, decision: "invited", teamId });

test("atomic setup rolls back after a role failure and retries once in each realm", async (t) => {
  assert.match(process.env.DATABASE_URL || "", /host=\/tmp\/accesspg\./);
  t.after(() => db.$disconnect());
  const actions = review();
  const email = "rollback@example.org";
  const locationIds = new Set<string>();
  for (const realm of ["estio", "substo"] as const) {
    const identity = person("rollback_" + realm, email);
    await actions.invite(form({ realm, email }));
    const original = await entry(realm, email);
    await actions.decide(approve(original));
    const r = await entry(realm, email);
    assert.equal(r.intent, "owner");
    assert.equal(r.approved_at?.getTime(), original.approved_at?.getTime());
    assert.equal(r.location_id, null);
    assert.equal(
      await allowed(realm, identity.id, async () => identity, false),
      false,
    );
    const enter = () =>
      store.accessResult(realm, identity.id, async () => identity);
    await db.$executeRaw`alter table "UserLocationRole" add constraint simulate_failure check(false) not valid`;
    assert.deepEqual(await Promise.all([enter(), enter()]), [
      "setup_failed",
      "setup_failed",
    ]);
    assert.equal((await entry(realm, email)).state, "invited");
    assert.equal(await db.user.count({ where: { clerkId: identity.id } }), 0);
    assert.equal(
      await db.location.count({
        where: {
          authRealm: realm,
          autoCreatedForUserId: { not: null },
          name: { in: ["My agency", "rollback's brand"] },
        },
      }),
      0,
    );
    assert.deepEqual(
      await db.$queryRaw`select e.kind,d.audience from access_event e join access_delivery d on e.id=d.event
      where request=${r.id}::uuid and kind in ('setup_failed','active')`,
      [{ kind: "setup_failed", audience: "owner" }],
    );
    await db.$executeRaw`alter table "UserLocationRole" drop constraint simulate_failure`;
    assert.deepEqual(await Promise.all([enter(), enter()]), [
      "granted",
      "granted",
    ]);
    assert.equal(await allowed(realm, identity.id, undefined, false), true);
    const active = await entry(realm, email);
    assert.equal(active.state, "active");
    assert.ok(active.location_id);
    locationIds.add(active.location_id);
    const [membership] = await db.$queryRaw<
      { id: string; role: string; platformRole: string }[]
    >`
      select l.id,p.role,u."platformRole" from "User" u join "_LocationToUser" m on u.id=m."B"
      join "Location" l on l.id=m."A" and l."autoCreatedForUserId"=u.id and l."authRealm"=u."authRealm"
      join "UserLocationRole" p on p."locationId"=l.id and p."userId"=u.id where u."clerkId"=${identity.id}`;
    assert.deepEqual(membership, {
      id: active.location_id,
      role: "ADMIN",
      platformRole: "STANDARD",
    });
    assert.equal(
      await verifyUserIsLocationAdmin(identity.id, active.location_id, realm),
      true,
    );
    assert.equal(
      await verifyUserIsLocationAdmin(
        identity.id,
        active.location_id,
        realm === "estio" ? "substo" : "estio",
      ),
      false,
    );
    assert.equal(
      (
        await db.$queryRaw<
          unknown[]
        >`select 1 from access_event where request=${r.id}::uuid and kind='active'`
      ).length,
      1,
    );
  }
  assert.equal(locationIds.size, 2);
});

test("team conflicts require the current named role and never admit a second business on replay", async (t) => {
  assert.match(process.env.DATABASE_URL || "", /host=\/tmp\/accesspg\./);
  t.after(() => db.$disconnect());
  const actions = review();
  for (const realm of ["estio", "substo"] as const) {
    const owner = person("manager_" + realm, "manager@example.org");
    await actions.invite(
      form({ realm, email: owner.emailAddresses[0].emailAddress }),
    );
    assert.equal(await allowed(realm, owner.id, async () => owner), true);
    const [actor] = await db.$queryRaw<
      { locationId: string; userId: string; role: "ADMIN" }[]
    >`
      select p."locationId",p."userId",p.role from "UserLocationRole" p join "User" u on u.id=p."userId" where u."clerkId"=${owner.id}`;
    const email = "applicant@example.org",
      user = person("applicant_" + realm, email);
    const [pending] = await db.$queryRaw<
      store.Entry[]
    >`insert into access_request(realm,email,state,verified)
      values(${realm},${email},'pending',true) returning *`;
    const invite = (address: string, role: string) =>
      inviteMember(
        db,
        realm,
        actor,
        { email: address, role },
        async () => null,
      );
    assert.equal((await invite(email, "PLATFORM_ADMIN")).ok, false);
    assert.equal((await invite(email, "MEMBER")).ok, true);
    const proposed = await entry(realm, email);
    await assert.rejects(actions.decide(approve(pending)), /changed/);
    await assert.rejects(actions.decide(approve(proposed)), /Team invitation/);
    const [separate] = await db.$queryRaw<
      store.Entry[]
    >`insert into access_request(realm,email,state,verified)
      values(${realm},'separate@example.org','pending',true) returning *`;
    const bulk = approve(proposed);
    bulk.append("entry", separate.id + ":1");
    await assert.rejects(actions.decide(bulk), /Team invitation/);
    assert.equal((await entry(realm, separate.email)).state, "pending");
    assert.equal(await allowed(realm, user.id, async () => user), false);
    const [choice] = await teamReview.teamChoices(realm, email);
    assert.equal(choice.role, "MEMBER");
    await actions.decide(approve(proposed, choice.id));
    const granted = await entry(realm, email);
    assert.equal(granted.intent, "team");
    assert.equal(granted.team_role, "MEMBER");
    assert.equal(granted.location_id, null);
    await actions.decide(approve(granted, choice.id));
    assert.equal(
      (await entry(realm, email)).approved_at?.getTime(),
      granted.approved_at?.getTime(),
    );
    await db.$executeRaw`update "LocationInvitation" set role='ADMIN' where id=${granted.team_id}`;
    assert.equal(await allowed(realm, user.id, async () => user), false);
    await assert.rejects(
      actions.decide(approve(await entry(realm, email), choice.id)),
      /changed/,
    );
    assert.equal(await db.user.count({ where: { clerkId: user.id } }), 0);
    assert.equal((await invite(email, "MEMBER")).ok, true);
    const [fresh] = await teamReview.teamChoices(realm, email);
    await db.$executeRaw`insert into "Location"(id,name,"authRealm") values(${"other_" + realm},'Other',${realm}::"AuthRealm")`;
    await db.$executeRaw`insert into "_LocationToUser" values(${"other_" + realm},${actor.userId})`;
    await db.$executeRaw`insert into "UserLocationRole"(id,"userId","locationId",role) values(${"other_" + realm},${actor.userId},${"other_" + realm},'ADMIN')`;
    const secondActor = { ...actor, locationId: "other_" + realm };
    assert.ok(
      (
        await inviteMember(
          db,
          realm,
          secondActor,
          { email, role: "ADMIN" },
          async () => null,
        )
      ).ok,
    );
    assert.equal((await teamReview.teamChoices(realm, email)).length, 2);
    await actions.decide(approve(await entry(realm, email), fresh.id));
    const enter = () =>
      allowed(realm, user.id, async () => ({
        ...user,
        publicMetadata: {
          source: "team_invite",
          role: "ADMIN",
          locationId: "other",
        },
      }));
    assert.deepEqual(await Promise.all([enter(), enter()]), [true, true]);
    const member = await db.user.findUniqueOrThrow({
      where: { clerkId: user.id },
      select: {
        id: true,
        locations: { select: { id: true } },
        locationRoles: { select: { role: true } },
      },
    });
    assert.deepEqual(member.locations, [{ id: actor.locationId }]);
    assert.deepEqual(member.locationRoles, [{ role: "MEMBER" }]);
    assert.equal((await entry(realm, email)).location_id, actor.locationId);
    assert.equal(
      await verifyUserHasAccessToLocation(user.id, actor.locationId),
      true,
    );
    assert.equal(
      await verifyUserIsLocationAdmin(user.id, actor.locationId, realm),
      false,
    );
    assert.equal(
      await verifyUserHasAccessToLocation(user.id, secondActor.locationId),
      false,
    );
    assert.equal(
      (
        await inviteMember(
          db,
          realm,
          actor,
          { email, role: "ADMIN" },
          async () => user,
        )
      ).ok,
      false,
    );
    assert.equal(
      await verifyUserIsLocationAdmin(user.id, actor.locationId, realm),
      false,
    );
    await db.$executeRaw`delete from "UserLocationRole" where "userId"=${member.id}`;
    assert.equal(await enter(), false);
    assert.equal(
      await verifyUserHasAccessToLocation(user.id, actor.locationId),
      false,
    );
    assert.equal(
      await db.location.count({ where: { autoCreatedForUserId: member.id } }),
      0,
    );
    assert.equal(
      await db.userLocationRole.count({ where: { userId: member.id } }),
      0,
    );

    // A submit from an old team screen must not replace a newer decision.
    const reissued = "reissued@example.org";
    const resend = (previousId: string, role: string) =>
      inviteMember(
        db,
        realm,
        actor,
        { email: reissued, role, previousId },
        async () => null,
      );
    assert.ok((await invite(reissued, "ADMIN")).ok);
    const oldAdmin = await entry(realm, reissued);
    assert.ok((await invite(reissued, "MEMBER")).ok);
    const newMember = await entry(realm, reissued);
    assert.equal((await resend(oldAdmin.team_id!, "ADMIN")).ok, false);
    assert.equal((await resend(newMember.team_id!, "ADMIN")).ok, false);
    assert.equal((await entry(realm, reissued)).team_role, "MEMBER");
    assert.ok((await resend(newMember.team_id!, "MEMBER")).ok);
    const replacement = await entry(realm, reissued);
    assert.notEqual(newMember.team_id, replacement.team_id);
    assert.equal(
      replacement.approved_at?.getTime(),
      newMember.approved_at?.getTime(),
    );
    assert.equal((await resend(newMember.team_id!, "MEMBER")).ok, false);
    assert.equal(
      (await revokeMemberInvite(db, realm, actor, newMember.team_id!)).ok,
      false,
    );
    assert.ok(
      (await revokeMemberInvite(db, realm, actor, replacement.team_id!)).ok,
    );
    assert.ok((await invite(reissued, "MEMBER")).ok);
    assert.equal((await resend(replacement.team_id!, "MEMBER")).ok, false);
    assert.equal(
      (await revokeMemberInvite(db, realm, actor, replacement.team_id!)).ok,
      false,
    );
    assert.equal((await entry(realm, reissued)).state, "invited");

    const other = "direct@example.org";
    assert.equal((await invite(other, "ADMIN")).ok, true);
    const direct = await entry(realm, other);
    assert.ok(direct.team_id && direct.team_direct);
    assert.equal(
      (await revokeMemberInvite(db, realm, actor, direct.team_id)).ok,
      true,
    );
    const invitee = person("direct_" + realm, other);
    await db.$executeRaw`update access_policy set mode='open' where realm=${realm}`;
    assert.equal(await allowed(realm, invitee.id, async () => invitee), false);
    assert.equal((await invite(other, "MEMBER")).ok, true);
    await db.$executeRaw`update access_policy set mode='closed' where realm=${realm}`;
    assert.equal(await allowed(realm, invitee.id, async () => invitee), false);
    await db.$executeRaw`update access_policy set mode='approval' where realm=${realm}`;
    assert.equal(await allowed(realm, invitee.id, async () => invitee), true);
    assert.equal((await entry(realm, other)).location_id, actor.locationId);
    const addToOther = () =>
      inviteMember(
        db,
        realm,
        secondActor,
        { email: other, role: "MEMBER" },
        async () => invitee,
      );
    await db.$executeRaw`update access_request set state='suspended' where realm=${realm} and email=${other}`;
    assert.equal((await addToOther()).ok, false);
    assert.equal(
      await verifyUserHasAccessToLocation(invitee.id, actor.locationId),
      false,
    );
    await db.$executeRaw`update access_request set state='active' where realm=${realm} and email=${other}`;
    assert.equal((await addToOther()).ok, true);
    assert.equal(
      await verifyUserHasAccessToLocation(invitee.id, secondActor.locationId),
      true,
    );
    assert.ok((await invite("lost-admin@example.org", "MEMBER")).ok);
    await db.$executeRaw`update "UserLocationRole" set role='MEMBER' where "userId"=${actor.userId} and "locationId"=${actor.locationId}`;
    const lost = person("lost_" + realm, "lost-admin@example.org");
    assert.equal(await allowed(realm, lost.id, async () => lost), false);
    assert.equal((await invite("other@example.org", "MEMBER")).ok, false);
  }
});

test("open mode does not turn customer leads, missing roles, stale tickets or conflicting identities into owners", async (t) => {
  assert.match(process.env.DATABASE_URL || "", /host=\/tmp\/accesspg\./);
  t.after(() => db.$disconnect());
  await db.$executeRaw`update access_policy set mode='open'`;
  const lead = person("website", "website@example.org");
  assert.equal(
    await allowed("estio", lead.id, async () => ({
      ...lead,
      unsafeMetadata: { locationId: "customer" },
    })),
    false,
  );
  await db.$executeRaw`insert into "Contact"(id,"clerkUserId") values('test',${lead.id})`;
  assert.equal(await allowed("estio", lead.id, async () => lead), false);
  assert.equal(await db.user.count({ where: { clerkId: lead.id } }), 0);
  for (const realm of ["estio", "substo"] as const) {
    const wrong = person("stale_" + realm, "stale@example.org");
    assert.equal(
      await allowed(realm, wrong.id, async () => ({
        ...wrong,
        publicMetadata: {
          source: "team_invite",
          locationId: "legacy",
          role: "ADMIN",
        },
      })),
      false,
    );
    assert.equal(
      await allowed(realm, wrong.id, async () => ({
        ...wrong,
        publicMetadata: { source: "beta" },
      })),
      false,
    );
    assert.equal(
      await allowed(realm, wrong.id, async () => ({
        ...wrong,
        primaryEmailAddressId: null,
      })),
      false,
    );
    const other = person("collision_" + realm, "test@example.org");
    assert.equal(await allowed(realm, other.id, async () => other), false);
    await db.$executeRaw`insert into access_request(realm,email,subject,state) values(${realm},'missing@example.org',${"missing_" + realm},'active')`;
    assert.equal(await allowed(realm, "missing_" + realm), false);
    const fresh = person("open_" + realm, "open@example.org");
    assert.equal(await allowed(realm, fresh.id, async () => fresh), true);
    assert.equal((await entry(realm, "open@example.org")).intent, "owner");
  }
});

test("CRM displays the requested content without a second profile form, and failure offers retry and help", async () => {
  for (const realm of ["estio", "substo"]) {
    const deps: Record<string, unknown> = {
      "react/jsx-runtime": jsx,
      react: { Suspense: "section" },
      "next/headers": {},
      "next/navigation": {},
      "@/lib/auth/host-brand": {},
      "@/lib/auth/request-realm": { getRequestAuthRealm: async () => realm },
      "@clerk/nextjs/server": { auth: async () => ({ actor: null }) },
      "@/lib/auth/active-location": {
        resolveActiveLocation: async () => ({
          status: "authorized",
          user: { firstName: null, lastName: null },
          location: { id: "business" },
        }),
      },
      "@/lib/auth/impersonation": {},
      "@/components/app-shell/app-shell": { AppShell: "main" },
      "@/components/app-shell/app-shell-data": {
        getAppShellData: async () => ({}),
      },
      "./_components/admin-content-frame": { AdminContentFrame: "article" },
      "@/components/analytics/analytics-tracker": {
        AnalyticsTracker: () => null,
      },
      "./_components/location-presence-tracker": {
        LocationPresenceTracker: () => null,
      },
      "@/components/form": { FormScope: "main" },
      "@/components/wrapper/auth-frame": { AuthFrame: "div" },
      "@/app/(main)/(auth)/sign-up/[[...sign-up]]/form": {
        LeaveAccount: () => "Sign out",
      },
    };
    async function render(file: string, params: Record<string, unknown>) {
      const exports = {} as {
        default: (p: Record<string, unknown>) => Promise<React.ReactNode>;
      };
      const source = readFileSync("app/(main)/" + file, "utf8");
      const code = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
        },
      }).outputText;
      runInNewContext(code, {
        exports,
        require: (key: string) => {
          assert.ok(key in deps, key);
          return deps[key];
        },
      });
      return renderToStaticMarkup(await exports.default(params));
    }
    const crm = await render("admin/layout.tsx", {
      children: "Requested content",
    });
    assert.match(crm, /Requested content/);
    const error = await render("studio/access-help/page.tsx", {
      searchParams: Promise.resolve({}),
    });
    assert.match(error, /We couldn’t finish setting up your account/);
    assert.ok(
      error.includes(
        'href="' + (realm === "estio" ? "/admin" : "/studio") + '">Retry',
      ),
    );
    assert.match(error, /href="\/support">Get help/);
    const restricted = await render("studio/access-help/page.tsx", {
      searchParams: Promise.resolve({ restricted: "1" }),
    });
    assert.doesNotMatch(restricted, /Retry/);
    assert.match(restricted, /Get help/);
  }
});
