import PageWrapper from "@/components/wrapper/page-wrapper";
import { FormScope } from "@/components/form";
import { FormButtonLink } from "@/components/form/button";
import { ArrowRight } from "lucide-react";

export const metadata = { title: "Connect GoHighLevel" };

export default async function OAuthAuthorizePage({
    searchParams,
}: {
    searchParams: Promise<{ locationId?: string; agencyId?: string; internalLocationId?: string }>;
}) {
    const params = await searchParams;
    const { locationId, agencyId, internalLocationId } = params;

    // Build the continue URL
    const continueParams = new URLSearchParams({ proceed: "true" });
    if (locationId) continueParams.set("locationId", locationId);
    if (agencyId) continueParams.set("agencyId", agencyId);
    if (internalLocationId) continueParams.set("internalLocationId", internalLocationId);
    const continueUrl = `/api/oauth/start?${continueParams.toString()}`;

    const steps = [
        { title: "Start", text: "Press the button below. A new tab opens." },
        { title: "Authorize", text: "Sign in to leadconnectorhq.com if it asks, then approve the access." },
        { title: "Done", text: "Close that tab, come back here and refresh this page." },
    ];

    return (
        <FormScope>
            <PageWrapper>
                <div className="fm-page fm-width-form gap-6 py-10">
                    <header className="grid gap-2">
                        <h1 className="fm-title fm-title--compact">Connect your GoHighLevel account</h1>
                        <p className="fm-lead">Estio needs a one-time approval from GoHighLevel before this location can use it.</p>
                    </header>

                    <ol className="grid gap-3 sm:grid-cols-3" aria-label="Steps">
                        {steps.map((step, i) => (
                            <li key={step.title} className="fm-panel">
                                <span className="fm-eyebrow">Step {i + 1}</span>
                                <span className="fm-h4">{step.title}</span>
                                <span className="fm-meta">{step.text}</span>
                            </li>
                        ))}
                    </ol>

                    <p className="fm-banner" style={{ borderRadius: "var(--form-radius-field)", justifyContent: "flex-start", textAlign: "left" }}>
                        GoHighLevel signs you in on a separate domain, leadconnectorhq.com. If you are already signed in there, sign out and sign in again before you approve.
                    </p>

                    <div className="grid justify-items-start gap-2">
                        <FormButtonLink variant="primary" href={continueUrl} target="_blank" rel="noopener noreferrer" icon={<ArrowRight aria-hidden="true" />}>
                            Open the authorization page
                        </FormButtonLink>
                        <p className="fm-meta">It opens in a new tab. When you finish, close that tab and refresh this page.</p>
                    </div>
                </div>
            </PageWrapper>
        </FormScope>
    );
}
