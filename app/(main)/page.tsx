import HeroSection from "@/components/homepage/hero-section";
import PageWrapper from "@/components/wrapper/page-wrapper";
import { FormScope } from "@/components/form";
import { FeaturesSection } from "@/components/marketing/features-section";
import { AboutSection } from "@/components/marketing/about-section";

import db from "@/lib/db";
import { getLocationConfig } from "@/lib/location-config/service";

export default async function Home() {
    // The platform's own Location provides the marketing site's logo (business logos live in the Business profile).
    const platform = await db.location.findFirst({ where: { isPlatformMaster: true }, select: { id: true } });
    const logo = platform ? ((await getLocationConfig(platform.id)).theme as any)?.logo : undefined;

    return (
        <FormScope>
        <PageWrapper
            logoUrl={logo?.url}
            lightUrl={logo?.lightUrl}
        >
            {/* Static content for crawlers that don't execute JS */}
            <noscript>
                <div style={{ padding: '2rem', maxWidth: '800px', margin: '0 auto' }}>
                    <h1>Estio</h1>
                    <p>
                        Estio is a CRM for real estate agencies. It brings contacts, conversations, properties, viewings and your website into one place.
                    </p>
                    <nav>
                        <a href="/privacy-policy">Privacy Policy</a> |
                        <a href="/terms-of-service">Terms of Service</a>
                    </nav>
                </div>
            </noscript>

            <div className="flex w-full flex-col items-stretch">
                <HeroSection />
                <FeaturesSection />
                <AboutSection />
            </div>
        </PageWrapper>
        </FormScope>
    );
}
