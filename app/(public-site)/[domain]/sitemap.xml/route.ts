import type { MetadataRoute } from "next";
import db from "@/lib/db";
import { getSiteConfig } from "@/lib/public-data";
import { isEstioKnowledgeWebsiteHost, listKnowledgeWebsitePages } from "@/lib/website/knowledge-page";
import { APP_DOMAIN } from "@/lib/app-config";
import { getHostOrigin } from "@/lib/auth/host-brand";

export const dynamic = "force-dynamic";

const MAX_PROPERTIES = 5000;
const cacheHeaders = { "Cache-Control": "no-store" };

function escapeXml(text: string) {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

export async function GET(request: Request, { params }: { params: Promise<{ domain: string }> }) {
    const { domain } = await params;
    const host = request.headers.get("host");
    // estio.co is the platform Location's builder site: its sitemap lists the home page and published pages only.
    const origin = getHostOrigin(host);
    const isAppSite = domain === APP_DOMAIN && !!origin && new URL(origin).hostname === APP_DOMAIN;
    if (!isAppSite && !isEstioKnowledgeWebsiteHost(host, domain)) {
        return new Response("Not Found", { status: 404, headers: cacheHeaders });
    }
    const config = await getSiteConfig(domain);
    if (config?.domain !== domain) {
        return new Response("Not Found", { status: 404, headers: cacheHeaders });
    }

    const baseUrl = `https://${domain}`;
    const now = new Date();
    if (isAppSite) {
        const pages = await db.contentPage.findMany({
            where: { locationId: config.locationId, published: true },
            select: { slug: true, updatedAt: true },
            orderBy: { slug: "asc" },
        });
        const urls = [
            { url: baseUrl, lastModified: now },
            ...pages.filter(page => page.slug.toLowerCase() !== "dearbuild").map((page) => ({ url: `${baseUrl}/${encodeURIComponent(page.slug)}`, lastModified: page.updatedAt })),
        ].map(({ url, lastModified }) => `<url><loc>${escapeXml(url)}</loc><lastmod>${lastModified.toISOString()}</lastmod></url>`).join("");
        return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`, {
            headers: { ...cacheHeaders, "Content-Type": "application/xml; charset=utf-8" },
        });
    }
    const [properties, knowledgePages] = await Promise.all([
        db.property.findMany({
            where: { locationId: config.locationId, publicationStatus: "PUBLISHED" },
            select: { slug: true, updatedAt: true },
            orderBy: { updatedAt: "desc" },
            take: MAX_PROPERTIES,
        }),
        listKnowledgeWebsitePages(config.locationId, "estio", domain),
    ]);
    const routes: MetadataRoute.Sitemap = [
        { url: baseUrl, lastModified: now, changeFrequency: "daily", priority: 1 },
        { url: `${baseUrl}/properties/search`, lastModified: now, changeFrequency: "daily", priority: 0.8 },
        ...properties.map((property) => ({
            url: `${baseUrl}/properties/${encodeURIComponent(property.slug)}`,
            lastModified: property.updatedAt,
            changeFrequency: "weekly" as const,
            priority: 0.9,
        })),
        ...knowledgePages.filter(page => page.slug.toLowerCase() !== "dearbuild").map((page) => ({
            url: `${baseUrl}/${encodeURIComponent(page.slug)}`,
            lastModified: page.updatedAt,
        })),
    ];
    const entries = routes.map(({ url, lastModified, changeFrequency, priority }) => {
        const date = lastModified instanceof Date ? lastModified.toISOString() : lastModified;
        return `<url><loc>${escapeXml(url)}</loc>`
            + (date ? `<lastmod>${escapeXml(date)}</lastmod>` : "")
            + (changeFrequency ? `<changefreq>${changeFrequency}</changefreq>` : "")
            + (priority === undefined ? "" : `<priority>${priority}</priority>`)
            + "</url>";
    }).join("");

    return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}</urlset>`, {
        headers: { ...cacheHeaders, "Content-Type": "application/xml; charset=utf-8" },
    });
}
