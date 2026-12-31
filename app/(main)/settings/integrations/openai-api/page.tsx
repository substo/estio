import { requireSettingsContext } from "../../_components/context";
import { redirect } from "next/navigation";
import { FormButtonLink } from "@/components/form/button";
import { SettingsCard, SettingsPage } from "../../_components/settings-ui";
import { resolveIntegrationAdminContext } from "../admin-context";
import { settingsService } from "@/lib/settings/service";
import { SETTINGS_DOMAINS, SETTINGS_SECRET_KEYS } from "@/lib/settings/constants";
import { LocationAiKeyForm } from "../location-ai-key-form";
import { saveOpenAiApiIntegration } from "../ai-provider-actions";

export default async function OpenAiApiIntegrationPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
    // Only custom domains need a separate editor. They cannot open the shared AI page.
    if (!(await requireSettingsContext()).tenantHost) {
        const { from } = await searchParams;
        const origin = from === "crm" || from === "studio" ? `?from=${from}` : "";
        redirect(`/settings/ai/connections${origin}#openai`);
    }
    let context: Awaited<ReturnType<typeof resolveIntegrationAdminContext>>;
    try { context = await resolveIntegrationAdminContext(); } catch { redirect("/sign-in"); }
    const hasKey = await settingsService.hasSecret({ scopeType: "LOCATION", scopeId: context.locationId, domain: SETTINGS_DOMAINS.LOCATION_AI, secretKey: SETTINGS_SECRET_KEYS.OPENAI_API_KEY }).catch(() => false);
    return <SettingsPage title="OpenAI API" lead="Shared by everyone at this Location." crumbs={[{ label: "Connections", href: "/settings/connections" }, { label: "OpenAI API" }]}>
        <SettingsCard title="Location connection" help="Pay-as-you-go API billing. This is billed separately from any ChatGPT subscription." actions={<FormButtonLink href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer" variant="secondary" size="sm">Open the OpenAI API key page (opens in a new tab)</FormButtonLink>}>
            <LocationAiKeyForm provider="OpenAI API" hasKey={hasKey} action={saveOpenAiApiIntegration} />
        </SettingsCard>
    </SettingsPage>;
}
