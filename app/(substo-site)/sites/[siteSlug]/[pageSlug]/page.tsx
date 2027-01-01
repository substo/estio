import { SUBSTO_PLATFORM_SITE_SLUG } from "@/lib/substo-sites/policy";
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
  if (!result) {
    // The host resolver excludes the platform slug on customer domains. A published
    // Webbuilder page always takes precedence. Never expose a private policy draft.
    if (siteSlug !== SUBSTO_PLATFORM_SITE_SLUG || !(await loadPublicWebsite(siteSlug))) notFound();
    if (pageSlug === "support") return <main className="mx-auto max-w-xl space-y-5 px-5 py-12">
      <h1 className="text-3xl font-semibold">Help with Substo access</h1>
      <p>Use the address you applied with. Check your spam folder and use the newest code for this step within 15 minutes.</p>
      <a className="block underline" href="/sign-up/status">Check a request or recover an invitation</a>
      <p>If a team invitation expired, ask the sender to check your Brand and role before sending another one.</p>
      <a className="block underline" href="/sign-in">Sign in to an existing account</a>
    </main>;
    if (pageSlug !== "privacy-policy" && pageSlug !== "terms-of-service") notFound();
    return <main className="mx-auto max-w-xl space-y-5 px-5 py-12">
      <h1 className="text-3xl font-semibold">{pageSlug === "privacy-policy" ? "Substo privacy policy" : "Substo terms of service"}</h1>
      <p>This document is not available yet. You can wait to apply until you have reviewed it.</p>
      <a className="block underline" href="/support">Get help with access</a>
    </main>;
  }
  return <WebsitePageView page={result.page} config={result.config} />;
}
