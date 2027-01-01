import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compileFunction } from "node:vm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { SectionPicker } from "@/app/(main)/admin/content/pages/_components/section-picker";
import { ProductFields } from "@/app/(main)/admin/content/pages/_components/product-fields";
import WebsitePreview from "@/app/(main)/admin/content/pages/_components/website-preview";
import { PublicBlockRenderer } from "@/app/(public-site)/_components/public-block-renderer";
import { ProductSite } from "@/components/website/product-site";
import { WebsitePageView } from "@/components/website/page-view";
import { getPublishedWebsite } from "@/lib/substo-sites/service";
import { resolveHostBrand } from "@/lib/auth/host-brand";
import { homeSectionBlocks } from "./home-sections";
import { hasProductFrame, productSections, productTypes, publicSection, type ProductSection, type WebsiteMode } from "./product-sections";
import { hostedWebsiteConfig, productFrameConfig, websiteBlockConfig } from "./config";
import { overlayWebsiteLayout } from "./settings";
(globalThis as { React?: typeof React }).React = React;

// Exercise the actual server entry points without a database, Clerk or a network.
function load(file: string, dependencies: Record<string, unknown>) {
    const unit = { exports: {} as any };
    const source = ts.transpileModule(readFileSync(file, "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    compileFunction(source, ["exports", "require", "console"], { filename: file })(unit.exports,
        (name: string) => name === "react/jsx-runtime" ? require(name) : dependencies[name] || {}, { ...console, log() {} });
    return unit.exports;
}

function elements(node: React.ReactNode): React.ReactElement<any>[] {
    if (Array.isArray(node)) return node.flatMap(elements);
    if (!React.isValidElement<any>(node)) return [];
    return [node, ...elements((node.props as { children?: React.ReactNode }).children)];
}

function add(label: string, platform = true) {
    let section: any;
    const menu = SectionPicker({ platform, onAdd: value => { section = value; } });
    elements(menu).find(el => el.props.children === label)?.props.onSelect();
    return section;
}

function draft() {
    const blocks: ProductSection[] = productTypes.map(type => add(productSections[type]));
    const [hero, steps, preview, details, faq] = blocks;
    const fields = (block: ProductSection) => elements(ProductFields({ block, locationId: "one", home: true,
        change: patch => Object.assign(block, patch) }));
    const fill = (block: ProductSection, label: string, value: string) =>
        fields(block).find(el => el.props.label === label)!.props.change(value);
    fill(hero, "Headline", "A fictional workspace");
    fields(hero).find(el => el.props.type === "checkbox")!.props.onChange({ target: { checked: true } });
    fill(steps, "Title", "First step");
    fields(preview).find(el => React.Children.toArray(el.props.children).join("") === "Add screen")!.props.onClick();
    fields(preview).find(el => el.props.item)!.props.change({ visual: "demo", demo: "First row\nSecond row" });
    fields(preview).find(el => React.Children.toArray(el.props.children).join("") === "Add screen")!.props.onClick();
    fields(preview).filter(el => el.props.item)[1].props.change({ visual: "image", imageUrl: "https://example.test/shot.png", alt: "Fictional screen" });
    fill(details, "Supporting text", "Review limits");
    fields(faq).find(el => React.Children.toArray(el.props.children).join("") === "Add question")!.props.onClick();
    fill(faq, "Question", "What changes?");
    fill(faq, "Answer", "An editable answer & example");
    return blocks;
}

const design = {
    location: { name: "Example" }, theme: { logo: { textTop: "Example" } },
    navLinks: [{ label: "Example", href: "/#how-it-works" }, { label: "Old sign-in", href: "/sign-in" }],
    footerLinks: [{ label: "Help", href: "/support" }], legalLinks: [{ label: "Privacy", href: "/privacy" }],
};

test("the ordinary page editor offers manual sections alongside AI, without submitting", () => {
    const { BlockEditor } = load("app/(main)/admin/content/pages/_components/block-editor.tsx", {
        react: React, "./section-picker": { SectionPicker }, "./product-fields": { ProductFields },
        "lucide-react": require("lucide-react"), "@/components/ui/button": require("@/components/ui/button"),
        "@/components/ui/dialog": require("@/components/ui/dialog"), "@/components/ui/select": require("@/components/ui/select"),
        "@/lib/ai/models": { GOOGLE_AI_MODELS: [] },
        "@/components/ai/use-persistent-ai-model-selection": { usePersistentAiModelSelection: () => ({}) },
    });
    const markup = renderToStaticMarkup(<BlockEditor blocks={[]} siteConfig={{}} />);
    assert.match(markup, /<button[^>]*type="button"[^>]*aria-haspopup="menu"[^>]*>.*Add section<\/button>/);
    assert.match(markup, /Add section with AI/);
    assert.match(markup, /Live preview/);
});

test("editor eligibility comes from the Location in the current realm, never saved layout fields", async () => {
    let platform = false;
    const { getEditorWebsiteConfig } = load("lib/website/editor-config.ts", {
        "@/lib/auth/request-realm": { getRequestAuthRealm: () => "substo" },
        "@/lib/db": { location: { findFirst: ({ where }: any) => where.authRealm === "substo" && where.id === "own"
            ? { isPlatformMaster: platform, name: "Example" } : null } },
        "@/lib/location-config/service": { getLocationConfig: () => ({ registrationMode: "open", brandVoice: "PRIVATE" }) },
        "@/lib/business-profile/service": { getBusinessViewIfAny: () => null },
        "@/lib/business-profile/overlay": { overlayBusinessDetails: (site: any) => site },
        "./settings-service": { getWebsiteSettings: () => ({ payload: { registrationMode: "open" } }) },
        "./settings": { overlayWebsiteLayout }, "./config": { hostedWebsiteConfig },
        "./registration": { websiteRegistrationMode: (edition: string, enabled: boolean) => enabled && edition === "substo" ? "invite" : null },
    });
    await assert.rejects(getEditorWebsiteConfig("foreign"), /Website not found/);
    assert.equal((await getEditorWebsiteConfig("own")).registrationMode, null);
    platform = true;
    const config = await getEditorWebsiteConfig("own");
    assert.equal(config.registrationMode, "invite");
    assert.doesNotMatch(JSON.stringify(config), /PRIVATE/);
});

test("manual picker has standard blocks on customer sites and product sections on platform sites", () => {
    assert.equal(add("Text", false).type, "text");
    assert.equal(add("Product hero", false), undefined);
    assert.equal(add("Registration action", false), undefined);
    assert.equal(add("Categories (search grid)", true), undefined);
    assert.equal(hasProductFrame([add("Product hero")]), false);
    assert.equal(hasProductFrame([{ type: "product-hero", productFrame: true, enabled: false }]), false);
    assert.equal(hasProductFrame([{ type: "hero", productFrame: true }]), false);
});

for (const edition of ["estio", "substo"] as const) {
    test(`${edition} editor fields reach preview, homepage save, fresh website read and public route`, async () => {
        const blocks = draft();
        const draftHtml = renderToStaticMarkup(<WebsitePreview home page={{ title: "Test", blocks }}
            config={{ ...design, registrationMode: "approval" }} close={() => {}} />);
        let saved: any;
        const actions = load("app/(main)/admin/content/actions.ts", {
            "@/lib/auth/crm-action-guard": { assertCrmActionAllowed() {} },
            "@clerk/nextjs/server": { auth: () => ({ userId: "fixture" }) },
            "@/lib/auth/request-realm": { getRequestAuthRealm: () => edition },
            "@/lib/auth/location-context": { getLocationContext: () => ({ id: "one" }) },
            "@/lib/auth/permissions": { verifyUserIsLocationAdmin: () => true },
            "@/lib/db": { user: { findUnique: () => ({ id: "user" }) } },
            "@/lib/website/settings-service": { saveWebsiteLayout(id: string, patch: unknown) {
                assert.equal(id, "one");
                saved = JSON.parse(JSON.stringify(patch));
            } },
            "next/cache": { revalidatePath() {} },
        });
        const form = new FormData();
        form.set("locationId", "one");
        form.set("blocks", JSON.stringify(blocks));
        assert.equal((await actions.updateHomeConfig({}, form)).success, true);
        assert.doesNotMatch(JSON.stringify(saved), /registrationMode|sign-up|sign-in|approval/);
        const config = overlayWebsiteLayout({ ...design, locationId: "one" }, saved);
        assert.deepEqual(homeSectionBlocks(config, edition === "estio").map(block => block.type), productTypes);
        let page;
        let publicConfig: unknown;
        let productFrame: boolean;
        if (edition === "estio") {
            const route = load("app/(public-site)/[domain]/page.tsx", {
                "@/lib/public-data": { getSiteConfig: () => config },
                "@/lib/website/product-sections": { publicSection },
                "../_components/public-block-renderer": { PublicBlockRenderer }, "@/lib/website/config": { websiteBlockConfig },
            });
            page = await route.default({ params: { domain: "example.test" } });
            publicConfig = config;
            productFrame = hasProductFrame(saved.homeSections);
        } else {
            const site = await getPublishedWebsite({
                location: { findFirst: ({ where }: any) => {
                    assert.deepEqual(where, { authRealm: "substo", isPlatformMaster: true, websitePublished: true });
                    return { id: "one", name: "Example" };
                } },
                settingsDocument: { findUnique: ({ where }: any) => where.scopeType_scopeId_domain.domain === "location.public_site"
                    ? { payload: { ...design, ...saved } } : null },
            } as any, "substo");
            assert.ok(site && hasProductFrame(site.homeBlocks));
            const route = load("app/(substo-site)/sites/[siteSlug]/page.tsx", {
                "@/lib/substo-sites/request": { loadPublicWebsite: () => site },
                "@/lib/substo-sites/service": { getWebsitePage: () => null },
                "@/components/website/page-view": { WebsitePageView },
            });
            page = await route.default({ params: { siteSlug: "substo" } });
            publicConfig = site.config;
            productFrame = hasProductFrame(site.homeBlocks);
        }
        const passthrough = ({ children }: { children: React.ReactNode }) => children;
        const { WebsiteShell } = load("components/website/shell.tsx", {
            "@/components/theme-provider": { ThemeProvider: passthrough },
            "@/app/(public-site)/[domain]/_components/header-context": { HeaderProvider: passthrough },
            "@/app/(public-site)/[domain]/_components/public-header": { PublicHeader: () => "Legacy header" },
            "@/app/(public-site)/[domain]/_components/public-footer": { PublicFooter: () => "Legacy footer" },
            "@/components/website/product-site": { ProductSite }, "@/lib/website/config": { productFrameConfig },
            "@/lib/utils": require("@/lib/utils"),
        });
        const render = (mode: WebsiteMode) => renderToStaticMarkup(<WebsiteShell config={publicConfig}
            registrationMode={mode} productFrame={productFrame} realEstateEnabled={edition === "estio"}>{page}</WebsiteShell>);
        for (const html of [draftHtml, render("approval")]) {
            for (const text of ["A fictional workspace", "First step", "First row", "Second row", 'alt="Fictional screen"',
                "Review limits", "<summary", "What changes?", "An editable answer &amp; example", 'href="#how-it-works"',
                'id="how-it-works"', 'href="/sign-in"', 'href="/support"', 'href="/privacy"']) assert.ok(html.includes(text), text);
            assert.equal(html.match(/href="\/sign-up">Request early access/g)?.length, 3);
            assert.doesNotMatch(html, /Old sign-in|newsletter|properties\/search|dashboard|Unsupported Block/);
        }
        assert.match(render("open"), /href="\/sign-up">Create account/);
        for (const mode of ["invite", "closed", "unavailable"] as const) {
            assert.doesNotMatch(render(mode), /sign-up|Request early access|Create account/);
            assert.match(render(mode), /href="\/sign-in"/);
        }
        assert.match(render("invite"), /Invitation only/);
        assert.match(render("closed"), /Registration is paused/);
        assert.match(render(null), /Legacy header.*Legacy footer/);
        assert.doesNotMatch(render(null), /sign-in|sign-up|fictional workspace|how-it-works/);
    });
}

test("legacy homepage signup actions follow the host policy without changing customer sites", () => {
    const cta = { type: "cta", link: "/sign-up", buttonText: "Request early access", title: "Apply" };
    const text = { type: "text", htmlContent: '<p><a href="/sign-up" style="color:white">Request early access</a></p><a href="/marketing">Features</a>' };
    const hero = { type: "hero", ctaLink: "/sign-up", ctaText: "Request early access", headline: "Studio" };
    assert.equal(hasProductFrame([{ ...cta, enabled: false }]), false);
    assert.equal(hasProductFrame([{ ...cta, link: "https://example.test/sign-up" }]), false);
    assert.equal(hasProductFrame([cta, { type: "product-hero", productFrame: false }]), false);
    for (const first of [text, hero, { ...hero, layout: "split-left" }]) {
        const blocks = [first, cta];
        assert.ok(hasProductFrame(blocks));
        const render = (mode: WebsiteMode) => renderToStaticMarkup(
            <ProductSite mode={mode} frame={productFrameConfig(design)}>
                <PublicBlockRenderer blocks={blocks} />
            </ProductSite>);
        assert.equal(render("approval").match(/Request early access/g)?.length, 3);
        assert.equal(render("open").match(/Create account/g)?.length, 3);
        assert.doesNotMatch(render("open"), /Request early access/);
        for (const mode of ["closed", "invite", "unavailable"] as const) {
            const html = render(mode);
            assert.doesNotMatch(html, /sign-up|Request early access|Create account/);
            assert.match(html, /href="\/sign-in"/);
            if (first === text) assert.match(html, /href="\/marketing"/);
        }
        assert.doesNotMatch(render(null), /<header|<footer|Create account/);
        assert.equal(render(null).match(/Request early access/g)?.length, 2);
    }
});

test("untrusted block data cannot override the policy, supply a link or execute markup", () => {
    const blocks = [
        { type: "product-hero", heading: "<script>bad()</script>", target: "javascript:bad()", linkText: "Unsafe", mode: "open", href: "/sign-up?token=x" },
        { type: "product-preview", items: [null, { visual: "image", imageUrl: "javascript:bad()", alt: "Invalid" }] },
    ];
    const html = renderToStaticMarkup(<ProductSite mode="closed"><PublicBlockRenderer blocks={blocks} /></ProductSite>);
    assert.doesNotMatch(html, /<script>|<img|javascript:|Unsafe|sign-up|token=/);
    assert.match(html, /&lt;script&gt;/);
});

test("only active visuals and public navigation reach client props", () => {
    const content = publicSection({ type: "product-preview", mode: "PRIVATE", items: [
        { visual: "demo", imageUrl: "https://example.test/PRIVATE", alt: "PRIVATE", demo: "Demo" },
        { visual: "image", imageUrl: "https://example.test/public", alt: "Public screen", demo: "PRIVATE" },
    ] });
    const frame = productFrameConfig({ ...design, navLinks: [
        ...design.navLinks, { label: "PRIVATE", href: "https://example.test/sign-up?__clerk_ticket=PRIVATE" },
        { label: "PRIVATE", href: "/help?%74oken=PRIVATE" }, { label: "PRIVATE", href: "javascript:alert(1)" },
    ] });
    assert.doesNotMatch(JSON.stringify({ content, frame }), /PRIVATE|sign-in|javascript:/);
    assert.deepEqual(frame.navLinks, [{ label: "Example", href: "/#how-it-works" }]);
    assert.deepEqual(publicSection(content), content);
});

test("registration reads the matching platform host on every request and fails closed", async () => {
    let host = "customer.test";
    const reads: string[] = [];
    let mode = "approval";
    const { websiteRegistrationMode } = load("lib/website/registration.ts", {
        "next/headers": { headers: () => new Headers({ host }) },
        "@/lib/auth/host-brand": { resolveHostBrand, getHostBrandConfig: () => ({ estioHosts: ["one.test"], substoHosts: ["two.test"] }) },
        "@/lib/access/store": { policy(edition: string) {
            reads.push(edition);
            if (!mode) throw Error("offline");
            return { mode, digest: ["private"] };
        } },
    });
    assert.equal(await websiteRegistrationMode("estio", true), null);
    host = "one.test";
    assert.equal(await websiteRegistrationMode("estio", false), null);
    assert.equal(await websiteRegistrationMode("substo", true), null);
    assert.deepEqual(reads, []);
    assert.equal(await websiteRegistrationMode("estio", true), "approval");
    mode = "closed";
    assert.equal(await websiteRegistrationMode("estio", true), "closed");
    host = "two.test";
    mode = "invite";
    assert.equal(await websiteRegistrationMode("substo", true), "invite");
    mode = "";
    assert.equal(await websiteRegistrationMode("substo", true), "unavailable");
    assert.deepEqual(reads, ["estio", "estio", "substo", "substo"]);
});

test("the walkthrough link requires a visible destination on this page", () => {
    const hero = { type: "product-hero", heading: "Start", target: "how-it-works", linkText: "See how it works" };
    const steps = { type: "product-steps", heading: "Steps", anchor: "how-it-works" };
    const render = (blocks: unknown[]) => renderToStaticMarkup(<ProductSite mode="approval">
        <PublicBlockRenderer blocks={blocks.map(publicSection)} />
    </ProductSite>);
    assert.doesNotMatch(render([hero]), /See how it works/);
    assert.doesNotMatch(render([hero, { ...steps, enabled: false }]), /See how it works|Steps/);
    assert.match(render([hero, steps]), /href="#how-it-works"/);
});

test("Substo offers access help and honest policy notices only on its available platform site", async () => {
    let published = false;
    let available = true;
    const route = load("app/(substo-site)/sites/[siteSlug]/[pageSlug]/page.tsx", {
        "next/navigation": { notFound() { throw new Error("404"); } },
        react: { cache: (fn: unknown) => fn },
        "@/lib/substo-sites/policy": { SUBSTO_PLATFORM_SITE_SLUG: "substo" },
        "@/lib/substo-sites/request": { loadPublicWebsite: async () => available ? { slug: "substo", config: {} } : null },
        "@/lib/substo-sites/service": { getWebsitePage: async () => published ? { title: "Approved content" } : null },
        "@/lib/website/hosted-content": { hostedPage: (page: unknown) => page },
        "@/lib/website/knowledge-page": { getKnowledgeWebsitePage: async () => null },
        "@/components/website/page-view": { WebsitePageView: ({page}: {page:{title:string}}) => <main>{page.title}</main> },
    });
    const read = async (pageSlug: string, siteSlug = "substo") =>
        renderToStaticMarkup(await route.default({params: Promise.resolve({siteSlug, pageSlug})}));
    assert.match(await read("support"), /href="\/sign-up\/status"/);
    await assert.rejects(read("unknown"), /404/);
    for (const slug of ["privacy-policy", "terms-of-service"]) {
        assert.match(await read(slug), /not available yet/);
        await assert.rejects(read(slug, "customer"), /404/);
    }
    published = true;
    assert.equal(await read("privacy-policy"), "<main>Approved content</main>");
    available = false;
    await assert.rejects(read("support"), /404/);
});
