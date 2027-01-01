import { hasProductFrame } from "./product-sections";
import { websiteSettings, safeImageUrl, siteLink } from "@/lib/substo-sites/policy";

/** Public design fields only. Provider keys and Location credentials never cross this boundary. */
export const websiteDesignSelect = {
    theme: true, contactInfo: true, navLinks: true, footerLinks: true, socialLinks: true,
    legalLinks: true, footerBio: true, footerDisclaimer: true,
} as const;

/** Fields used by client block rendering for merge tags and the brand colour. */
export function websiteBlockConfig(config: any) {
    const contact = config?.contactInfo;
    return {
        name: config?.name,
        domain: config?.domain,
        contactInfo: { email: contact?.email, mobile: contact?.mobile, phone: contact?.phone, address: contact?.address },
        theme: { primaryColor: config?.theme?.primaryColor },
    };
}

export function hostedWebsiteConfig(row: any, slug: string, fallbackName = "Our brand") {
    const legacy = websiteSettings(row?.substoSiteConfig, fallbackName);
    const theme = row?.theme && typeof row.theme === "object" ? row.theme : {};
    const logo = theme.logo || {};
    const text = (value: unknown, fallback = "") => typeof value === "string" ? value.slice(0, 2000) : fallback;
    const color = (value: unknown, fallback: string) => typeof value === "string" && /^#[\da-f]{6}$/i.test(value) ? value : fallback;
    const links = (value: unknown): any[] => Array.isArray(value) ? value.slice(0, 100).flatMap((link) => {
        const href = siteLink(link?.href, slug);
        return href ? [{ label: text(link.label), href, type: link.type === "category" ? "category" : "custom", children: links(link.children) }] : [];
    }) : [];
    const navLinks = links(row?.navLinks);
    return {
        locationId: row?.locationId, name: text(logo.textTop, legacy.title), location: { name: text(logo.textTop, legacy.title) }, domain: row?.domain || "",
        theme: {
            primaryColor: color(theme.primaryColor, legacy.accent), secondaryColor: color(theme.secondaryColor, "#ffffff"),
            accentColor: color(theme.accentColor, "#f5f5f5"), backgroundColor: color(theme.backgroundColor, "#ffffff"), textColor: color(theme.textColor, "#000000"),
            headerStyle: theme.headerStyle === "transparent" ? "transparent" : "solid", menuStyle: theme.menuStyle === "top" ? "top" : "side",
            logo: { url: safeImageUrl(logo.url) || legacy.logoUrl, lightUrl: safeImageUrl(logo.lightUrl) || "", iconUrl: safeImageUrl(logo.iconUrl) || "", faviconUrl: safeImageUrl(logo.faviconUrl) || "", textTop: text(logo.textTop, legacy.title), textBottom: text(logo.textBottom) },
        },
        contactInfo: { address: text(row?.contactInfo?.address), mapsLink: siteLink(row?.contactInfo?.mapsLink, slug) || "", mapsLinkTitle: text(row?.contactInfo?.mapsLinkTitle), mobile: text(row?.contactInfo?.mobile), landline: text(row?.contactInfo?.landline), email: text(row?.contactInfo?.email, legacy.email) },
        navLinks: navLinks.length || hasProductFrame(row?.homeSections) ? navLinks : [{ label: "Home", href: "/" }, { label: "Blog", href: "/blog" }],
        footerLinks: links(row?.footerLinks), legalLinks: links(row?.legalLinks),
        socialLinks: Array.isArray(row?.socialLinks) ? row.socialLinks.slice(0, 30).flatMap((link: any) => {
            const url = safeImageUrl(link?.url); return url ? [{ platform: text(link.platform), url }] : [];
        }) : [],
        footerBio: text(row?.footerBio, legacy.description), footerDisclaimer: text(row?.footerDisclaimer), publicListingEnabled: false,
    };
}

export type ProductLink = { href: string; label: string; children?: ProductLink[] };

function productLinks(links: unknown): ProductLink[] {
    if (!Array.isArray(links)) return [];
    return links.flatMap(link => {
        if (typeof link?.label !== "string") return [];
        const children = productLinks(link.children);
        if (children.length) return [{ label: link.label, href: "#", children }];
        const href = siteLink(link.href, "");
        if (!href) return [];
        const url = new URL(href, "https://site.invalid");
        // Account links come only from the current host policy. Do not send old tickets to the client.
        if (/^\/(?:sign-in|sign-up)(?:\/|$)/i.test(url.pathname)
            || [...url.searchParams.keys()].some(key => /^(?:access|reply|__clerk_ticket|token)$/i.test(key))) return [];
        return [{ label: link.label, href }];
    });
}

/** Public fields for the optional product header and footer, also used in the editor preview. */
export function productFrameConfig(config: any) {
    const logo = config.theme?.logo;
    return {
        name: logo?.textTop || config.location?.name || config.name || config.domain,
        logo: safeImageUrl(logo?.url) ?? undefined,
        navLinks: productLinks(config.navLinks),
        footerLinks: productLinks(config.footerLinks),
        legalLinks: productLinks(config.legalLinks),
        disclaimer: config.footerDisclaimer,
    };
}
