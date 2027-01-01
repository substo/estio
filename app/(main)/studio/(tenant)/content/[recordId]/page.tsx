import { ScriptNavigation } from "../../../_components/script-navigation";
import { parseA2ui } from "@/lib/studio/a2ui";
import { scriptSourceLinks } from "@/lib/studio/script-navigation";
import { auth } from "@clerk/nextjs/server";
import { agentRouteScope, getAgentConversation, getAgentSourceClipReference } from "@/lib/studio/agent";
import { StudioCommandError } from "@/lib/studio/command-error";
import { expose } from "@/lib/studio/creation";
import { scriptNextAction } from "@/lib/studio/reference-workflow";
import { studioRouteParams } from "@/lib/studio/route-context";
import Link from "next/link";
import { formButtonClass } from "@/components/form/button";
import { ListRow } from "@/components/form/content";
import { listPendingStudioUploads, listStudioRecordUploads } from "@/lib/studio/uploads";
import { trendsProcessingLocations } from "@/lib/studio/trends/processing-policy";
import { notFound } from "next/navigation";
import { StudioAttachments } from "../../../_components/studio-attachments";
import { StudioUploadForm } from "../../../_components/studio-upload-form";
import { StudioUploadTranscripts } from "../../../_components/studio-uploads";
import { readProposalFocus } from "@/lib/studio/citation-navigation";
import { recordLinkId } from "@/lib/studio/record-link-policy";
import { getStudioContentRecord } from "@/lib/studio/content";
import { getStudioScriptTemplateChoices } from "@/lib/studio/script-templates";
import { ContentWorkspace } from "../../../_components/workspace/content-workspace";
import { getVideoLoopState } from "@/lib/studio/video-loop";
import { getVideoAssemblyStatus } from "@/lib/studio/video-assembly";
import { getSoundModelState, getVoiceAvailability, listVoices } from "@/lib/studio/voices/service";
import { getGenerationSources, getModelPrefs, getMotionChoice, getSoundProviderChoices } from "@/lib/studio/voices/sources-store";
import { getStoryboard } from "@/lib/studio/storyboard";
import { getClipSuggestions } from "@/lib/studio/clip-suggestions-server";
import { classifyUpload } from "@/lib/studio/workspace/assets";
import { parseScript } from "@/lib/studio/video-assembly/script";
import { soundKeyAvailability } from "@/lib/studio/voices/sound-keys";
import { pickHostedSound, soundSourceLabel } from "@/lib/studio/voices/sound-providers";
import { resolveSource, type GenerationSources } from "@/lib/studio/voices/sources";
import { RelatedYoutubeVideos } from "../../../_components/related-youtube-videos";

export const dynamic = "force-dynamic";

export default async function StudioContentRecordPage({ params, searchParams }: { params: Promise<{ recordId: string }>; searchParams: Promise<{ mode?: string; brief?: string; clipTurn?: string; clipProposal?: string; clipSource?: string; clipItem?: string }> }) {
  const { locationId, recordId } = await studioRouteParams(params);
  const { mode, brief, clipTurn, clipProposal, clipSource, clipItem } = await searchParams;
  const result = await getStudioContentRecord(locationId, recordId);
  if (!result) notFound();
  const { access, record, links, files, uploads } = result;
  const session = await auth();
  const clipFocus = readProposalFocus(clipTurn, clipProposal);
  const clipReference = !record.archived && !session.actor && session.userId === access.userId && mode === "script" && clipFocus &&
    typeof clipSource === "string" && recordLinkId(clipSource) && typeof clipItem === "string" && /^[a-zA-Z0-9:-]{1,80}$/.test(clipItem)
    ? await getAgentSourceClipReference(locationId, recordId, clipSource, clipFocus, clipItem, typeof record.payload.script === "string" ? record.payload.script : "").catch(error => {
      if (error instanceof StudioCommandError && error.status === 403) return null;
      throw error;
    })
    : null;
  const writingAgent = !record.archived && !session.actor && session.userId === access.userId
    ? Promise.all([getAgentConversation(locationId, recordId), agentRouteScope(locationId)])
      .then(([conversation, scope]) => ({ ...conversation, scope, record: expose(record) }))
      .catch(error => {
        if (!(error instanceof StudioCommandError && error.status === 403)) {
          console.error("[studio-content] Could not load the writing conversation");
        }
        return null;
      })
    : null;
  const next = scriptNextAction(record, links);
  const inspiration = record.payload.knowledgeInspiration as { outlineId?: unknown; sourceId?: unknown } | undefined;
  const inspirationId = typeof inspiration?.outlineId === "string"
    && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(inspiration.outlineId)
    && links.some(link => link.id === inspiration.sourceId) ? inspiration.outlineId : null;
  const [assembly, allVoices, availability, loop, sources] = await Promise.all([getVideoAssemblyStatus(locationId, recordId), listVoices(locationId).catch(() => []), getVoiceAvailability(locationId), getVideoLoopState(locationId, recordId), getGenerationSources(locationId).catch((): GenerationSources => ({}))]);
  const [soundChoices, soundKeys, soundModels, motion, modelPrefs] = await Promise.all([getSoundProviderChoices(locationId), soundKeyAvailability(locationId), getSoundModelState(locationId), getMotionChoice(locationId), getModelPrefs(locationId)]);
  const anyHostedSound = soundKeys.fal || soundKeys.elevenlabs;
  const soundLine = (kind: "music" | "effects") => { const r = resolveSource(kind, sources[kind], { localReady: true, hostedKey: anyHostedSound }); return soundSourceLabel(kind, r.source, pickHostedSound(soundChoices[kind], soundKeys), soundModels[kind]); };
  const soundSources = { music: soundLine("music"), effects: soundLine("effects") };
  const [pendingUploads, templates] = await Promise.all([
    listPendingStudioUploads(locationId, recordId),
    getStudioScriptTemplateChoices(locationId, record.script_template_version_id),
  ]);
  const script = typeof record.payload.script === "string" ? record.payload.script : "";
  const storyboard = script.trim() ? await getStoryboard(locationId, recordId, script).catch(() => null) : null;
  const clips = script.trim() ? await getClipSuggestions(locationId, recordId).catch(() => ({ suggestions: [], videos: [] })) : { suggestions: [], videos: [] };
  const showTrendsTranscripts = !session.actor && trendsProcessingLocations().has(locationId);
  // The storyboard read can finish saving a Mac transcript after the initial record read.
  const transcriptUploads = showTrendsTranscripts && uploads.some(upload =>
    !upload.transcript && clips.videos.some(video => video.uploadId === upload.id && video.transcribed))
    ? await listStudioRecordUploads(locationId, recordId) : uploads;
  const assets = uploads.map(u => ({ id: u.id, name: u.original_filename, contentType: u.content_type, byteSize: Number(u.byte_size), createdAt: new Date(u.created_at).toISOString(), status: u.status,
    note: u.transcript ? `Transcribed · ${Math.round(u.transcript.duration_seconds / 60)} min` : null }));
  const pending = pendingUploads.map(u => ({ id: u.id, name: u.original_filename, byteSize: Number(u.byte_size) }));
  const agent = await writingAgent;
  const sourcesForScript = scriptSourceLinks(links, agent?.record.state.source?.id, record.id);
  const canReuseAnswer = Boolean(agent && !agent.record.state.brief?.trim()
    && agent.turns.some(turn => turn.status === "done" && turn.result && parseA2ui(turn.result.reply).text.trim()));
  const nextSteps = (
    <details className="space-y-3 text-sm">
      <summary className="cursor-pointer font-medium">Research and source links</summary>
      <p className="fm-body">{next.message}</p>
      {inspirationId ? <p className="fm-body"><Link href={`/studio/knowledge/extractions/${inspirationId}`} className="fm-link">Open cited inspiration</Link></p> : null}
      <p className="fm-meta">{links.length} linked {links.length === 1 ? "record" : "records"} · {links.filter(link => link.hasScriptEvidence).length} with text the script service can use. Having text is not the same as verified or approved.</p>
      {!record.archived ? <div className="fm-decision">
        {next.kind === "generate" && !record.payload.creation ? <Link href={`/studio/content/${recordId}/script-briefs`} className={formButtonClass({ variant: "surface", size: "sm" })}>Generate a source-backed script brief</Link> : null}
        <Link href={`/studio/records/${recordId}/links?kind=reference`} className={formButtonClass({ variant: "surface", size: "sm" })}>Choose research or reference videos</Link>
        <Link href="/studio/library" className={formButtonClass({ variant: "surface", size: "sm" })}>Browse or save another source</Link>
      </div> : null}
    </details>
  );
  const detailsExtra = (
    <div className="space-y-6">
      {nextSteps}
      {!record.archived && record.payload.stage === "idea" ? <RelatedYoutubeVideos key={`${locationId}:${recordId}`} anchorId={recordId} autoStart={Boolean(record.payload.creation || links.length)} /> : null}
      <div className="fm-decision">
        {!record.archived ? <Link href={`/studio/records/${recordId}/extract`} className={formButtonClass({ variant: "ghost", size: "sm" })}>Extract knowledge from saved text</Link> : null}
        <Link href={`/studio/records/${recordId}/links`} className={formButtonClass({ variant: "ghost", size: "sm" })}>Manage linked records</Link>
      </div>
      {links.length ? <section aria-labelledby="linked-records" style={{ display: "grid", gap: "0.5rem" }}><h2 id="linked-records" className="fm-h3">Linked research and content</h2>
        <div className="fm-list">{links.map(linked => <ListRow key={linked.id} href={`/studio/${linked.kind === "content" ? "content" : "library"}/${linked.id}`} title={linked.title} sub={linked.kind === "content" ? "Content piece" : "Research source"} />)}</div></section> : null}
      <StudioAttachments locationId={locationId} files={files} />
      {showTrendsTranscripts ? <StudioUploadTranscripts uploads={transcriptUploads} /> : null}
    </div>
  );
  return (
    <ContentWorkspace locationId={locationId} recordId={recordId} title={record.title} archived={record.archived} hasScript={Boolean(script.trim())} initialMode={mode ?? null}
      form={{ locationId, recordId, briefOpen: brief === "open", version: record.version, title: record.title, payload: record.payload, templateOptions: templates.options, pinnedTemplateId: record.script_template_version_id,
        templateSelectionSaved: record.script_template_selected, canSelectTemplate: templates.canSelect && !record.archived, voices: allVoices, locked: record.archived, clipReference,
        quoteMedia: assets.filter(file => file.status === "uploaded" && file.contentType.startsWith("video/") && classifyUpload(file.name) === "footage").map(({ id, name }) => ({ id, name })) }}
      uploads={assets} pending={pending} loop={loop} assembly={assembly.view} narration={assembly.narration} voices={allVoices} availability={availability} soundSources={soundSources} motion={motion} modelPrefs={modelPrefs} beats={parseScript(script).map(b => b.narration)}
      uploadSlot={<StudioUploadForm key={recordId} compact locationId={locationId} recordId={recordId} pendingUploads={pendingUploads}
        attention={assets.filter(a => a.status !== "uploaded").map(a => ({ id: a.id, name: a.name, why: "Upload did not finish" }))} />}
      scriptNavigation={<>
        {record.payload.stage === "idea" && !record.payload.creation && !script.trim() && typeof record.payload.summary === "string" && record.payload.summary.trim() &&
          <section aria-label="Saved idea" className="fm-panel">
            <h2 className="fm-h4">Saved idea</h2>
            <p className="fm-body max-h-48 overflow-auto whitespace-pre-wrap break-words">{record.payload.summary}</p>
            {!record.archived && <Link href={`/studio/content/${recordId}?mode=details`} className="fm-link">Edit idea details</Link>}
          </section>}
        <ScriptNavigation sources={sourcesForScript} canReuseAnswer={canReuseAnswer} />
      </>}
      nextSteps={mode === "script" && clipTurn && !clipReference ? <><p role="status" className="fm-meta">This clip reference is unavailable. You can still add an uploaded excerpt in Script.</p>{nextSteps}</> : nextSteps} detailsExtra={detailsExtra} writingAgent={agent} storyboard={storyboard} clips={clips} />
  );
}
