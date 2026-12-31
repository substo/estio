import { requireSettingsContext } from "../../_components/context";
import { redirect } from "next/navigation";
import { FormButtonLink } from "@/components/form/button";
import { SettingsCard, SettingsPage } from "../../_components/settings-ui";
import { resolveIntegrationAdminContext } from "../admin-context";
import { settingsService } from "@/lib/settings/service";
import { SETTINGS_DOMAINS, SETTINGS_SECRET_KEYS } from "@/lib/settings/constants";
import { LocationAiKeyForm } from "../location-ai-key-form";
import { saveGeminiIntegration } from "../ai-provider-actions";

export default async function GeminiIntegrationPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
    // Only custom domains need a separate editor. They cannot open the shared AI page.
    if (!(await requireSettingsContext()).tenantHost) {
        const { from } = await searchParams;
        const origin = from === "crm" || from === "studio" ? `?from=${from}` : "";
        redirect(`/settings/ai/connections${origin}#google`);
    }
    let context: Awaited<ReturnType<typeof resolveIntegrationAdminContext>>;
    try { context = await resolveIntegrationAdminContext(); } catch { redirect("/sign-in"); }
    const saved = await settingsService.hasSecret({ scopeType: "LOCATION", scopeId: context.locationId, domain: SETTINGS_DOMAINS.LOCATION_AI, secretKey: SETTINGS_SECRET_KEYS.GOOGLE_AI_API_KEY }).catch(() => false);
    return <SettingsPage title="Google Gemini" lead="Shared by everyone at this Location." crumbs={[{ label: "Connections", href: "/settings/connections" }, { label: "Google Gemini" }]}>
        <SettingsCard title="Location connection" help="Create a restricted Gemini API key in Google AI Studio, then save it here. Only Location admins can change it." actions={<FormButtonLink href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer" variant="secondary" size="sm">Open Google AI Studio (opens in a new tab)</FormButtonLink>}>
            <LocationAiKeyForm provider="Gemini" hasKey={saved} action={saveGeminiIntegration} />
        </SettingsCard>
    </SettingsPage>;
}
