import assert from "node:assert/strict";
import { test, after } from "node:test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import db from "@/lib/db";
import * as billing from "./billing";
import * as store from "./store";

assert.match(
  process.env.DATABASE_URL || "",
  /^postgresql:\/\/[^@]+@localhost\/postgres\?host=\/tmp\/billingpg\.[a-zA-Z0-9]+$/,
);
after(async () => {
  await db.$disconnect();
});

const owner = { internalUserId: "p", clerkUserId: "platform" };
const a: store.Business = {
  realm: "estio",
  location: "A",
  actor: "a",
  subject: "adminA",
};
const b: store.Business = {
  realm: "substo",
  location: "B",
  actor: "b",
  subject: "adminB",
};
const d = { ...b, location: "D" };
function form(input: Record<string, string | number>) {
  const data = new FormData();
  for (const [k, v] of Object.entries(input)) data.set(k, String(v));
  return data;
}
const plan = {
  name: "Fixture",
  currency: "EUR",
  amount: "4.50",
  period_days: 30,
  trial_days: 5,
};
const create = { realm: "substo", kind: "create", version: 0, ...plan };
const changes = (input: Record<string, string | number>) =>
  store.configure(owner, form({ realm: "substo", ...input }));

test("reject implicit terms, invalid currencies and rounding", () => {
  for (const patch of [
    { currency: "XYZ" },
    { currency: "INVALID" },
    { currency: "" },
    { amount: "0.001" },
    { amount: "1e2" },
    { currency: "JPY" },
    { amount: "-1" },
    { period_days: "" },
    { trial_days: "" },
    { trial_days: -1 },
    { name: " " },
    { period_days: 0 },
  ]) {
    assert.equal(
      billing.configuration.safeParse(
        Object.fromEntries(form({ ...create, ...patch })),
      ).success,
      false,
    );
  }
  assert.equal(
    billing.configuration.safeParse(
      Object.fromEntries(form({ ...create, trial_days: 0 })),
    ).success,
    true,
  );
});

test("period boundaries include the last millisecond only and use UTC durations", () => {
  const now = new Date("2027-03-26T09:00:00Z");
  const offer = { id: "p", ...plan, offered: true };
  const trial = billing.transition("trial", offer, undefined, false, now);
  const event = {
    ...trial,
    kind: "trial" as const,
    created: now,
    plan: offer.id,
    revision: 1,
  };
  assert.equal(trial.ends_at.toISOString(), "2027-03-31T09:00:00.000Z");
  assert.equal(billing.status(event, new Date(+trial.ends_at - 1)), "trialing");
  assert.equal(billing.status(event, trial.ends_at), "expired");
  assert.throws(
    () => billing.transition("convert", offer, event, true, trial.ends_at),
    billing.BillingError,
  );
  assert.throws(
    () =>
      billing.transition(
        "trial",
        { ...offer, trial_days: 0 },
        undefined,
        false,
        now,
      ),
    billing.BillingError,
  );
});

// Exercise the actual page and server closures with synthetic request/session boundaries.
type Control = {
  label: string;
  fields: Record<string, string | number>;
  saveAction: (data: FormData) => Promise<string | null>;
};
const session = {
  host: "substo" as string,
  actor: false,
  access: "member",
  role: "ADMIN",
  business: b,
  platform: true,
};
async function render(platform = false) {
  const controls: Control[] = [];
  const ui = {
    SettingsPage: ({ title, children }: any) =>
      jsx.jsxs("main", { children: [title, children] }),
    SettingsCard: ({ title, help, children }: any) =>
      jsx.jsxs("section", { children: [title, help, children] }),
    SettingsRow: ({ label, help, children }: any) =>
      jsx.jsxs("div", { children: [label, help, children] }),
    StateTag: ({ on }: any) => (on ? "On" : "Off"),
  };
  const deps: Record<string, unknown> = {
    "react/jsx-runtime": jsx,
    "node:crypto": { randomUUID },
    "@/components/form": { Crumbs: () => null, FormPage: "main" },
    "@/app/(main)/settings/_components/settings-ui": ui,
    "../_components/settings-ui": ui,
    "@/lib/commercial/store": store,
    "@/lib/commercial/billing": billing,
    "@/lib/commercial/billing-form": {
      BillingForm: (props: Control) => {
        controls.push(props);
        return props.label;
      },
    },
    "@/lib/auth/platform-access": {
      getPlatformAdminContext: () => (session.platform ? owner : null),
    },
    "next/headers": { headers: () => new Headers({ host: session.host }) },
    "next/navigation": {
      notFound: () => {
        throw Error("denied");
      },
    },
    "next/cache": { revalidatePath: () => {} },
    "@clerk/nextjs/server": {
      auth: () => ({ actor: session.actor, userId: session.business.subject }),
    },
    "@/lib/auth/host-brand": {
      getHostBrandConfig: () => ({}),
      resolveHostBrand: (host: string) => host,
    },
    "@/lib/auth/active-location": {
      resolveActiveLocation: () => ({
        status: "authorized",
        role: session.role,
        location: {
          access: session.access,
          id: session.business.location,
          authRealm: session.business.realm,
        },
        user: { id: session.business.actor, clerkId: session.business.subject },
      }),
    },
  };
  const source = readFileSync(
    "app/(main)/" +
      (platform ? "platform/access" : "settings") +
      "/billing/page.tsx",
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const exports: Record<string, Function> = {};
  runInNewContext(code, {
    exports,
    require: (id: string) => {
      assert.ok(deps[id], id);
      return deps[id];
    },
  });
  const html = renderToStaticMarkup(
    await exports.default({ searchParams: Promise.resolve({ app: "substo" }) }),
  );
  return {
    html,
    control(label: string) {
      const c = controls.find((c) => c.label === label);
      assert.ok(c, label);
      return c;
    },
  };
}

test("sandbox, business boundaries, replay, renewal and cancellation", async (t) => {
  await t.test(
    "both realms start off with no plan or effect on access",
    async () => {
      assert.match((await render()).html, /Billing is off/);
      for (const realm of ["estio", "substo"] as const) {
        const o = await store.overview(owner, realm);
        assert.equal(o.settings.enabled, false);
        assert.deepEqual(o.offers, []);
      }
      await assert.rejects(
        store.configure(
          { internalUserId: "b", clerkUserId: "adminB" },
          form(create),
        ),
        /Platform administrator/,
      );
      session.platform = false;
      await assert.rejects(render(true), /denied/);
      session.platform = true;
    },
  );
  await t.test(
    "owner can stage a hidden plan and offer it only in Substo",
    async () => {
      const add = (await render(true)).control("Save hidden plan");
      assert.equal(
        await add.saveAction(form({ ...add.fields, ...plan })),
        null,
      );
      await assert.rejects(changes(create), /changed/);
      await changes({ version: 1, kind: "enable" });
      assert.match((await render()).html, /No plans are available/);
      const offer = (await render(true)).control("Offer plan");
      assert.equal(await offer.saveAction(form(offer.fields)), null);
      assert.deepEqual((await store.subscription(a)).offers, []);
      assert.match((await render()).html, /EUR.*4.50 every 30 days/);
    },
  );
  const start = (await render()).control("Start 5-day trial");
  const input = form(start.fields);
  await t.test(
    "posted actions recheck actor, active location, host, role and membership",
    async () => {
      for (const patch of [
        { actor: true },
        { access: "platform" },
        { role: "MEMBER" },
        { host: "tenant" },
        { host: "estio" },
      ]) {
        const old = { ...session };
        Object.assign(session, patch);
        await assert.rejects(render(), /denied/);
        assert.match((await start.saveAction(input))!, /administrator/);
        Object.assign(session, old);
      }
      session.business = d;
      assert.match((await start.saveAction(input))!, /changed/);
      session.business = b;
      await assert.rejects(
        store.subscription({ ...b, actor: "c", subject: "memberC" }),
        /access changed/,
      );
      await assert.rejects(
        store.subscription({ ...a, location: "B" }),
        /access changed/,
      );
      await db.$executeRaw`update "UserLocationRole" set role='MEMBER' where "userId"='b'`;
      assert.match((await start.saveAction(input))!, /access changed/);
      await db.$executeRaw`update "UserLocationRole" set role='ADMIN' where "userId"='b'`;
      await assert.rejects(
        store.checkout(b, form({ ...start.fields, plan: randomUUID() })),
        /changed/,
      );
      assert.deepEqual((await store.subscription(d)).events, []);
    },
  );
  await t.test(
    "two deliveries of one checkout create one event and one trial",
    async () => {
      const receipts = await Promise.all([
        store.checkout(b, input),
        store.checkout(b, input),
      ]);
      assert.deepEqual(receipts.map((r) => r.replay).sort(), [false, true]);
      assert.match((await render()).html, /Trial started/);
      assert.equal((await store.subscription(b)).events.length, 1);
      await assert.rejects(
        store.checkout(b, form({ ...start.fields, kind: "subscribe" })),
        /already used/,
      );
      await assert.rejects(
        store.checkout(d, form({ ...start.fields, location: "D" })),
        /already used/,
      );
    },
  );
  await t.test(
    "disable freezes actions and re-enable rejects stale forms",
    async () => {
      const convert = (await render()).control("Convert trial");
      await changes({ kind: "disable", version: 3 });
      assert.match(
        (await convert.saveAction(form(convert.fields)))!,
        /changed/,
      );
      await changes({ kind: "enable", version: 4 });
      assert.match(
        (await convert.saveAction(form(convert.fields)))!,
        /changed/,
      );
      const fresh = (await render()).control("Convert trial");
      assert.equal(await fresh.saveAction(form(fresh.fields)), null);
      const [active, trial] = (await store.subscription(b)).events;
      assert.equal(+active.ends_at - Number(trial.ends_at), 30 * 86400000);
    },
  );
  await t.test(
    "concurrent renewals and old retries cannot extend twice",
    async () => {
      const renew = (await render()).control("Renew");
      const results = await Promise.allSettled([
        store.checkout(b, form(renew.fields)),
        store.checkout(b, form({ ...renew.fields, request: randomUUID() })),
      ]);
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
      assert.deepEqual(await store.checkout(b, input), {
        revision: 1,
        replay: true,
      });
      const [latest, previous] = (await store.subscription(b)).events;
      assert.equal(latest.revision, 3);
      assert.equal(+latest.ends_at - Number(previous.ends_at), 30 * 86400000);
    },
  );
  await t.test("decline, recovery, cancellation and trial reuse", async () => {
    for (const label of [
      "Simulate decline",
      "Retry renewal",
      "Cancel subscription",
    ]) {
      const c = (await render()).control(label);
      assert.equal(await c.saveAction(form(c.fields)), null);
    }
    const view = await render();
    assert.match(view.html, /Cancelled/);
    assert.doesNotMatch(view.html, /Start 5-day trial/);
    const again = view.control("Test checkout");
    await assert.rejects(
      store.checkout(b, form({ ...again.fields, kind: "trial" })),
      /unavailable/,
    );
    assert.equal(await again.saveAction(form(again.fields)), null);
    assert.match((await render()).html, /Active/);
    assert.match((await render(true)).html, /Brand B · Checkout completed/);
    assert.equal((await store.subscription(d)).used, false);
  });
  await t.test(
    "Estio checkout rejects a real Substo plan, retains hidden terms and expires at the saved boundary",
    async () => {
      session.host = "estio";
      session.business = a;
      try {
        await changes({
          ...create,
          realm: "estio",
          name: "Estio fixture",
          trial_days: 0,
        });
        const [estio] = (await store.overview(owner, "estio")).offers;
        await changes({
          realm: "estio",
          kind: "offer",
          plan: estio.id,
          version: 1,
        });
        await changes({ realm: "estio", kind: "enable", version: 2 });
        const view = await render();
        assert.match(view.html, /Estio fixture/);
        assert.doesNotMatch(view.html, /Start .*trial<|Brand B/);
        const test = view.control("Test checkout");
        await assert.rejects(
          store.checkout(a, form({ ...test.fields, plan: start.fields.plan })),
          /changed/,
        );
        assert.equal(await test.saveAction(form(test.fields)), null);
        await changes({
          realm: "estio",
          kind: "hide",
          plan: estio.id,
          version: 3,
        });
        const renew = (await render()).control("Renew");
        assert.equal(await renew.saveAction(form(renew.fields)), null);
        await db.$executeRaw`update billing_event set ends_at=now() where location_id='A' and revision=2`;
        const expired = await render();
        assert.match(expired.html, /Expired/);
        assert.match(expired.html, /No plans are available/);
        await assert.rejects(
          store.checkout(
            a,
            form({
              ...test.fields,
              version: 4,
              revision: 2,
              request: randomUUID(),
            }),
          ),
          /unavailable/,
        );
        assert.equal((await store.subscription(b)).events.length, 7);
      } finally {
        session.host = "substo";
        session.business = b;
      }
    },
  );
  await t.test(
    "revocation blocks retries and reads, with no change to another business",
    async () => {
      await db.$executeRaw`update access_request set state='suspended' where subject='adminB'`;
      await assert.rejects(store.checkout(b, input), /access changed/);
      await assert.rejects(store.subscription(b), /access changed/);
      assert.equal((await store.subscription(a)).events.length, 2);
      const rows = await db.$queryRaw<
        { count: number }[]
      >`select count(*)::int from billing_event`;
      assert.equal(rows[0].count, 9);
      assert.deepEqual(await db.$queryRaw`select * from access_delivery`, []);
    },
  );
});
