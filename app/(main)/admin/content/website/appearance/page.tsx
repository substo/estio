import { BrandDraftLink } from "@/app/(main)/settings/general/profile/brand-draft";
import { getLocationConfig } from "@/lib/location-config/service";
import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import { getEditorWebsiteConfig } from "@/lib/website/editor-config";
import { getSubstoLocationActor } from "@/lib/locations/substo-locations";
import { notFound } from "next/navigation";
import db from "@/lib/db";
import { SiteSettingsForm } from "./site-settings-form";
import { EmptyState, FormPage } from "@/components/form/content";
import { ContentHead } from "../../_components/content-head";
import { getLocationContext } from "@/lib/auth/location-context";
import { settingsService } from "@/lib/settings/service";
import { SETTINGS_DOMAINS } from "@/lib/settings/constants";
import { overlayWebsiteLayout } from "@/lib/website/settings";
import { listPublicSiteDomains } from "@/lib/public-site-domains/service";
import { getBusinessViewIfAny } from "@/lib/business-profile/service";
import { overlayBusinessDetails } from "@/lib/business-profile/overlay";

export default async function SiteSettingsPage() {
    const contextLocation = await getLocationContext();
    const locationId = contextLocation?.id;

    if (!locationId) {
        return <FormPage width="narrow"><EmptyState title="This page could not be opened">The Location was not found. Reload the page, or choose a Location again.</EmptyState></FormPage>;
    }

    if (await getRequestAuthRealm() === "substo") {
        const actor = await getSubstoLocationActor();
        if (!actor || actor.role !== "ADMIN") notFound();
        const config = await getEditorWebsiteConfig(locationId);
        return (
            <FormPage width="form" frame={false}>
                <ContentHead actions={<BrandDraftLink locationId={locationId} />} crumbs={[{ label: "Website", href: "/settings/website" }, { label: "Appearance" }]} title="Website appearance" lead="Choose how your website looks to the public." />
                <div className="fm-panel" style={{ padding: "1.25rem" }}>
                    <SiteSettingsForm initialData={config} locationId={locationId} locationName={actor.locationName} locationTimeZone="" settingsVersion={0} realEstateEnabled={false} />
                </div>
            </FormPage>
        );
    }

    // Fetch existing config + location details + new settings document
    const [siteConfig, location, settingsDoc, publicSiteDomains] = await Promise.all([
        getLocationConfig(locationId),
        db.location.findUnique({
            where: { id: locationId },
            select: { name: true, timeZone: true },
        }),
        settingsService.getDocument<any>({
            scopeType: "LOCATION",
            scopeId: locationId,
            domain: SETTINGS_DOMAINS.LOCATION_PUBLIC_SITE,
        }),
        listPublicSiteDomains(locationId),
    ]);

    const canonicalDomain = publicSiteDomains.find((item) => item.role === "CANONICAL" && item.status === "ACTIVE");

    // Layout from the website document over the stored row (Locations without a document keep the row); domain from the
    // active canonical domain.
    const initialDataBase = siteConfig || settingsDoc
        ? { ...overlayWebsiteLayout({ ...(siteConfig ?? {}) } as Record<string, any>, settingsDoc?.payload), domain: canonicalDomain?.hostname ?? siteConfig?.domain ?? null }
        : null;
    // Contact details, brand colours, logos and market come from the Business profile; layout from website settings.
    const business = await getBusinessViewIfAny(locationId);
    const initialData = {
        ...overlayBusinessDetails({ ...(initialDataBase || {}) } as Record<string, any>, business),
        marketProfile: business ? { countryCode: business.market.countryCode, countryName: business.market.countryName, locale: business.market.locale,
            currencyCode: business.market.currencyCode, supportedLanguages: business.market.supportedLanguages, serviceAreas: business.market.serviceAreas }
            : {},
    };

    const settingsVersion = settingsDoc?.version ?? 0;

    return (
        <FormPage width="form" frame={false}>
            <ContentHead actions={<BrandDraftLink locationId={locationId} />} crumbs={[{ label: "Website", href: "/settings/website" }, { label: "Appearance" }]} title="Website appearance" lead="Choose how your real estate website looks to the public." />
            <div className="fm-panel" style={{ padding: "1.25rem" }}>
                <SiteSettingsForm
                    initialData={initialData}
                    locationId={locationId}
                    locationName={location?.name || ""}
                    locationTimeZone={location?.timeZone || ""}
                    settingsVersion={settingsVersion}
                />
            </div>
        </FormPage>
    );
}
