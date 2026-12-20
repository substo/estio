import { StudioBreadcrumb } from "@/app/(main)/studio/_components/studio-page-header";
import { describeRecordChatRoute } from "@/lib/studio/knowledge-analysis-route";
import { KnowledgeChatPanel } from "../../../_components/knowledge-chat-panel";
import { listSourceAssistRuns } from "@/lib/studio/source-assist";
import { auth } from "@clerk/nextjs/server";
import { AgentDraftProvider, DraftPanel } from "../../../_components/agent-workspace";
import { agentSessionKey } from "@/lib/studio/agent-policy";
import { agentRouteScope, getAgentConversation, getAgentSourceCitation, latestSourceDraft } from "@/lib/studio/agent";
import { getSavedTranscriptCitation } from "@/lib/studio/saved-transcript-citation";
import { SavedTranscriptProof } from "../../../_components/saved-transcript-proof";
import { getLibraryKnowledgeCitation } from "@/lib/studio/citation-source";
import { proposalFocusQuery, readProposalFocus, transcriptPassage } from "@/lib/studio/citation-navigation";
import { scriptEditorHref, sourceScriptRoute } from "@/lib/studio/script-navigation";
import { StudioCommandError } from "@/lib/studio/command-error";
import { recordLinkId } from "@/lib/studio/record-link-policy";
import { getCreationPage } from "@/lib/studio/creation";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { libraryPresentation, platformLabels } from "@/lib/studio/library-presentation";
import { validatedYoutubeCreator } from "@/lib/studio/library-import-metadata";
import { studioRouteParams } from "@/lib/studio/route-context";
import { listPendingStudioUploads } from "@/lib/studio/uploads";
import { countKnowledgeCitations } from "@/lib/studio/knowledge-subject-sources";
import { listSubjects } from "@/lib/studio/knowledge-base";
import { presentKnowledgeStatement } from "@/lib/studio/knowledge-screens-presenter";
import { getStudioLibraryRecord } from "@/lib/studio/library";
import { readVideoNotQueuedReason } from "@/lib/studio/video-state-text";
import { getVideoStatus } from "@/lib/studio/video-transcription";
import { canonicalYoutubeVideo } from "@/lib/studio/video-transcription-policy";
import { LibrarySourceAction } from "../../../_components/library-source-action";
import { StudioAttachments } from "../../../_components/studio-attachments";
import { StudioUploadForm } from "../../../_components/studio-upload-form";
import { StudioUploads } from "../../../_components/studio-uploads";
import { TranscriptLines } from "../../../_components/transcript-lines";
import { LibraryItemActions } from "../../../_components/library-item-menu";
import { SourceSearchTarget } from "../../../_components/source-search-target";
import { VideoSlidesSection, VideoTranscriptionPanel } from "../../../_components/video-transcription-panel";
import { LibraryRecordForm } from "../../../_components/library-record-form";
import { RelatedYoutubeVideos } from "../../../_components/related-youtube-videos";
import { LibraryPlatformIcon } from "../../../_components/library-cards";
import { SourcePlayer } from "../../../_components/source-player";
import { SourceDetailsPanel } from "../../../_components/source-details-panel";
import { readSourceDetails } from "@/lib/studio/source-details";
import { HighlightsProvider, HighlightsSection, JumpBar, Section, SummarySection } from "../../../_components/source-sections";
import { getSourceHighlights, getSummaryFailure } from "@/lib/studio/source-page";
import { summaryView } from "@/lib/studio/source-highlights";
import { SourceTabs, type SourceTab } from "../../../_components/source-tabs";
import { SourceDraftRefresh, SourceScripts, SourceWorkArea, SourceWorkspaceProvider } from "../../../_components/source-workspace";
import { NotesPanel } from "../../../_components/notes-panel";
import { IdeaPanel } from "../../../_components/idea-panel";
import { SourceTemplatePanel } from "../../../_components/source-template-panel";
import { InfoTip } from "../../../_components/info-tip";
import { importKnowledgeActive } from "@/lib/studio/import-knowledge-policy";
import { AddVideoToKnowledge, VideoDestinationLinks } from "../../../_components/source-video-destinations";
import { isLibraryVideo } from "@/lib/studio/video-destination-policy";
import { listVideoDestinations } from "@/lib/studio/video-destinations";
import { getKnowledgeExtractionInputs, getLatestKnowledgeOutline, getKnowledgeOutline } from "@/lib/studio/knowledge-extraction";
import { SourceKnowledgeActions } from "../../../_components/source-knowledge-actions";
import { videoReuseScope, videoSynthesisReady, videoTakeawaysView } from "../../../_components/video-takeaways-view";
import { SourceSubjectIntake } from "../../../_components/source-subject-intake";
import { AutoRefresh } from "../../../_components/auto-refresh";
import { ImportKnowledgeLine, ImportResultLine } from "../../../_components/import-knowledge-line";
import { listLibraryImportResults } from "@/lib/studio/import-results";
import { getImportKnowledge } from "@/lib/studio/import-knowledge";
import { SourceAssistant } from "../../../_components/source-assistant";

export const dynamic = "force-dynamic";
const card = "scroll-mt-16 space-y-3 rounded-form-block bg-form-soft p-4 md:p-5";

export default async function StudioLibraryRecordPage({ params, searchParams }: { params: Promise<{ recordId: string }>; searchParams: Promise<{ draft?: string; returnDraft?: string; mode?: string; stage?: string; new?: string;
  citationTurn?: string; citationProposal?: string; citationItem?: string; citationEvidence?: string; citationStatement?: string; citationRevision?: string;
  proposalTurn?: string; proposalIndex?: string; transcriptionSetup?: string; knowledgeSetup?: string; chat?: string; t?: string; slide?: string }> }) {
  const { locationId, recordId } = await studioRouteParams(params);
  const query = await searchParams;
  const savedCitationIdentity = typeof query.citationStatement === "string" && typeof query.citationEvidence === "string"
    && typeof query.citationRevision === "string" && /^[1-9][0-9]{0,15}$/.test(query.citationRevision)
    ? { statementId: query.citationStatement, revision: Number(query.citationRevision), evidenceId: query.citationEvidence }
    : null;
  const result = await getStudioLibraryRecord(locationId, recordId, query.draft ?? query.returnDraft);
  if (!result) {
    const saved = savedCitationIdentity && await getSavedTranscriptCitation(locationId, recordId, null, savedCitationIdentity);
    if (!saved) notFound();
    return <SavedTranscriptProof citation={saved} />;
  }
  const { access, record, links, files, uploads, correction, findings, hasMoreFindings } = result;
  const citedInKnowledge = await countKnowledgeCitations(locationId, recordId);
  const view = libraryPresentation(record);
  const creator = validatedYoutubeCreator(record.payload.channelUrl);
  const value = (key: string) => typeof record.payload[key] === 'string' ? record.payload[key] as string : '';
  const youtube = canonicalYoutubeVideo(view.url);
  const video = isLibraryVideo(view.url, record.payload);
  const isSource = record.kind === "reference";
  const active = isSource && !record.archived;
  const citedProposal = readProposalFocus(query.citationTurn, query.citationProposal);
  const citationRequested = isSource && (query.citationTurn !== undefined || query.citationEvidence !== undefined);
  const savedCitationRequested = isSource && query.citationStatement !== undefined;
  const savedCitation = isSource && savedCitationIdentity
    ? getSavedTranscriptCitation(locationId, recordId, active ? record.version : null, savedCitationIdentity) : null;
  const searchAt = /^\d{1,6}$/.test(query.t ?? "") ? Number(query.t) : null;
  const searchSlide = /^\d{1,3}$/.test(query.slide ?? "") ? Number(query.slide) : null;
  const citationItem = typeof query.citationItem === "string" && /^[a-zA-Z0-9:-]{1,80}$/.test(query.citationItem) ? query.citationItem : null;
  const agentCitation = isSource && citedProposal && citationItem
    ? getAgentSourceCitation(locationId, recordId, citedProposal, citationItem).catch(() => null) : null;
  const knowledgeCitation = isSource && !savedCitationRequested && typeof query.citationEvidence === "string" && recordLinkId(query.citationEvidence)
    ? getLibraryKnowledgeCitation(access, recordId, query.citationEvidence).catch(() => null) : null;
  const evidenceTarget = citationRequested || savedCitationRequested || searchAt !== null || searchSlide !== null;
  const route = sourceScriptRoute(query, links, evidenceTarget);
  if (route.editor) redirect(route.editor);
  const focusedProposal = route.focus;
  const creationData = async () => {
    if (!active || route.unavailable) return null;
    // An unavailable or unlinked draft must never turn into a fresh conversation.
    const data = await getCreationPage(locationId, route.draftId, record.id);
    if (!data) return null;
    const [conversation, resume, scope] = await Promise.all([
      data.record ? getAgentConversation(locationId, data.record.id, focusedProposal?.turnId) : { turns: [], plan: [], target: null },
      latestSourceDraft(locationId, record.id),
      agentRouteScope(locationId),
    ]);
    return { ...data, conversation, resume, scope };
  };
  const summary = summaryView(record.payload, Boolean(value('transcript').trim()), Boolean(value('description').trim()));
  const clerkSession = auth();
  const [pendingUploads, importKnowledge, videoStatus, creation, fromAgent, fromKnowledge, highlights, summaryFailure, sourceDetails, subjects, session, sourceRuns, savedTranscript, importResults, videoDestinations, extraction, outline] = await Promise.all([
    listPendingStudioUploads(locationId, recordId),
    isSource ? getImportKnowledge(locationId, recordId).catch(() => null) : null,
    isSource && youtube ? getVideoStatus(locationId, recordId).catch(() => null) : null,
    creationData().catch(error => {
      if (error instanceof StudioCommandError && error.status === 403) return null;
      throw error;
    }),
    agentCitation,
    knowledgeCitation,
    active ? getSourceHighlights(locationId, recordId).catch(() => []) : [],
    summary.state === "failed" ? getSummaryFailure(locationId, recordId).catch(() => null) : null,
    active && youtube && record.source_url ? readSourceDetails(access, recordId, record.source_url).catch(() => null) : null,
    active && !video ? listSubjects(locationId) : [],
    clerkSession,
    clerkSession.then(session => isSource && !session.actor ? listSourceAssistRuns(access, recordId) : []),
    savedCitation,
    active ? listLibraryImportResults(access, recordId) : [],
    active && video ? listVideoDestinations(access, recordId) : [],
    active && video ? getKnowledgeExtractionInputs(locationId, recordId).catch(() => null) : null,
    active && video ? getLatestKnowledgeOutline(locationId, recordId)
      .then(latest => latest ? getKnowledgeOutline(locationId, latest.id) : null).catch(() => "unavailable" as const) : null,
  ]);
  const sessionKey = agentSessionKey(creation?.record?.id, query.new);
  const hasTranscript = Boolean(value('transcript').trim());
  const contentLinks = links.filter(link => link.kind === "content");
  const otherLinks = links.filter(link => link.kind !== "content");
  const notes = value('notes');
  const summaryNote = value('summary') || record.summary || '';
  const watchedChannel = otherLinks.find(link => link.kind === "channel" && !link.archived);
  const creatorLine = view.creator ? (creator ? <a href={creator.channelUrl} target="_blank" rel="noopener noreferrer" className="font-medium hover:underline">{view.creator}</a> : <span className="font-medium">{view.creator}</span>) : null;

  const header = <header className="space-y-2">
    <div className="flex items-start justify-between gap-2"><h1 className="fm-title fm-title--compact text-balance">{record.title}</h1>
      <LibraryItemActions className="shrink-0" locationId={locationId} recordId={recordId} title={record.title} archived={record.archived} afterDelete="/studio/library" /></div>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
      <span className="fm-tag gap-1.5"><LibraryPlatformIcon platform={view.platform} />{platformLabels[view.platform]}</span>
      {creatorLine || (active && creator) ? <div className="flex min-w-0 items-center gap-0.5">
        {creatorLine}
        {isSource && creator && (active || watchedChannel) ? <LibrarySourceAction locationId={locationId}
          url={creator.channelUrl} sourceId={recordId} sourceVersion={record.version} savedChannelId={watchedChannel?.id} /> : null}
      </div> : null}
      {record.archived ? <span className="rounded-full bg-muted px-2.5 py-1 text-xs">Archived</span> : null}
      {view.url ? <a href={view.url} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex min-h-9 items-center gap-1.5 font-medium text-foreground hover:underline">Open original<ExternalLink aria-hidden="true" className="h-4 w-4" /><span className="sr-only">(new tab)</span></a> : null}
    </div>
  </header>;
  const breadcrumb = <StudioBreadcrumb items={[{ label: "Research library", href: "/studio/library" }, { label: isSource ? "Source" : "Channel" }]} />;
  const footer = <>
    {record.payload.discovery ? <details className={card}><summary className="cursor-pointer font-medium">Recorded discovery provenance</summary><p className="mt-2 text-sm text-muted-foreground">Historical source information, preserved for review.</p><pre className="mt-2 overflow-auto whitespace-pre-wrap rounded-form-field bg-form-soft p-4 text-xs">{JSON.stringify(record.payload.discovery, null, 2)}</pre></details> : null}
    {citedInKnowledge > 0 ? <p className="text-sm text-muted-foreground">Cited in Knowledge · {citedInKnowledge === 1 ? "1 takeaway" : `${citedInKnowledge} takeaways`}</p> : null}
    <section aria-label="Linked records and files" className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-medium">Linked records</h2><Link href={`/studio/records/${recordId}/links`} className="text-sm font-medium text-primary hover:underline">Manage linked records</Link></div>
      {otherLinks.length ? <ul className="space-y-1 text-sm">{otherLinks.map(linked => <li key={linked.id}><Link className="text-primary hover:underline" href={`/studio/library/${linked.id}`}>{linked.title}</Link></li>)}</ul> : <p className="text-sm text-muted-foreground">No other linked records.</p>}
    </section>
    <StudioAttachments locationId={locationId} files={files} />
    <StudioUploads locationId={locationId} uploads={uploads} />
    <StudioUploadForm key={recordId} locationId={locationId} recordId={recordId} pendingUploads={pendingUploads} />
  </>;

  if (!isSource) return <main className="mx-auto w-full min-w-0 max-w-4xl space-y-5 p-4 md:p-6">
    <div className="studio-page-head">{breadcrumb}{header}</div>
    <p className="text-sm text-muted-foreground">Saved videos linked to this channel appear below. Watching in Studio does not subscribe on YouTube or enable recurring discovery. Discovery approval remains manager controlled.</p>
    {footer}
  </main>;

  const panelHead = (title: string, status: React.ReactNode, tip?: React.ReactNode, action?: React.ReactNode) => <div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold">{title}</h2>{status}{tip}<div className="ml-auto flex items-center gap-2">{action}</div></div>;

  const quotation = fromAgent?.quote ?? fromKnowledge?.quote;
  const onScreen = fromAgent?.onScreen ?? fromKnowledge?.onScreen ?? false;
  const passage = quotation && !onScreen && !fromKnowledge?.versionedSpeech ? transcriptPassage(value("transcript"), quotation, fromAgent?.offset ?? null) : null;
  const returnToProposal = fromAgent ? `/studio/content/create?draft=${fromAgent.recordId}&${proposalFocusQuery(fromAgent.focus)}` : null;
  const citationPanel = savedCitationRequested ? <SavedTranscriptProof citation={savedTranscript} /> : citationRequested ? <section aria-label="Cited passage" className="space-y-2 rounded-form-block bg-form-soft p-4 text-sm">
    <h3 className="font-medium">Cited passage</h3>
    {passage ? <p className="whitespace-pre-wrap break-words leading-relaxed">{passage.before}<mark className="fm-mark">{passage.quote}</mark>{passage.after}</p>
      : quotation ? <>
        <blockquote className="whitespace-pre-wrap break-words border-l-2 pl-3">{quotation}</blockquote>
        <p className="text-muted-foreground">{onScreen ? "This quote was saved as on-screen text." : fromKnowledge?.versionedSpeech
          ? "Open the saved citation to see its verified transcript position." : "The saved quote doesn’t match a single passage in the current transcript."}</p>
      </> : <p className="text-muted-foreground">This citation is unavailable. You can still read the source below.</p>}
    {returnToProposal ? <Link href={returnToProposal} className="inline-flex min-h-10 items-center font-medium text-primary underline">Return to proposal</Link> : null}
  </section> : null;

  const transcriptionCard = videoStatus ? <VideoTranscriptionPanel key={recordId} locationId={locationId} recordId={recordId}
    status={videoStatus} hasTranscript={hasTranscript} initialIssue={readVideoNotQueuedReason(query.transcriptionSetup)} /> : null;
  const subjectOptions = (subjects ?? []).map(({ id, name }) => ({ id, name }));
  const hasEvidence = hasTranscript || Boolean(value("description").trim());
  const canAddVideoToKnowledge = active && video && !session.actor && !["private", "restricted"].includes(value("visibility"));
  const canAddToSubject = active && !video && !session.actor && hasEvidence;
  const visibleImportResults = importResults.filter(result => result.completed || result.active || result.failed);
  const watchImportResults = visibleImportResults.filter(result => result.bindingId && !result.destinationId);
  const sourceImportResults = video ? watchImportResults : visibleImportResults;
  const importSummary = <>
    <ImportKnowledgeLine knowledge={video ? null : importKnowledge} hasResult={visibleImportResults.some(result => !result.bindingId)}
      retry={canAddToSubject && importKnowledge ? <SourceSubjectIntake locationId={locationId} recordId={recordId}
        subjects={subjectOptions} retrySubjectId={importKnowledge.subjectId} /> : null} />
    {sourceImportResults.map(result => <ImportResultLine key={result.bindingId ?? result.subjectId} recordId={recordId} result={result} />)}
  </>;
  const sourcePanel = <div className="space-y-4">
    <JumpBar items={[{ id: "summary", label: "Summary" }, { id: "details", label: "Details" }, { id: "comments", label: "Comments" },
      { id: "transcript", label: "Transcript" }, { id: "slides", label: "Slides" }, ...(highlights.length ? [{ id: "highlights", label: "Highlights" }] : [])]} />
    <div className="grid gap-4 md:grid-cols-[minmax(0,320px)_minmax(0,1fr)] md:items-start">
      <SourcePlayer title={record.title} thumbnail={view.thumbnail} videoId={youtube?.videoId ?? null} url={view.url} portrait={view.portrait} />
      <div className="min-w-0">{header}</div>
    </div>
    <div id="import-status" className="scroll-mt-24 space-y-4 empty:hidden">
      {transcriptionCard}
      {((!video && importKnowledge) || sourceImportResults.length > 0) ? <div id="knowledge-import" className="scroll-mt-24 space-y-2 empty:hidden">{importSummary}</div> : null}
    </div>
    {query.knowledgeSetup === "no_subject" ? <p role="status" className="rounded-form-field bg-form-soft px-3 py-2 text-sm">Create a subject first, then use Add to subject.</p> : null}
    {query.knowledgeSetup === "unavailable" ? <p role="status" className="rounded-form-field bg-form-soft px-3 py-2 text-sm">Knowledge could not start for this import. Use Add to subject to try again.</p> : null}
    <SummarySection locationId={locationId} recordId={recordId} view={summary} failure={summaryFailure}
      evidence={`${hasTranscript ? "t" : ""}${value('description').trim() ? "d" : ""}`} deferWhenHidden={video} />
    <HighlightsSection />
    {citationPanel}
    <SourceDetailsPanel key={`${locationId}:${recordId}:${view.url}`} locationId={locationId} recordId={recordId} initial={sourceDetails}
      canFetch={active && Boolean(youtube) && access.role === "ADMIN" && !session.actor} youtube={Boolean(youtube)} legacy={videoStatus?.meta ?? null} description={value('description')}
      channelUrl={creator?.channelUrl ?? null} channel={view.creator ?? null} />
    <Section id="transcript" title={savedTranscript && savedTranscript.line === null ? "Current transcript" : "Transcript"} defaultOpen={hasTranscript || Boolean(videoStatus?.transcriptPreview) || citationRequested || searchAt !== null} count={hasTranscript ? "Saved" : undefined}>
      <p className="text-xs text-muted-foreground">A transcript is what the video actually says. Check it against the original before relying on its claims.</p>
      {hasTranscript ? <><TranscriptLines text={value('transcript')} videoId={youtube?.videoId ?? null} corrections={correction?.changes}
          scope={correction ? { locationId, recordId, revision: correction.id, canUndo: active } : undefined} />
          {value('previousTranscript').trim() ? <details className="rounded-form-block bg-form-soft p-3 text-sm"><summary className="cursor-pointer font-medium">Earlier saved transcript (replaced by the Mac transcript)</summary><p className="mt-2 whitespace-pre-wrap break-words text-muted-foreground">{value('previousTranscript')}</p></details> : null}</>
        : videoStatus?.transcriptPreview ? <div className="space-y-2">
          <p className="text-sm font-medium">Preview while your Mac transcribes</p>
          <p className="whitespace-pre-wrap break-words text-sm">{videoStatus.transcriptPreview}</p>
        </div> : <details id="paste-source-transcript" className="rounded-form-block bg-form-soft p-3 text-sm"><summary className="cursor-pointer font-medium">Paste a transcript instead</summary><div className="mt-3"><LibraryRecordForm locationId={locationId} recordId={recordId} version={record.version} kind={record.kind} title={record.title} payload={record.payload} transcriptOnly /></div></details>}
    </Section>
    {videoStatus?.frames.length && videoStatus.framesFrom ? <VideoSlidesSection status={videoStatus} transcript={correction?.transcript ?? value('transcript')} videoId={youtube?.videoId} focusFrame={searchSlide} /> : <Section id="slides" title="Slides" defaultOpen={false}><p className="text-sm text-muted-foreground">No slides saved.</p></Section>}
    {savedCitationRequested || searchAt !== null || searchSlide !== null ? <SourceSearchTarget at={searchAt} slide={searchSlide}
      citation={savedCitationRequested ? savedTranscript?.line != null ? `transcript-line-${savedTranscript.line}` : "saved-citation" : undefined} /> : null}
  </div>;
  const draftUnavailable = route.unavailable || Boolean(route.draftId && !creation?.record);
  const proposalUnavailable = focusedProposal && !creation?.conversation.turns.some(turn =>
    turn.id === focusedProposal.turnId && turn.result?.proposals[focusedProposal.index]);
  const openCreation = Boolean(creation && route.creating && !proposalUnavailable);
  const scriptPanel = <div className="space-y-4">
    {panelHead("Script", null, <InfoTip label="About scripts">Open a draft to edit its brief and script. To reuse an earlier answer, open Ask AI in the editor and select Use as brief.</InfoTip>)}
    <IdeaPanel locationId={locationId} sourceId={recordId} ideaId={randomUUID()} archived={record.archived} />
    <SourceScripts links={contentLinks} timeZone={access.timeZone} returning={route.returning} resumeId={creation?.resume?.id} />
    {youtube ? <SourceTemplatePanel locationId={locationId} sourceId={recordId} /> : null}
  </div>;
  const takeaways = outline && outline !== "unavailable" ? videoTakeawaysView(outline) : null;
  const organized = videoSynthesisReady(takeaways);
  const synthesisId = takeaways?.synthesis?.rememberReadId;
  const selection = organized && synthesisId && takeaways && extraction?.source.id === recordId
    ? { outlineId: takeaways.id, synthesisId, concepts: organized.concepts, citations: takeaways.citations }
    : undefined;
  const knowledgePending = (!video && importKnowledgeActive(importKnowledge))
    || watchImportResults.some(result => result.active)
    || videoDestinations.some(link => link.current && !link.allowance && ["queued", "running"].includes(link.status ?? ""));
  const knowledgeActions = canAddVideoToKnowledge
    ? <AddVideoToKnowledge key={selection?.synthesisId ?? recordId} locationId={locationId} recordId={recordId} selection={selection} />
    : canAddToSubject
      ? <SourceSubjectIntake locationId={locationId} recordId={recordId} subjects={subjectOptions} /> : null;
  const knowledgePanel = <div className="space-y-3">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-lg font-semibold">Knowledge</h2>
        {!video ? <p className="break-words text-sm text-muted-foreground">{record.title}{view.creator ? ` · ${view.creator}` : ""}</p> : null}
      </div>
      {creation?.resume && <Link className="fm-btn fm-btn--surface max-w-full" href={scriptEditorHref(creation.resume.id)}>
        Resume script<span className="max-w-52 truncate"> · {creation.resume.title}</span>
      </Link>}
      {knowledgeActions}
      {video && !canAddVideoToKnowledge && !session.actor && <p className="text-sm text-muted-foreground">Private and restricted videos stay in Library.</p>}
    </header>
    {video ? <>
      <SourceKnowledgeActions key={recordId} evidence={extraction} view={takeaways} readError={outline === "unavailable"}
        canStart={!session.actor} canShare={canAddVideoToKnowledge} canCreate={Boolean(creation) && !session.actor}
        brandScope={JSON.stringify([access.app, locationId, access.userId])} brandName={access.locationName}
        personalScope={`${access.app}:${locationId}:${access.userId}:${recordId}`} videoId={youtube?.videoId} summary={summary} />
      <VideoDestinationLinks locationId={locationId} recordId={recordId} links={videoDestinations}
        results={importResults.filter(result => result.destinationId || !result.bindingId)} canMutate={!session.actor} />
    </> : null}
    {video ? watchImportResults.map(result => <ImportResultLine key={result.bindingId} recordId={recordId} result={result} />) : importSummary}
    {findings.length ? <details open className="space-y-2"><summary className="cursor-pointer font-medium">Saved knowledge ({findings.length}{hasMoreFindings ? "+" : ""})</summary>
      <ul className="space-y-2 break-words text-sm">{findings.map(finding => <li key={finding.id}><Link href={`/studio/knowledge/${finding.id}`} className="text-primary hover:underline">{presentKnowledgeStatement(finding.statement)}</Link> <span className="text-muted-foreground">({finding.status})</span></li>)}</ul>
      {hasMoreFindings ? <Link href="/studio/knowledge?status=all" className="text-sm text-primary hover:underline">Browse more</Link> : null}
    </details> : null}
  </div>;
  const notesPanel = <NotesPanel locationId={locationId} sourceId={recordId} version={record.version} notes={notes} archived={record.archived} />;
  const moreLinks = <details className="rounded-form-block bg-form-soft p-3 text-sm"><summary className="cursor-pointer font-medium">Linked records and files</summary><div className="mt-3 space-y-5">{footer}</div></details>;
  const tabs: SourceTab[] = [
    { id: "transcript", label: "Source", panel: sourcePanel },
    ...(active ? [
      { id: "knowledge", label: "Knowledge", pending: knowledgePending || Boolean(takeaways?.reading || takeaways?.queued
        || takeaways?.synthesis?.status === "queued" || takeaways?.synthesis?.status === "running"),
        badge: takeaways?.pointCount ? String(takeaways.pointCount) : findings.length ? String(findings.length) : undefined,
        panel: knowledgePanel },
      { id: "script", label: "Script", badge: contentLinks.length ? String(contentLinks.length) : undefined, panel: scriptPanel },
      { id: "related", label: "Related videos", panel: <RelatedYoutubeVideos key={`${locationId}:${recordId}`} anchorId={recordId} autoStart={record.payload.linkOnly !== true} /> },
    ] : []),
    { id: "notes", label: "My notes", panel: notesPanel },
    { id: "more", label: "Files", panel: moreLinks },
  ];

  const chatRoute = await describeRecordChatRoute(locationId);
  return <SourceWorkspaceProvider key={`${access.app}:${locationId}:${access.userId}:${recordId}`}
    videoBriefScope={!session.actor ? videoReuseScope(takeaways) : null} startInCreation={openCreation} draftId={creation?.record?.id}><AgentDraftProvider sourceId={isSource ? recordId : null} recordId={creation?.record?.id ?? null} sessionKey={sessionKey} initialRecord={creation?.record ?? null} initialPlan={creation?.conversation.plan ?? []} initialTarget={creation?.conversation.target ?? null}><main className="fm-frame mx-auto w-full min-w-0 max-w-7xl space-y-3 p-4 pb-24 md:p-6 md:pb-24 lg:pb-6">
    {active && <SourceDraftRefresh sourceId={record.id} />}
    {draftUnavailable || proposalUnavailable ? <p role="status" className="text-sm">
      {draftUnavailable ? "This draft is unavailable from this source." : "This proposal is unavailable."}{" "}
      {route.draftId ? <Link className="fm-link" href={scriptEditorHref(route.draftId)}>Open brief and script</Link>
        : <Link className="fm-link" href="/studio/content">Browse Content</Link>}{" "}
      {draftUnavailable && <Link className="fm-link" href={`/studio/library/${record.id}`}>Reopen source</Link>}
    </p> : null}
    <KnowledgeChatPanel key={`${access.app}:${locationId}:${access.userId}:${recordId}`}
      contextKey={`${access.app}:${locationId}:${access.userId}:record:${recordId}`}
      description={record.title} initiallyOpen={openCreation || (!evidenceTarget && query.chat === "knowledge")}
      openOnDesktop toolbar={breadcrumb}
      chat={<SourceAssistant route={chatRoute} canCreate={Boolean(creation)} locationId={locationId} sourceId={recordId} sourceTitle={record.title}
        version={record.version} hasEvidence={hasEvidence} canRelated={active} archived={record.archived} canTemplate={Boolean(youtube) && hasTranscript}
        initialRuns={sourceRuns}
        knowledgeActions={knowledgeActions}
        agent={creation ? {
          source: { id: recordId, version: record.version, title: record.title, hasText: hasEvidence },
          turns: creation.conversation.turns, focusProposal: focusedProposal,
          newDraftHref: `/studio/library/${recordId}?mode=create&new=${randomUUID().slice(0, 8)}`,
          sessionKey, scope: creation.scope, resume: creation.resume && !query.new && !creation.record ? {
            id: creation.resume.id, title: creation.resume.title, turns: creation.resume.turns, updatedAt: creation.resume.updatedAt,
            href: scriptEditorHref(creation.resume.id),
          } : null,
        } : undefined} />}>
      <SourceWorkArea creation={creation && focusedProposal && <DraftPanel />}
        research={<HighlightsProvider locationId={locationId} recordId={recordId} initial={highlights}>
          <AutoRefresh active={knowledgePending} />
          <SourceTabs tabs={tabs} initial={route.returning || draftUnavailable ? "script" : !evidenceTarget && query.chat === "knowledge" ? "knowledge" : undefined} />
        </HighlightsProvider>} />
    </KnowledgeChatPanel>
  </main></AgentDraftProvider></SourceWorkspaceProvider>;
}
