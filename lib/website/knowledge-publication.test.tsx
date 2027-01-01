import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import test from "node:test";
import { compileFunction } from "node:vm";
import ts from "typescript";

const domain = "orchard.example.test";
const siteSlug = "hosted-orchard";
const substoHost = "substo.example.test";
const slug = "orchard";
const paragraph = "Six baskets only. <script>literal & safe</script>";
const estioRoot = "app/(public-site)/[domain]";
const substoRoot = "app/(substo-site)/sites/[siteSlug]";
const header = `${estioRoot}/_components/public-header`;
const footer = `${estioRoot}/_components/public-footer`;
const headerContext = `${estioRoot}/_components/header-context`;
const blocks = "app/(public-site)/_components/public-block-renderer";
const passthrough = ({ children }: { children: unknown }) => children;
const flight = process.argv.includes("--flight");

function fixture() {
  let host = domain;
  let activeDomain = domain;
  let activeSiteSlug = siteSlug;
  let active = true;
  let privateDraft = "PRIVATE_SUBJECT_TITLE";
  let signedIn = { userId: "clerk-substo-admin", actor: null as object | null };
  let activeLocation = { id: "brand", authRealm: "substo", name: "Brand" };
  let role = "ADMIN";
  let admitted = true;
  let member = true;
  let membershipRealm = "substo";
  const calls: unknown[] = [];
  const snapshot = { slug, title: "Orchard hours", paragraphs: [paragraph], updatedAt: "2026-12-14T00:00:00Z" };
  const doc = {
    siteTitle: "Orchard nursery",
    heroContent: { headline: "Orchard nursery", internal: "PRIVATE_HERO_METADATA" },
    theme: { headerStyle: "solid", menuStyle: "top", logo: { textTop: "Orchard nursery", internal: "PRIVATE_LOGO_METADATA" } },
    navLinks: [{ label: "About", href: "/about", type: "category", internal: "PRIVATE_MENU_METADATA",
      children: [{ label: "Orchard guide", href: "/about", internal: "PRIVATE_CHILD_METADATA" }] }],
    footerLinks: [{ label: "Visit us", href: "/about", internal: "PRIVATE_FOOTER_METADATA" }],
    legalLinks: [{ label: "Terms", href: "/terms", internal: "PRIVATE_LEGAL_METADATA" }],
    footerDisclaimer: "Seasonal opening times",
    internal: "PRIVATE_CONFIG_METADATA",
  };
  const fact = <T,>(value: T) => ({
    status: "known", value, confirmedAt: null, sources: [{ kind: "owner", ownerId: "PRIVATE_PROFILE_SOURCE", suppliedAt: null }],
  });
  const profile = {
    schemaVersion: 1,
    identity: { summary: fact("Family orchard"), registrationNumber: fact("PRIVATE_REGISTRATION") },
    contact: { email: fact("orchard@example.test"), address: fact({ formatted: fact("24 Orchard Lane") }) },
    brandVoice: { instructions: fact("PRIVATE_BRAND_VOICE") },
    visualIdentity: {
      colours: fact([{ role: fact("primary"), hex: fact("#23774b") }]),
      logos: fact([{ variant: fact("primary"), url: fact("https://images.example.test/orchard.png") }]),
    },
  };
  const locations = [
    { id: "estate", name: "Estate", isPlatformMaster: false, authRealm: "estio", domain, websitePublished: true, timeZone: "PRIVATE_TIME_ZONE", credentials: "PRIVATE_LOCATION_DATA" },
    { id: "brand", name: "Brand", isPlatformMaster: false, authRealm: "substo", websiteSlug: siteSlug, websitePublished: true, credentials: "PRIVATE_LOCATION_DATA" },
  ];
  const selectFields = (row: Record<string, unknown>, select: Record<string, boolean>) =>
    Object.fromEntries(Object.keys(select).map(key => [key, row[key]]));
  const readLocation = async ({ where, select }: { where: Record<string, unknown>; select: Record<string, boolean> }) => {
    if (select.authRealm) {
      assert.deepEqual(where, { id: "brand" });
      assert.deepEqual(select, { authRealm: true });
      return { authRealm: "substo" };
    }
    assert.deepEqual(select, "websiteSlug" in where ? { id: true, name: true } : { id: true, name: true, domain: true });
    const rows = [
      { ...locations[0], domain: activeDomain },
      { ...locations[1], websiteSlug: activeSiteSlug },
    ];
    const row = rows.find(row => Object.entries(where).every(([key, value]) => (row as Record<string, unknown>)[key] === value));
    return row ? selectFields(row, select) : null;
  };
  const readDocument = (key: string) => {
    if (key === "location.business") return { payload: profile };
    assert.equal(key, "location.public_site", "Public Website must read only Business and Website documents");
    return { payload: doc };
  };
  const ordinaryPage = { slug: "about", title: "Ordinary Website page", content: "<p>Public site information</p>", updatedAt: new Date(snapshot.updatedAt) };
  const db = {
    location: { findFirst: readLocation, findUnique: readLocation },
    publicSiteDomain: { async findFirst({ where }: any) {
      const current = { hostname: activeDomain, locationId: "estate", role: "CANONICAL", status: "ACTIVE" };
      if (where.hostname === substoHost) return { ...current, hostname: substoHost, locationId: "brand" };
      if (where.hostname === "alias.example.test") return { ...current, hostname: where.hostname, role: "REDIRECT" };
      if (where.locationId === current.locationId || where.hostname === current.hostname) return current;
      return null;
    } },
    user: { async findUnique({ where, select }: any) {
      if (select.platformRole) {
        assert.deepEqual(where, { authRealm_clerkId: { authRealm: "estio", clerkId: "clerk-substo-admin" } });
        assert.deepEqual(select, { platformRole: true });
        return null;
      }
      assert.deepEqual(select, {
        id: true, authRealm: true, locations: { where: { id: "brand" }, select: { id: true, authRealm: true } },
      });
      assert.deepEqual(where, { authRealm_clerkId: { authRealm: "substo", clerkId: "clerk-substo-admin" } });
      return { id: "local-substo-admin", authRealm: "substo", locations: member ? [{ id: "brand", authRealm: membershipRealm }] : [] };
    } },
    userLocationRole: { async findUnique({ where }: any) {
      assert.deepEqual(where, { userId_locationId: { userId: "local-substo-admin", locationId: "brand" } });
      return { role };
    } },
    settingsDocument: { async findUnique({ where, select }: any) {
      assert.deepEqual(select, { payload: true });
      return readDocument(where.scopeType_scopeId_domain.domain);
    } },
    contentPage: {
      findFirst: async ({ where }: any) => where.published && where.slug === "about" ? ordinaryPage : null,
      findMany: async ({ where }: any) => where.published ? [ordinaryPage] : [],
    },
    property: { findMany: async ({ where }: { where: unknown }) => {
      assert.deepEqual(where, { locationId: "estate", publicationStatus: "PUBLISHED" });
      return [{ slug: "public-property&lots", updatedAt: new Date(snapshot.updatedAt) }];
    } },
    blogPost: { findMany: async () => [{ slug: "public-post" }] },
  };
  const modules = new Map<string, any>();
  const manifest: Record<string, unknown> = {};
  const overridden: Record<string, unknown> = {
    "server-only": {},
    "@/lib/access/provision": { accountAccess: async (_db: unknown, realm: string, subject: string) => {
      assert.equal(realm, "substo");
      assert.equal(subject, "clerk-substo-admin");
      return { state: admitted ? "active" : "suspended", usable: member };
    } },
    "@/lib/access/store": { policy: () => { throw Error("Customer websites have no registration policy"); } },
    "react": { ...require("react"), cache: (fn: unknown) => fn },
    "next/headers": { headers: async () => new Headers({ host }) },
    "next/navigation": { notFound() { throw new Error("404"); }, usePathname: () => "/orchard" },
    "next-themes": { useTheme: () => ({ resolvedTheme: "light" }) },
    "@clerk/nextjs": { ClerkProvider: passthrough, SignedIn: () => null, SignedOut: passthrough, SignInButton: passthrough },
    "@clerk/nextjs/server": { auth: async () => signedIn, currentUser: async () => null },
    "@/lib/auth/active-location": { resolveActiveLocation: async () => ({
      status: "authorized", location: activeLocation, role,
    }) },
    "@/lib/auth/impersonation": { getImpersonationContextFromAuth: async () => null },
    "../platform/profile-lifecycle": { isPlatformProfileDeleted: async () => false },
    "@/lib/auth/host-brand": {
      ...require("@/lib/auth/host-brand"),
      getHostBrandConfig: () => require("@/lib/auth/host-brand").getHostBrandConfig({ SUBSTO_APP_HOSTS: "platform.example.test" }),
    },
    "@/app/globals.css": {},
    "@/lib/website/fonts": { websiteBodyClassName: "website" },
    "@/lib/db": { __esModule: true, default: db },
    "@/lib/settings/service": { settingsService: { getDocument: async ({ domain }: { domain: string }) => readDocument(domain) } },
    "@/lib/auth/ensure-contact": { ensureContactExists: async () => {} },
    "@/components/analytics/analytics-tracker": { AnalyticsTracker: () => null },
    "@/components/theme-provider": { ThemeProvider: passthrough },
    "@/lib/studio/studio-db": { studioDb: { async call(fn: string, args: any) {
      assert.equal(fn, "studio_public_knowledge_website");
      calls.push(args);
      const { p_app, p_location, p_address, p_slug } = args;
      const isEstio = p_app === "estio" && p_location === "estate" && p_address === domain && p_address === activeDomain;
      const isSubsto = p_app === "substo" && p_location === "brand" && p_address === siteSlug && p_address === activeSiteSlug;
      return active && (isEstio || isSubsto) && (p_slug === null || p_slug === slug)
        ? [{ ...snapshot, subject: privateDraft, source: "PRIVATE_SOURCE_TITLE", evidence: "PRIVATE_EVIDENCE_ID",
          quote: "PRIVATE_QUOTE", excluded: "PRIVATE_UNSELECTED" }] : [];
    } } },
  };
  const roots: Record<string, string> = {
    "@/lib/auth/permissions": "lib/auth/permissions.ts",
    "./access": "lib/studio/access.ts",
    "@/lib/public-data": "lib/public-data.ts",
    "@/lib/public-site-domains/service": "lib/public-site-domains/service.ts",
    "@/lib/business-profile/service": "lib/business-profile/service.ts",
    "@/lib/website/settings-service": "lib/website/settings-service.ts",
    "@/lib/website/registration": "lib/website/registration.ts",
    "@/components/website/product-site": "components/website/product-site.tsx",
    "@/lib/substo-sites/request": "lib/substo-sites/request.ts",
    "@/lib/substo-sites/service": "lib/substo-sites/service.ts",
    "@/lib/website/knowledge-page": "lib/website/knowledge-page.ts",
    "@/components/website/shell": "components/website/shell.tsx",
    "@/components/website/page-view": "components/website/page-view.tsx",
    [`@/${header}`]: `${header}.tsx`,
    [`@/${footer}`]: `${footer}.tsx`,
    [`@/${headerContext}`]: `${headerContext}.tsx`,
    "./header-context": `${headerContext}.tsx`,
  };

  function load(file: string) {
    if (modules.has(file)) return modules.get(file);
    const unit = { exports: {} };
    const source = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    const fallback = createRequire(resolve(file));
    compileFunction(source, ["module", "exports", "require", "console"], { filename: file })(unit, unit.exports, (name: string) => {
      if (name === "./studio-db") return overridden["@/lib/studio/studio-db"];
      if (name in overridden) return overridden[name];
      return name in roots ? load(roots[name]) : fallback(name);
    }, { ...console, log() {} });
    modules.set(file, unit.exports);
    return unit.exports;
  }

  if (flight) {
    const { registerClientReference } = require("next/dist/compiled/react-server-dom-webpack/server.edge");
    for (const [module, names] of [
      [header, ["PublicHeader"]], [footer, ["PublicFooter"]], [headerContext, ["HeaderProvider", "SetHeaderStyle"]],
      [blocks, ["PublicBlockRenderer"]], ["components/website/product-site", ["ProductSite"]], ["components/theme-provider", ["ThemeProvider"]],
    ] as const) {
      manifest[module] = { id: module, chunks: [], name: "*" };
      overridden[`@/${module}`] = Object.fromEntries(names.map(name => [name, registerClientReference(() => {}, module, name)]));
    }
  }

  const estio = {
    page: load(`${estioRoot}/[slug]/page.tsx`),
    layout: load(`${estioRoot}/layout.tsx`),
    sitemap: load(`${estioRoot}/sitemap.xml/route.ts`),
    props: { params: Promise.resolve({ domain, slug }) },
  };
  const substo = {
    page: load(`${substoRoot}/[pageSlug]/page.tsx`),
    layout: load(`${substoRoot}/layout.tsx`),
    sitemap: load(`${substoRoot}/sitemap.xml/route.ts`),
    props: { params: Promise.resolve({ siteSlug, pageSlug: slug }) },
  };

  return {
    estio, substo, calls, manifest, setHost: (value: string) => { host = value; },
    reviseDraft: () => { privateDraft = "PRIVATE_UPDATED_DRAFT"; },
    moveSite: () => { activeDomain = "new.example.test"; activeSiteSlug = "new-orchard"; },
    resetSite: () => { activeDomain = domain; activeSiteSlug = siteSlug; },
    withdraw: () => { active = false; },
    unpublishSite: (realm: "estio" | "substo") => {
      const location = locations.find(row => row.authRealm === realm);
      if (location) location.websitePublished = false;
    },
    approval: () => load("lib/studio/knowledge-website.ts"),
    setActiveLocation: (id: string) => { activeLocation = { ...activeLocation, id }; },
    setAccess: (active: boolean, joined: boolean, realm = "substo") => { admitted = active; member = joined; membershipRealm = realm; },
    setRole: (value: string) => { role = value; },
    impersonate: () => { signedIn = { ...signedIn, actor: {} }; },
  };
}

type WebsiteFixture = ReturnType<typeof fixture>;
type Route = WebsiteFixture["estio" | "substo"];

async function renderRoute(route: Route) {
  const page = await route.page.default(route.props);
  return route.layout.default({ ...route.props, children: page });
}

if (flight) {
  void (async () => {
    const app = fixture();
    const { renderToReadableStream } = require("next/dist/compiled/react-server-dom-webpack/server.edge");
    const payloads = [];
    for (const [route, host] of [[app.estio, domain], [app.substo, substoHost]] as const) {
      app.setHost(host);
      const stream = await renderToReadableStream(await renderRoute(route), app.manifest, { onError(error: unknown) { throw error; } });
      payloads.push(await new Response(stream).text());
    }
    process.stdout.write(JSON.stringify(payloads));
  })().catch(error => { console.error(error); process.exitCode = 1; });
} else {
  test("both Website routes render approved text and public business details through their layouts", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const app = fixture();
    for (const [route, host, ordinaryParams] of [
      [app.estio, domain, { domain, slug: "about" }],
      [app.substo, substoHost, { siteSlug, pageSlug: "about" }],
    ] as const) {
      app.setHost(host);
      const metadata = await route.page.generateMetadata(route.props);
      const layoutMetadata = await route.layout.generateMetadata(route.props);
      const render = async () => renderToStaticMarkup(await renderRoute(route));
      const markup = await render();
      assert.match(metadata.title, /Orchard hours/);
      assert.match(markup, /Six baskets only\. &lt;script&gt;literal &amp; safe&lt;\/script&gt;/);
      for (const text of ["Orchard nursery", "Family orchard", "orchard@example.test", "24 Orchard Lane", "Seasonal opening times",
        "https://images.example.test/orchard.png", "#23774b"]) {
        assert.ok(markup.includes(text), text);
      }
      for (const href of ["/about", "/terms"]) assert.ok(markup.includes(`href="${href}"`), href);
      assert.doesNotMatch(markup + JSON.stringify({ metadata, layoutMetadata }), /PRIVATE_|<script|ld\+json/);
      app.reviseDraft();
      assert.equal(await render(), markup);
      assert.deepEqual(await route.page.generateMetadata(route.props), metadata);
      const ordinary = await route.page.default({ params: Promise.resolve(ordinaryParams) });
      assert.match(renderToStaticMarkup(ordinary), /Public site information/);
    }
    assert.ok(app.calls.some((call: any) => call.p_app === "estio" && call.p_location === "estate" && call.p_address === domain && call.p_slug === slug));
    assert.ok(app.calls.some((call: any) => call.p_app === "substo" && call.p_location === "brand" && call.p_address === siteSlug && call.p_slug === slug));
  });

  test("both full Website paths serialize only approved content and public client props in production Flight", () => {
    const renderer = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", __filename, "--flight"], {
      encoding: "utf8", env: { ...process.env, NODE_ENV: "production" }, timeout: 15_000,
    });
    assert.equal(renderer.status, 0, renderer.stderr || renderer.error?.message);
    const payloads: string[] = JSON.parse(renderer.stdout);
    assert.equal(payloads.length, 2);
    for (const payload of payloads) {
      for (const text of ["PublicHeader", "PublicFooter", "Orchard hours", "Six baskets only", "Orchard guide", "Family orchard", "orchard@example.test", "Seasonal opening times"]) {
        assert.ok(payload.includes(text), text);
      }
      assert.doesNotMatch(payload, /PRIVATE_|locationId|faviconUrl|heroContent|PublicBlockRenderer/);
    }
  });

  test("both sitemaps and slug routes respect the current address, host and withdrawal", async () => {
    const app = fixture();
    async function check(edition: "estio" | "substo", { listed, found, host, sitemapStatus = 200, route = app[edition] }: {
      listed: boolean; found: boolean; host: string; sitemapStatus?: number; route?: Route;
    }) {
      app.setHost(host);
      assert.equal(route.page.dynamic, "force-dynamic");
      assert.equal(route.layout.dynamic, "force-dynamic");
      assert.equal(route.sitemap.dynamic, "force-dynamic");
      const params = await route.props.params;
      const path = "/sitemap.xml";
      const response = await route.sitemap.GET(
        new Request(`https://${host}${path}`, { headers: { host } }),
        { params: Promise.resolve(params) },
      );
      assert.equal(response.status, sitemapStatus);
      assert.equal(response.headers.get("Cache-Control"), "no-store");
      const sitemap = await response.text();
      if (response.ok) {
        assert.equal(response.headers.get("Content-Type"), "application/xml; charset=utf-8");
        assert.match(sitemap, /<urlset xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9">/);
        if (edition === "estio") {
          assert.ok(sitemap.includes(`<loc>https://${host}</loc>`));
          assert.ok(sitemap.includes(`<loc>https://${host}/properties/search</loc>`));
          assert.ok(sitemap.includes(`<loc>https://${host}/properties/public-property%26lots</loc>`));
          assert.match(sitemap, /<lastmod>2026-12-14T00:00:00.000Z<\/lastmod><changefreq>weekly<\/changefreq><priority>0.9<\/priority>/);
        } else {
          assert.match(sitemap, /\/blog\/public-post<\/loc>/);
        }
      }
      assert.equal(sitemap.includes(`/${slug}</loc>`), listed);
      assert.doesNotMatch(sitemap, /\/pending<\/loc>/);
      assert.doesNotMatch(sitemap, /PRIVATE_|Orchard hours/);
      if (found) {
        assert.match((await route.page.generateMetadata(route.props)).title, /Orchard hours/);
      } else {
        assert.deepEqual(await route.page.generateMetadata(route.props), {});
        await assert.rejects(() => route.page.default(route.props), /404/);
      }
    }

    await check("estio", { listed: true, found: true, host: domain });
    await check("substo", { listed: true, found: true, host: substoHost });
    await check("estio", { listed: false, found: false, host: "estio.co", sitemapStatus: 404 });
    await check("estio", { listed: false, found: false, host: "alias.example.test", sitemapStatus: 404,
      route: { ...app.estio, props: { params: Promise.resolve({ domain: "alias.example.test", slug }) } } });
    await check("substo", { listed: false, found: false, host: domain, sitemapStatus: 404 });
    for (const route of [app.estio, app.substo]) {
      app.setHost(route === app.estio ? domain : substoHost);
      const params = { ...await route.props.params, slug: "wrong", pageSlug: "wrong" };
      await assert.rejects(() => route.page.default({ params: Promise.resolve(params) }), /404/);
    }
    app.reviseDraft();
    await check("estio", { listed: true, found: true, host: domain });
    await check("substo", { listed: true, found: true, host: substoHost });
    app.moveSite();
    await check("estio", { listed: false, found: false, host: domain, sitemapStatus: 404 });
    await check("substo", { listed: false, found: false, host: substoHost, sitemapStatus: 404 });
    await check("estio", { listed: false, found: false, host: "new.example.test",
      route: { ...app.estio, props: { params: Promise.resolve({ domain: "new.example.test", slug }) } } });
    await check("substo", { listed: false, found: false, host: substoHost,
      route: { ...app.substo, props: { params: Promise.resolve({ siteSlug: "new-orchard", pageSlug: slug }) } } });
    app.resetSite();
    assert.equal(app.substo.layout.revalidate, 0);
    app.withdraw();
    await check("estio", { listed: false, found: false, host: domain });
    await check("substo", { listed: false, found: false, host: substoHost });
    app.unpublishSite("estio");
    app.unpublishSite("substo");
    await check("estio", { listed: false, found: false, host: domain, sitemapStatus: 404 });
    await check("substo", { listed: false, found: false, host: substoHost, sitemapStatus: 404 });
  });

  test("Substo approval uses the active Location and realm, with each user ID at its own boundary", async () => {
    const app = fixture();
    app.setHost("platform.example.test");
    const subject = "18cc8437-a29c-4caa-aa8d-92db33bdbf82";
    const { knowledgeWebsiteContext } = app.approval();
    const context = await knowledgeWebsiteContext("brand", subject);
    assert.deepEqual(context, { p_location: "brand", p_app: "substo", p_user: "clerk-substo-admin", p_subject: subject });
    assert.equal(await knowledgeWebsiteContext("another-brand", subject), null);
    app.setActiveLocation("another-brand");
    assert.equal(await knowledgeWebsiteContext("brand", subject), null);
    app.setActiveLocation("brand");
    app.setRole("MEMBER");
    assert.equal(await knowledgeWebsiteContext("brand", subject), null);
    app.setRole("ADMIN");
    app.setAccess(false, true);
    assert.equal(await knowledgeWebsiteContext("brand", subject), null);
    app.setAccess(true, false);
    assert.equal(await knowledgeWebsiteContext("brand", subject), null);
    app.setAccess(true, true, "estio");
    assert.equal(await knowledgeWebsiteContext("brand", subject), null);
    app.setAccess(true, true);
    assert.deepEqual(await knowledgeWebsiteContext("brand", subject), context);
    app.impersonate();
    assert.equal(await knowledgeWebsiteContext("brand", subject), null);
  });
}
