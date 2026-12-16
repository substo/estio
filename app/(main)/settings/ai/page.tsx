import { notFound } from "next/navigation";
import { LocationAiSettings } from "@/components/ai-settings/location-ai-settings";
import { aiSettingsLinks, loadLocationAiSettings } from "@/components/ai-settings/load";
import { requireSettingsContext } from "../_components/context";
import { AiPage } from "./_components/ai-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "AI settings" };

export default async function AiSettingsPage() {
  const { app, locationId } = await requireSettingsContext();
  if (!locationId) return null;
  const props = await loadLocationAiSettings(locationId, aiSettingsLinks(app));
  if (!props) notFound();
  return <AiPage lead="One ordered list decides which AI runs first. Your connected subscriptions and on-device models come first. Fallbacks you add, such as an API key, come after them.">
    <LocationAiSettings {...props} />
  </AiPage>;
}
