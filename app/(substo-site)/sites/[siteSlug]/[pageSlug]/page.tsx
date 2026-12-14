import { notFound } from "next/navigation";
import { cache } from "react";
import db from "@/lib/db";
import { loadPublicWebsite } from "@/lib/substo-sites/request";
import { getWebsitePage } from "@/lib/substo-sites/service";
import { WebsitePageView } from "@/components/website/page-view";
import { hostedPage } from "@/lib/website/hosted-content";
import { getKnowledgeWebsitePage } from "@/lib/website/knowledge-page";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ siteSlug: string; pageSlug: string }> };
const loadPage = cache(async (siteSlug: string, pageSlug: string) => {
  const site = await loadPublicWebsite(siteSlug);
  if (!site) return null;
  const ordinary = await getWebsitePage(db, site, pageSlug);
  const page = ordinary ? hostedPage(ordinary, site.slug, site.config)
    : await getKnowledgeWebsitePage(site.locationId, "substo", site.slug, pageSlug);
  return page ? { page, config: site.config } : null;
});

export async function generateMetadata({ params }: Props) {
  const { siteSlug, pageSlug } = await params;
  const result = await loadPage(siteSlug, pageSlug);
  return result ? { title: result.page.metaTitle || result.page.title, description: result.page.metaDescription || undefined } : {};
}

export default async function WebsitePage({ params }: Props) {
  const { siteSlug, pageSlug } = await params;
  const result = await loadPage(siteSlug, pageSlug);
  if (!result) notFound();
  return <WebsitePageView page={result.page} config={result.config} />;
}
