import { BrandDraftLink } from "@/app/(main)/settings/general/profile/brand-draft";
import { notFound } from "next/navigation";
import { getSubstoLocationActor } from "@/lib/locations/substo-locations";
import { getLocationConfig } from "@/lib/location-config/service";
import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import db from "@/lib/db";
import { MenuBuilder } from "./_components/menu-builder";
import { FooterBioEditor } from "./_components/footer-bio-editor";
import { FooterDisclaimerEditor } from "./_components/footer-disclaimer-editor";
import { SocialLinksEditor } from "./_components/social-links-editor";
import { getLivePages } from "./actions";
import { MenuStyleSelector } from "./_components/menu-style-selector";
import { PublicListingToggle } from "./_components/public-listing-toggle";
import { getWebsiteSettings } from "@/lib/website/settings-service";
import { overlayWebsiteLayout } from "@/lib/website/settings";
import { getLocationContext } from "@/lib/auth/location-context";
import { getBusinessViewIfAny } from "@/lib/business-profile/service";
import { FormPage } from "@/components/form/content";
import { ContentHead } from "../../_components/content-head";

export default async function NavigationSettingsPage() {
    const contextLocation = await getLocationContext();
    const orgId = contextLocation?.id || null;

    if (!orgId) return null;

    const realEstateEnabled = await getRequestAuthRealm() !== "substo";
    if (!realEstateEnabled && (await getSubstoLocationActor())?.role !== "ADMIN") notFound();

    // Layout from the website document over the stored row (Locations without a document keep the row).
    const [config, website] = await Promise.all([
        getLocationConfig(orgId),
        getWebsiteSettings(orgId),
    ]);
    const row = overlayWebsiteLayout({ ...(config ?? {}) } as Record<string, any>, website?.payload);

    const livePages = await getLivePages(orgId);
    const theme = (row.theme as any) || {};

    const navLinks = (row.navLinks as any[]) || [];
    const footerLinks = (row.footerLinks as any[]) || [];
    const business = await getBusinessViewIfAny(orgId);
    const socialLinks = business ? business.socialLinks : ((row.socialLinks as any[]) || []);
    const legalLinks = (row.legalLinks as any[]) || [];
    const footerDisclaimer = (row.footerDisclaimer as string) || "";
    const footerBio = business ? (business.summary || "") : ((row.footerBio as string) || "");
    const menuStyle = theme.menuStyle || row.menuStyle || "side";
    const publicListingEnabled = row.publicListingEnabled ?? true;

    return (
        <FormPage width="form" frame={false}>
            <ContentHead actions={<BrandDraftLink locationId={orgId} />} crumbs={[{ label: "Website", href: "/settings/website" }, { label: "Menus" }]} title="Website menus" lead="Manage the links in the header and footer of your public site." />

            <div className="grid gap-6">
                <MenuStyleSelector locationId={orgId} initialStyle={menuStyle} />
                <MenuBuilder locationId={orgId} type="nav" initialLinks={navLinks} availablePages={livePages} />
                <MenuBuilder locationId={orgId} type="footer" initialLinks={footerLinks} availablePages={livePages} />

                {realEstateEnabled && <>
                <h2 className="fm-h2">Public contributions</h2>
                <div className="fm-panel" style={{ gridAutoFlow: "column", gridTemplateColumns: "1fr auto", alignItems: "center", gap: "1rem", padding: "1.1rem 1.25rem" }}>
                    <div>
                        <p style={{ fontWeight: 600 }}>Allow public property listings</p>
                        <p className="fm-meta">When on, a &quot;List your property&quot; button appears in the header so visitors can submit properties.</p>
                    </div>
                    <PublicListingToggle locationId={orgId} initialValue={publicListingEnabled} />
                </div>
                </>}
                <h2 className="fm-h2">Bottom of the page</h2>
                <MenuBuilder locationId={orgId} type="legal" initialLinks={legalLinks} availablePages={livePages} />
                <FooterBioEditor locationId={orgId} initialText={footerBio} />
                <FooterDisclaimerEditor locationId={orgId} initialText={footerDisclaimer} />
                <SocialLinksEditor locationId={orgId} initialLinks={socialLinks} />
            </div>
        </FormPage>
    );
}
