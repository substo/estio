import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import { z } from "zod";
import { isSubstoCrmAction } from "@/lib/auth/substo-crm-actions";
import { editorUrlChange, normalizeEditorSlug } from "@/lib/website-redirects/editor-path";
import { RedirectValidationError } from "@/lib/website-redirects/policy";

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

test("website publication checks the active admin and primary before writing in either realm", async () => {
    let actor: unknown = {};
    let primary = false;
    const writes: Array<{ id: string; published: boolean }> = [];
    const invalidated: string[] = [];
    const actions = load("app/(main)/settings/website/actions.ts", {
        "@/lib/auth/crm-action-guard": { assertCrmActionAllowed: async (module: string, action: string) => {
            assert.equal(isSubstoCrmAction(module, action), true);
        } },
        "@/lib/auth/active-location": { resolveActiveLocation: async () => actor },
        "@/lib/public-site-domains/service": {
            lockWebsiteLocation: async () => {},
            findCanonicalDomain: async () => primary ? { id: "primary" } : null,
        },
        "@/lib/db": { $transaction: async (run: Function) => run({
            location: { updateMany: async ({ where, data }: any) => {
                assert.equal(where.authRealm, "estio");
                assert.equal(where.userRoles.some.role, "ADMIN");
                writes.push({ id: where.id, published: data.websitePublished });
                return { count: 1 };
            } },
        }) },
        "@/lib/substo-sites/service": { saveWebsiteSettings: async (_db: unknown, owner: { locationId: string }, input: { published: boolean }) => {
            writes.push({ id: owner.locationId, published: input.published });
            return { message: "Saved" };
        } },
        "next/cache": { revalidatePath: (path: string) => invalidated.push(path) },
    });
    const form = new FormData();
    form.set("locationId", "active-location");
    form.set("published", "true");
    const save = () => actions.saveWebsitePublicationAction({}, form);
    assert.match((await save()).error, /admin access/);
    for (const authRealm of ["substo", "estio"]) {
        const location = { id: "active-location", authRealm, isPlatformMaster: false };
        const user = { id: "local-user" };
        actor = { role: "MEMBER", location, user };
        assert.match((await save()).error, /admin access/);
        actor = { role: "ADMIN", location: { ...location, id: "other-location" }, user };
        assert.match((await save()).error, /active Location changed/);
        actor = { role: "ADMIN", location, user };
        primary = false;
        form.set("published", "true");
        assert.match((await save()).error, /verified primary/);
        assert.equal(writes.length, 0);
        primary = true;
        assert.ok((await save()).message);
        primary = false;
        form.set("published", "false");
        assert.ok((await save()).message);
        assert.deepEqual(writes.splice(0), [
            { id: "active-location", published: true },
            { id: "active-location", published: false },
        ]);
    }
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

test("preview access requires the signed-in active Location on the matching app host", async () => {
    let host = "customer.example";
    let active: unknown;
    let calls = 0;
    const preview = load("lib/website/preview-access.ts", {
        "server-only": {},
        "next/headers": { headers: async () => new Headers({ host }) },
        "@/lib/auth/host-brand": {
            getHostBrandConfig: () => ({}),
            resolveHostBrand: (host: string) => host === "estio.co" ? "estio" : host === "substo.com" ? "substo" : "tenant",
        },
        "@/lib/auth/active-location": { resolveActiveLocation: async () => { calls++; return active; } },
    });
    const check = () => preview.getWebsitePreviewLocation();
    assert.equal(await check(), null);
    assert.equal(calls, 0);
    for (const authRealm of ["estio", "substo"]) {
        host = `${authRealm}.${authRealm === "estio" ? "co" : "com"}`;
        const location = { id: "own-location", authRealm, websitePublished: false };
        active = { status: "unauthenticated", location: null };
        assert.equal(await check(), null);
        active = { status: "selection_required", location: null };
        assert.equal(await check(), null);
        active = { status: "authorized", location: { ...location, authRealm: "other" } };
        assert.equal(await check(), null);
        active = { status: "authorized", location };
        assert.equal(await check(), location);
    }
});

test("redirect actions require an active admin and the matching Location in both apps", async () => {
    let actor: unknown = {};
    const writes: unknown[] = [];
    const actions = load("app/(main)/settings/website/redirects/actions.ts", {
        "@/lib/auth/crm-action-guard": { assertCrmActionAllowed: async (module: string, action: string) => {
            assert.equal(isSubstoCrmAction(module, action), true);
            assert.equal(isSubstoCrmAction(module, "unreviewedAction"), false);
        } },
        "@/lib/auth/active-location": { resolveActiveLocation: async () => actor },
        "@/lib/db": { $transaction: async (run: (tx: object) => unknown) => run({}) },
        "@/lib/website-redirects/service": { mutateWebsiteRedirect: async (_tx: unknown, owner: unknown) => writes.push(owner) },
        "next/cache": { revalidatePath: (path: string) => assert.equal(path, "/settings/website/redirects") },
    });
    const form = new FormData();
    form.set("kind", "save");
    form.set("source", "/old-page");
    form.set("destination", "/new-page");
    form.set("status", "301");
    const save = () => actions.manageWebsiteRedirectAction({}, form);
    assert.match((await save()).error, /admin access/);
    for (const authRealm of ["estio", "substo"]) {
        const location = { id: `${authRealm}-active`, authRealm, access: "membership" };
        const user = { id: `${authRealm}-admin` };
        actor = { location, user, role: "MEMBER" };
        form.set("locationId", location.id);
        assert.match((await save()).error, /admin access/);
        actor = { location, user, role: "ADMIN" };
        form.set("locationId", "other-location");
        assert.match((await save()).error, /active Location changed/);
        form.set("locationId", location.id);
        form.set("kind", "save");
        form.delete("id");
        assert.equal((await save()).saved, true);
        for (const kind of ["delete", "set-enabled"]) {
            form.set("kind", kind);
            form.set("enabled", "false");
            for (const id of [null, "", new Blob(["invalid"])]) {
                if (id === null) form.delete("id");
                else form.set("id", id);
                assert.match((await save()).error, /Check the redirect fields/);
            }
        }
        form.set("kind", "save");
    }
    assert.equal(writes.length, 2);
    assert.deepEqual(writes.map(item => JSON.parse(JSON.stringify(item))), [
        { locationId: "estio-active", realm: "estio", userId: "estio-admin", platformAccess: false },
        { locationId: "substo-active", realm: "substo", userId: "substo-admin", platformAccess: false },
    ]);
});

test("page and post actions lock before reading or writing and honor explicit consent", async () => {
    const previous = { slug: "old-page", published: true };
    const next = { slug: "new-page", published: true };
    const events: string[] = [];
    let realm: "estio" | "substo" = "estio";
    let role = "ADMIN";
    const content = {
        findFirst: async ({ where }: { where: { id: string; locationId: string } }) => {
            assert.equal(where.id, "content");
            assert.equal(where.locationId, "active");
            events.push("read");
            return previous;
        },
        update: async ({ where, data }: { where: { locationId: string }; data: typeof next }) => {
            assert.equal(where.locationId, "active");
            assert.equal(data.slug, next.slug);
            events.push("update");
        },
    };
    const tx = { contentPage: content, blogPost: content };
    const actions = load("app/(main)/admin/content/actions.ts", {
        "@/lib/auth/crm-action-guard": { assertCrmActionAllowed: async (module: string, action: string) => {
            assert.equal(isSubstoCrmAction(module, action), true);
        } },
        "@clerk/nextjs/server": { auth: async () => ({ userId: "clerk-user" }) },
        "@/lib/auth/request-realm": { getRequestAuthRealm: async () => realm },
        "@/lib/auth/location-context": { getLocationContext: async () => ({ id: "active" }) },
        "@/lib/auth/active-location": { resolveActiveLocation: async () => ({
            role, user: { id: "user" }, location: { id: "active", authRealm: realm, access: "membership" },
        }) },
        "@/lib/auth/permissions": { verifyUserHasAccessToLocation: async () => true },
        "@/lib/website/knowledge-publication-policy": { isKnowledgeWebsiteReservation: () => false },
        "@/lib/db": { user: { findUnique: async () => ({ id: "user" }) },
            $transaction: async (run: (transaction: typeof tx) => unknown) => run(tx),
        },
        "@/lib/public-site-domains/service": { lockWebsiteLocation: async (transaction: typeof tx, id: string) => {
            assert.equal(transaction, tx);
            assert.equal(id, "active");
            events.push("lock");
        } },
        "@/lib/website-redirects/editor-path": { normalizeEditorSlug },
        "@/lib/website-redirects/policy": { RedirectValidationError },
        "@/lib/website-redirects/editor-save": { saveEditorRedirect: async (
            transaction: typeof tx, actor: { realm: string; userId: string }, kind: "page" | "post",
            current: typeof previous, input: typeof next, consent: string,
        ) => {
            assert.equal(transaction, tx);
            assert.equal(actor.realm, realm);
            assert.equal(actor.userId, "user");
            assert.equal(current, previous);
            assert.equal(editorUrlChange(kind, realm, current, input)?.consent, consent);
            events.push("redirect");
        } },
        "next/cache": { revalidatePath: () => {} },
        "next/navigation": { redirect: () => { throw new Error("Navigate after save"); } },
    });
    for (realm of ["estio", "substo"] as const) {
        for (const kind of ["page", "post"] as const) {
            const save = kind === "page" ? actions.upsertPage : actions.upsertPost;
            const form = new FormData();
            for (const [key, value] of Object.entries({
                id: "content", locationId: "active", title: "Test", slug: "New page", published: "on",
            })) form.set(key, value);
            await assert.rejects(save({}, form), /Navigate after save/);
            assert.deepEqual(events.splice(0), ["lock", "read", "update"]);
            if (kind === "page") {
                form.set("slug", "DearBuild");
                assert.match((await save({}, form)).message, /reserved/);
                assert.deepEqual(events, []);
                form.set("slug", "New page");
            }
            form.set("websiteRedirectConsent", editorUrlChange(kind, realm, previous, next)!.consent);
            role = "MEMBER";
            assert.match((await save({}, form)).message, /admin access/);
            assert.deepEqual(events, []);
            role = "ADMIN";
            await assert.rejects(save({}, form), /Navigate after save/);
            assert.deepEqual(events.splice(0), ["lock", "read", "update", "redirect"]);
        }
    }
});

test("the public snapshot preview cannot reserve the DearBuild entry", async () => {
    const actions = load("app/(main)/studio/(tenant)/knowledge/subjects/[subjectId]/publication/actions.ts", {
        zod: { z },
        "@/lib/studio/knowledge-website": { knowledgeWebsiteContext: async () => ({}) },
        "@/lib/studio/studio-db": { studioDb: { call: () => assert.fail("unexpected publication") } },
    });
    const id = "40daa93b-b2be-47de-a7ca-f1d92c55323f";
    const result = await actions.knowledgeWebsiteAction("active", id, {
        action: "preview", slug: "dearbuild", title: "Test", selection: [{ statementId: id, evidenceId: id, revision: 1 }],
    });
    assert.match(result.error, /reserved/);
});
