import { studioRouteParams } from "@/lib/studio/route-context";
import { notFound } from "next/navigation";
import { getStudioYoutubeSettings } from "@/lib/studio/youtube";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { FormPage } from "@/components/form/content";
import { YoutubeDiscovery } from "./discovery";
export const dynamic = "force-dynamic";
export default async function YoutubeDiscoveryPage({ params }: { params: Promise<{  }> }) {
  const { locationId } = await studioRouteParams(params);
  const result = await getStudioYoutubeSettings(locationId).catch(() => null); if (!result) notFound();
  return <FormPage width="form">
    <StudioPageHeader items={[{ label: "YouTube discovery" }]}>
      <h1 className="fm-title fm-title--compact">YouTube discovery</h1>
      <p className="fm-lead">Find public videos to research through search, approved channels, a saved link, or channels you subscribe to. This is not a personalised home feed.</p>
    </StudioPageHeader>
    <details className="fm-panel fm-details">
      <summary>What saving does</summary>
      <p className="fm-meta">Saving shares your chosen link, research title and discovery source with this workspace. Studio then asks your paired Mac to transcribe the video on the device (audio, with captions as a fallback, plus slides and text in images). If the Mac is offline, the job waits for it. No paid service is used. Approved channels may be transcribed automatically after a relevance check; other sources are only suggestions. Saving does not give you the right to reuse the video. Notes you already saved are kept when you save a video again.</p>
    </details>
    <YoutubeDiscovery locationId={result.access.locationId} channels={result.channels} canManage={result.canManage} connected={result.connected} timeZone={result.access.timeZone} />
  </FormPage>;
}
