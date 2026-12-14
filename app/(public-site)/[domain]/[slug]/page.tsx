import { getSiteConfig } from "@/lib/public-data";
import db from "@/lib/db";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { cache } from "react";
import { WebsitePageView } from "@/components/website/page-view";
import { getKnowledgeWebsitePage } from "@/lib/website/knowledge-page";
import { getHostBrandConfig, getHostOrigin, resolveHostBrand } from "@/lib/auth/host-brand";

export const dynamic = "force-dynamic";

interface Props {
    params: Promise<{ domain: string; slug: string }>;
}

const loadPage = cache(async (domain: string, slug: string) => {
    const config = await getSiteConfig(domain);
    if (!config) return null;
    const ordinary = await db.contentPage.findFirst({
        where: { locationId: config.locationId, slug, published: true },
        select: { title: true, content: true, blocks: true, heroImage: true, headerStyle: true, metaTitle: true, metaDescription: true },
    });
    if (ordinary) return { config, page: ordinary };
    const host = (await headers()).get("host");
    const origin = getHostOrigin(host);
    if (!origin || new URL(origin).hostname !== domain || resolveHostBrand(host, getHostBrandConfig()) !== "tenant") return null;
    const page = await getKnowledgeWebsitePage(config.locationId, "estio", domain, slug);
    return page ? { config, page } : null;
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
    const { domain, slug } = await params;
    const result = await loadPage(domain, slug);
    if (!result) return {};
    const { config, page } = result;
    return {
        title: `${page.metaTitle || page.title} | ${config.location?.name ?? "Real Estate"}`,
        description: page.metaDescription || undefined,
    };
}

export default async function GenericPage({ params }: Props) {
    const { domain, slug } = await params;
    const result = await loadPage(domain, slug);
    if (!result) notFound();
    return <WebsitePageView page={result.page} config={result.config} />;
}
