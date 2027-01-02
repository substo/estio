import { DEVICE_ROUTES } from "@/lib/settings/device-routes";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getVoiceKeySummary } from "@/lib/studio/voices/keys";
import { ensureLocalVoices, getVoiceAvailability, listVoices } from "@/lib/studio/voices/service";
import { FormButtonLink } from "@/components/form/button";
import { requireSettingsContext } from "../_components/context";
import { SettingsPage } from "../_components/settings-ui";
import { CreateVoice } from "./create-voice";
import { VoiceLibrary } from "./voice-library";

export const dynamic = "force-dynamic";
export const metadata = { title: "Voice library" };

export default async function VoicesPage() {
  const { locationId, access, tenantHost } = await requireSettingsContext();
  if (tenantHost) notFound();
  if (!locationId || !access) return null;
  const [first, keys, availability] = await Promise.all([listVoices(locationId), getVoiceKeySummary(locationId), getVoiceAvailability(locationId)]);
  const canManage = keys?.canManage === true;
  // The on-device speakers need no key: list them the first time an admin opens the page.
  const voices = canManage && !first.some(v => v.provider === "local") ? await ensureLocalVoices(locationId).then(() => listVoices(locationId)).catch(() => first) : first;
  const connected = (["fish", "elevenlabs"] as const).filter(p => keys?.keys[p]);
  return <SettingsPage title="Voice library" lead="The voices your videos can use. Set a default once. You can still pick another voice for each video."
    actions={<FormButtonLink href="/settings/connections#api-keys" variant="secondary">Connections</FormButtonLink>}>
    <VoiceLibrary locationId={locationId} voices={voices} availability={availability} canManage={canManage} connected={[...connected]} />
    {canManage ? <CreateVoice locationId={locationId} providers={[...connected]} local={availability.local} /> : null}
    <p className="fm-meta">Hosted voices are billed to your own provider account. Choose where to generate audio in <Link className="fm-link" href="/settings/ai/voice">AI → Voice generation</Link>. Your photos for storyboards are under <Link className="fm-link" href="/settings/ai/character">AI → Character</Link>. The on-device model is in <Link className="fm-link" href={DEVICE_ROUTES.computer}>Computer settings</Link>.</p>
  </SettingsPage>;
}
