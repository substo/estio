import "server-only";
import { getLocationConfig } from "@/lib/location-config/service";
import { getBusinessViewIfAny } from "@/lib/business-profile/service";
import { overlayBusinessDetails } from "@/lib/business-profile/overlay";
import { getWebsiteSettings } from "./settings-service";
import { overlayWebsiteLayout } from "./settings";
import db from "@/lib/db";
import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import { websiteRegistrationMode } from "./registration";
import { hostedWebsiteConfig } from "./config";

export async function getEditorWebsiteConfig(locationId: string) {
    const realm = await getRequestAuthRealm();
    // Only a Location of the requesting app has a stored config here (realm guard kept from the SiteConfig query).
    const owned = await db.location.findFirst({ where: { id: locationId, authRealm: realm || "estio" }, select: { id: true, isPlatformMaster: true, name: true } });
    if (!owned) throw Error("Website not found");
    const stored = await getLocationConfig(locationId);
    const [view, website] = await Promise.all([getBusinessViewIfAny(locationId), getWebsiteSettings(locationId)]);
    // Layout from the website document over the stored row; business fields from the profile.
    const row = overlayWebsiteLayout(stored ?? (website ? { locationId } : null), website?.payload) as typeof stored;
    const site = overlayBusinessDetails({ ...row, locationId }, view);
    const config = realm === "substo"
        ? hostedWebsiteConfig(site, row?.substoSiteSlug || "preview", owned.name || undefined)
        : {
            domain: site.domain, theme: site.theme, contactInfo: site.contactInfo, navLinks: site.navLinks,
            footerLinks: site.footerLinks, legalLinks: site.legalLinks, footerDisclaimer: site.footerDisclaimer,
        };
    return {
        ...config, locationId, location: { name: owned.name },
        homeSections: row?.homeSections, heroContent: row?.heroContent,
        registrationMode: await websiteRegistrationMode(realm, owned.isPlatformMaster),
    };
}
