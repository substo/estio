import { ProductSite } from "@/components/website/product-site";
import { productFrameConfig } from "@/lib/website/config";
import type { WebsiteMode } from "@/lib/website/product-sections";
import type { ReactNode } from "react";
import { ThemeProvider } from "@/components/theme-provider";
import { HeaderProvider } from "@/app/(public-site)/[domain]/_components/header-context";
import { PublicHeader, type NavLink } from "@/app/(public-site)/[domain]/_components/public-header";
import { PublicFooter } from "@/app/(public-site)/[domain]/_components/public-footer";
import { hexToHsl, getContrastColor } from "@/lib/utils";

function publicNavLinks(links: NavLink[]): NavLink[] {
    return links.map(({ label, href, type, children }) => ({
        label, href, type, children: children && publicNavLinks(children),
    }));
}

export function WebsiteShell({ config, children, navLinks = config.navLinks || [], isTeamMember = false, realEstateEnabled = true, basePath = "", registrationMode = null, productFrame = false, analytics }: {
    config: any; children: ReactNode; navLinks?: NavLink[]; isTeamMember?: boolean; realEstateEnabled?: boolean; basePath?: string; analytics?: ReactNode; registrationMode?: WebsiteMode; productFrame?: boolean;
}) {
    const theme = config.theme;
    const logo = theme?.logo && {
        url: theme.logo.url, lightUrl: theme.logo.lightUrl, iconUrl: theme.logo.iconUrl,
        textTop: theme.logo.textTop, textBottom: theme.logo.textBottom,
    };
    const contact = config.contactInfo;
    const footer = {
        location: { name: config.location.name },
        theme: { logo },
        footerBio: config.footerBio,
        footerDisclaimer: config.footerDisclaimer,
        footerLinks: Array.isArray(config.footerLinks)
            ? config.footerLinks.map(({ label, href }: NavLink) => ({ label, href }))
            : config.footerLinks ? [] : undefined,
        legalLinks: Array.isArray(config.legalLinks)
            ? config.legalLinks.map(({ label, href }: NavLink) => ({ label, href }))
            : [],
        socialLinks: Array.isArray(config.socialLinks)
            ? config.socialLinks.map(({ platform, url }: { platform: string; url: string }) => ({ platform, url }))
            : [],
        contactInfo: {
            address: contact?.address, mapsLink: contact?.mapsLink, mapsLinkTitle: contact?.mapsLinkTitle,
            mobile: contact?.mobile, phone: contact?.phone, landline: contact?.landline, email: contact?.email,
        },
    };
    const frame = registrationMode && productFrame
        ? productFrameConfig({ ...footer, navLinks: publicNavLinks(navLinks) })
        : undefined;
    const globalHeaderStyle = theme?.headerStyle || "transparent";
    const primaryColor = theme?.primaryColor;
    const primaryHsl = primaryColor ? hexToHsl(primaryColor) : null;
    const primaryForegroundHsl = primaryColor ? getContrastColor(primaryColor) : null;
    return (
        <ThemeProvider
            attribute="class"
            defaultTheme="light"
            enableSystem={false}
            forcedTheme="light"
            disableTransitionOnChange
        >
            <HeaderProvider defaultStyle={globalHeaderStyle}>
                {/* Dynamic Theme Injection */}
                {primaryHsl && (
                    <style>{`:root {
                --primary-brand: ${primaryHsl};
                --primary: ${primaryHsl};
                --primary-foreground: ${primaryForegroundHsl};
                --ring: ${primaryHsl};
                --input: ${primaryHsl};

                ${theme?.secondaryColor ? `--secondary: ${hexToHsl(theme.secondaryColor)};` : ''}
                ${theme?.accentColor ? `--accent: ${hexToHsl(theme.accentColor)};` : ''}
                ${theme?.backgroundColor ? `--background: ${hexToHsl(theme.backgroundColor)};` : ''}
                ${theme?.textColor ? `--foreground: ${hexToHsl(theme.textColor)};` : ''}
            }`}</style>
                )}

                <ProductSite mode={registrationMode} frame={frame}>
                    {!frame && <PublicHeader
                        domain={config.domain || config.location.name || "Real Estate"}
                        navLinks={publicNavLinks(navLinks)}
                        primaryColor={primaryColor}
                        logo={logo}
                        menuStyle={theme?.menuStyle}
                        publicListingEnabled={config.publicListingEnabled ?? true}
                        isTeamMember={isTeamMember}
                        realEstateEnabled={realEstateEnabled}
                        basePath={basePath}
                    />}

                    {/* Main Content */}
                    {analytics}
                    <main className="flex-1">
                        {children}
                    </main>

                    {/* Public Footer */}
                    {!frame && <PublicFooter
                        siteConfig={footer}
                        realEstateEnabled={realEstateEnabled}
                        primaryColor={primaryColor}
                    />}
                </ProductSite>
            </HeaderProvider>
        </ThemeProvider>
    );
}
