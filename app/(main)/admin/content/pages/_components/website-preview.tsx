"use client";

import { HeaderProvider } from "@/app/(public-site)/[domain]/_components/header-context";
import { FormButton } from "@/components/form/button";
import { SiteThemeWrapper } from "@/components/site-theme-wrapper";
import { WebsitePageView } from "@/components/website/page-view";
import { ProductSite } from "@/components/website/product-site";
import { productFrameConfig } from "@/lib/website/config";
import { hostedPage } from "@/lib/website/hosted-content";
import { hasProductFrame } from "@/lib/website/product-sections";

export default function WebsitePreview({ page, config, home, close }: {
    page: { title: string; blocks: any[]; headerStyle?: string; heroImage?: string };
    config: any; home?: boolean; close: () => void;
}) {
    const frame = hasProductFrame(home ? page.blocks : config.homeSections);
    return <div className="grid gap-3">
        <div className="fm-toolbar flex-wrap justify-between">
            <p className="fm-meta">Unsaved preview. Links to other pages are inactive.</p>
            <FormButton variant="surface" onClick={close}>Back to editing</FormButton>
        </div>
        <div className="overflow-hidden rounded-xl bg-white" onClickCapture={event => {
            const link = (event.target as Element).closest("a");
            if (link && !link.getAttribute("href")?.startsWith("#")) {
                event.preventDefault();
                event.stopPropagation();
            }
        }}>
            <HeaderProvider defaultStyle="solid">
                <SiteThemeWrapper siteConfig={config}>
                    <ProductSite mode={config.registrationMode} frame={frame ? productFrameConfig(config) : undefined}>
                        <WebsitePageView page={hostedPage(page, "preview", config)} config={config} />
                    </ProductSite>
                </SiteThemeWrapper>
            </HeaderProvider>
        </div>
    </div>;
}
