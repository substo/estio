import { auth } from "@clerk/nextjs/server";
import { notFound } from "next/navigation";
import { SETTINGS_DOMAINS, SETTINGS_SECRET_KEYS } from "@/lib/settings/constants";
import { settingsService } from "@/lib/settings/service";
import { FormButtonLink } from "@/components/form/button";
import { SettingsCard, SettingsPage } from "../../_components/settings-ui";
import { resolveIntegrationAdminContext } from "../../connections/admin-context";
import { saveGeminiIntegration, saveOpenAiApiIntegration } from "../../connections/ai-provider-actions";
import { LocationAiKeyForm } from "../../connections/location-ai-key-form";

// Custom domains have CRM credentials only. Never load Studio data or Studio tabs here.
export async function TenantProviderKeys({ locationId }: { locationId: string }) {
  if ((await auth()).actor) notFound();
  const context = await resolveIntegrationAdminContext().catch(() => null);
  if (context?.locationId !== locationId) notFound();
  const scope = { scopeType: "LOCATION", scopeId: locationId, domain: SETTINGS_DOMAINS.LOCATION_AI } as const;
  const [google, openai] = await Promise.all([
    settingsService.hasSecret({ ...scope, secretKey: SETTINGS_SECRET_KEYS.GOOGLE_AI_API_KEY }),
    settingsService.hasSecret({ ...scope, secretKey: SETTINGS_SECRET_KEYS.OPENAI_API_KEY }),
  ]);
  return <SettingsPage title="AI providers" lead="These API keys are shared by everyone at this Location."
    crumbs={[{ label: "Connections", href: "/settings/connections" }, { label: "AI providers" }]}>
    <SettingsCard id="google" title="Google Gemini" help="Create a restricted Gemini API key in Google AI Studio."
      actions={<FormButtonLink href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer" variant="secondary" size="sm">Open Google AI Studio (opens in a new tab)</FormButtonLink>}>
      <LocationAiKeyForm provider="Gemini" hasKey={google} action={saveGeminiIntegration} />
    </SettingsCard>
    <SettingsCard id="openai" title="OpenAI API" help="OpenAI bills API usage separately from ChatGPT subscriptions."
      actions={<FormButtonLink href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer" variant="secondary" size="sm">Open the OpenAI API key page (opens in a new tab)</FormButtonLink>}>
      <LocationAiKeyForm provider="OpenAI API" hasKey={openai} action={saveOpenAiApiIntegration} />
    </SettingsCard>
  </SettingsPage>;
}
