import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import { isSubstoCrmAction } from "@/lib/auth/substo-crm-actions";

function load(file: string, dependencies: Record<string, unknown>): any {
    const module = { exports: {} };
    const code = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
    vm.runInNewContext(code, { module, exports: module.exports, require: (name: string) => dependencies[name] || {}, console: { log() {}, error() {} }, process, FormData, URL });
    return module.exports;
}

test("every shared website AI entry rejects a different brand before reading config, fetching or calling AI", async () => {
    const guards: string[] = [];
    const actions = load("app/(main)/admin/content/ai-actions.ts", {
        "@/lib/auth/crm-action-guard": { assertCrmActionAllowed: async (_module: string, action: string) => { guards.push(action); } },
        "@clerk/nextjs/server": { auth: async () => ({ userId: "substo-user" }) },
        "@/lib/auth/location-context": { getLocationContext: async () => ({ id: "own-brand" }) },
        "@/lib/db": { siteConfig: { findUnique: () => { throw new Error("Unexpected config access"); } } },
    });
    const calls = [
        () => actions.generateContentFromUrl("https://example.com", "other-brand"),
        () => actions.regeneratePageDesign([], "other-brand"),
        () => actions.generateBrandVoiceFromSite("other-brand"),
        () => actions.refineBlockContent({}, "Improve", "other-brand"),
        () => actions.generateSiteTheme("other-brand", "Improve", {}),
        () => actions.generateSectionFromPrompt("other-brand", "Hero"),
    ];
    for (const call of calls) {
        const result = await call(); assert.equal(result.success, false); assert.match(result.error, /Active location mismatch/);
    }
    assert.equal(guards.length, 6);
});

test("shared navigation rejects foreign brand IDs and resolves the admin inside the request realm", async () => {
    let reads = 0;
    const actions = load("app/(main)/admin/content/website/navigation/actions.ts", {
        "@/lib/auth/crm-action-guard": { assertCrmActionAllowed: async () => {} },
        "@clerk/nextjs/server": { auth: async () => ({ userId: "clerk-user" }) },
        "@/lib/auth/request-realm": { getRequestAuthRealm: async () => "substo" },
        "@/lib/auth/location-context": { getLocationContext: async () => ({ id: "own-brand" }) },
        "@/lib/auth/permissions": { verifyUserIsLocationAdmin: async () => true },
        "@/lib/db": {
            user: { findUnique: async ({ where }: any) => { assert.equal(where.authRealm_clerkId.authRealm, "substo"); assert.equal(where.authRealm_clerkId.clerkId, "clerk-user"); return { id: "user" }; } },
            contentPage: { findMany: async ({ where }: any) => { reads++; assert.equal(where.locationId, "own-brand"); return [{ title: "About", slug: "about" }]; } },
        },
    });
    for (const call of [() => actions.getLivePages("foreign"), () => actions.saveNavigation("foreign", "nav", []), () => actions.saveFooterBio("foreign", ""), () => actions.saveFooterDisclaimer("foreign", ""), () => actions.saveNavigationStyle("foreign", "top")]) await assert.rejects(call, /Unauthorized/);
    assert.equal(reads, 0);
    const options = await actions.getLivePages("own-brand");
    assert.deepEqual(Array.from(options, (item: any) => item.value), ["/", "/blog", "/about"]);
    assert.equal(reads, 1);
});


test("shared homepage action rejects foreign brands/property sections and saves generic sections to the website document", async () => {
    const writes: any[] = [];
    const actions = load("app/(main)/admin/content/actions.ts", {
        "@/lib/auth/crm-action-guard": { assertCrmActionAllowed: async () => {} },
        "@clerk/nextjs/server": { auth: async () => ({ userId: "clerk-user" }) },
        "@/lib/auth/request-realm": { getRequestAuthRealm: async () => "substo" },
        "@/lib/auth/location-context": { getLocationContext: async () => ({ id: "own-brand" }) },
        "@/lib/auth/permissions": { verifyUserIsLocationAdmin: async () => true },
        "@/lib/db": { user: { findUnique: async ({ where }: any) => { assert.equal(where.authRealm_clerkId.authRealm, "substo"); return { id: "user" }; } } },
        "@/lib/website/settings-service": { saveWebsiteLayout: async (locationId: string, patch: any) => { writes.push({ locationId, patch }); } },
        "next/cache": { revalidatePath: () => {} },
    });
    const form = new FormData(); form.set("locationId", "foreign"); form.set("blocks", "[]");
    assert.equal((await actions.updateHomeConfig({}, form)).success, false);
    form.set("locationId", "own-brand"); form.set("blocks", JSON.stringify([{ type: "featured-properties" }]));
    assert.equal((await actions.updateHomeConfig({}, form)).success, false); assert.equal(writes.length, 0);
    form.set("blocks", JSON.stringify([{ type: "hero", headline: "Our business" }, { type: "features", title: "Services" }]));
    assert.equal((await actions.updateHomeConfig({}, form)).success, true);
    assert.equal(writes.length, 1); assert.equal(writes[0].locationId, "own-brand");
    assert.equal(writes[0].patch.heroContent.headline, "Our business");
    assert.deepEqual(Array.from(writes[0].patch.homeSections, (section: any) => section.type), ["hero", "features"]);
});

test("website publication requires the current Substo brand admin before reading or writing", async () => {
    let actor: { role: string; locationId: string } | null = null;
    const reads: string[] = [];
    const writes: string[] = [];
    const invalidated: string[] = [];
    const actions = load("app/(main)/settings/website/actions.ts", {
        "@/lib/auth/crm-action-guard": { assertCrmActionAllowed: async (module: string, action: string) => {
            assert.equal(isSubstoCrmAction(module, action), true);
        } },
        "@/lib/locations/substo-locations": { getSubstoLocationActor: async () => actor },
        "@/lib/db": { location: { findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
            reads.push(where.id);
            return { isPlatformMaster: true, websiteSlug: "substo", websitePublished: true };
        } } },
        "@/lib/substo-sites/service": { saveWebsiteSettings: async (_db: unknown, owner: { locationId: string }) => {
            writes.push(owner.locationId);
            return { message: "Saved" };
        } },
        "next/cache": { revalidatePath: (path: string) => invalidated.push(path) },
    });
    const form = new FormData();
    form.set("locationId", "active-brand");
    assert.match((await actions.saveSubstoWebsiteAction({}, form)).error, /admin access/);
    actor = { role: "MEMBER", locationId: "active-brand" };
    assert.match((await actions.saveSubstoWebsiteAction({}, form)).error, /admin access/);
    actor = { role: "ADMIN", locationId: "other-brand" };
    assert.match((await actions.saveSubstoWebsiteAction({}, form)).error, /active brand changed/);
    assert.deepEqual(reads, []);
    assert.deepEqual(writes, []);
    actor = { role: "ADMIN", locationId: "active-brand" };
    assert.equal((await actions.saveSubstoWebsiteAction({}, form)).message, "Saved");
    assert.deepEqual(reads, ["active-brand"]);
    assert.deepEqual(writes, ["active-brand"]);
    assert.ok(invalidated.includes("/settings/website"));
    assert.ok(invalidated.includes("/settings/website/domains"));
});

test("domain writes require the authenticated active Location admin in either app", async () => {
    let actor: unknown;
    const { requirePublicSiteDomainAdmin } = load("lib/public-site-domains/api-auth.ts", {
        "@/lib/auth/active-location": { resolveActiveLocation: async () => actor },
    });
    actor = { location: null, role: null };
    assert.equal(await requirePublicSiteDomainAdmin("current"), null);
    for (const authRealm of ["estio", "substo"]) {
        const location = { id: "current", authRealm, isPlatformMaster: false };
        const identity = { user: { id: "user" }, clerkUserId: "clerk" };
        actor = { location, ...identity, role: "MEMBER" };
        assert.equal(await requirePublicSiteDomainAdmin(location.id), null);
        actor = { location, ...identity, role: "ADMIN" };
        assert.equal(await requirePublicSiteDomainAdmin("other"), null);
        assert.equal((await requirePublicSiteDomainAdmin(location.id)).userId, "user");
        actor = { location: { ...location, isPlatformMaster: true }, ...identity, role: "ADMIN" };
        assert.equal(await requirePublicSiteDomainAdmin(location.id), null);
    }
});
