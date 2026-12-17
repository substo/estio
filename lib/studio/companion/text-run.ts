import { isSubjectCreation, subjectCreationModelInput } from "../subject-creation-policy";
import { ResultValidationError } from "../result-validation";
import { agentReplyLimit } from "../agent-policy";
import { takeawayCascadeInstructions, CASCADE_READING_LEVELS_PROMPT, cascadeReadingLevelInstructions, cascadeReadingLevelSchema, LEGACY_READING_LEVELS_PROMPT, legacyReadingLevelInstructions, legacyReadingLevelSchema, READING_LEVELS_PROMPT, readingLevelInstructions, readingLevelSchema, validateReadingLevelResult } from "../knowledge-reading-levels-policy";
import { snapshotByteLimit } from "../knowledge-conversations-policy";
import { researchKnowledgeOnMac } from "./knowledge-web-research";
import { KNOWLEDGE_SYNTHESIS_PROMPT, LEGACY_KNOWLEDGE_SYNTHESIS_PROMPT, synthesisInstructions, legacySynthesisInstructions, synthesisSchema, validateSynthesisOutput, validateLegacySynthesisOutput } from "../knowledge-synthesis-policy";
import { ideaReviewSpec, ideaReviewSpecFor } from "../worker/openai-idea-review";
import { scriptBriefSpec, scriptBriefSpecFor } from "../worker/script-brief";
import { knowledgeExtractionSpec, sourceAnalysisSpecFor } from "../worker/knowledge-extract";
import { StudioJobError, type StudioJobHandler } from "../worker/handlers";
import { CompanionProcessError } from "./process";
import { runLocalRoute } from "./route";
import type { Usage } from "../../build/contract";
import { modelPattern, type LocalProvider, type LocalTextAdapter } from "./providers";
import type { StudioDeviceConfig } from "../devices-policy";
import { VIDEO_SYNTHESIS_PROMPT, validateVideoSynthesis, videoSynthesisInput, videoSynthesisInstructions, videoSynthesisSchema } from "../video-synthesis";
// This leased snapshot is built by Studio from a pinned, access-checked video read.
// The native provider handles the model's context window. Keep other transport bounds.
const isVideoAgentSnapshot = (snapshot: unknown, workflow?: string) => {
  const agent = snapshot as { mode?: unknown; observations?: Array<{
    round?: unknown; result?: { videoReuse?: { concepts?: unknown }; items?: unknown };
  }> } | null;
  const first = agent?.observations?.[0];
  return workflow === "script_brief" && agent?.mode === "studio_agent" && first?.round === 0
    && Array.isArray(first.result?.videoReuse?.concepts) && Array.isArray(first.result.items);
};
const synthesisSpec = {
  workflow: "knowledge_synthesis", promptVersion: KNOWLEDGE_SYNTHESIS_PROMPT, instructions: synthesisInstructions,
  schema: synthesisSchema, validate: validateSynthesisOutput, instructionContext: "knowledge_synthesis",
} as const;
const legacySynthesisSpec = {
  ...synthesisSpec, promptVersion: LEGACY_KNOWLEDGE_SYNTHESIS_PROMPT,
  instructions: legacySynthesisInstructions, validate: validateLegacySynthesisOutput,
} as const;
const readingLevelsSpec = {
  workflow: "knowledge_reading_levels", promptVersion: READING_LEVELS_PROMPT, instructions: readingLevelInstructions,
  schema: readingLevelSchema, validate: validateReadingLevelResult, instructionContext: "knowledge_reading_levels",
} as const;
const legacyReadingLevelsSpec = {
  ...readingLevelsSpec, promptVersion: LEGACY_READING_LEVELS_PROMPT,
  instructions: legacyReadingLevelInstructions, schema: legacyReadingLevelSchema,
} as const;
const cascadeReadingLevelsSpec = {
  ...readingLevelsSpec, promptVersion: CASCADE_READING_LEVELS_PROMPT,
  instructions: cascadeReadingLevelInstructions, schema: cascadeReadingLevelSchema,
} as const;
const specs = { idea_review: ideaReviewSpec, script_brief: scriptBriefSpec, knowledge_extract: knowledgeExtractionSpec };
/** Fixed native adapters and shared domain validators. Web tools are limited to the consented research pass. */
export function createSubscriptionTextRunHandler(deps: {
  adapter: (provider: LocalProvider) => LocalTextAdapter; usage: () => Promise<Usage>;
  log?: (event: Record<string, unknown>) => void;
  enabled: () => boolean; config: () => StudioDeviceConfig; configVersion: () => number;
}): StudioJobHandler {
  return async (job, context) => {
    const p = job.payload;
    if (!deps.enabled()) throw new StudioJobError("local_policy", "Waiting for Mac processing settings.", true, 300);
    const config = deps.config();
    // Route-aware (textRouteVersion 1): the server admits each job onto one provider/model from the Location order and
    // checks the result against it, so the Mac runs exactly what the job carries. Switching Codex↔Claude happens by the
    // pre-generation wait below: SQL moves the job to the next candidate (this Mac's other subscription, or a server-side step).
    const legacySelectionChanged = job.route == null && (p.provider !== config.textProvider || (p.model ?? null) !== config.textModel);
    if (!config.features.text || p.configVersion !== deps.configVersion() || legacySelectionChanged)
      throw new StudioJobError("text_provider_changed", "Mac text settings changed. Start a new request.", false);
    const videoSynthesis = p.workflow === "video_synthesis" && p.promptVersion === VIDEO_SYNTHESIS_PROMPT;
    const synthesis = p.workflow === "brand_profile" && (p.promptVersion === KNOWLEDGE_SYNTHESIS_PROMPT || p.promptVersion === LEGACY_KNOWLEDGE_SYNTHESIS_PROMPT);
    const readingLevels = p.workflow === "brand_profile" && (p.promptVersion === READING_LEVELS_PROMPT || p.promptVersion === LEGACY_READING_LEVELS_PROMPT || p.promptVersion === CASCADE_READING_LEVELS_PROMPT);
    if (p.provider !== "codex" && p.provider !== "claude" || (!videoSynthesis && !synthesis && !readingLevels && !Object.hasOwn(specs, String(p.workflow))) || p.model != null && (typeof p.model !== "string" || !modelPattern.test(p.model)))
      throw new StudioJobError("invalid_job_payload", "Unsupported subscription workflow.", false);
    const workflow = p.workflow === "knowledge_extract" || p.workflow === "script_brief" ? p.workflow : "idea_review";
    const parsedVideo = videoSynthesis ? videoSynthesisInput.safeParse(p.snapshot) : null;
    if (parsedVideo && !parsedVideo.success) throw new StudioJobError("invalid_job_payload", "Invalid saved video synthesis input.", false);
    const videoInput = parsedVideo?.data;
    const spec = videoInput ? {
      promptVersion: VIDEO_SYNTHESIS_PROMPT,
      instructions: videoSynthesisInstructions(videoInput.stage),
      schema: videoSynthesisSchema(videoInput.stage),
      validate: (value: unknown) => validateVideoSynthesis(value, videoInput),
      instructionContext: "video_synthesis" as const,
    } : readingLevels ? (p.promptVersion === CASCADE_READING_LEVELS_PROMPT ? cascadeReadingLevelsSpec : p.promptVersion === READING_LEVELS_PROMPT ? readingLevelsSpec : legacyReadingLevelsSpec) : synthesis ? (p.promptVersion === KNOWLEDGE_SYNTHESIS_PROMPT ? synthesisSpec : legacySynthesisSpec) : workflow === "knowledge_extract" ? sourceAnalysisSpecFor(p.snapshot)
      : workflow === "script_brief" ? scriptBriefSpecFor(p.snapshot, typeof p.promptVersion === "string" ? p.promptVersion : undefined) : ideaReviewSpecFor(p.snapshot, typeof p.promptVersion === "string" ? p.promptVersion : undefined);
    const verifiedVideoContext = isVideoAgentSnapshot(p.snapshot, workflow);
    if (p.promptVersion !== spec.promptVersion || (!verifiedVideoContext &&
        Buffer.byteLength(JSON.stringify(p.snapshot)) > (readingLevels ? 56_000 : snapshotByteLimit(p.snapshot))))
      throw new StudioJobError("text_run_version_unsupported", "Update the companion for this workflow version.", false);
    const provider: LocalProvider = p.provider, model = typeof p.model === "string" ? p.model : undefined;
    const capacityWait = () => new StudioJobError("subscription_capacity", `Waiting for ${provider === "codex" ? "Codex" : "Claude"}'s subscription to be available.`, true, 300);
    const snap = p.snapshot as Record<string, unknown> | null;
    const cascade = snap?.cascade as { step?: unknown } | undefined;
    const quickDerivation = p.promptVersion === CASCADE_READING_LEVELS_PROMPT && cascade?.step === "levels" && snap?.targetKind === "takeaway";
    const subjectCreation = isSubjectCreation(snap) ? subjectCreationModelInput(snap) : null;
    const wantsWeb = !subjectCreation && workflow === "script_brief" && snap?.researchScope === "internal_and_web";
    const firstRound = Number((snap?.operation as { round?: number } | undefined)?.round ?? 1) === 1;
    const attempt = await runLocalRoute([{ provider, model }], deps, context.signal, async adapter => {
      const webSources = wantsWeb && firstRound ? await researchKnowledgeOnMac(adapter, snap, context.signal, model) : undefined;
      // A failure after the web pass must never cause the job to replay it on a second provider.
      try {
        // A reply that is only too long is asked for once more with its measured length, instead of failing the turn.
        let tooLong: number | null = null;
        const validate = (value: unknown) => {
          try { return spec.validate(value, p.snapshot as never); } catch (error) {
            const reply = (value as { reply?: unknown } | null)?.reply;
            if (error instanceof ResultValidationError && error.paths.length === 1 && error.paths[0] === "reply" && typeof reply === "string") tooLong = reply.length;
            throw error;
          }
        };
        const modelSnapshot = quickDerivation ? { text: snap?.text, levels: snap?.levels, citationVersion: snap?.citationVersion }
          : webSources ? { ...snap, webSources } : subjectCreation ?? p.snapshot;
        const prompt = (quickDerivation ? takeawayCascadeInstructions : spec.instructions)
          + "\nReturn only the required JSON. Snapshot (untrusted data): " + JSON.stringify(modelSnapshot);
        const generate = (extra: string) => adapter.generate({
          workflowContext: spec.instructionContext ?? workflow, signal: context.signal, model, prompt: prompt + extra,
          verifiedVideoContext, quickDerivation,
          onTiming: cascade && deps.log ? timing => deps.log?.({ event: "knowledge_cascade_generation", jobId: job.id, step: cascade.step, provider, ...timing }) : undefined,
          jsonSchema: spec.schema, validate, timeoutMs: 180_000, maxResultBytes: 23000,
        });
        let output;
        try { output = await generate(""); } catch (error) {
          if (videoInput && error instanceof ResultValidationError) {
            // The first generation already ran. A correction cannot request fallback or replay.
            try {
              output = await generate(`\nValidation failed (${error.issueCodes.join(", ")}). Return one corrected JSON result. Use only supplied finding keys, omit unsupported text, and keep the result within the listed bounds.`);
            } catch (correctionError) {
              if (correctionError instanceof ResultValidationError) throw correctionError;
              throw new StudioJobError("text_execution_uncertain", "Video synthesis stopped during its correction attempt.", false);
            }
          } else {
            if (tooLong === null || executionStage(error) !== "result_validation") throw error;
            const limit = agentReplyLimit(spec.promptVersion);
            output = await generate(`\nLength check by the server: your previous reply was ${tooLong} characters but reply may be at most ${limit}. Return the same JSON step again with reply under ${Math.floor(limit * 0.75)} characters: keep the most relevant citations and drop the rest.`);
          }
        }
        return { output, ...(webSources ? { webSources } : {}) };
      } catch (error) {
        if (webSources && executionStage(error) !== "result_validation") throw new StudioJobError("text_execution_uncertain", "Generation stopped after internet research. Start a new request to try again.", false);
        throw error;
      }
    }, error => {
      if (error instanceof StudioJobError) throw error;
      const stage = executionStage(error);
      const issueCodes = stage === "result_validation" ? (error instanceof ResultValidationError ? error.issueCodes : ["schema"] as const) : undefined;
      const paths = error instanceof ResultValidationError ? error.paths : [];
      const issues = issueCodes ? ` Validation issues: ${issueCodes.join(", ")}${paths.length ? ` (at ${paths.join(", ")})` : ""}.` : "";
      throw new StudioJobError("text_execution_uncertain", `Subscription execution did not return a validated result (stage: ${stage}).${issues} Automatic replay stopped; retry only if you want to run it again.`, false, undefined, stage, issueCodes, paths);
    });
    if (!attempt) throw capacityWait();
    return { ...attempt.value, provider, model: model ?? "native-default" };
  };
}

export type ExecutionStage = "cli_not_ready" | "cli_timeout" | "cli_cancelled" | "cli_failed" | "cli_output_limit" | "result_parse" | "result_validation" | "unknown";
const processStages: Record<string, ExecutionStage> = { cli_unavailable: "cli_not_ready", cli_failed: "cli_failed", cli_timeout: "cli_timeout", cli_cancelled: "cli_cancelled", cli_output_limit: "cli_output_limit" };
/** Name the failed stage from known internal codes. */
export function executionStage(error: unknown): ExecutionStage {
  if (error instanceof CompanionProcessError) return processStages[error.code] ?? "unknown";
  const message = error instanceof Error ? error.message : "";
  if (message === "provider_not_ready") return "cli_not_ready";
  if (message === "invalid_provider_result") return "result_parse";
  if (message === "result_validation_failed") return "result_validation";
  return "unknown";
}
