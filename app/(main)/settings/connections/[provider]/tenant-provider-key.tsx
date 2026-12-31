import { auth } from "@clerk/nextjs/server";
import { notFound } from "next/navigation";
import { SETTINGS_DOMAINS, SETTINGS_SECRET_KEYS } from "@/lib/settings/constants";
import { settingsService } from "@/lib/settings/service";
import { FormButtonLink } from "@/components/form/button";
import { SettingsCard } from "../../_components/settings-ui";
import { resolveIntegrationAdminContext } from "../admin-context";
import { saveGeminiIntegration, saveOpenAiApiIntegration } from "../ai-provider-actions";
import { LocationAiKeyForm } from "../location-ai-key-form";

// Custom domains have CRM credentials only. Never load Studio data here.
export async function TenantProviderKey({ locationId, id }: { locationId: string; id: "openai" | "google" }) {
  if ((await auth()).actor) notFound();
  const context = await resolveIntegrationAdminContext().catch(() => null);
  if (context?.locationId !== locationId) notFound();
  const google = id === "google";
  const hasKey = await settingsService.hasSecret({
    scopeType: "LOCATION", scopeId: locationId, domain: SETTINGS_DOMAINS.LOCATION_AI,
    secretKey: google ? SETTINGS_SECRET_KEYS.GOOGLE_AI_API_KEY : SETTINGS_SECRET_KEYS.OPENAI_API_KEY,
  });
  return <SettingsCard title="API key"
    help={google ? "Create a restricted Gemini API key in Google AI Studio." : "OpenAI bills API usage separately from ChatGPT subscriptions."}
    actions={<FormButtonLink href={google ? "https://aistudio.google.com/app/apikey" : "https://platform.openai.com/api-keys"}
      target="_blank" rel="noreferrer" variant="secondary" size="sm">Get a key (opens in a new tab)</FormButtonLink>}>
    <LocationAiKeyForm provider={google ? "Gemini" : "OpenAI API"} hasKey={hasKey}
      action={google ? saveGeminiIntegration : saveOpenAiApiIntegration} />
  </SettingsCard>;
}
