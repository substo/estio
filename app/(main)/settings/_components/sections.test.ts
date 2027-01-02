import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import test from "node:test";
import { providerIds, providerForSlug, providerHref } from "@/lib/settings/connection-pages";
import { CONNECTION_IDS } from "@/lib/studio/ai/connections";
import { AI_TYPES } from "./settings-tabs";
import { classifySubstoRoute } from "@/lib/auth/host-routing-policy";
import { connectionItems, visibleSettingsSections } from "./sections";

const locationRoutesInBothApps = ["general", "connections", "conversations", "automation", "voices", "ai", "devices", "team", "notifications", "knowledge", "website"];
const estioSections = ["contacts", "live-assist", "property-media", "prospecting", "media", "location-data"];
const connectionPages = [
  "google", "microsoft", "provider-sync", "ghl", "old-crm",
  "chatgpt-subscription", "whatsapp", "whatsapp/linked-phone", "whatsapp/meta", "whatsapp/twilio",
];

const pageExists = (path: string) => {
  if (path === "/settings/connections/social") return existsSync(new URL("../../(personal)/settings/connections/social/page.tsx", import.meta.url));
  const provider = providerForSlug(path.split("/").at(-1)!);
  const route = provider && path === providerHref(provider) ? "/settings/connections/[provider]" : path;
  return existsSync(new URL(`../..${route}/page.tsx`, import.meta.url));
};
const menu = (...args: Parameters<typeof visibleSettingsSections>) => visibleSettingsSections(...args).map(section => section.href);

test("shared Settings and Connections agree with their realm-specific menu and route policies", () => {
  assert.ok(!pageExists("/settings/integrations"));
  const estio = menu("estio", "ADMIN", false);
  const substo = menu("substo", "ADMIN", false);
  for (const section of locationRoutesInBothApps) {
    const route = `/settings/${section}`;
    assert.ok(estio.includes(route) && substo.includes(route), route);
    assert.equal(classifySubstoRoute(route), "settings", route);
    assert.ok(pageExists(route), route);
  }
  for (const section of estioSections) {
    const route = `/settings/${section}`;
    assert.ok(estio.includes(route) && !substo.includes(route), route);
    assert.equal(classifySubstoRoute(route), "blocked", route);
    assert.ok(pageExists(route), route);
  }
  for (const section of connectionPages) {
    const route = `/settings/connections/${section}`;
    assert.ok(pageExists(route), route);
    assert.equal(classifySubstoRoute(route), ["whatsapp", "whatsapp/linked-phone"].includes(section) ? "settings" : "blocked", route);
  }
  for (const section of ["appearance", "navigation"]) {
    const route = `/admin/content/website/${section}`;
    assert.ok(pageExists(route), route);
    assert.equal(classifySubstoRoute(route), "crm", route);
    assert.ok(!estio.includes(route) && !substo.includes(route), route);
  }
});

test("Knowledge settings is available to signed-in Studio members on the two first-party hosts", () => {
  const route = "/settings/knowledge";
  for (const app of ["estio", "substo"] as const) {
    assert.ok(menu(app, "MEMBER", false).includes(route));
    assert.ok(!menu(app, "ADMIN", true).includes(route));
    assert.ok(!menu(app, null, false).includes(route));
  }
  assert.equal(classifySubstoRoute("/settings/knowledge/subject"), "blocked");
  assert.equal(existsSync(new URL("../../studio/(tenant)/knowledge/settings/page.tsx", import.meta.url)), false);
});

test("personal connections are in Settings independently of the selected Location or role", () => {
  const route = "/settings/connections/social";
  assert.ok(pageExists(route));
  assert.equal(classifySubstoRoute(route), "settings");
  for (const realm of ["estio", "substo"] as const) {
    for (const role of ["ADMIN", "MEMBER"] as const) {
      assert.ok(!menu(realm, role, false).includes(route));
      assert.ok(connectionItems(realm, role, false, false).some(item => item.href === route));
    }
    assert.deepEqual(menu(realm, null, false), [route]);
  }
  assert.ok(!menu("estio", "ADMIN", true).includes(route));
  assert.ok(!menu("estio", "ADMIN", false, true).includes(route));
  for (const section of ["team", "contacts", "conversations", "live-assist", "property-media", "media", "location-data"]) {
    assert.ok(!menu("estio", "MEMBER", false).includes(`/settings/${section}`), section);
  }
});

test("Website settings are available to active members and have dedicated Domains and Redirects pages", () => {
  for (const app of ["estio", "substo"] as const) {
    assert.ok(menu(app, "MEMBER", false).includes("/settings/website"));
    assert.ok(!menu(app, null, false).includes("/settings/website"));
  }
  assert.ok(pageExists("/settings/website/domains"));
  assert.ok(pageExists("/settings/website/redirects"));
  assert.ok(!pageExists("/admin/content/website"));
});


test("Connections lists each owner and editor once and does not expose restricted services", () => {
  for (const app of ["estio", "substo"] as const) {
    for (const role of ["MEMBER", "ADMIN"] as const) {
      for (const impersonating of [true, false]) {
        const items = connectionItems(app, role, false, impersonating);
        const routes = items.map(item => item.href);
        assert.equal(new Set(routes).size, routes.length);
        assert.equal(routes.includes("/settings/connections/social"), !impersonating);
        assert.equal(routes.includes("/settings/connections/google"), app === "estio" && !impersonating);
        assert.equal(routes.includes("/settings/connections/chatgpt-subscription"), app === "estio" && !impersonating);
        assert.ok(!routes.some(route => route.startsWith("/settings/devices")));
        assert.equal(routes.includes("/settings/connections/whatsapp"), (app === "estio" || !impersonating) && role === "ADMIN");
        assert.ok(!routes.includes("/settings/connections/ghl"));
        for (const id of providerIds) assert.ok(routes.includes(providerHref(id)));
        assert.equal(menu(app, role, false, impersonating).filter(path => path === "/settings/connections").length, 1);
        for (const item of items) {
          assert.ok(pageExists(item.href));
          if (app === "substo") assert.notEqual(classifySubstoRoute(item.href), "blocked");
          if (["Social accounts", "Google Workspace", "Microsoft Outlook"].includes(item.label)) assert.equal(item.group, "Your account");
        }
      }
    }
  }
  assert.ok(connectionItems("estio", "ADMIN", false, false, true).some(item => item.href.endsWith("/ghl")));
  assert.deepEqual(connectionItems("estio", null, false, false).map(i => i.href), ["/settings/connections/social"]);
  assert.deepEqual(connectionItems("estio", null, false, true), []);
  assert.deepEqual(connectionItems("estio", null, true, false), []);
});

test("every API service has one direct editor in Connections and no separate AI directory", () => {
  assert.deepEqual([...providerIds].sort(), [...CONNECTION_IDS].sort());
  assert.equal(new Set(providerIds.map(providerHref)).size, providerIds.length);
  assert.ok(!pageExists("/settings/ai/connections"));
  assert.ok(!pageExists("/account/connections"));
  assert.ok(AI_TYPES.every(tab => !tab.href.includes("connections")));
  for (const id of providerIds) {
    const path = providerHref(id);
    assert.ok(pageExists(path), path);
    assert.equal(classifySubstoRoute(path), "settings");
    assert.equal(classifySubstoRoute(path + "/extra"), "blocked");
  }
  for (const slug of ["constructor", "toString", "google", "unknown", "openai-api"]) {
    assert.equal(providerForSlug(slug), undefined);
  }
});

test("billing is limited to direct first-party administrators of either app", () => {
  for (const app of ["estio", "substo"] as const) {
    for (const role of ["ADMIN", "MEMBER"] as const) {
      for (const tenant of [true, false]) for (const actor of [true, false]) {
        assert.equal(menu(app, role, tenant, actor).includes("/settings/billing"), role === "ADMIN" && !tenant && !actor);
      }
    }
  }
});

test("Devices and its two child pages keep the same access boundaries in both editions", () => {
  for (const path of ["/settings/devices", "/settings/devices/mobile", "/settings/devices/computer"]) {
    assert.ok(pageExists(path), path);
    assert.equal(classifySubstoRoute(path), "settings");
  }
  for (const path of ["/settings/computer", "/settings/connections/sms-relay"]) {
    assert.ok(!pageExists(path));
    assert.equal(classifySubstoRoute(path), "blocked");
  }
  for (const app of ["estio", "substo"] as const) {
    for (const role of ["ADMIN", "MEMBER", null] as const) {
      for (const actor of [true, false]) {
        assert.equal(menu(app, role, false, actor).includes("/settings/devices"), !!role);
        assert.equal(menu(app, role, true, actor).includes("/settings/devices"), app === "estio" && role === "ADMIN" && !actor);
      }
    }
  }
});

test("literal Settings links across the app point to real pages, including seed content and companion links", () => {
  const root = fileURLToPath(new URL("../../../../", import.meta.url));
  const checked = new Set<string>();
  for (const dir of ["app", "components", "lib", "scripts"]) {
    const base = join(root, dir);
    for (const file of readdirSync(base, { recursive: true, encoding: "utf8" })) {
      if (!/\.[jt]sx?$/.test(file) || file.includes(".test.")) continue;
      const source = readFileSync(join(base, file), "utf8");
      for (const [, path] of source.matchAll(/["'`](\/settings\/[\w/-]+)(?=["'`?#])/g)) {
        if (checked.has(path)) continue;
        assert.ok(pageExists(path), `${dir}/${file} links to missing page ${path}`);
        checked.add(path);
      }
    }
  }
  assert.ok(checked.has("/settings/devices/mobile") && checked.has("/settings/devices/computer"));
});
