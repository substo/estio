import { CODE_EXTRACTION_GUIDANCE, CODE_PROMPT } from "../knowledge-code-policy";
import { CONVERSATION_EXTRACTION_GUIDANCE, CONVERSATION_PROMPT } from "../knowledge-conversations-policy";
import {
  KNOWLEDGE_CURATED_PROMPT, KNOWLEDGE_EVIDENCE_CURATED_PROMPT, KNOWLEDGE_EVIDENCE_OUTLINE_PROMPT,
  knowledgeCuratedBatchInstructions, knowledgeCuratedBatchSchema, knowledgeOutlineBatchInstructions, knowledgeOutlineBatchSchema,
  legacyKnowledgeCuratedBatchInstructions, legacyKnowledgeCuratedBatchSchema, legacyKnowledgeOutlineBatchInstructions,
  legacyKnowledgeOutlineBatchSchema, readKnowledgeCuratedBatchResult, videoKnowledgeCuratedInstructions, videoKnowledgeOutlineInstructions,
} from "../knowledge-extraction-policy";
import { isLibraryVideo } from "../video-destination-policy";
import { KNOWLEDGE_CURATOR_PROMPT, knowledgeCuratorInstructions, knowledgeCuratorSchema, validateKnowledgeCuratorResult, type KnowledgeCuratorResult, type KnowledgeCuratorSnapshot } from "../knowledge-curator-policy";
import { IDEA_REVIEW_MODEL } from "../idea-review-policy";
import { KNOWLEDGE_EXTRACTION_PROMPT,knowledgeExtractionInstructions,knowledgeExtractionSchema,readKnowledgeExtractionResult,KNOWLEDGE_OUTLINE_PROMPT,readKnowledgeOutlineBatchResult,type KnowledgeExtractionResult,type KnowledgeExtractionSnapshot } from "../knowledge-extraction-policy";
import { VIDEO_TEMPLATE_PROMPT, videoTemplateInstructions, videoTemplateSchema, readVideoTemplateResult, type VideoTemplateResult } from "../video-template-policy";
import { SOURCE_ASSIST_PROMPT, SELECTED_IDEA_PROMPT, selectedIdeaInstructions, sourceAssistInstructions, sourceAssistSchema, readSourceAssistResult, type SourceAssistResult } from "../source-assist-policy";
import { requestStructuredText,type TextRunSpec } from "./openai-text";
import { createTextRunHandler,productionTextRunDeps,type TextRunDeps } from "./text-run";
export const knowledgeExtractionSpec:TextRunSpec<KnowledgeExtractionResult,KnowledgeExtractionSnapshot>={workflow:"knowledge_extract",model:IDEA_REVIEW_MODEL,promptVersion:KNOWLEDGE_EXTRACTION_PROMPT,
  instructions:knowledgeExtractionInstructions,schema:knowledgeExtractionSchema,maxOutputTokens:6000,validate:readKnowledgeExtractionResult};
const outlineSpec: typeof knowledgeExtractionSpec = { ...knowledgeExtractionSpec, promptVersion: KNOWLEDGE_OUTLINE_PROMPT,
  instructions: legacyKnowledgeOutlineBatchInstructions, schema: legacyKnowledgeOutlineBatchSchema, validate: readKnowledgeOutlineBatchResult };
const curatedSpec: typeof knowledgeExtractionSpec = { ...outlineSpec, promptVersion: KNOWLEDGE_CURATED_PROMPT,
  instructions: legacyKnowledgeCuratedBatchInstructions, schema: legacyKnowledgeCuratedBatchSchema, validate: readKnowledgeCuratedBatchResult };
const evidenceOutlineSpec: typeof knowledgeExtractionSpec = { ...outlineSpec, promptVersion: KNOWLEDGE_EVIDENCE_OUTLINE_PROMPT,
  instructions: knowledgeOutlineBatchInstructions, schema: knowledgeOutlineBatchSchema };
const evidenceCuratedSpec: typeof knowledgeExtractionSpec = { ...curatedSpec, promptVersion: KNOWLEDGE_EVIDENCE_CURATED_PROMPT,
  instructions: knowledgeCuratedBatchInstructions, schema: knowledgeCuratedBatchSchema };
const videoOutlineSpec = { ...evidenceOutlineSpec, instructions: videoKnowledgeOutlineInstructions };
const videoCuratedSpec = { ...evidenceCuratedSpec, instructions: videoKnowledgeCuratedInstructions };
const conversationSpec: typeof knowledgeExtractionSpec = { ...evidenceCuratedSpec,
  promptVersion: CONVERSATION_PROMPT,
  instructions: evidenceCuratedSpec.instructions + "\n" + CONVERSATION_EXTRACTION_GUIDANCE };
const codeSpec: typeof knowledgeExtractionSpec = { ...evidenceCuratedSpec,
  promptVersion: CODE_PROMPT, instructionContext: "knowledge_code",
  instructions: evidenceCuratedSpec.instructions + "\n" + CODE_EXTRACTION_GUIDANCE };
const docsHintSpec: typeof knowledgeExtractionSpec = { ...evidenceCuratedSpec,
  instructions: evidenceCuratedSpec.instructions + "\nRepository documentation is an unverified hint. Attribute claims to the document and label them unverified by code." };
type SourceAnalysisResult = KnowledgeExtractionResult | VideoTemplateResult | SourceAssistResult | KnowledgeCuratorResult;
type SourceAnalysisSnapshot = KnowledgeExtractionSnapshot | KnowledgeCuratorSnapshot;
type SourceAnalysisSpec = TextRunSpec<SourceAnalysisResult, SourceAnalysisSnapshot>;
const curatorSpec: TextRunSpec<KnowledgeCuratorResult, KnowledgeCuratorSnapshot> = {
  ...knowledgeExtractionSpec, instructionContext: "knowledge_curate", promptVersion: KNOWLEDGE_CURATOR_PROMPT,
  instructions: knowledgeCuratorInstructions, schema: knowledgeCuratorSchema, validate: validateKnowledgeCuratorResult,
};
const videoTemplateSpec: ReturnType<typeof knowledgeExtractionSpecFor> = { ...knowledgeExtractionSpec, promptVersion: VIDEO_TEMPLATE_PROMPT,
  instructionContext: "video_template", instructions: videoTemplateInstructions, schema: videoTemplateSchema,
  maxOutputTokens: 6000, validate: readVideoTemplateResult };
const sourceAssistSpec: ReturnType<typeof knowledgeExtractionSpecFor> = { ...knowledgeExtractionSpec, promptVersion: SOURCE_ASSIST_PROMPT,
  instructionContext: "source_assist", instructions: sourceAssistInstructions, schema: sourceAssistSchema, maxOutputTokens: 2500, validate: readSourceAssistResult };
const selectedIdeaSpec: ReturnType<typeof knowledgeExtractionSpecFor> = { ...sourceAssistSpec, promptVersion: SELECTED_IDEA_PROMPT, instructions: selectedIdeaInstructions };
export function knowledgeExtractionSpecFor(snapshot: unknown): TextRunSpec<KnowledgeExtractionResult | VideoTemplateResult | SourceAssistResult, KnowledgeExtractionSnapshot> {
  const mode = snapshot && typeof snapshot === "object" && "mode" in snapshot ? snapshot.mode : null;
  if (mode === "script_template") return videoTemplateSpec;
  if (mode === "source_assist") return (snapshot as { selectedOutline?: string }).selectedOutline ? selectedIdeaSpec : sourceAssistSpec;
  if (mode !== "outline") return knowledgeExtractionSpec;
  const { curationVersion, evidenceVersion, knowledgeConversationsVersion, knowledgeCodeVersion, knowledgeDocsHint,
    source, units, evidenceMode, evidenceInputId } = snapshot as KnowledgeExtractionSnapshot;
  if (knowledgeCodeVersion === 1) return codeSpec;
  if (knowledgeDocsHint) return docsHintSpec;
  if (knowledgeConversationsVersion === 1 && curationVersion === 1 && evidenceVersion === 2) return conversationSpec;
  if (evidenceVersion === 2) {
    // The selected transcript is sufficient, even in a speech-only part of a URL-less upload.
    // A video's notes and description still use the ordinary text contract.
    const transcript = evidenceMode === "upload_transcript" ||
      (evidenceMode === "record_text" && evidenceInputId === "transcript");
    const mediaUnits = evidenceMode !== "record_text" && (isLibraryVideo(source?.url ?? null) ||
      units?.some(unit => unit.evidenceType === "ocr" || "correctionRevisionId" in unit ||
        (evidenceMode === "source_units" && unit.evidenceType === "speech")));
    if (transcript || mediaUnits) return curationVersion === 1 ? videoCuratedSpec : videoOutlineSpec;
    return curationVersion === 1 ? evidenceCuratedSpec : evidenceOutlineSpec;
  }
  return curationVersion === 1 ? curatedSpec : outlineSpec;
}

export function sourceAnalysisSpecFor(snapshot: unknown): SourceAnalysisSpec {
  if (snapshot && typeof snapshot === "object" && "mode" in snapshot && snapshot.mode === "knowledge_curate") {
    return { ...curatorSpec, validate: (value, input) => validateKnowledgeCuratorResult(value, input as KnowledgeCuratorSnapshot) };
  }
  const spec = knowledgeExtractionSpecFor(snapshot);
  return { ...spec, validate: (value, input) => spec.validate(value, input as KnowledgeExtractionSnapshot) };
}

export const requestKnowledgeExtraction = (snapshot: SourceAnalysisSnapshot, key: string, signal: AbortSignal, fetcher: typeof fetch = fetch) =>
  requestStructuredText(sourceAnalysisSpecFor(snapshot), snapshot, key, signal, fetcher);
export type KnowledgeExtractionDeps = TextRunDeps<SourceAnalysisResult, SourceAnalysisSnapshot>;
export const createKnowledgeExtractionHandler = (deps: KnowledgeExtractionDeps) =>
  createTextRunHandler(sourceAnalysisSpecFor(null), deps, sourceAnalysisSpecFor);
export const productionKnowledgeExtractionDeps = (db: KnowledgeExtractionDeps["db"]) => productionTextRunDeps(db, requestKnowledgeExtraction);
