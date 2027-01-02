import assert from "node:assert/strict";
import test from "node:test";
import { Monitor, Smartphone } from "lucide-react";
import React, { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as jsx from "react/jsx-runtime";
import { ListRow } from "@/components/form/content";
import { DEVICE_ROUTES } from "@/lib/settings/device-routes";
import { SettingsPath } from "../_components/settings-breadcrumb";
import { DevicePage } from "./device-page";
import { loadRoute } from "./route-test-helper";

type Session = {
  app: "estio" | "substo";
  role: "ADMIN" | "MEMBER";
  actor?: boolean;
  tenantHost?: boolean;
};

async function render(route: "overview" | "mobile", { app, role, actor, tenantHost = false }: Session) {
  const context = { requireSettingsContext: async () => ({ app, access: { role, userId: "fixture" }, locationId: "active", tenantHost }) };
  const page = loadRoute<void>(new URL(route === "mobile" ? "./mobile/page.tsx" : "./page.tsx", import.meta.url), {
    "react/jsx-runtime": jsx,
    "next/navigation": { notFound() { throw new Error("notFound"); } },
    "@clerk/nextjs/server": { auth: async () => ({ actor }) },
    "lucide-react": { Monitor, Smartphone },
    "@/components/form/content": { ListRow },
    "@/lib/settings/device-routes": { DEVICE_ROUTES },
    "../_components/context": context,
    "../../_components/context": context,
    "./device-page": { DevicePage },
    "../device-page": { DevicePage },
    "./mobile-devices": { MobileDevices: ({ substo }: { substo: boolean }) => substo ? "iPhone controls" : "Estio controls" },
  });
  const result = await page();
  return markup(result, DEVICE_ROUTES[route]);
}

function markup(result: ReactNode, path: string) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "React");
  Object.defineProperty(globalThis, "React", { value: React, configurable: true });
  try {
    return renderToStaticMarkup(createElement(SettingsPath.Provider, { value: path }, result));
  } finally {
    if (previous) Object.defineProperty(globalThis, "React", previous);
    else Reflect.deleteProperty(globalThis, "React");
  }
}

test("Devices and Mobile use the current route for one breadcrumb, one heading and the active tab", async () => {
  for (const app of ["estio", "substo"] as const) {
    const overview = await render("overview", { app, role: "ADMIN" });
    assert.match(overview, />Devices<\/h1>/);
    assert.match(overview, /class="fm-list".*href="\/settings\/devices\/mobile".*href="\/settings\/devices\/computer"/);
    const mobile = await render("mobile", { app, role: "ADMIN" });
    assert.equal(mobile.match(/aria-label="Breadcrumb"/g)?.length, 1);
    assert.equal(mobile.match(/<h1/g)?.length, 1);
    assert.match(mobile, /href="\/settings">Settings<.*href="\/settings\/devices">Devices<.*aria-current="page">Mobile</);
    assert.match(mobile, /aria-current="page" href="\/settings\/devices\/mobile"/);
    assert.match(mobile, app === "substo" ? /iPhone controls/ : /Estio controls/);
  }
});

test("members and impersonators see the Mobile notice without mounting the inventory client", async () => {
  for (const app of ["estio", "substo"] as const) {
    for (const session of [{ role: "MEMBER" }, { role: "ADMIN", actor: true }] as const) {
      const html = await render("mobile", { app, ...session });
      assert.match(html, /admin can manage mobile devices from their own account/);
      assert.doesNotMatch(html, /controls/);
    }
  }
});

test("Estio tenant admins retain Mobile access without a dead Computer link", async () => {
  for (const route of ["overview", "mobile"] as const) {
    const html = await render(route, { app: "estio", role: "ADMIN", tenantHost: true });
    assert.match(html, /href="\/settings\/devices\/mobile"/);
    assert.doesNotMatch(html, /\/settings\/devices\/computer/);
    await assert.rejects(render(route, { app: "estio", role: "MEMBER", tenantHost: true }), /notFound/);
    await assert.rejects(render(route, { app: "estio", role: "ADMIN", actor: true, tenantHost: true }), /notFound/);
  }
});
