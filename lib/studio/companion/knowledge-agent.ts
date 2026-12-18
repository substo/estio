import { readKnowledgeFailureUsage } from "../knowledge-failure-usage";
import type { ConversationRecovery } from "./knowledge-conversation-recovery";
import { conversationComparison, conversationComparisonGuide, scheduledComparisonGuide, scheduledComparisonInstructions } from "./knowledge-conversation-comparison";
import { comparisonContextBudget } from "./knowledge-comparison-context";
import { createKnowledgeMaintenanceHandler } from "./knowledge-maintenance";
import { projectAccessGrant, projectOid, projectTopicScope, type projectTurnAnchor } from "../knowledge-agent/project-policy";
import { knowledgeEmbedding } from "../../ai/knowledge-embedding";
import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { KnowledgeAgentToolInventoryError, withKnowledgeAgentMcp } from "../knowledge-agent/broker";
import { knowledgeAgentAnswerVersion, knowledgeAnswerResult, knowledgeAnswerScope, knowledgeAnswerSubmission, prepareKnowledgeAnswer, type KnowledgeAnswerResult } from "../knowledge-agent/answer";
import { aiWorkflowInstructions, knowledgeEditorialPreferenceGuide } from "../../ai/workflow-capabilities";
import { redactEvidenceSecrets } from "./knowledge-conversation-redaction";
import { knowledgeAnswerTools, knowledgeAgentPrompt, knowledgeAgentTools, knowledgeAgentSetupOutlineVersion, knowledgeAgentToolsFor, knowledgeAgentVersion, knowledgeLibraryCheckpoint, knowledgeAgentMcpTools, knowledgeLibraryComparisonVersion, knowledgeLibrarySectionsVersion, knowledgeProjectOllamaVersion, libraryComparisonTools, scheduledComparisonTools, type KnowledgeAgentTool } from "../knowledge-agent/tools";
import { StudioJobError, type StudioJobHandler } from "../worker/handlers";
import { InvalidProviderResult, type CliEventTrace } from "./cli-events";
import type { DeviceCredentials } from "./config";
import { allowedRepositories, codeQuoteAnchor, openProjectSnapshot, readCode } from "./knowledge-read-code";
import { maxProjectExchangeBytes, planProjectExchanges, projectExchangeCache } from "./knowledge-project-topic";
import { indexProjectConversations } from "./knowledge-conversations";
import { planProjectOverview, projectOverviewStatus } from "./knowledge-project-overview";
import { editorialInstruction, editorialRuleLimit } from "../knowledge-editorial-policy";
import { deviceCall } from "./http-queue";
import type { LocalTextAdapter, NativeUsage } from "./providers";
import { OllamaInitialContextLimit, ollamaKnowledgeSkill, runOllamaKnowledge } from "./knowledge-ollama-agent";
import type { KnowledgeOllama } from "./knowledge-ollama";
import { ollamaKnowledgeModel, type OllamaKnowledgeModel } from "./knowledge-ollama-policy";
import { localRoute, runLocalRoute, type LocalRouteDeps, type LocalStep } from "./route";

const payload = z.object({
  subjectId: z.string().uuid(), topicId: z.string().uuid(),
  sourceKind: z.enum(["thread", "topic", "watch"]).optional(), discussUpdateId: z.string().uuid().optional(), answerOnly: z.boolean().optional(), setup: z.boolean().optional(),
  learn: z.boolean().optional(), update: z.boolean().optional(), part: z.enum(["slides"]).optional(), authority: z.enum(["official", "internal", "expert", "community"]).optional(), projectAccess: projectAccessGrant.optional(),
  projectTopic: projectTopicScope.optional(),
  projectRunCommit: projectOid.optional(),
  localOnly: z.boolean().optional(), requiredDeviceId: z.string().uuid().optional(),
  videoDestinationId: z.string().uuid().optional(), sourceIntakeVersion: z.literal(1).optional(), sourceSectionsVersion: z.literal(knowledgeLibrarySectionsVersion).optional(), pasteSubmissionId: z.string().uuid().optional(), pasteProposalVersion: z.literal(1).optional(),
  answerVersion: z.union([z.literal(1), z.literal(knowledgeAgentAnswerVersion)]).optional(), discussionId: z.string().uuid().nullish(), question: z.string().max(2000).nullish(),
  answerScope: knowledgeAnswerScope.nullish(),
  setupOutlineVersion: z.literal(knowledgeAgentSetupOutlineVersion).optional(),
  editorialPreferences: z.array(editorialInstruction).max(editorialRuleLimit).optional(),
  subjectInstructions: z.object({
    goal: z.string().nullable(), lenses: z.array(z.string()).nullable(),
    outline: z.array(z.object({ id: z.string().uuid(), parentId: z.string().uuid().nullable(), name: z.string() })),
  }).nullish(),
  sourceRevisionId: z.string().uuid(), capability: z.string().uuid(), promptVersion: z.literal(knowledgeAgentVersion),
});

const runBudget = z.object({
  deadline: z.string().datetime({ offset: true }), remainingMs: z.number().int().nonnegative(),
  remainingTokens: z.number().int().nonnegative(), unitTokens: z.number().int().nonnegative(),
  unitMs: z.number().int().min(0).max(300_000), paidMicros: z.literal(0),
});

const pasteOutcome = z.enum(["section_ready", "required_tool_unavailable", "tool_error"]);
const pasteToolErrors = new Set(["unknown_tool", "unavailable", "budget_exhausted", "lease_lost", "transport_limit", "transport_error"]);

export function createKnowledgeAgentHandler(deps: LocalRouteDeps & {
  credentials: DeviceCredentials;
  deviceId: string;
  enabled: () => boolean;
  /** The allow-listed repositories. Defaults to the Mac's repositories file; tests pass a fixture checkout. */
  repositories?: () => Promise<string[]>;
  fetcher?: typeof fetch;
  conversationHome?: string;
  conversationRecovery?: ConversationRecovery;
  /** Select a historical model contract in the disposable scheduler fixture. */
  legacyScheduledComparison?: true | 92 | 93;
  ollama?: KnowledgeOllama;
  encodeQuery?: (query: string, signal: AbortSignal) => Promise<number[]>;
  /** Content-free call summary (tool, operation, error code) so a run can be diagnosed without storing source text. */
  trace?: (summary: { jobId: string; calls: Array<{ tool: string; operation?: string; error?: string }>; cli?: CliEventTrace; failure?: string }) => void;
}): StudioJobHandler {
  const exchangeCache = projectExchangeCache();
  const maintain = createKnowledgeMaintenanceHandler(deps);
  return async (job, context) => {
    if (job.payload.maintenanceVersion !== undefined) return maintain(job, context);
    const started = Date.now();
    const budget = job.payload.runBudget === undefined ? undefined : runBudget.parse(job.payload.runBudget);
    const timeLeft = () => budget ? Math.min(budget.unitMs - (Date.now() - started), Date.parse(budget.deadline) - Date.now()) : 300_000;
    const timeLimit = () => new StudioJobError("knowledge_time_limit", "The Knowledge time limit was reached before this unit finished. Earlier complete units are saved.", false);
    const input = payload.safeParse(job.payload);
    if (!input.success) throw new StudioJobError("invalid_job_payload", "Invalid Knowledge comparison job.", false);
    const { subjectId, topicId, sourceRevisionId, capability, sourceKind, discussUpdateId, answerOnly, setup, learn, update, part, projectAccess: project, projectTopic, pasteSubmissionId, setupOutlineVersion, subjectInstructions } = input.data;
    const librarySection = input.data.sourceSectionsVersion === knowledgeLibrarySectionsVersion;
    if (input.data.videoDestinationId && budget && (budget.unitMs <= 0 || budget.unitTokens <= 0)) {
      throw new StudioJobError("knowledge_budget_exhausted", "The video comparison used its allowance. Saved sections are available.", false);
    }
    const projectLocal = project?.policy.localOnly === true;
    const localOnly = projectLocal || input.data.localOnly === true;
    const supplied = job.route ?? job.payload.route;
    const candidatePlan = pasteSubmissionId || projectLocal
      ? z.object({ candidates: z.array(z.record(z.unknown())).max(5), knowledgeProjectOllamaVersion: z.number().optional() }).safeParse(supplied)
      : null;
    const route = candidatePlan ? null : localRoute(job, { deviceId: deps.deviceId });
    if ((!route && !candidatePlan?.success) || input.data.localOnly && (!pasteSubmissionId || input.data.requiredDeviceId !== deps.deviceId)) {
      throw new StudioJobError("invalid_job_payload", "Invalid Knowledge comparison route.", false);
    }
    if (librarySection && (!update || sourceKind !== "watch" || input.data.sourceIntakeVersion !== 1 || !budget || route?.serverNext)) {
      throw new StudioJobError("invalid_job_payload", "Invalid Library section lease.", false);
    }
    const candidates = candidatePlan?.success ? candidatePlan.data.candidates : [];
    const localProjectRoute = projectLocal && candidatePlan?.success
      && candidatePlan.data.knowledgeProjectOllamaVersion === knowledgeProjectOllamaVersion
      && candidates.length === 1 && candidates[0].kind === "device_ollama" && candidates[0].deviceId === deps.deviceId && budget;
    if (!deps.enabled()) throw new StudioJobError("processing_paused", "Knowledge comparison is paused on the paired Mac.", false);
    if (Boolean(learn) !== Boolean(project) || projectTopic && (!project || topicId === subjectId) || project && (!answerOnly || setup || sourceKind || update || pasteSubmissionId
      || project.deviceId !== deps.deviceId || project.subjectId !== subjectId || !projectTopic && topicId !== subjectId
      || project.locationId !== job.location_id || project.requester !== job.created_by_clerk_user_id || deps.deviceId !== job.device_id
      || !job.lease_expires_at || Date.parse(job.lease_expires_at) <= Date.now()
      || (projectLocal ? !localProjectRoute : !route?.steps.length || route.serverNext
        || route.steps.some(step => !project.policy.providers.includes(step.provider))))) {
      throw new StudioJobError("knowledge_project_scope", "This job has no current project access on this Mac.", false);
    }
    const structuredAnswer = input.data.answerVersion !== undefined;
    const contextAnswer = input.data.answerVersion === knowledgeAgentAnswerVersion;
    const discussionId = input.data.discussionId;
    if (discussionId && !contextAnswer) throw new StudioJobError("invalid_job_payload", "Invalid Knowledge discussion job.", false);
    const legacyAnswer = answerOnly && !setup && !learn;
    const conversationOnly = Boolean(sourceKind && !update);
    const meteredConversation = conversationOnly && budget !== undefined;
    const scheduledComparison = meteredConversation && sourceKind === "watch";
    const groupedComparison = scheduledComparison && deps.legacyScheduledComparison !== true;
    const focusedComparison = groupedComparison && deps.legacyScheduledComparison !== 92;
    const boundedConversation = focusedComparison && deps.legacyScheduledComparison !== 93;
    if (structuredAnswer && (!legacyAnswer || !input.data.question || !input.data.answerScope)) {
      throw new StudioJobError("invalid_job_payload", "Invalid Knowledge answer job.", false);
    }
    const repositories = deps.repositories ?? (() => allowedRepositories());
    const question = structuredAnswer ? redactEvidenceSecrets(input.data.question!) : "";
    let reply = "";
    let answer: KnowledgeAnswerResult | undefined;
    const tools = librarySection ? libraryComparisonTools : groupedComparison ? scheduledComparisonTools : discussionId ? ["read_section", "submit_answer"] as const
      : contextAnswer ? [...knowledgeAnswerTools, "submit_answer"] as const : structuredAnswer ? knowledgeAnswerTools : legacyAnswer
      ? [...knowledgeAnswerTools, "list_outline", "read_source_chunk", "complete_intake"] as const
      : [...knowledgeAgentToolsFor(Boolean(sourceKind || update), Boolean(setup), Boolean(project), input.data.pasteProposalVersion === 1,
        Boolean(setupOutlineVersion), Boolean(projectTopic)), ...(scheduledComparison ? ["read_comparison" as const] : [])];
    const nativeSkill = async () => librarySection
      ? `${knowledgeLibraryComparisonVersion}\n\n${aiWorkflowInstructions("knowledge_library_comparison")}`
      : groupedComparison
      ? `${knowledgeAgentVersion}\n\n${aiWorkflowInstructions("knowledge_agent", focusedComparison)}\n\n${scheduledComparisonInstructions(boundedConversation)}`
      : knowledgeAgentPrompt(structuredAnswer ? aiWorkflowInstructions(contextAnswer ? "knowledge_answer_context" : "knowledge_answer")
      : `${aiWorkflowInstructions("knowledge_agent")}\n\n${await readFile(new URL("../knowledge-agent/skill.md", import.meta.url), "utf8")}`, [...tools], conversationOnly, meteredConversation);
    const localTools = pasteSubmissionId ? tools.filter(tool => tool !== "read_source_chunk") : tools;
    const localSkill = () => ollamaKnowledgeSkill(pasteSubmissionId ? "paste" : projectTopic ? "topic" : "overview", localTools);
    const ollamaRoute = (candidate: Record<string, unknown>) => {
      const parsed = ollamaKnowledgeModel.safeParse({ name: candidate.model, digest: candidate.digest, context: candidate.context });
      if (!parsed.success || !deps.ollama || candidate.deviceId !== deps.deviceId || !budget) {
        throw new StudioJobError("invalid_job_payload", "Invalid local Knowledge model.", false);
      }
      return { model: parsed.data, ollama: deps.ollama };
    };
    const request = { jobId: job.id, workerId: context.workerId, leaseToken: job.lease_token, capability };
    const runTool = async (tool: string, input: unknown, projectBlobs?: Array<string | null>, projectTurns?: Array<z.infer<typeof projectTurnAnchor> | null>) => {
      let queryEmbedding;
      if (answerOnly && !setup && !pasteSubmissionId && tool === "search_knowledge" && deps.encodeQuery) {
        const search = knowledgeAgentTools.search_knowledge.input.safeParse(input);
        if (search.success && !search.data.asOf && !search.data.cursor && !search.data.relatedTo) {
          const vector = await deps.encodeQuery(search.data.query, context.signal).catch(() => undefined);
          if (vector) queryEmbedding = { profile: knowledgeEmbedding.adapter, vector };
        }
      }
      context.signal.throwIfAborted();
      return deviceCall(deps.credentials.origin, deps.credentials.token, "knowledge_agent_tool",
        { ...request, tool, input, ...(projectBlobs ? { projectBlobs } : {}), ...(projectTurns ? { projectTurns } : {}), ...(queryEmbedding ? { queryEmbedding } : {}) },
        z.record(z.unknown()), { fetcher: deps.fetcher });
    };
    const authorizeProject = async (commit?: string) => {
      const result = await runTool("project_access", commit ? { commit } : {});
      if (!project || !isDeepStrictEqual(result.grant, project) || commit && result.commit !== commit) {
        throw new StudioJobError("knowledge_project_scope", "Project access changed or its lease expired.", false);
      }
    };
    if (project && budget && (budget.unitMs <= 0 || budget.unitTokens <= 0)) {
      throw new StudioJobError("knowledge_run_limit", "This run used its allowance. Earlier project positions are saved.", false);
    }
    const projectRead = async <T>(read: () => Promise<T>) => {
      try { return await read(); }
      catch (error) {
        context.signal.throwIfAborted();
        if (timeLeft() <= 0) throw timeLimit();
        throw error;
      }
    };
    const projectSignal = project ? AbortSignal.any([context.signal, AbortSignal.timeout(Math.max(1, Math.floor(timeLeft())))]) : context.signal;
    const snapshot = project ? await projectRead(() => openProjectSnapshot(project.policy, project.rootId, repositories,
      projectSignal, authorizeProject, input.data.projectRunCommit)) : undefined;
    const projectOllama = localProjectRoute ? ollamaRoute(candidates[0]) : undefined;
    const projectFit = projectOllama ? await projectRead(() => projectOllama.ollama.check(projectOllama.model, projectSignal)) : undefined;
    const projectSkill = project ? (projectLocal ? localSkill() : await nativeSkill()) : undefined;
    const preferences = input.data.editorialPreferences;
    const editorial = preferences?.length && !structuredAnswer && !setup && (!answerOnly || project) && !discussUpdateId ? {
      editorialPreferences: preferences.map(rule => redactEvidenceSecrets(rule)),
      editorialScope: knowledgeEditorialPreferenceGuide,
    } : undefined;
    const editorialBytes = editorial ? Buffer.byteLength(JSON.stringify(editorial)) : 0;
    const projectSkillBytes = Buffer.byteLength(projectSkill ?? "") + editorialBytes;
    const savedProject = snapshot ? await runTool("read_project_map", {}) : undefined;
    const topicTerms = projectTopic?.terms.map(term => redactEvidenceSecrets(term));
    const overview = snapshot && project
      ? await projectRead(() => planProjectOverview(snapshot, project.policy, savedProject, projectSignal,
        (policy, check, signal) => indexProjectConversations(policy, check, signal, deps.conversationHome), topicTerms, projectLocal)) : undefined;
    if (projectTopic && overview?.conversationState === "unavailable") {
      throw new StudioJobError("knowledge_conversation_unavailable", "An approved conversation location is unavailable. The topic position has not advanced.", false);
    }
    const exchanges = overview && project && topicTerms && snapshot
      ? await projectRead(() => planProjectExchanges({ entries: overview.conversationLocators, policy: project.policy, name: redactEvidenceSecrets(projectTopic!.name), terms: topicTerms,
        saved: savedProject, check: snapshot.check, signal: projectSignal, cache: exchangeCache, cacheScope: project.registration,
        batchBytes: Math.max(0, Math.min(40_000, projectFit !== undefined
          ? Math.floor((Math.min(projectFit, budget!.unitTokens) - projectSkillBytes) / 3)
          : (budget?.unitTokens ?? 96_000) - projectSkillBytes - 24_000)) })) : undefined;
    if (projectFit !== undefined && exchanges?.hasWork && exchanges.bytes + projectSkillBytes + 1024
      > Math.min(projectFit, budget!.unitTokens)) {
      throw new StudioJobError("knowledge_exchange_too_large",
        `The whole exchange needs ${exchanges.bytes.toLocaleString("en-US")} context bytes before the project prompt and other reads. Its position has not advanced.`, false);
    }
    const codePending = overview ? !overview.outcome().complete : false;
    const stageOverview = async () => {
      if (!snapshot || !overview) return;
      await snapshot.check();
      const checkpoint = overview.outcome();
      const response = await runTool(exchanges ? "project_topic_checkpoint" : "project_overview_checkpoint",
        exchanges ? { ...checkpoint, ...exchanges.checkpoint(), exchangesRead: exchanges.count } : checkpoint);
      if (response.ready !== true) throw new StudioJobError("knowledge_project_scope", "Studio could not stage the project position.", true);
      return checkpoint;
    };
    if (overview && !exchanges?.hasWork && (exchanges ? savedProject?.savedCommit === snapshot?.commit && overview.outcome().complete : overview.unchanged)) {
      const checkpoint = await stageOverview();
      return { knowledgeAgent: true, capability, checkpointOnly: true, projectUnchanged: true,
        reply: exchanges ? "No new topic evidence." : projectOverviewStatus(checkpoint!) };
    }
    const pasteSection = pasteSubmissionId ? await runTool("read_source_chunk", { sourceRevisionId }) : undefined;
    if (pasteSection?.completeRequested === true) {
      return { knowledgeAgent: true, capability, checkpointOnly: true };
    }
    if (pasteSection && typeof pasteSection.partId !== "string") {
      throw new StudioJobError("knowledge_comparison_failed", "The current paste section is unavailable.", true);
    }
    if (timeLeft() <= 0) throw timeLimit();
    let completed = false;
    let contextLimit: string | undefined;
    let readComparison: ReturnType<typeof conversationComparison> | undefined;
    type Attempt = { provider: string; actualModel: string | null; usage: NativeUsage | null };
    let attempt: Attempt | undefined;
    const tokenLimit = () => new StudioJobError("knowledge_token_limit",
      "The provider exceeded the Knowledge token allowance. Earlier complete units are saved.", false);
    const overBudget = () => budget && attempt?.usage && attempt.usage.input + attempt.usage.output > budget.unitTokens;
    let stagedIntake: unknown;
    let setupProposed = false;
    let pasteCheckpoint: unknown;
    let sourceCheckpoint: unknown;
    let pasteToolError: string | undefined;
    const calls: Array<{ tool: string; operation?: string; error?: string }> = [];
    let cli: CliEventTrace | undefined;
    let failure: string | undefined;
    const topicContext = new Map<string, number>();
    const runAttempt = async (choice: { adapter: LocalTextAdapter; step: LocalStep } | { model: OllamaKnowledgeModel; ollama: KnowledgeOllama }) => {
      const local = "ollama" in choice;
      attempt = undefined;
      const observed: Attempt = { provider: local ? "ollama" : choice.step.provider, actualModel: null, usage: null };
      const skill = projectSkill ?? (local ? localSkill() : await nativeSkill());
      const sessionTools = local ? localTools : tools;
      // The broker uses one serialized byte per allowance unit as a conservative
      // admission estimate. It does not convert bytes into measured model tokens.
      // Keep native overhead separate and validate native usage before publication.
      const sourceContext = librarySection ? 64_000 : Infinity;
      let remainingContext = budget ? Math.min(budget.unitTokens, sourceContext) - Buffer.byteLength(skill)
        - (conversationOnly || librarySection ? 0 : editorialBytes) - (local ? 0 : 8_000) : Infinity;
      const checkContext = (text: string, operation: string) => {
        const bytes = Buffer.byteLength(text);
        if (bytes > remainingContext) {
          contextLimit ??= `The complete ${operation} needs ${bytes.toLocaleString("en-US")} context bytes. This session has ${Math.max(0, remainingContext).toLocaleString("en-US")} left. Review the Research model and run limits.`;
          return { error: "knowledge_context_limit", message: contextLimit };
        }
        remainingContext -= bytes;
      };
      if (!local && (remainingContext < 0 || pasteSection && Buffer.byteLength(JSON.stringify(pasteSection)) > remainingContext)) {
        const blocker = checkContext(JSON.stringify(pasteSection ?? {}), pasteSection ? "paste section" : "Knowledge prompt");
        throw new StudioJobError("knowledge_context_limit", blocker?.message ?? "The remaining tokens cannot hold the full Knowledge prompt.", false);
      }
      await snapshot?.check();
      const availableMs = Math.floor(timeLeft());
      if (availableMs <= 0) throw timeLimit();
      const sessionTimer = budget ? AbortSignal.timeout(availableMs) : undefined;
      const signal = sessionTimer ? AbortSignal.any([sessionTimer, context.signal]) : context.signal;
      const proposed = new Set<string>();
      let searchedKnowledge = false;
      let readProjectMap = false;
      let readProjectExchange = false;
      const topicReadBudget = "adapter" in choice && exchanges ? topicContext.get(choice.step.provider) ?? 64_000 : undefined;
      let projectToolError: string | undefined;
      const shownSpans = new Map<string, Array<{ from: number; to: number }>>();
      let stagedAnswer: KnowledgeAnswerResult | undefined;
      const readClaims: unknown[] = [];
      const readQuotes = new Set<unknown>();
      let readDiscussion = false;
      const comparison = !local && (meteredConversation || librarySection)
        ? conversationComparison(remainingContext, timeLeft, meteredConversation && sourceKind === "watch" && Boolean(deps.conversationRecovery), librarySection)
        : undefined;
      const rounds = librarySection || boundedConversation
        ? comparisonContextBudget(budget!.unitTokens, librarySection ? "Library" : "conversation") : undefined;
      readComparison = comparison;
      const dispatch = async (tool: KnowledgeAgentTool, args: unknown): Promise<Record<string, unknown>> => {
        signal.throwIfAborted();
        if (tool === "submit_answer") {
          // The broker validates tool arguments. This receipt never goes through a write tool.
          const parsed = prepareKnowledgeAnswer(args as z.infer<typeof knowledgeAnswerSubmission>);
          let error: string | undefined;
          let message: string | undefined;
          if (stagedAnswer) {
            error = "answer_already_staged";
          } else if (!parsed.success) {
            error = "invalid_answer_receipt";
            message = "Check the outcome and the fields allowed for this turn. For a decision, check the reading level format and fidelity to its text.";
          } else {
            const receipt = parsed.data;
            const quote = receipt.decision?.quote;
            const quoteStart = quote ? question.indexOf(quote) : -1;
            if (discussionId ? receipt.discussionQuotes === undefined : receipt.discussionQuotes !== undefined) {
              error = "invalid_answer_scope";
              message = "Supply discussionQuotes only for an attached discussion. Use an empty list if no quote answers it.";
            } else if (receipt.missing && (!question.includes(receipt.missing) ||
              (receipt.claims.length > 0 && receipt.missing === question.trim()))) {
              error = "invalid_answer_coverage";
              message = "Copy only the specific unanswered phrase. If the selected evidence answers the whole question, omit missing.";
            } else if (quote && (quoteStart < 0 || question.indexOf(quote, quoteStart + 1) >= 0)) {
              error = "invalid_decision_passage";
              message = "Copy one unique, exact decision passage from the saved user message.";
            } else if ((discussionId && !readDiscussion)
              || receipt.discussionQuotes?.some(quote => !readQuotes.has(quote))
              || [...receipt.claims, ...(receipt.decision?.target ? [receipt.decision.target] : [])]
                .some(claim => !readClaims.some(read => isDeepStrictEqual(read, claim)))) {
              error = "unread_answer_evidence";
              message = "Read the requested section and use only exact claim objects and quotes from that read.";
            } else {
              stagedAnswer = receipt;
            }
          }
          calls.push({ tool, ...(error ? { error } : {}) });
          return error ? { error, message } : { answerStaged: true };
        }
        if (snapshot) {
          await snapshot.check();
          signal.throwIfAborted();
          if (stagedIntake) return { error: "invalid_input", message: "Project intake is already staged." };
        }
        if ((pasteSection || budget || snapshot) && tool === "complete_intake") {
          if (exchanges && (!searchedKnowledge || !readProjectMap || exchanges.hasWork && !readProjectExchange)) {
            return { error: "incomplete_coverage", message: "Read the project map, search approved Knowledge and read every page of the selected exchanges before finishing." };
          }
          if (overview) {
            const receipt = knowledgeAgentTools.complete_intake.input.parse(args);
            if ([...proposed].some(id => !receipt.proposalIds.includes(id))) {
              return { error: "incomplete_coverage", message: "Include every project proposal receipt before completing the areas." };
            }
          }
          // SQL checkpoints the section and can apply its proposals immediately.
          // Wait for the provider's final outcome before sending this request.
          if (librarySection) {
            const { supersededProposalIds, ...section } = knowledgeAgentTools.complete_intake.input.parse(args);
            const parsed = knowledgeLibraryCheckpoint.safeParse(section);
            if (supersededProposalIds?.length || !parsed.success) return { error: "invalid_input", message: "Use one section ID and a reason free of private contact or credential details." };
            const receipt = parsed.data;
            sourceCheckpoint = receipt;
          } else if (pasteSection) pasteCheckpoint = args;
          else stagedIntake = args;
          calls.push({ tool });
          return { completionPending: true };
        }
        let projectBlobs: Array<string | null> | undefined;
        let projectTurns: Array<z.infer<typeof projectTurnAnchor> | null> | undefined;
        if (tool === "read_project_exchange" && exchanges) {
          calls.push({ tool });
          await snapshot!.check();
          const page = exchanges.read(knowledgeAgentTools.read_project_exchange.input.parse(args).offset ?? 0);
          readProjectExchange ||= page.nextOffset === null;
          return page;
        }
        if (tool === "read_project_map" && overview) {
          readProjectMap = true;
          calls.push({ tool });
          return overview.map(knowledgeAgentTools.read_project_map.input.parse(args).offset);
        }
        if (tool === "read_project_details" && overview) {
          calls.push({ tool });
          return overview.details(knowledgeAgentTools.read_project_details.input.parse(args));
        }
        if (tool === "read_code") {
          if (!snapshot || !overview) return { error: "denied_scope" };
          const local = await readCode(knowledgeAgentTools.read_code.input.parse(args), snapshot);
          if (typeof local.path === "string" && typeof local.from === "number" && typeof local.to === "number") {
            const shown = shownSpans.get(local.path) ?? [];
            shown.push({ from: local.from, to: local.to });
            shownSpans.set(local.path, shown);
            overview.observeFile(local.path, Array.isArray(local.imports) ? local.imports : []);
          }
          calls.push({ tool, ...(typeof local.error === "string" ? { error: local.error } : {}) });
          return local;
        }
        if (tool === "propose_change") {
          const proposal = knowledgeAgentTools.propose_change.input.parse(args);
          const { evidenceRefs } = proposal;
          if (overview && (!["insert", "revise", "merge", "corroborate"].includes(proposal.operation)
            || evidenceRefs.some(ref => !("codePath" in ref) && !(exchanges && "turnId" in ref))
            || proposal.operation !== "corroborate" && !proposal.levels)) {
            return { error: "invalid_input", message: "Use a Statement change with pinned project citations and prepare the cited reading levels." };
          }
          if (exchanges) {
            const kind = proposal.projectClaim;
            const hasCode = evidenceRefs.some(ref => "codePath" in ref && !("removedFrom" in ref));
            if (!kind || (kind === "current_behavior" || kind === "unimplemented_plan" || proposal.operation === "corroborate") && !hasCode
              || kind === "change" && !evidenceRefs.some(ref => "codePath" in ref)
              || kind === "participant_decision" && !evidenceRefs.some(ref => "turnId" in ref && exchanges.anchor(ref)?.role === "user")) {
              return { error: "invalid_input", message: "Classify the Statement. Cite committed code for current behavior, changes and unimplemented plans. Cite the participant's own words for a decision." };
            }
          } else if (proposal.projectClaim) {
            return { error: "invalid_input", message: "The project claim type is only available in topic learning." };
          }
          projectTurns = [];
          projectBlobs = [];
          for (const ref of evidenceRefs) {
            const turn = "turnId" in ref ? exchanges?.anchor(ref) : null;
            if ("turnId" in ref && !turn) return { error: "quote_not_in_turn", message: "Use the exact original redacted text and character interval from one turn." };
            projectTurns.push(turn ?? null);
            if (!("codePath" in ref)) { projectBlobs.push(null); continue; }
            const anchor = "removedFrom" in ref
              ? await overview?.removalEvidence(ref.codePath, ref.removedFrom, ref.quote).then(blob => blob && { blob })
              : snapshot && shownSpans.get(ref.codePath)?.some(span => span.from <= ref.from && span.to >= ref.to)
                && await codeQuoteAnchor(snapshot, ref);
            if (!anchor) {
              calls.push({ tool, error: "quote_not_in_file" });
              return { error: "quote_not_in_file", message: "Copy the exact redacted span from read_code or the complete removal reference from read_project_details." };
            }
            projectBlobs.push(anchor.blob);
          }
          if (projectBlobs.every(blob => blob === null)) projectBlobs = undefined;
          if (projectTurns.every(turn => turn === null)) projectTurns = undefined;
        }
        if (tool === "save_project_progress") {
          if (!snapshot || !overview) return { error: "denied_scope" };
          const progress = knowledgeAgentTools.save_project_progress.input.parse(args);
          if (progress.commit && progress.commit !== snapshot.commit || !overview.stage(progress.areas)) {
            return { error: "invalid_input", message: "Use changed area fingerprints from the current map after examining the area's evidence." };
          }
          args = { ...progress, commit: snapshot.commit };
        }
        const response = tool === "read_source_chunk" && pasteSection && args && typeof args === "object"
          && "sourceRevisionId" in args && args.sourceRevisionId === sourceRevisionId && !("cursor" in args)
          && (!("chunkId" in args) || args.chunkId === pasteSection.partId)
          ? pasteSection : await runTool(tool, args, projectBlobs, projectTurns);
        if (tool === "search_knowledge" && !response.error) searchedKnowledge = true;
        if (contextAnswer && tool === "read_section" && !response.error) {
          if (discussionId) {
            readDiscussion = true;
            if (Array.isArray(response.accepted)) readClaims.push(...response.accepted);
            if (Array.isArray(response.quotes)) response.quotes.forEach(quote => readQuotes.add(quote));
          } else if (Array.isArray(response.claims)) readClaims.push(...response.claims);
        }
        if (overview && tool === "propose_change" && typeof response.proposalId === "string") proposed.add(response.proposalId);
        if (tool === "complete_intake" && response.completeRequested === true) completed = true;
        if (tool === "propose_setup" && typeof response.proposalId === "string") setupProposed = true;
        const operation = args && typeof args === "object" && "operation" in args ? args.operation : undefined;
        calls.push({ tool, ...(typeof operation === "string" ? { operation } : {}), ...(typeof response.error === "string" ? { error: response.error } : {}) });
        return response;
      };
      const invokeTool = comparison ? (tool: KnowledgeAgentTool, args: unknown) => comparison.invoke(tool, args, dispatch) : dispatch;
      reply = await withKnowledgeAgentMcp(invokeTool, async (connection, invoke) => {
        const prompt = JSON.stringify(librarySection ? {
          subjectId, focusTopicId: topicId, fixedTopic: Boolean(input.data.videoDestinationId), media: part === "slides" ? "slides" : "speech",
          unitTokens: budget!.unitTokens, sessionMs: availableMs, ...editorial,
          ...(subjectInstructions && { goal: subjectInstructions.goal && redactEvidenceSecrets(subjectInstructions.goal),
            lenses: subjectInstructions.lenses?.map(lens => redactEvidenceSecrets(lens)) }),
        } : local ? {
          task: pasteSection ? "Compare this stored paste section" : projectTopic ? "Learn this project topic" : "Learn the project overview",
          subjectId, focusTopicId: topicId, sourceRevisionId, ...editorial,
          ...(projectTopic ? { topicName: redactEvidenceSecrets(projectTopic.name), exchangeCount: exchanges?.count, projectCodePending: codePending } : {}),
          ...(project ? { projectPreferences: redactEvidenceSecrets(project.policy.preferences), projectRef: redactEvidenceSecrets(project.policy.ref) } : {}),
          ...(subjectInstructions ? { goal: subjectInstructions.goal && redactEvidenceSecrets(subjectInstructions.goal),
            lenses: subjectInstructions.lenses?.map(lens => redactEvidenceSecrets(lens)) } : {}),
        } : { ...(budget ? { budget: { ...budget, sessionMs: availableMs, contextBytes: remainingContext } } : {}), ...(structuredAnswer ? {
          question,
          scope: input.data.answerScope,
          ...(discussionId ? { discussionId, goal: "Read this proposal with read_section and submit the receipt using its exact proposed or accepted evidence." } : {
            goal: contextAnswer
              ? "Classify the saved user message and use submit_answer to stage the final receipt. Search with distinct phrasing as needed and read relevant hits."
              : "Answer this question using the scoped search and exact excerpts. Search with distinct phrasing as needed. Call read_section for relevant hits. For a dated question, send the same asOf date to search_knowledge and read_section. For a current question, omit asOf. Copy each selected claim object exactly. Return JSON with outcome and claims only.",
          }),
        } : { goal: pasteSection
          ? "Compare the current stored paste section with approved Knowledge. Use read_source_chunk once to read it. Cite exact quotes from that section. Follow the stored-paste instructions and final outcome contract. Stage the smallest durable changes and call complete_intake with this part ID and its accepted proposal IDs, or a skip reason. The queue handles subsequent sections."
          : projectTopic ? "Learn the selected project topic. Compare the selected exchanges, relevant committed evidence, and approved Knowledge. Follow the Learn a project topic steps."
          : learn ? "Learn the project overview from the source: follow the Learn a project overview steps, propose cited takeaways for the changed areas, save progress, then finish with a short plain answer saying what you proposed and what remains."
          : setup ? setupOutlineVersion
            ? "Set up this subject from the source. Call propose_setup once with the goal, lenses and outline. Suggest sources separately. Complete intake with no change receipts."
            : "This is an earlier setup job. Follow the earlier setup steps."
          : answerOnly ? "Answer the question from approved Knowledge only. Complete intake with no proposals. Finish with a short plain answer."
          : discussUpdateId ? "Answer the owner's message about the pending update described in the source. Finish with a short plain answer."
          : update && part === "slides" ? "Read this source update: it is only the on-screen slide text of a talk whose speech an earlier run already read. Follow the Read a source update steps and the slide text rule, propose only what the slides add, then finish with a short plain answer."
          : update ? "Read this source update: follow the Read a source update steps, propose the smallest durable changes that its content supports, then finish with a short plain answer."
          : comparison ? (sourceKind === "topic" ? "Learn durable information only about the focused topic." : "Learn durable changes from this conversation batch.") + " "
            + (groupedComparison ? "Use the bounded scheduled comparison tools to read, compare and stage coverage."
              : scheduledComparison ? scheduledComparisonGuide : conversationComparisonGuide)
          : sourceKind === "topic" ? "Learn only durable information about the focused topic from its selected new conversation material."
          : sourceKind ? "Learn durable changes from this conversation batch. Follow each nextCursor once in order. Use the outline and focused searches to find related Knowledge. Read the full relevant results before proposing changes."
            : "Compare this pasted source with approved Knowledge and propose the smallest durable changes.",
          ...(projectTopic ? { topicName: redactEvidenceSecrets(projectTopic.name), exchangeAvailable: exchanges?.hasWork, exchangeCount: exchanges?.count, projectCodePending: codePending } : {}),
          ...(project ? { projectPreferences: project.policy.preferences, projectRef: redactEvidenceSecrets(project.policy.ref) } : {}),
          ...editorial,
          sourceKind: sourceKind ?? (project ? "local_project" : update ? "library_import" : "pasted_text"), subjectId, focusTopicId: topicId, sourceRevisionId, ...(pasteSection ? { section: { ordinal: pasteSection.ordinal,
            startByte: pasteSection.startByte, endByte: pasteSection.endByte, sourceBytes: pasteSection.sourceBytes } } : {}),
          ...(subjectInstructions ? { subjectInstructions,
            placement: "Use the accepted goal and lenses to decide what to learn. Read the current outline before proposing structural changes. Prefer existing topics and preserve their identities." } : {}),
          ...(input.data.videoDestinationId ? {
            placement: "Compare within focusTopicId. Use that exact topic for new Statements. Keep supported existing Statements in their current topics.",
          } : {}),
          ...(input.data.sourceIntakeVersion === 1 ? {
            sourceChanges: "Use insert, revise, merge, corroborate or flag_conflict. Cite exact text from the current source, within one slide when citing OCR. Read every part and record a reason for each uncovered part.",
          } : {}),
          review: input.data.sourceIntakeVersion === 1 ? "Studio applies the saved source and subject approval settings."
            : sourceKind === "watch" && conversationOnly ? "Studio applies eligible changes according to the saved approval settings. Conflicts and protected facts require review."
            : project ? "Studio applies the saved source and subject approval settings and enforces evidence authority." : "Owner review required" }) });
        if (rounds && !rounds.start(skill, prompt, knowledgeAgentMcpTools.filter(tool => sessionTools.some(name => name === tool.name)))) {
          throw new StudioJobError("knowledge_context_limit",
            `The allowance cannot hold the required ${librarySection ? "Library" : "conversation"} comparison rounds.`, false);
        }
        if (comparison && !comparison.chargePrompt(prompt)) {
          throw new StudioJobError("knowledge_context_limit", "The Knowledge prompt and completion reserve leave too little room to read the source.", false);
        }
        if ("ollama" in choice) {
          if (!budget || !pasteSection && !snapshot) throw new StudioJobError("invalid_job_payload", "Invalid local Knowledge job.", false);
          const outcome = await runOllamaKnowledge({ ...choice, tools: localTools, skill, prompt, section: pasteSection, invoke, signal,
            unitTokens: budget.unitTokens, timeLeft, authorize: snapshot?.check });
          observed.actualModel = choice.model.name;
          observed.usage = outcome.usage;
          attempt = observed;
          if (pasteSection && (!pasteCheckpoint || pasteToolError) || snapshot && !stagedIntake) {
            throw new StudioJobError("knowledge_comparison_incomplete", "The local model did not complete source coverage.", true);
          }
          return pasteSection ? "section_ready" : outcome.summary ?? "Project comparison complete.";
        }
        attempt = observed;
        return choice.adapter.generate({
          model: choice.step.model, signal, timeoutMs: availableMs, maxResultBytes: contextAnswer ? 24_000 : structuredAnswer ? 12_000 : 4000,
          prompt,
          knowledgeAgent: { ...connection, tools, skill, scheduledComparison: focusedComparison, ...(librarySection && { libraryComparison: true }) },
          jsonSchema: {},
          validate: value => {
            const text = z.string().parse(value);
            if (contextAnswer) {
              if (!stagedAnswer) throw new InvalidProviderResult("missing_answer_receipt");
              answer = stagedAnswer;
              return text;
            }
            if (structuredAnswer) {
              let parsed;
              try { parsed = knowledgeAnswerResult.safeParse(JSON.parse(text)); }
              catch { throw new StudioJobError("invalid_provider_result", "The model did not return a Knowledge answer object.", false); }
              if (!parsed.success) throw new StudioJobError("invalid_provider_result", "The model returned an invalid Knowledge answer.", false);
              answer = parsed.data;
              return text;
            }
            if (pasteSection) {
              // The agent may wrap its one status word in a label or markup ("status: section_ready"). Accept only that exact word.
              const outcome = pasteOutcome.safeParse(text.trim().replace(/^(?:status|outcome)\s*[:=-]\s*/i, "").replace(/^[`*"'_]+|[`*"'_.]+$/g, ""));
              if (pasteToolError === "unknown_tool" || outcome.data === "required_tool_unavailable") {
                throw new StudioJobError("knowledge_tool_unavailable", "A required Knowledge tool was unavailable on the paired Mac.", true);
              }
              if (pasteToolError || !outcome.success || outcome.data === "tool_error") {
                throw new StudioJobError("knowledge_tool_error", "A tool error or an incomplete agent response stopped Knowledge comparison.", true);
              }
            }
            if (setupOutlineVersion && !setupProposed) {
              throw new StudioJobError("knowledge_comparison_incomplete", "The run did not save a subject setup proposal.", false);
            }
            if (librarySection ? !sourceCheckpoint : pasteSection ? !pasteCheckpoint : !completed && !stagedIntake) {
              throw new StudioJobError("knowledge_comparison_incomplete", "The run did not complete source coverage.", Boolean(pasteSubmissionId));
            }
            return text;
          },
          onCliEvents: trace => { cli = trace; },
          onUsage: value => { observed.usage = value; },
          onActualModel: value => { observed.actualModel = value; },
        });
      }, [...sessionTools], error => {
        if (pasteSection && pasteToolErrors.has(error)) pasteToolError ??= error;
        contextLimit ??= rounds?.blocker;
        if (librarySection && (error === "transport_limit" || error === "budget_exhausted")) {
          contextLimit ??= "This Library section exceeded its tool allowance.";
        }
        if (overview && pasteToolErrors.has(error)) projectToolError ??= error;
        if (comparison && error === "transport_limit" && !stagedIntake) {
          contextLimit ??= "The comparison exhausted its tool transport allowance before recording coverage.";
        }
        if (!comparison && error === "knowledge_context_limit") contextLimit ??= "A whole unit exceeds the available context. Review the Research model and run limits.";
      }, budget && !local && !comparison ? checkContext : undefined, budget && !local && !comparison ? () => ({
        contextBytes: Math.max(0, remainingContext), timeMs: Math.max(0, Math.floor(timeLeft())), paidMicros: 0,
      }) : undefined, "ollama" in choice, topicReadBudget === undefined ? undefined : topicReadBudget + 48_000, rounds);
      if (sessionTimer?.aborted || timeLeft() <= 0) throw timeLimit();
      contextLimit ??= comparison?.blocker;
      if (contextLimit) throw new StudioJobError("knowledge_context_limit", contextLimit, false);
      if (overBudget()) throw tokenLimit();
      if (rounds && !observed.usage) throw new StudioJobError("knowledge_usage_missing",
        `The provider did not report native usage for the ${librarySection ? "Library section" : "conversation comparison"}.`, false);
      if (projectToolError) throw new StudioJobError("knowledge_project_incomplete", "A required project read failed before the overview finished.", true);
      if (stagedIntake) {
        if (overview) {
          const checkpoint = await stageOverview();
          reply = exchanges ? reply.trim() :
            `${reply.trim().slice(0, 2500)}\n\n${projectOverviewStatus(checkpoint!)}`.trim();
        }
        const response = await runTool("complete_intake", stagedIntake);
        if (response.completeRequested !== true) throw new StudioJobError("knowledge_comparison_incomplete", "Studio could not save source coverage.", false);
      }
      if (pasteSection && pasteCheckpoint && !budget) {
        context.signal.throwIfAborted();
        const response = await runTool("complete_intake", pasteCheckpoint);
        completed = response.completeRequested === true;
        if (!completed) throw new StudioJobError("knowledge_checkpoint_failed", "Studio could not save the Knowledge section checkpoint.", true);
      }
      return observed.usage;
    };
    const onStarted = (error: unknown): never => {
      context.signal.throwIfAborted();
      if (overBudget()) throw tokenLimit();
      if (budget && (timeLeft() <= 0 || error instanceof InvalidProviderResult && error.reason === "cli_timeout")) throw timeLimit();
      contextLimit ??= readComparison?.blocker;
      if (contextLimit) throw new StudioJobError("knowledge_context_limit", contextLimit, false);
      if ((librarySection || boundedConversation) && error instanceof InvalidProviderResult
        && (error.reason === "context_limit" || error.reason === "cli_output_limit")) {
        throw new StudioJobError("knowledge_context_limit", librarySection
          ? "The model could not hold this Library section."
          : "The model could not hold this conversation exchange. The saved position did not advance.", false);
      }
      if (error instanceof InvalidProviderResult) {
        failure = `invalid_provider_result: ${error.reason}`;
        throw new StudioJobError("invalid_provider_result", failure, Boolean(pasteSubmissionId));
      }
      if (error instanceof StudioJobError) {
        failure = error.code;
        throw error;
      }
      if (error instanceof KnowledgeAgentToolInventoryError) {
        throw new StudioJobError("knowledge_tool_unavailable", "The paired Mac could not load the required Knowledge tools.", false);
      }
      failure = "knowledge_comparison_failed";
      throw new StudioJobError("knowledge_comparison_failed", "The paired Mac could not finish the Knowledge agent session.", Boolean(pasteSubmissionId));
    };
    let result: { provider: string; model?: string; value: NativeUsage | null } | null = null;
    let localUnavailable: StudioJobError | undefined;
    try {
      if (candidatePlan?.success) {
        for (const candidate of candidates) {
          if (candidate.deviceId !== undefined && candidate.deviceId !== deps.deviceId) break;
          if (candidate.kind === "device_ollama") {
            const choice = projectOllama ?? ollamaRoute(candidate);
            const signal = AbortSignal.any([context.signal, AbortSignal.timeout(Math.max(1, Math.floor(timeLeft())))]);
            try { choice.model = await choice.ollama.admit(choice.model, signal); }
            catch (error) {
              if (!(error instanceof StudioJobError) || error.code !== "local_model_unavailable") throw error;
              localUnavailable = error;
              continue;
            }
            try { result = { provider: "ollama", model: choice.model.name, value: await runAttempt(choice) }; }
            catch (error) {
              if (error instanceof OllamaInitialContextLimit) localUnavailable = error;
              else onStarted(error);
            }
          } else if (!localOnly) {
            const step = localRoute({ payload: { route: { candidates: [candidate] } } }, { deviceId: deps.deviceId })?.steps[0];
            if (!step) break;
            result = await runLocalRoute([step], deps, context.signal, (adapter, step) => runAttempt({ adapter, step }), onStarted);
          }
          if (result) break;
        }
      } else if (route) {
        let eligible = route.steps;
        if (exchanges?.hasWork && exchanges.bytes > 64_000) {
          eligible = [];
          for (const step of route.steps) {
            projectSignal.throwIfAborted();
            const reported = await projectRead(async () => deps.adapter(step.provider).knowledgeContextBytes?.(step.model, projectSignal));
            const bytes = typeof reported === "number" && Number.isSafeInteger(reported) ? Math.min(maxProjectExchangeBytes, reported) : 64_000;
            if (exchanges.bytes <= bytes) { eligible.push(step); topicContext.set(step.provider, bytes); }
          }
        }
        if (budget && exchanges?.hasWork && exchanges.bytes >= budget.unitTokens - projectSkillBytes - 8_000) {
          throw new StudioJobError("knowledge_context_limit", "The whole exchange exceeds the current run allowance. Its position has not advanced.", false);
        }
        if (!eligible.length && exchanges?.hasWork) throw new StudioJobError("knowledge_exchange_too_large",
          `The whole exchange requires ${exchanges.bytes.toLocaleString("en-US")} context bytes. No eligible model can read it. Its position has not advanced.`, false);
        result = await runLocalRoute(eligible, deps, context.signal, (adapter, step) => runAttempt({ adapter, step }), onStarted);
      }
      // SQL checks the same grant and lease again when completing the job.
      if (result) await snapshot?.check();
    } catch (error) {
      if (error instanceof StudioJobError) error.knowledgeUsage = readKnowledgeFailureUsage(attempt);
      if (sourceKind === "watch" && meteredConversation && !context.signal.aborted && error instanceof StudioJobError
        && ["knowledge_context_limit", "knowledge_token_limit", "knowledge_time_limit"].includes(error.code)) {
        failure = error.code;
        await deps.conversationRecovery?.reduce(job);
      }
      throw error;
    } finally {
      const diagnostics = cli?.events.filter(event => event.diagnostic);
      const eventTrace = failure ? cli : diagnostics?.length && cli ? { count: cli.count, events: diagnostics } : undefined;
      deps.trace?.({ jobId: job.id, calls, ...(eventTrace && { cli: eventTrace }), ...(failure && { failure }) });
    }
    if (!result && localOnly) throw localUnavailable ?? new StudioJobError("local_model_unavailable",
      "Select an installed Research model on the authorized Mac and disable Ollama cloud features.", false);
    if (!result) throw localUnavailable ?? new StudioJobError("subscription_capacity", "No admitted subscription was ready for Knowledge comparison.", false);
    if (snapshot) reply = redactEvidenceSecrets(reply);
    return { knowledgeAgent: true, capability, ...(snapshot && { projectPass: true }), provider: result.provider, model: result.model ?? "native-default",
      ...(budget ? { actualModel: attempt?.actualModel ?? null, ...(pasteCheckpoint ? { pasteCheckpoint } : {}), ...(sourceCheckpoint ? { sourceCheckpoint } : {}) } : {}),
      usage: result.value, wallMs: Date.now() - started,
      ...(answer ? { answer } : (discussUpdateId || answerOnly) && reply.trim() ? { reply: reply.trim().slice(0, 3000) } : {}) };
  };
}
