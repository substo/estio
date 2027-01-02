import Link from "next/link";
import { requireSettingsContext } from "../../_components/context";
import { AiTypeNav } from "../_components/ai-type-nav";
import { SettingsPage } from "../../_components/settings-ui";
import { recordingSetup } from "@/lib/studio/voices/takes-store";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { DEVICE_ROUTES } from "@/lib/settings/device-routes";
import { VoiceDefaults } from "./voice-defaults";

export const dynamic = "force-dynamic";
export const metadata = { title: "AI settings · Voice enhancement" };

export default async function VoiceEnhancementPage() {
  const { locationId, access, tenantHost } = await requireSettingsContext();
  if (!locationId || !access || tenantHost) return <SettingsPage title="Voice enhancement" lead="Open Studio to set up recorded narration."><Link className="fm-link" href="/studio">Studio</Link></SettingsPage>;
  const setup = await recordingSetup(locationId);
  return <SettingsPage title="Voice enhancement" lead="Clean up your own recordings for video. Each take keeps your voice and timing.">
    <AiTypeNav />
    <section className="space-y-4 rounded-xl border bg-background p-4">
      <h2 className="fm-h3">Paired Mac</h2>
      <p className="text-sm">{setup.message ? <>{setup.installed && "NVIDIA RE-USE is installed. "}{setup.message}</> :
        setup.canRestore ? "Your paired Mac is ready for NVIDIA RE-USE." :
        "Your Mac can level recordings. Install RE-USE for speech restoration."}{" "}
        <Link className="fm-link" href={DEVICE_ROUTES.computer}>Computer settings</Link></p>
      {!setup.installed && <details><summary className="cursor-pointer text-sm">Set up an Apple Silicon Mac</summary>
        <p className="fm-meta">Update Studio Companion. Run <code className="break-all">bash scripts/studio-voice-setup.sh</code> from its checkout. Restart Companion after the Metal check passes.</p></details>}
      <VoiceDefaults key={locationId} locationId={locationId} initial={setup.finish} canManage={canManageStudioAi(access)} />
      <p className="fm-meta">Use RE-USE for one speaker with room noise or echo. It can remove other voices or laughter. Restoration can take several minutes per line. Choose Level only for clean speech. Leveling targets −16 LUFS with peak protection.</p>
    </section>
    <section className="space-y-2 rounded-xl border bg-background p-4">
      <h2 className="fm-h4">ElevenLabs Voice Isolator</h2>
      <p className="text-sm">{setup.hosted ? "ElevenLabs key connected. Access depends on your plan." : "An admin can connect an ElevenLabs API key under Connections."} Only an admin can send a take to Voice Isolator. Select ElevenLabs in Shoot and click Enhance for each paid request. ChatGPT and Claude text subscriptions cannot isolate audio.</p>
      <Link href="/settings/connections" className="fm-link">Connections</Link>
    </section>
    <p className="fm-meta">Open a script in <Link className="fm-link" href="/studio/content">Studio Content</Link>. Select Shoot, then Record voice for each spoken line. Use Make video to choose your recordings.</p>
  </SettingsPage>;
}
