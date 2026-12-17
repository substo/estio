import { WEB_RESEARCH_UNAVAILABLE, type ResearchScope, type WebResearchSource } from "./knowledge-consumer-policy";
import "server-only";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { StudioAccess } from "./access";
import { StudioCommandError } from "./command-error";
import { StudioDbError } from "./db";
import { resolveStudioTextCommand } from "./text-route";
import { studioDb } from "./studio-db";
import { applyStagePatch, expose, hasCreationState, loadRecord, loadSource, requireCreationWriter, save, saveInitialCreationState, type StoredRecord } from "./creation";
import { stageDraft, stageTextLimit, type CreationStage, type CreationState } from "./creation-policy";
import { AGENT_MAX_ROUNDS, AGENT_MESSAGE_LIMIT, isLayeredAgent, isAgentSnapshot, readAgentResult, type AgentApplyCommand, type AgentFinal, type AgentSelection, type AgentResearch, type AgentItem, type AgentObservation, type AgentProposal, type AgentSnapshot, type AgentToolCall, type readAgentSendCommand } from "./agent-policy";
import { runAgentTool } from "./agent-tools";
import { SPEAKING_WPM, formatClock, lengthFit, parseDurationRequest, scriptStats, aimWords, type LengthFit } from "./script-length";
import { agentRoundRequestId } from "./agent-request";
import { isShotDirectionSpan, isShotDirectionText } from "./storyboard-edit";
import { sameScriptNarration } from "./video-assembly/script";
import { safeStudioSourceUrl } from "./library-policy";
import { citationClipRange, type SourceClipReference } from "./script-source-quotes";
import { getKnowledgeSourceCitation, getSourceClipMetadata, getVerifiedQuoteTiming } from "./citation-source";
import { highlightsForAgent } from "./source-page";
import { KNOWLEDGE_FOCUS_MARK, stripHighlights, withHighlights } from "./source-highlights";
import { getCitationTranscription } from "./video-transcription";
import { canonicalYoutubeVideo } from "./video-transcription-policy";
import { resolveVideoCreationSource, VIDEO_BRIEF_CHANGED } from "./video-creation-source";
import { VIDEO_BRIEF_TOO_LARGE, type PinnedVideoBrief, type VideoBriefEvidenceItem, type VideoBriefFields } from "./video-creation-context";
import { recordLinkId } from "./record-link-policy";
import { agentCitationHref, citedQuote, recordedTranscriptOffset, type ProposalFocus } from "./citation-navigation";

type TurnRow = { id: string; location_id: string; record_id: string; seq: number; message: string; provider: string; status: "running" | "done" | "failed";
  rounds: Array<{ round: number; reviewId: string; tool: AgentToolCall | null; observation: AgentObservation | null }>; result: AgentFinal | null; error: string | null; created_by_clerk_user_id: string; created_at: string; target_seconds: number | null; selection: AgentSelection | null; evidence_choice: AgentItem[] | null; research_scope: ResearchScope; video_brief: PinnedVideoBrief | null };
export type AgentTurnView = {
  videoScope?: Omit<PinnedVideoBrief["command"], "creative"> & { recordId: string; sourceId: string };
  memoryLocation?: string;
  id: string; seq: number; message: string; provider: "location_order" | "subscription" | "openai"; status: "running" | "done" | "failed"; error: string | null;
  /** Real activity only: what the assistant actually read, in order. */
  activity: string[]; waiting: "queued" | "running" | null; route: string | null;
  /** Approximate runtime the owner asked for as of this message, in seconds. */
  target: number | null;
  /** The saved text span this message was about (Expand / Tighten / Rewrite). */
  selection: AgentSelection | null;
  result: (Omit<AgentFinal, "proposals"> & { proposals: Array<AgentProposal & { length?: { spokenWords: number; cueWords: number; estimatedSeconds: number; targetSeconds: number | null; fit: LengthFit | null }; evidence: Array<{ id: string; label: string; quote: string; sourceId: string | null; at: number | null }> }> }) | null;
  webSources?: WebResearchSource[];
  inputs: { reads: Array<{ tool: string; items: string[] }>; checks: string[]; context: string[]; videoBrief?: VideoBriefFields };
};

const q = (value: string) => `“${value.length > 60 ? value.slice(0, 57) + "…" : value}”`;
export function describeAgentStep(tool: AgentToolCall, observation: AgentObservation | null) {
  const n = observation?.items.filter(item => item.cite).length ?? 0;
  if (observation?.error) return `Could not ${tool.name.replace("_", " ")}: ${observation.error}`;
  switch (tool.name) {
    case "search_source": return `Searched the saved source${tool.query ? ` for ${q(tool.query)}` : ""} · ${n} passage${n === 1 ? "" : "s"}`;
    case "read_source": return `Read a saved passage${tool.offset ? ` at character ${tool.offset}` : ""}`;
    case "list_findings": return `Checked approved findings${tool.query ? ` for ${q(tool.query)}` : ""} · ${n} found`;
    case "read_stage": return `Read the current ${tool.stage ?? "stage"}`;
    case "search_library": return `Searched saved sources by title${tool.query ? ` for ${q(tool.query)}` : ""}`;
    case "load_skill": return `Loaded the ${(tool.skill ?? "").replaceAll("_", " ")} procedure`;
    case "read_topic_brief": return "Read a saved Knowledge brief";
    case "search_knowledge": return `Searched approved Knowledge across the Library${tool.query ? ` for ${q(tool.query)}` : ""} · ${n} finding${n === 1 ? "" : "s"}`;
  }
}

async function loadTurn(access: StudioAccess, id: string) {
  return studioDb.one<TurnRow>(Prisma.sql`
    SELECT id,location_id,record_id,seq,message,provider,status,rounds,result,error,created_by_clerk_user_id,created_at,target_seconds,selection,evidence_choice,research_scope,video_brief
    FROM studio.studio_agent_turns WHERE id=${id}::uuid AND location_id=${access.locationId} AND created_by_clerk_user_id=${access.userId} AND actor_app=${access.app}`);
}

function turnEvidence(turn: TurnRow) {
  const items = new Map<string, AgentItem>((turn.evidence_choice ?? []).map(item => [item.id, item]));
  for (const item of turn.video_brief?.observation.items ?? []) items.set(item.id, item);
  for (const round of turn.rounds) for (const item of round.observation?.items ?? []) items.set(item.id, item);
  return items;
}

/** Resolve a saved citation for the Account that ran this conversation, at its original proposal. */
export async function getAgentSourceCitation(locationId: string, sourceId: string, focus: ProposalFocus, itemId: string) {
  const access = await requireCreationWriter(locationId);
  const turn = await loadTurn(access, focus.turnId);
  if (!turn || turn.status !== "done" || !turn.result?.proposals[focus.index]?.evidenceIds.includes(itemId)) return null;
  const item = turnEvidence(turn).get(itemId);
  if (!item?.cite || item.sourceId !== sourceId) return null;
  const quote = citedQuote(item.id, item.text);
  if (!quote.trim()) return null;
  const evidenceId = item.id.startsWith("f:") ? item.id.slice(2) : null;
  const evidence = evidenceId && recordLinkId(evidenceId) ? await getKnowledgeSourceCitation(access, sourceId, evidenceId) : null;
  const video = (item as Partial<VideoBriefEvidenceItem>).video;
  return { quote, onScreen: video?.type === "ocr" || Boolean(evidence?.onScreen), offset: recordedTranscriptOffset(sourceId, item.id), recordId: turn.record_id, focus };
}

/** Plan an optional clip from evidence the agent actually cited in this draft's Script proposal. */
export async function getAgentSourceClipReference(locationId: string, recordId: string, sourceId: string, focus: ProposalFocus, itemId: string, savedScript: string): Promise<SourceClipReference | null> {
  const access = await requireCreationWriter(locationId);
  const turn = await loadTurn(access, focus.turnId);
  const proposal = turn?.result?.proposals[focus.index];
  if (!turn || turn.record_id !== recordId || turn.status !== "done" || proposal?.stage !== "Script" || proposal.replaces || !proposal.evidenceIds.includes(itemId) || !sameScriptNarration(proposal.text, savedScript)) return null;
  const item = turnEvidence(turn).get(itemId);
  if (!item?.cite || item.sourceId !== sourceId) return null;
  const evidenceId = itemId.startsWith("f:") && recordLinkId(itemId.slice(2)) ? itemId.slice(2) : null;
  const metadata = await getSourceClipMetadata(access, sourceId, evidenceId);
  if (!metadata) return null;
  const url = safeStudioSourceUrl(metadata.url);
  const quote = citedQuote(item.id, item.text);
  const selectedVideo = (item as Partial<VideoBriefEvidenceItem>).video;
  if (selectedVideo && (await loadSource(access, sourceId))?.version !== turn.video_brief?.command.sourceVersion) return null;
  const onScreen = selectedVideo ? selectedVideo.type === "ocr" : metadata.onScreen;
  const savedRange = selectedVideo ? citationClipRange(item.at, selectedVideo.until, onScreen) : citationClipRange(metadata.at, metadata.until, onScreen);
  let range = savedRange;
  let timing: SourceClipReference["timing"];
  const video = canonicalYoutubeVideo(url);
  if (range.end === null && !onScreen && video && video.videoId === canonicalYoutubeVideo(metadata.sourceUrl)?.videoId) {
    const transcript = await getCitationTranscription(access.locationId, sourceId, video.videoId);
    const status = transcript?.status;
    if (transcript && (status === "ready" || status === "partial")) {
      const match = await getVerifiedQuoteTiming(access, transcript.id, quote);
      if (match) range = match;
      else timing = { sourceId, status: "unmatched" };
    } else {
      timing = { sourceId, status: status === "queued" || status === "running" ? status : status ? "failed" : "needed" };
    }
  }
  return { key: `${turn.id}:${focus.index}:${itemId}`, title: metadata.title, quote,
    url: url?.startsWith("https://") && url.length <= 500 ? url : null, passageHref: agentCitationHref(sourceId, focus, itemId),
    ...range, timing, onScreen, frameHref: metadata.frame ? `/studio/knowledge-media/evidence/${evidenceId}` : null };
}

function measure(text: string, target: number | null) {
  const stats = scriptStats(text);
  return { spokenWords: stats.spokenWords, cueWords: stats.cueWords, estimatedSeconds: stats.seconds, targetSeconds: target, fit: target ? lengthFit(target, stats.seconds) : null };
}

async function views(access: StudioAccess, turns: TurnRow[], pending: Map<string, { waiting: "queued" | "running" | null }> = new Map()): Promise<AgentTurnView[]> {
  const reviewIds = turns.flatMap(t => t.rounds.map(r => r.reviewId));
  // A running turn has no recorded round yet; its queued round is found by the deterministic request id.
  const pendingIds = turns.filter(t => t.status === "running").map(t => agentRoundRequestId(t.id, t.rounds.length + 1));
  const models = reviewIds.length || pendingIds.length ? await studioDb.rows<{ id: string; request_id: string; execution_provider: string; model: string; memory_version: string | null; context_counts: number[] | null; why: string | null; web_sources: WebResearchSource[] | null }>(Prisma.sql`
    SELECT r.id::text,r.request_id::text,r.execution_provider,r.model,r.snapshot#>>'{profile,context,studioMemory,version}' AS memory_version,
      CASE WHEN r.snapshot ? 'creativeContext' THEN jsonb_build_array(
        jsonb_array_length(r.snapshot#>'{creativeContext,knowledge}'),
        jsonb_array_length(r.snapshot#>'{creativeContext,templates}'),
        jsonb_array_length(r.snapshot#>'{creativeContext,hooks}')) END AS context_counts,j.route->>'reason' AS why,j.result->'webSources' AS web_sources FROM studio.studio_idea_reviews r LEFT JOIN studio.studio_jobs j ON j.id=r.job_id
    WHERE r.location_id=${access.locationId} AND (r.id=ANY(${reviewIds}::uuid[]) OR r.request_id=ANY(${pendingIds}::uuid[]))`) : [];
  const model = new Map(models.flatMap(m => [[m.id, m], [m.request_id, m]] as const));
  return turns.map(turn => {
    const chosen = turn.evidence_choice ?? null;
    const videoBrief = turn.video_brief?.observation;
    const command = turn.video_brief?.command;
    const videoScope = command && turn.video_brief ? {
      recordId: turn.record_id, sourceId: turn.video_brief.sourceId, outlineId: command.outlineId,
      sourceVersion: command.sourceVersion, kind: command.kind, index: command.index, revision: command.revision,
      ...(command.conceptIndexes ? { conceptIndexes: command.conceptIndexes } : {}),
      ...(command.brainstormRound ? { brainstormRound: command.brainstormRound } : {}),
    } : undefined;
    const items = turnEvidence(turn);
    const last = turn.rounds.at(-1);
    const run = (turn.status === "running" ? model.get(agentRoundRequestId(turn.id, turn.rounds.length + 1)) : undefined) ?? (last ? model.get(last.reviewId) : undefined);
    return { ...(videoScope ? { videoScope } : {}), id: turn.id, seq: turn.seq, message: stripHighlights(turn.message), provider: turn.provider as AgentTurnView["provider"], status: turn.status, error: turn.error,
      ...(access.role === "ADMIN" && turn.status === "done" && turn.created_by_clerk_user_id === access.userId ? { memoryLocation: access.locationName } : {}),
      activity: turn.rounds.filter(r => r.tool || r.observation?.summary).map(r => r.tool ? describeAgentStep(r.tool, r.observation) : r.observation!.summary!),
      target: turn.target_seconds, selection: turn.selection ?? null,
      waiting: turn.status === "running" ? pending.get(turn.id)?.waiting ?? "queued" : null,
      route: run ? `${run.execution_provider === "subscription" ? "Your Mac subscription" : "Location OpenAI key (paid)"} · ${run.model.replace(/^mac_/, "")}${run.why ? ` · ${run.why}` : ""}` : null,
      webSources: turn.rounds.flatMap(round => model.get(round.reviewId)?.web_sources ?? []),
      result: turn.result && { ...turn.result, plan: turn.result.plan ?? [], proposals: turn.result.proposals.map(p => ({ ...p, ...(p.stage === "Script" && !p.replaces ? { length: measure(p.text, turn.target_seconds) } : {}),
        evidence: p.evidenceIds.flatMap(id => { const item = items.get(id); return item ? [{ id, label: item.label, quote: item.text, sourceId: item.sourceId ?? null, at: item.at ?? null }] : []; }) })) },
      inputs: { videoBrief: videoBrief?.videoReuse.creative, reads: [
        ...(videoBrief ? [{ tool: `Video brief · ${videoBrief.videoReuse.title}`, items: videoBrief.items.map(item => item.label) }] : []),
        ...(chosen === null ? [] : [{ tool: chosen.length ? "Selected source evidence" : "No source evidence", items: chosen.map(item => item.label) }]),
        ...turn.rounds.filter(r => r.tool).map(r => ({ tool: describeAgentStep(r.tool!, r.observation), items: (r.observation?.items ?? []).map(i => i.label) })),
      ],
        // Length checks and kept-original outcomes are separate from reads: they say what the server measured, not what the model looked at.
        checks: turn.rounds.filter(r => !r.tool && r.observation?.summary).map(r => r.observation!.summary!),
        context: ["Your message", "The current draft stages", videoBrief ? "Available brand profile fields and your choice of publisher" : "Business profile as voice context, not as the publisher",
          ...(run?.memory_version ? [`Studio memory (version ${run.memory_version})`] : []),
          ...(run?.context_counts ? [`Matched Knowledge (${run.context_counts[0]}), approved templates (${run.context_counts[1]}) and past hooks (${run.context_counts[2]})`] : []),
          ...(turn.message.includes(KNOWLEDGE_FOCUS_MARK) ? ["Selected Knowledge context"] : []),
          ...(videoBrief ? [...(command?.conceptIndexes ? [`Included concepts: ${videoBrief.videoReuse.concepts.slice(1).map(item => item.title).join(" · ")}`] : []), "Your edited goal and proposed direction", "Selected context and video quotes", "Prior exchange when it used this same brief"] : []),
          ...(chosen === null && !videoBrief ? ["Earlier choices and the last six exchanges", "Linked source list (text only through reads)"] : [])] } };
  });
}

export async function getAgentEvidenceChoices(locationId: string, recordId: string | null, sourceId: string | null, linkedSourceId: string | null = null) {
  const access = await requireCreationWriter(locationId);
  if (recordId && !await loadRecord(access, recordId, true)) throw new StudioCommandError("Creation draft unavailable.", 404);
  return studioDb.rows<{ id: string; statement: string; quote: string; title: string; source_id: string }>(Prisma.sql`
    SELECT id,statement,quote,title,source_id
    FROM studio.studio_agent_evidence_options(
      ${access.locationId},${linkedSourceId ? null : recordId}::uuid,${linkedSourceId ?? sourceId}::uuid,NULL::uuid[])
    WHERE (${linkedSourceId}::uuid IS NULL OR EXISTS (
      SELECT 1 FROM studio.studio_record_links
      WHERE location_id=${access.locationId} AND source_id=${recordId}::uuid AND target_id=${linkedSourceId}::uuid
    ))`);
}

/** Everything the page needs to reopen a draft's conversation. Read-only; the poll route advances running turns. */
export async function getAgentConversation(locationId: string, recordId: string, focusedTurnId?: string) {
  const access = await requireCreationWriter(locationId);
  const rows = await studioDb.rows<TurnRow>(Prisma.sql`
    SELECT id,location_id,record_id,seq,message,provider,status,rounds,result,error,created_by_clerk_user_id,created_at,target_seconds,selection,evidence_choice,research_scope,video_brief FROM (
      SELECT * FROM studio.studio_agent_turns WHERE location_id=${access.locationId} AND record_id=${recordId}::uuid
        AND actor_app=${access.app} AND created_by_clerk_user_id=${access.userId} ORDER BY seq DESC LIMIT 40) t ORDER BY seq`);
  if (focusedTurnId && !rows.some(row => row.id === focusedTurnId)) {
    const focused = await loadTurn(access, focusedTurnId);
    if (focused?.record_id === recordId) rows.unshift(focused);
  }
  const turns = await views(access, rows);
  const plan = [...turns].reverse().find(t => t.result)?.result?.plan ?? [];
  return { turns, plan, target: turns.at(-1)?.target ?? null };
}

async function enqueueRound(access: StudioAccess, turn: TurnRow, round: number, videoValidated = false) {
  const requestId = agentRoundRequestId(turn.id, round);
  const existing = await studioDb.one<{ id: string }>(Prisma.sql`SELECT id FROM studio.studio_idea_reviews WHERE location_id=${access.locationId} AND request_id=${requestId}::uuid`);
  if (existing) return;
  const record = await loadRecord(access, turn.record_id);
  if (!record) throw new StudioCommandError("Creation draft unavailable.", 404);
  if (turn.video_brief && !videoValidated) {
    await resolveVideoCreationSource(access, record.id, turn.video_brief.sourceId, turn.video_brief.command);
  }
  const provider = turn.provider as "location_order" | "subscription" | "openai";
  try {
    await studioDb.call("studio_enqueue_routed_text_run", {
      p_location_id: access.locationId, p_actor_app: access.app, p_clerk_user_id: access.userId, p_workflow: "script_brief",
      p_command: await resolveStudioTextCommand(access, "script_brief", { requestId, provider, confirmPaid: provider === "openai", confirmSubscription: provider === "subscription",
        confirmRoute: provider === "location_order", researchScope: turn.research_scope, focus: "", ideas: [{ id: record.id, version: record.version, agent: { turnId: turn.id, round } }] }),
    });
  } catch (error) {
    if (error instanceof StudioDbError && error.code === "SV001") throw new StudioCommandError(VIDEO_BRIEF_CHANGED, 409);
    if (error instanceof StudioDbError && error.code === "SV002") throw new StudioCommandError(VIDEO_BRIEF_TOO_LARGE, 422);
    if (error instanceof StudioDbError && error.code === "KW006") throw new StudioCommandError(WEB_RESEARCH_UNAVAILABLE, 409);
    if (error instanceof StudioDbError && (error.code === "SC001" || error.code === "P2017")) throw new StudioCommandError("Update your paired Mac companion and check Text work, sign-in and capacity.");
    throw error;
  }
}

const failTurn = (access: StudioAccess, turnId: string, message: string) => studioDb.call<TurnRow>("studio_agent_fail_turn",
  { p_location: access.locationId, p_app: access.app, p_actor: access.userId, p_turn: turnId, p_error: message });

const failUnqueuedTurn = (access: StudioAccess, turnId: string, message: string) => studioDb.call<TurnRow | null>("studio_agent_fail_unqueued_turn",
  { p_location: access.locationId, p_app: access.app, p_actor: access.userId, p_turn: turnId, p_request: agentRoundRequestId(turnId, 1), p_error: message });

export async function sendAgentMessage(locationId: string, command: ReturnType<typeof readAgentSendCommand>) {
  const access = await requireCreationWriter(locationId);
  if (command.researchScope === "internal_and_web") {
    await resolveStudioTextCommand(access, "script_brief", command);
  }
  let row = command.version === 0 ? null : await loadRecord(access, command.recordId, true);
  if (row?.payload.knowledgeSetup) throw new StudioCommandError("Conversation unavailable.", 404);
  if (command.version > 0 && !row) throw new StudioCommandError("Creation draft unavailable.", 404);
  // Only an explicit Write script action may resume a prior selection. An existing
  // request must resolve to its own pinned input even after a later message.
  let selectionCommand = command.videoBrief;
  if (row && command.continueVideoBrief) {
    const { state } = expose(row);
    const pinnedTurn = state.briefTurnId ?? null;
    const prior = await studioDb.one<{ id: string; source_id: string | null; command: PinnedVideoBrief["command"] | null }>(Prisma.sql`
      SELECT id,video_brief->>'sourceId' AS source_id,video_brief->'command' AS command FROM studio.studio_agent_turns
      WHERE location_id=${access.locationId} AND record_id=${row.id}::uuid
        AND actor_app=${access.app} AND created_by_clerk_user_id=${access.userId}
        AND (id=${command.turnId}::uuid OR (status='done' AND video_brief IS NOT NULL AND (${pinnedTurn}::text IS NULL OR id::text=${pinnedTurn})))
      ORDER BY (id=${command.turnId}::uuid) DESC,seq DESC LIMIT 1`);
    if ((pinnedTurn && !prior?.command) || (prior?.command && prior.source_id !== state.source?.id)) {
      throw new StudioCommandError(VIDEO_BRIEF_CHANGED, 409);
    }
    if (prior?.command) {
      selectionCommand = prior.id === command.turnId ? prior.command : {
        ...prior.command, brainstormRound: undefined, creative: { ...prior.command.creative,
          direction: "Write one Script proposal from the full saved draft.brief and this selected video material. Follow the author's edited brief over earlier suggestions.",
        },
      };
    }
  }
  const videoBrief = selectionCommand
    ? await resolveVideoCreationSource(access, row?.id ?? null, row ? expose(row).state.source?.id ?? null : command.sourceId, selectionCommand)
    : null;
  if (!row) {
    // A new draft needs no form: no brief, direction or goal. It starts empty and linked to the source, if any.
    const source = command.sourceId ? await loadSource(access, command.sourceId) : null;
    if (command.sourceId && (!source || source.version !== command.sourceVersion)) throw new StudioCommandError("The source changed. Reload before creating.", 409);
    const state: CreationState = { schema: 1, source, brief: "", direction: { choice: "conversation", publisher: "", viewer: "", goal: "", angle: "", rationale: "" }, stages: {}, history: [] };
    const title = (source?.title ?? "Untitled video").slice(0, 180);
    await save(access, command.recordId, 0, title, { creation: state, stage: "idea", title, approved: false }, { source });
    row = await loadRecord(access, command.recordId);
    if (!row) throw new StudioCommandError("Creation draft unavailable.", 404);
  }
  if (command.selection) {
    // A selection edit is fenced twice: the span must still hold exactly the selected words, and the account's Mac (or hosted route) must run contract 4.
    const sel = command.selection;
    if (stageDraft(expose(row).state, sel.stage).text.slice(sel.start, sel.end) !== sel.text) throw new StudioCommandError("That text changed. Select the words again.", 409);
    const contract = await studioDb.call<number | null>("studio_agent_contract", { p_location: access.locationId, p_app: access.app, p_actor: access.userId });
    if (contract !== 4) throw new StudioCommandError("Update and restart the Studio companion on your Mac to edit a selection from here.");
  }
  if (!hasCreationState(row)) row = await saveInitialCreationState(access, row, expose(row).state);
  // The duration comes from the owner's own words, read here; -1 keeps the previous target, 0 clears it.
  const request = parseDurationRequest(stripHighlights(command.message));
  const target = request?.kind === "set" ? request.seconds : request?.kind === "clear" ? 0 : -1;
  let begun: { turnId: string; seq: number };
  // What the owner highlighted on the source rides along as context for the model; it is not shown as something they typed.
  const highlighted = videoBrief ? command.message : withHighlights(command.message, await highlightsForAgent(access.locationId, command.sourceId ?? expose(row).state.source?.id ?? null), AGENT_MESSAGE_LIMIT);
  try {
    begun = await studioDb.call("studio_agent_begin_video_turn", { p_location: access.locationId, p_app: access.app, p_actor: access.userId,
      p_record: row.id, p_turn: command.turnId, p_message: highlighted, p_provider: command.provider, p_target: target, p_selection: command.selection, p_evidence: command.evidenceIds, p_scope: command.researchScope, p_video_brief: videoBrief });
  } catch (error) {
    if (error instanceof StudioDbError && error.code === "SV001") throw new StudioCommandError(VIDEO_BRIEF_CHANGED, 409);
    if (error instanceof StudioDbError && error.code === "P2018") throw new StudioCommandError("Some selected passages changed or are no longer available. Refresh the evidence choices and try again.", 409);
    if (error instanceof StudioDbError && error.code === "23505") throw new StudioCommandError("That message was already sent with different inputs. Refresh the conversation before retrying.", 409);
    if (error instanceof StudioDbError && error.code === "P2015") throw new StudioCommandError("The assistant is still answering your last message.", 409);
    throw error;
  }
  const turn = await loadTurn(access, begun.turnId);
  if (!turn) throw new StudioCommandError("Message unavailable.", 404);
  if (turn.status === "running" && turn.rounds.length === 0) {
    try {
      try {
        await enqueueRound(access, turn, 1, Boolean(videoBrief));
      } catch (error) {
        // Only retry first-round Mac admission. The same turn and deterministic request ID
        // recover a committed review, even when the acknowledgement was lost.
        if (!videoBrief || turn.provider !== "subscription" || !(error instanceof StudioDbError)
          || !(error.status === 503 || ["40001", "40P01", "55P03", "57014"].includes(error.code ?? ""))) throw error;
        await enqueueRound(access, turn, 1);
      }
    } catch (error) {
      // The lock protects a concurrent successful submission. Never dispatch a second model job.
      const saved = await failUnqueuedTurn(access, turn.id, error instanceof StudioCommandError ? error.message :
        "Studio could not queue this request. Your draft is saved. Try again.");
      if (error instanceof StudioCommandError || !videoBrief?.command.brainstormRound || !saved) throw error;
      // Return the committed turn, including terminal failures. The client can resume the
      // draft directly instead of mistaking a rejected send for a disconnected browser.
      console.warn("Studio Brainstorm admission", {
        code: error instanceof StudioDbError ? error.code ?? "connection" : "unknown", status: saved.status,
      });
    }
  }
  return { recordId: row.id, turnId: turn.id, version: row.version };
}

/** Read-only status of one turn. Never reads sources, queues a model call or changes state. */
export async function readAgentTurn(locationId: string, turnId: string): Promise<AgentTurnView | null> {
  const access = await requireCreationWriter(locationId);
  const turn = await loadTurn(access, turnId);
  return turn ? (await views(access, [turn]))[0] : null;
}

/** Drive one running turn forward by at most one step. Safe to call repeatedly and concurrently. */
async function advanceStep(locationId: string, turnId: string): Promise<AgentTurnView | null> {
  const access = await requireCreationWriter(locationId);
  const turn = await loadTurn(access, turnId);
  if (!turn) return null;
  const done = async (row: TurnRow, waiting: "queued" | "running" | null = null) => (await views(access, [row], new Map([[row.id, { waiting }]])))[0];
  if (turn.status !== "running") return done(turn);
  const round = turn.rounds.length + 1;
  const review = await studioDb.one<{ id: string; result: unknown; snapshot: unknown; status: string; error: string | null; prompt_version: string }>(Prisma.sql`
    SELECT r.id::text,r.prompt_version,r.result,r.snapshot,j.status,j.last_error_message AS error FROM studio.studio_idea_reviews r
    JOIN studio.studio_jobs j ON j.location_id=r.location_id AND j.id=r.job_id
    WHERE r.location_id=${access.locationId} AND r.request_id=${agentRoundRequestId(turn.id, round)}::uuid AND r.created_by_clerk_user_id=${access.userId}`);
  const fail = async (message: string) => done(await failTurn(access, turn.id, message));
  // At most one length correction per message. If it was sent, the earlier valid reply is kept as the fallback.
  const revision = turn.rounds.find(r => r.observation?.lengthRevision);
  const keepOriginal = async (summary: string, atRound: number, reviewId: string) => {
    try { return await done(await studioDb.call<TurnRow>("studio_agent_keep_original", { p_location: access.locationId, p_app: access.app, p_actor: access.userId,
      p_turn: turn.id, p_round: atRound, p_review: reviewId, p_summary: summary })); }
    catch { return fail("The corrected version could not be completed. Nothing was changed; send your message again."); }
  };
  if (!review) {
    try { await enqueueRound(access, turn, round); } catch (error) {
      const message = error instanceof StudioCommandError ? error.message : "The next step could not be queued. Nothing was changed; send your message again.";
      if (round === 1) {
        const stopped = await failUnqueuedTurn(access, turn.id, message);
        return stopped ? done(stopped) : null;
      }
      if (revision) return keepOriginal("Asked once for a closer length, but the correction could not be started; kept the first version", round, revision.reviewId);
      return fail(message);
    }
    return done(turn, "queued");
  }
  if (review.result === null) {
    if (["failed", "cancelled", "dead"].includes(review.status)) {
      if (revision) return keepOriginal("Asked once for a closer length, but the correction did not complete; kept the first version", round, revision.reviewId);
      return fail(review.error?.trim().slice(0, 280) || "The model run stopped before answering. Nothing was changed. Send your message again if you still want it.");
    }
    return done(turn, review.status === "running" ? "running" : "queued");
  }
  if (!isAgentSnapshot(review.snapshot)) return revision ? keepOriginal("The correction could not be read; kept the first version", round, revision.reviewId) : fail("The assistant result could not be read. Nothing was changed.");
  let step;
  try { step = readAgentResult(review.result, review.snapshot as AgentSnapshot, review.prompt_version); }
  catch { return revision ? keepOriginal("The correction could not be read; kept the first version", round, revision.reviewId) : fail("The assistant returned an unreadable result. Nothing was changed."); }
  const gap = (text: string | undefined) => text && turn.target_seconds ? Math.abs(scriptStats(text).seconds / turn.target_seconds - 1) : null;
  let observation: AgentObservation | null = null;
  if (step.step === "reply" && revision) {
    // The correction is accepted only when its Script is closer to the request than the first version; otherwise the first is kept.
    const originalRun = await studioDb.one<{ result: unknown; snapshot: unknown; prompt_version: string }>(Prisma.sql`
      SELECT result,snapshot,prompt_version FROM studio.studio_idea_reviews WHERE id=${revision.reviewId}::uuid AND location_id=${access.locationId}`);
    let before: number | null = null;
    try {
      const first = originalRun && isAgentSnapshot(originalRun.snapshot) ? readAgentResult(originalRun.result, originalRun.snapshot as AgentSnapshot, originalRun.prompt_version) : null;
      before = first && first.step === "reply" ? gap(first.proposals.find(p => p.stage === "Script")?.text) : null;
    } catch { before = null; }
    const after = gap(step.proposals.find(p => p.stage === "Script")?.text);
    if (before !== null && (after === null || after >= before)) return keepOriginal("Asked once for a closer length; the new version was no closer, so the first version is kept", round, revision.reviewId);
  }
  if (step.step === "reply" && turn.target_seconds && round <= 3 && !revision && !turn.selection && !step.proposals.some(p => p.replaces)) {
    // One bounded correction: a Script outside the +/-15% range is measured and sent back once, never shown as a pass. Up to round 3, so the
    // corrected reply still has a round of its own (the last round must reply).
    const script = step.proposals.find(p => p.stage === "Script");
    const stats = script && scriptStats(script.text), fit = stats && lengthFit(turn.target_seconds, stats.seconds);
    if (script && stats && fit && fit.state !== "match" && !fit.beyondSupported) {
      const range = aimWords(turn.target_seconds);
      observation = { items: [], untrusted: true, lengthRevision: true,
        summary: `Checked the script length: about ${formatClock(stats.seconds)} against ${formatClock(turn.target_seconds)} requested. Asked for a ${fit.state === "short" ? "fuller" : "tighter"} version`,
        note: `Length check by the server: your Script has ${stats.spokenWords} spoken words (about ${formatClock(stats.seconds)}) but the owner asked for about ${formatClock(turn.target_seconds)} (${range.min}-${range.max} spoken words at ${SPEAKING_WPM} words per minute). Return the Script again with ${range.min}-${range.max} spoken words. ${fit.state === "short" ? "Add substance from the draft, the decisions and the evidence, not filler." : "Tighten without cutting the promise or the payoff."} Bracketed cues are not counted.` };
    }
  }
  if (step.step === "tool") {
    const record = await loadRecord(access, turn.record_id);
    if (!record) return fail("This draft is no longer available.");
    const state = expose(record).state;
    const repeat = turn.rounds.some(r => r.tool && JSON.stringify(r.tool) === JSON.stringify(step.tool));
    observation = repeat ? { items: [], error: "Already read in this message.", untrusted: true }
      : turn.video_brief && !["read_stage", "load_skill"].includes(step.tool.name) && !(isLayeredAgent(review.prompt_version) && ["search_knowledge", "read_topic_brief"].includes(step.tool.name))
        ? { items: [], error: "Use the selected video context and approved Knowledge only.", untrusted: true }
      : turn.evidence_choice != null && (["search_source", "read_source", "list_findings", "search_library"].includes(step.tool.name) || (!isLayeredAgent(review.prompt_version) && step.tool.name === "search_knowledge"))
        ? { items: [], error: "The owner restricted source evidence for this message. Use the passages already supplied, if any.", untrusted: true }
      : await runAgentTool(access, turn.record_id, step.tool, stage => stageDraft(state, stage as CreationStage).text, review.prompt_version).catch(() => ({ items: [], error: "That read failed. Continue without it.", untrusted: true as const }));
  }
  const recorded = await studioDb.call<TurnRow>("studio_agent_record_step", { p_location: access.locationId, p_app: access.app, p_actor: access.userId,
    p_turn: turn.id, p_round: round, p_review: review.id, p_observation: observation });
  if (recorded.status === "running" && recorded.rounds.length < AGENT_MAX_ROUNDS) {
    try { await enqueueRound(access, recorded, recorded.rounds.length + 1); } catch (error) {
      // A correction that cannot be queued (for example the snapshot would exceed its bound) must not lose the valid first reply.
      if (observation?.lengthRevision) return keepOriginal("Asked once for a closer length, but the correction could not be started; kept the first version", recorded.rounds.length + 1, review.id);
      return fail(error instanceof StudioCommandError ? error.message : "The next step could not be queued. Nothing was changed; send your message again.");
    }
  }
  return done(recorded, recorded.status === "running" ? "queued" : null);
}

/** Explicit owner action: write one proposed stage text, fenced to the draft version and the stage text they saw. */
export async function applyAgentProposal(locationId: string, command: AgentApplyCommand) {
  const access = await requireCreationWriter(locationId);
  const row = await loadRecord(access, command.recordId);
  if (!row || row.payload.knowledgeSetup) throw new StudioCommandError("Creation draft unavailable.", 404);
  if (row.version !== command.version) throw new StudioCommandError("This draft changed in another view. Reload before using a proposal.", 409);
  const turn = await loadTurn(access, command.turnId);
  const proposal = turn?.record_id === row.id && turn.status === "done" ? turn.result?.proposals[command.index] : undefined;
  if (!turn || !proposal) throw new StudioCommandError("That proposal is unavailable.", 404);
  const { state } = expose(row);
  const current = stageDraft(state, proposal.stage);
  if (current.text !== command.baseText) throw new StudioCommandError(`The ${proposal.stage} changed since this proposal. Ask for a fresh one.`, 409);
  const selection = turn.selection;
  let text = proposal.text;
  if (selection) {
    // A message about a selection can only be answered by a patch of exactly that span; never by a whole stage.
    if (!proposal.replaces || selection.stage !== proposal.stage) throw new StudioCommandError("That proposal does not replace your selection. Ask again.", 409);
    // The span is located by its saved offsets (so repeated phrases are unambiguous) and must still hold exactly the words that were selected.
    if (current.text.slice(selection.start, selection.end) !== selection.text) throw new StudioCommandError("The selected text changed. Select it again and ask for a fresh edit.", 409);
    if (selection.stage === "Script" && isShotDirectionSpan(current.text, selection.start, selection.end) && !isShotDirectionText(proposal.text)) {
      throw new StudioCommandError("A shot direction needs to be one line of visual description. Ask for a fresh shot proposal.");
    }
    const lead = /^\s*/.exec(selection.text)![0], trail = /\s*$/.exec(selection.text)![0];
    text = current.text.slice(0, selection.start) + lead + proposal.text + trail + current.text.slice(selection.end);
    if (text.length > stageTextLimit(proposal.stage)) throw new StudioCommandError(`This edit would make the ${proposal.stage} longer than its limit. Ask for a tighter version.`);
  }
  if ((proposal.stage === "Script" || proposal.stage === "Shoot plan") && turn.rounds[0]) {
    const basis = await studioDb.one<{ version: string | null }>(Prisma.sql`
      SELECT snapshot#>>'{ideas,0,version}' AS version FROM studio.studio_idea_reviews
      WHERE location_id=${access.locationId} AND id=${turn.rounds[0].reviewId}::uuid`);
    if (basis?.version && basis.version !== String(row.version)) {
      throw new StudioCommandError(`This piece changed after that ${proposal.stage === "Script" ? "script" : "checklist"} was requested. Ask for a fresh proposal.`, 409);
    }
  }
  // The request that produced this text travels with it, so a later ask never relabels a saved script. Only Script carries a runtime;
  // a patch keeps the label of the script it edits (the measured length is always shown beside it).
  const requested = proposal.stage === "Script" && turn.target_seconds ? turn.target_seconds : undefined;
  const { targetSeconds: _drop, ...rest } = current;
  const carried = selection ? current.targetSeconds : requested;
  const next = { ...rest, text, approved: true, ...(carried ? { targetSeconds: carried } : {}),
    previous: { text: current.text, approved: current.approved, ...(current.targetSeconds ? { targetSeconds: current.targetSeconds } : {}) } };
  state.stages = { ...state.stages, [proposal.stage]: next };
  state.history = [{ stage: proposal.stage, note: `${selection ? `Edited a selection (${selection.action})` : "Used a proposal from the conversation"}: ${proposal.rationale}`.slice(0, 400), at: new Date().toISOString() }, ...state.history].slice(0, 40);
  const patch: Record<string, unknown> = { creation: state };
  const { title } = applyStagePatch(row as StoredRecord, current, next, proposal.stage, patch);
  return save(access, row.id, row.version, title, patch);
}

/** Advance one step and return the turn with the draft's current saved state (so Use/undo fences stay current). */
export async function advanceAgentTurn(locationId: string, turnId: string) {
  const turn = await advanceStep(locationId, turnId);
  if (!turn) return null;
  const access = await requireCreationWriter(locationId);
  const stored = await loadTurn(access, turnId);
  const row = stored && await loadRecord(access, stored.record_id);
  return { turn, record: row && !row.payload.knowledgeSetup ? expose(row) : null };
}

/** The most recent draft this source started with the assistant, offered inline as Resume. Create itself always starts fresh. */
export async function latestSourceDraft(locationId: string, sourceId: string) {
  const access = await requireCreationWriter(locationId);
  const row = await studioDb.one<{ id: string; title: string; updated_at: string; turns: number }>(Prisma.sql`
    SELECT c.id,left(c.title,120) AS title,c.updated_at,
      (SELECT count(*)::int FROM studio.studio_agent_turns t WHERE t.location_id=c.location_id AND t.record_id=c.id
        AND t.actor_app=${access.app} AND t.created_by_clerk_user_id=${access.userId} AND t.status='done') AS turns
    FROM studio.studio_records c JOIN studio.studio_record_links l ON l.location_id=c.location_id AND l.source_id=c.id
    WHERE c.location_id=${access.locationId} AND c.kind='content' AND NOT c.archived AND c.deleted_at IS NULL AND c.payload#>>'{creation,schema}'='1'
      AND c.payload->'knowledgeSetup' IS DISTINCT FROM 'true'::jsonb AND l.target_id=${sourceId}::uuid
    -- Prefer a draft with real work (a saved stage or script, or a completed exchange of this account); a draft that only has failed
    -- or empty attempts is offered only when nothing better exists. The other drafts stay reachable from the source's Script tab.
    ORDER BY (EXISTS(SELECT 1 FROM studio.studio_agent_turns t WHERE t.location_id=c.location_id AND t.record_id=c.id
        AND t.actor_app=${access.app} AND t.created_by_clerk_user_id=${access.userId} AND t.status='done')
      OR EXISTS(SELECT 1 FROM jsonb_each(coalesce(c.payload#>'{creation,stages}','{}'::jsonb)) st WHERE nullif(btrim(st.value->>'text'),'') IS NOT NULL)
      OR nullif(btrim(c.payload#>>'{creation,brief}'),'') IS NOT NULL
      OR nullif(btrim(c.payload->>'script'),'') IS NOT NULL) DESC,
      c.updated_at DESC,c.id LIMIT 1`);
  return row ? { id: row.id, title: row.title, turns: row.turns, updatedAt: new Date(row.updated_at).toISOString() } : null;
}

/** Opaque per-account, per-Location key for remembering a route choice in this browser. */
export async function agentRouteScope(locationId: string) {
  const access = await requireCreationWriter(locationId);
  return createHash("sha256").update(`${access.app}:${access.userId}:${access.locationId}`).digest("hex").slice(0, 16);
}
