import { SUBSTO_PLATFORM_SITE_SLUG } from "@/lib/substo-sites/policy";
import { websiteRegistrationMode } from "@/lib/website/registration";
import { hasProductFrame } from "@/lib/website/product-sections";
import { WebsiteShell } from "@/components/website/shell";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { loadPublicWebsite } from "@/lib/substo-sites/request";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function generateMetadata({ params }: { params: Promise<{ siteSlug: string }> }) {
  const site = await loadPublicWebsite((await params).siteSlug);
  return site ? { title: { default: site.settings.title, template: `%s | ${site.settings.title}` }, description: site.settings.description, icons: { icon: "/images/substo-mark.svg" } } : {};
}
export default async function WebsiteLayout({ children, params }: { children: ReactNode; params: Promise<{ siteSlug: string }> }) {
  const site = await loadPublicWebsite((await params).siteSlug);
  if (!site) notFound();
  return <WebsiteShell config={site.config}
    registrationMode={await websiteRegistrationMode("substo", site.slug === SUBSTO_PLATFORM_SITE_SLUG)}
    productFrame={hasProductFrame(site.homeBlocks)} basePath="" realEstateEnabled={false}>{children}</WebsiteShell>;
}
