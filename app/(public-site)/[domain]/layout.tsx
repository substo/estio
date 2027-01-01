import { websiteRegistrationMode } from "@/lib/website/registration";
import { hasProductFrame } from "@/lib/website/product-sections";
import { WebsiteShell } from "@/components/website/shell";
import { headers } from "next/headers";
import { getHostOrigin } from "@/lib/auth/host-brand";
import { getSiteConfig } from "@/lib/public-data";
import { ensureContactExists } from "@/lib/auth/ensure-contact";
import { notFound } from "next/navigation";
import { Metadata } from "next";
import { websiteBodyClassName } from "@/lib/website/fonts";
import "@/app/globals.css";
import { ClerkProvider } from '@clerk/nextjs';
import { currentUser } from "@clerk/nextjs/server";
import { verifyUserHasAccessToLocation } from "@/lib/auth/permissions";
import { CLERK_DEV_FAPI } from "@/lib/auth/clerk-config";
import { AnalyticsTracker } from "@/components/analytics/analytics-tracker";
import { Suspense } from "react";
import { APP_DOMAIN } from "@/lib/app-config";

// Force dynamic rendering as domains vary
export const dynamic = "force-dynamic";

type Props = {
    children: React.ReactNode;
    params: Promise<{ domain: string }>;
};

async function loadRequestSite(domain: string) {
    const origin = getHostOrigin((await headers()).get("host"));
    if (!origin || new URL(origin).hostname !== domain) return null;
    return getSiteConfig(domain);
}

export async function generateMetadata(props: Props): Promise<Metadata> {
    const params = await props.params;
    const config = await loadRequestSite(params.domain);
    if (!config) return { title: "Site Not Found" };

    const hero = config.heroContent as any;
    const theme = config.theme as any;

    // Favicon Logic:
    // 1. faviconUrl (Explicit browser icon)
    // 2. iconUrl (Brand icon used as fallback)
    // 3. logo.url (Main logo - discouraged for favicon but better than nothing)
    const favicon = theme?.logo?.faviconUrl || theme?.logo?.iconUrl || theme?.logo?.url;

    return {
        title: hero?.headline || config.location.name,
        description: hero?.subheadline,
        icons: favicon ? {
            icon: favicon,
            shortcut: favicon,
            apple: favicon,
        } : undefined,
    };
}

export default async function PublicSiteLayout(props: Props) {
    const params = await props.params;
    const { children } = props;

    console.log(`[PublicLayout] Rendering for domain: ${params.domain}`);

    // 1. Resolve Tenant
    const config = await loadRequestSite(params.domain);

    // 2. Security: If no config exists for this domain, 404 immediately.
    if (!config) {
        notFound();
    }

    // 4. Fail-Safe: Ensure Contact Exists (Public User)
    // If user is logged in via OAuth/Google, metadata might be missing.
    // This check ensures they are created as a Contact on valid access.
    // The app domain (estio.co) renders through this layout too: its signed-in visitors are app users,
    // not contacts of the platform Location.
    if (config.locationId && params.domain.toLowerCase() !== APP_DOMAIN.toLowerCase()) {
        // Run in background (don't await to avoid blocking render completely, 
        // OR await if proper session setup is critical for children)
        // Since it's server component, awaiting is safer to ensure consistency
        await ensureContactExists(config.locationId);
    }
    // 4. Navigation (Safe access to JSON)
    // Cast to any first to avoid strict type mismatch, then shape it
    const rawNavLinks = (config.navLinks as any[]) || [];

    // Recursive filter to remove "Home" but keep categories
    // Also ensures the structure matches what PublicHeader expects
    const filterNavLinks = (links: any[]): any[] => {
        return links.filter(link => {
            // Remove explicit "Home" links unless they are categories
            if (link.label === 'Home' && (!link.children || link.children.length === 0)) return false;
            return true;
        }).map(link => ({
            ...link,
            children: link.children ? filterNavLinks(link.children) : []
        }));
    };

    const navLinks = filterNavLinks(rawNavLinks);

    // 5. Determine if this is a satellite domain (Tenant)
    const isPrimary = params.domain === 'estio.co' || params.domain === 'localhost';
    const isSatellite = !isPrimary;

    // Explicitly cast to any to bypass complex Discriminated Union mismatch between Proxy/Satellite/Standard modes
    // This is temporary for the "Dev Mode Verification" phase.
    const providerProps: any = {
        allowedRedirectOrigins: [
            'https://estio.co',
            `https://${config.domain || ''}`,
        ].filter(Boolean)
    };

    // ==========================================================================
    // CLERK SATELLITE MODE CONFIGURATION
    // ==========================================================================
    // "Lazy" Satellite Mode:
    // We only enable isSatellite=true if the middleware detects an auth-related request
    // (Admin path, existing session cookie, or Auth ticket).
    // This prevents the automatic redirect loop for anonymous public visitors.
    // ==========================================================================

    // Check if middleware flagged this request for satellite mode
    const { headers } = require('next/headers'); // Dynamic import to avoid build issues if mixed
    const headerList = await headers();
    const enableSatellite = headerList.get("x-enable-satellite") === "true";

    if (isSatellite && enableSatellite) {
        // DEVELOPMENT: Enable satellite mode ONLY for authenticated sessions/flows
        providerProps.isSatellite = true;
        providerProps.signInUrl = "/sign-in";
        providerProps.signUpUrl = "/sign-up";
        // Dev FAPI (change to "clerk.estio.co" for production)
        providerProps.domain = CLERK_DEV_FAPI;
    } else if (isSatellite) {
        // ANONYMOUS: Public sites (No redirect loop)
        // Keep relative paths so the button links to the local sign-in page
        // (which then triggers satellite mode via middleware)
        providerProps.signInUrl = "/sign-in";
        providerProps.signUpUrl = "/sign-up";
    }

    // 6. Check Team Member Status used for Admin Dashboard Link
    const user = await currentUser();
    let isTeamMember = false;
    // Only check if we have a valid logged in user and known location
    if (user && config.location?.id) {
        isTeamMember = await verifyUserHasAccessToLocation(user.id, config.location.id);
        console.log(`[PublicLayout] Team Member Check for ${user.id} @ ${config.location.id}: ${isTeamMember}`);
    }

    return (
        <ClerkProvider {...providerProps}>
            <html lang="en" suppressHydrationWarning>
                <body className={websiteBodyClassName}>
                    <WebsiteShell config={config}
                        registrationMode={await websiteRegistrationMode("estio", params.domain === APP_DOMAIN)}
                        productFrame={hasProductFrame(config.homeSections)} navLinks={navLinks} isTeamMember={isTeamMember}
                        analytics={<Suspense fallback={null}><AnalyticsTracker domain={params.domain} eventName="page_view" /></Suspense>}>
                        {children}
                    </WebsiteShell>
                </body>
            </html>
        </ClerkProvider>
    );
}
