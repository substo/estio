import { WebsiteSettingsLink } from "@/components/website/website-settings-link";
import { isKnowledgeWebsiteReservation } from "@/lib/website/knowledge-publication-policy";
import { notFound } from "next/navigation";
import db from "@/lib/db";
import { getWebsitePreviewLocation } from "@/lib/website/preview-access";
import { ProductSite } from "@/components/website/product-site";
import { hasProductFrame } from "@/lib/website/product-sections";
import { productFrameConfig } from "@/lib/website/config";
import { WebsitePageView } from "@/components/website/page-view";
import { getEditorWebsiteConfig } from "@/lib/website/editor-config";
import { SiteThemeWrapper } from "@/components/site-theme-wrapper";
import { HeaderProvider } from "@/app/(public-site)/[domain]/_components/header-context";
import { hostedPage } from "@/lib/website/hosted-content";
export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function PagePreview({ params }: { params: Promise<{ id: string }> }) {
  const location = await getWebsitePreviewLocation();
  if (!location) notFound();
  const { id } = await params;
  if (isKnowledgeWebsiteReservation(id)) notFound();
  const page = await db.contentPage.findFirst({ where: { id, locationId: location.id }, select: { title: true, content: true, blocks: true, headerStyle: true, heroImage: true } });
  if (!page) notFound();
  const config = await getEditorWebsiteConfig(location.id);
  return <HeaderProvider defaultStyle="solid"><SiteThemeWrapper siteConfig={config}><div className="flex flex-wrap items-center justify-between gap-2 p-6 text-sm text-muted-foreground"><p>Saved page preview · Visible only to your Location team</p><WebsiteSettingsLink /></div>
    <ProductSite mode={config.registrationMode} frame={hasProductFrame(config.homeSections) ? productFrameConfig(config) : undefined}>
      <WebsitePageView page={hostedPage(page, "preview", config)} config={config} />
    </ProductSite>
  </SiteThemeWrapper></HeaderProvider>;
}
