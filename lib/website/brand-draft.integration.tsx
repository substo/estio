// bash scripts/test-access-beta.sh --test-name-pattern="private brand draft" lib/website/brand-draft.integration.tsx
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import React from "react";
import * as jsx from "react/jsx-runtime";
import * as buttons from "@/components/form/button";
import * as content from "@/components/form/content";
import * as settings from "@/app/(main)/settings/_components/settings-ui";
import { renderToStaticMarkup } from "react-dom/server";
import db from "@/lib/db";
import { businessView } from "@/lib/business-profile/view";
import { isSubstoCrmAction } from "@/lib/auth/substo-crm-actions";
import { BrandDraftPreview } from "@/app/(main)/settings/general/profile/brand-draft-preview";
import * as contract from "./brand-draft";
import * as store from "./brand-draft-store";

(globalThis as { React?: typeof React }).React = React;

const site = {
  navLinks: [{ type: "category", children: [{ label: "Existing", href: "/old" }] }],
  footerLinks: [{ label: "Unsafe", href: "javascript:alert(0)" }],
  theme: { logo: { textTop: "Old brand" }, internal: "do not copy" },
};
const business = businessView(null, { name: "Original" });

function load(file: string, ports: Record<string, unknown>) {
  const code = ts.transpileModule(readFileSync(file, "utf8"), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  runInNewContext(code, { exports, require: (id: string) => ports[id] });
  return exports;
}

const { BrandDraftEditor } = load("app/(main)/settings/general/profile/brand-draft-editor.tsx", {
  react: React, "react/jsx-runtime": jsx, "@/components/form/button": buttons, "@/components/form/content": content,
  "../../_components/settings-ui": settings, "@/lib/website/brand-draft": contract,
  "./brand-draft-preview": { BrandDraftPreview }, "./brand-draft-actions": {},
}) as typeof import("@/app/(main)/settings/general/profile/brand-draft-editor");

// Use the real service with isolated authentication and read-only legacy sources.
function session(scope: contract.DraftScope, overrides: Record<string, unknown> = {}, actor?: object) {
  const { locationId, app, userId } = scope;
  const resolution = {
    status: "authorized", role: "ADMIN", user: { id: userId, clerkId: userId },
    location: { id: locationId, authRealm: app, access: "member" }, ...overrides,
  };
  const ports: Record<string, unknown> = {
    "server-only": {}, "@/lib/db": db, "./brand-draft": contract, "./brand-draft-store": store,
    "@clerk/nextjs/server": { auth: async () => ({ userId, actor }) },
    "@/lib/auth/tenant-context": { resolveTenantContext: async () => ({ app, locationId, resolution }) },
    "@/lib/business-profile/service": { getBusinessDetails: async () => business },
    "./settings-service": { getWebsiteSettings: async () => ({ payload: site }) },
  };
  return load("lib/website/brand-draft-service.ts", ports) as typeof import("./brand-draft-service");
}

test("private brand draft saves and previews together, scoped to active direct admins", async t => {
  assert.match(process.env.DATABASE_URL || "", /@localhost\/postgres\?host=\/tmp\/accesspg\.[a-zA-Z0-9]+$/);
  t.after(() => db.$disconnect());
  assert.equal(isSubstoCrmAction("settings/general/profile/brand-draft-actions.ts", "saveBrandDraftAction"), true);
  const original = JSON.stringify({ site, business });
  for (const app of ["estio", "substo"] as const) {
    const locationId = "draft-" + app;
    const userId = "admin-" + app;
    const scope = { app, locationId, userId };
    await db.$executeRaw`INSERT INTO "Location"(id, name, "authRealm") VALUES (${locationId}, 'Original', ${app}::"AuthRealm")`;
    await db.$executeRaw`INSERT INTO "User"(id,"authRealm","clerkId") VALUES (${userId},${app}::"AuthRealm",${userId})`;
    await db.$executeRaw`INSERT INTO "_LocationToUser" VALUES (${locationId}, ${userId})`;
    await db.$executeRaw`INSERT INTO "UserLocationRole"(id,"locationId","userId",role) VALUES (${userId},${locationId},${userId},'ADMIN')`;
    const admin = session(scope);
    await db.$executeRaw`INSERT INTO access_request(realm,email,subject,state)
      VALUES (${app},'draft@example.org',${userId},'active')`;
    const empty = renderToStaticMarkup(<BrandDraftEditor scope={scope} version={0}
      draft={contract.initialBrandDraft(businessView(null, {}))} />);
    assert.match(empty, /No saved draft yet/);
    assert.match(empty, /Add link to Navigation/);
    assert.match(empty, /Preview draft/);
    assert.match(empty, /Save draft/);
    const opened = await admin.openBrandDraft(locationId);
    assert.ok(opened && opened.version === 0);
    assert.equal(opened.draft.name, "Original");
    assert.equal(opened.draft.navLinks[0].href, "/old");
    assert.equal(opened.draft.footerLinks.length, 0);
    assert.doesNotMatch(JSON.stringify(opened), /do not copy/);
    assert.equal(await store.readDraft(db, scope), null);
    const draft = { ...opened.draft, name: "Proposed " + app, description: "<script>fiction</script>",
      primary: "#ee9900", brandName: "New brand", voice: "Calm", hero: "https://example.org/cover.webp",
      logo: "https://example.org/logo.png", navLinks: [{ label: "Work", href: "/work" }],
      footerLinks: [{ label: "Help", href: "/help" }], legalLinks: [{ label: "Terms", href: "/terms" }] };
    for (const invalid of [{ logo: "data:image/svg+xml,bad" }, { hero: "https://user:pass@example.org/" },
      { navLinks: [{ label: "Bad", href: "//example.org" }] }, { published: true }]) {
      assert.ok("error" in await admin.saveBrandDraft(scope, 0, { ...draft, ...invalid }));
    }
    const save = () => admin.saveBrandDraft(scope, 0, draft);
    for (const result of await Promise.all([save(), save()])) assert.equal("version" in result && result.version, 1);
    const reopened = await session(scope).openBrandDraft(locationId);
    assert.ok(reopened);
    assert.deepEqual(reopened.draft, draft);
    const editor = renderToStaticMarkup(<BrandDraftEditor {...reopened} />);
    assert.match(editor, /Private draft saved/);
    assert.match(editor, /cover.webp/);
    assert.match(editor, /Footer links 1 address/);
    assert.doesNotMatch(editor, /<img /);
    const html = renderToStaticMarkup(<BrandDraftPreview draft={reopened.draft} />);
    for (const part of [draft.name, "New brand", "#ee9900", "cover.webp", "logo.png", "/work", "/help", "/terms", "Calm"]) {
      assert.ok(html.includes(part), part);
    }
    assert.doesNotMatch(html, /<a |<script>/);
    assert.match(html, /&lt;script&gt;/);
    for (const denied of [session(scope, {}, { sub: "operator" }), session(scope, { role: "MEMBER" }),
      session(scope, { location: { id: locationId, authRealm: app, access: "platform" } }),
      session(scope, { location: { id: locationId, authRealm: "other", access: "member" } })]) {
      assert.equal(await denied.openBrandDraft(locationId), null);
      assert.ok("error" in await denied.saveBrandDraft(scope, 1, draft));
    }
    assert.ok("error" in await admin.saveBrandDraft({ ...scope, locationId: "other" }, 1, draft));
    assert.ok("error" in await admin.saveBrandDraft({ ...scope, userId: "other" }, 1, draft));
    const edits = ["Current", "Other"].map(name => ({ ...draft, name }));
    const outcomes = await Promise.all(edits.map(edit => admin.saveBrandDraft(scope, 1, edit)));
    assert.equal(outcomes.filter(result => "version" in result).length, 1);
    assert.ok("error" in await save());
    const winner = edits[outcomes.findIndex(result => "version" in result)];
    assert.deepEqual((await session(scope).openBrandDraft(locationId))?.draft, winner);
    // Keep the resolved session and both membership edges intact while access changes.
    await db.$executeRaw`UPDATE access_request SET state='suspended' WHERE realm=${app} AND subject=${userId}`;
    assert.ok("error" in await admin.saveBrandDraft(scope, 2, draft));
    assert.equal(await admin.openBrandDraft(locationId), null);
    await db.$executeRaw`UPDATE access_request SET state='active' WHERE realm=${app} AND subject=${userId}`;
    assert.deepEqual((await admin.openBrandDraft(locationId))?.draft, winner);
    await db.$executeRaw`DELETE FROM "_LocationToUser" WHERE "A" = ${locationId}`;
    assert.equal(await admin.openBrandDraft(locationId), null);
    assert.ok("error" in await admin.saveBrandDraft(scope, 2, draft));
    assert.equal((await db.location.findUnique({ where: { id: locationId }, select: { name: true } }))?.name, "Original");
    assert.equal(JSON.stringify({ site, business }), original);
  }
});
