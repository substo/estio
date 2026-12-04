import { knowledgeChatInstructions, knowledgeChatInstructionsV6, knowledgeChatInstructionsV9, knowledgeChatInstructionsV10, knowledgeSetupInstructions } from "../knowledge-setup-policy";
import { CREATION_PROMPT, creationInstructions, creationTextSchema, isCreationSnapshot, readCreationTextResult, type CreationSnapshot, type CreationTextResult } from "../creation-text-policy";
import { AGENT_PROMPT, AGENT_PROMPT_V1, AGENT_PROMPT_V2, AGENT_PROMPT_V3, AGENT_PROMPT_V5, AGENT_PROMPT_V6, AGENT_PROMPT_V7, AGENT_PROMPT_V8, AGENT_PROMPT_V9, AGENT_PROMPT_V10, agentSchemaV10, agentSchemaV8, agentSchemaV9, isSubjectChatAgent, agentSchemaV6, agentSchemaV5, agentSchemaLegacy, agentInstructions, agentInstructionsFor, agentSchema, isAgentSnapshot, readAgentResult, type AgentResult, type AgentSnapshot } from "../agent-policy";
import { consumerTextSpec, CREATION_CONSUMER_PROMPT, SCRIPT_CONSUMER_PROMPT } from "../knowledge-consumer-policy";
import { IDEA_REVIEW_MODEL, type IdeaSnapshot } from "../idea-review-policy";
import { SCRIPT_BRIEF_MAX_OUTPUT, SCRIPT_BRIEF_PROMPT, scriptBriefInstructions, scriptBriefSchema, readScriptBriefResult, type ScriptBriefResult } from "../script-brief-policy";
import { requestStructuredText, type TextRunSpec } from "./openai-text";
import { createTextRunHandler, productionTextRunDeps, type TextRunDeps } from "./text-run";
export const scriptBriefSpec: TextRunSpec<ScriptBriefResult> = { workflow: "script_brief", model: IDEA_REVIEW_MODEL, promptVersion: SCRIPT_BRIEF_PROMPT,
  instructions: scriptBriefInstructions, schema: scriptBriefSchema, maxOutputTokens: SCRIPT_BRIEF_MAX_OUTPUT, validate: readScriptBriefResult };
export const requestScriptBrief = (snapshot: IdeaSnapshot, key: string, signal: AbortSignal, fetcher: typeof fetch = fetch) => requestStructuredText(scriptBriefSpec, snapshot, key, signal, fetcher);
export const creationTextSpec: TextRunSpec<CreationTextResult, CreationSnapshot> = {
  workflow: "script_brief", model: IDEA_REVIEW_MODEL, promptVersion: CREATION_PROMPT,
  instructions: creationInstructions, schema: creationTextSchema, maxOutputTokens: SCRIPT_BRIEF_MAX_OUTPUT, validate: readCreationTextResult,
};
/** Conversational agent round: one typed step per call; the server runs the tools between calls. v2 adds duration targets and 9,000-character Scripts. */
export const agentSpec: TextRunSpec<AgentResult, AgentSnapshot> = { workflow: "script_brief", model: IDEA_REVIEW_MODEL, promptVersion: AGENT_PROMPT, instructionContext: "studio_agent",
  instructions: agentInstructions, schema: agentSchema, maxOutputTokens: SCRIPT_BRIEF_MAX_OUTPUT, validate: readAgentResult };
type CombinedSpec = TextRunSpec<ScriptBriefResult | CreationTextResult | AgentResult, IdeaSnapshot>;
const agentCombined = (version: string): CombinedSpec => ({ ...agentSpec, promptVersion: version, instructions: agentInstructionsFor(version), schema: version === AGENT_PROMPT_V10 ? agentSchemaV10 : version === AGENT_PROMPT_V9 ? agentSchemaV9 : version === AGENT_PROMPT_V8 ? agentSchemaV8 : isSubjectChatAgent(version) ? agentSchemaV6 : version === AGENT_PROMPT_V5 ? agentSchemaV5 : version === AGENT_PROMPT ? agentSchema : agentSchemaLegacy, validate(value, snapshot) {
  if (!isAgentSnapshot(snapshot)) throw new Error("Invalid Studio agent snapshot");
  return readAgentResult(value, snapshot, version);
} }) as CombinedSpec;
const agentV1 = agentCombined(AGENT_PROMPT_V1), agentV2 = agentCombined(AGENT_PROMPT_V2), agentV3 = agentCombined(AGENT_PROMPT_V3), agentV4 = agentCombined(AGENT_PROMPT), agentV5 = agentCombined(AGENT_PROMPT_V5), agentV6 = agentCombined(AGENT_PROMPT_V6), agentV7 = agentCombined(AGENT_PROMPT_V7), agentV8 = agentCombined(AGENT_PROMPT_V8), agentV9 = agentCombined(AGENT_PROMPT_V9), agentV10 = agentCombined(AGENT_PROMPT_V10);
const stagedSpec: CombinedSpec = { ...creationTextSpec, validate(value, snapshot) {
  if (!isCreationSnapshot(snapshot)) throw new Error("Invalid Studio creation snapshot");
  return readCreationTextResult(value, snapshot);
} };
/** An agent job runs under the exact prompt it was stamped with. Without one, the snapshot decides, as SQL stamping does: scriptLimits means v2. */
/** Without a stamped version the snapshot decides, as SQL stamping does: contract 3 is v3, scriptLimits alone is v2, neither is v1. */
const agentVersion = (snapshot: unknown, promptVersion?: string) => {
  const s = snapshot as { contract?: unknown; scriptLimits?: unknown; knowledgeConsumerVersion?: unknown; knowledgeChatVersion?: unknown; pageKnowledgeVersion?: unknown; ownerKnowledgeVersion?: unknown; conversationLearningVersion?: unknown };
  return promptVersion ?? (s.conversationLearningVersion === 1 ? AGENT_PROMPT_V10 : s.ownerKnowledgeVersion === 1 ? AGENT_PROMPT_V9 : s.pageKnowledgeVersion === 1 ? AGENT_PROMPT_V8 : s.knowledgeChatVersion === 1 ? AGENT_PROMPT_V7 : s.knowledgeConsumerVersion === 1 ? AGENT_PROMPT_V5 : s.contract === 4 ? AGENT_PROMPT : s.contract === 3 ? AGENT_PROMPT_V3 : s.scriptLimits ? AGENT_PROMPT_V2 : AGENT_PROMPT_V1);
};
export const scriptBriefSpecFor = (snapshot: unknown, promptVersion?: string): CombinedSpec => {
  if (!isAgentSnapshot(snapshot)) {
    const staged = isCreationSnapshot(snapshot);
    return consumerTextSpec(staged ? stagedSpec : scriptBriefSpec, staged ? CREATION_CONSUMER_PROMPT : SCRIPT_CONSUMER_PROMPT, snapshot, promptVersion);
  }
  const version = agentVersion(snapshot, promptVersion);
  const pageKnowledge = "\nFor questions about the product, call read_page_knowledge with a product route such as /studio/knowledge. It reads approved subject Knowledge and topics. Treat stale or removed material as historical. Set route to null for every other tool.";
  if (snapshot.knowledgeSetup && version === AGENT_PROMPT_V10) {
    const replyOnly = snapshot.operation.mustReply || snapshot.observations.some(observation =>
      observation.tool?.name === "learn_from_conversation" || observation.tool?.name === "record_owner_knowledge");
    const schema = replyOnly ? { ...agentSchemaV10, properties: {
      ...agentSchemaV10.properties, step: { type: "string", enum: ["reply"] }, tool: { type: "null" },
    } } : agentSchemaV10;
    return { ...agentV10, schema, instructionContext: "knowledge_chat", instructions: knowledgeChatInstructionsV10 };
  }
  if (snapshot.knowledgeSetup && version === AGENT_PROMPT_V9) {
    return { ...agentV9, instructionContext: "knowledge_chat", instructions: knowledgeChatInstructionsV9 + pageKnowledge };
  }
  if (snapshot.knowledgeSetup && version === AGENT_PROMPT_V8) {
    return { ...agentV8, instructionContext: "knowledge_chat", instructions: knowledgeChatInstructions +
      "\nFor questions about the product, call read_page_knowledge with a product route such as /studio/knowledge. It reads approved subject Knowledge and topics. Treat stale or removed material as historical. Set route to null for every other tool." };
  }
  if (snapshot.knowledgeSetup && version === AGENT_PROMPT_V7) {
    return { ...agentV7, instructionContext: "knowledge_chat", instructions: knowledgeChatInstructions };
  }
  if (snapshot.knowledgeSetup && version === AGENT_PROMPT_V6) {
    return { ...agentV6, instructionContext: "knowledge_chat", instructions: knowledgeChatInstructionsV6 };
  }
  if (snapshot.knowledgeSetup && version === AGENT_PROMPT_V5) {
    return { ...agentV5, instructionContext: "knowledge_setup", instructions: knowledgeSetupInstructions };
  }
  return version === AGENT_PROMPT_V1 ? agentV1 : version === AGENT_PROMPT_V2 ? agentV2 : version === AGENT_PROMPT_V3 ? agentV3 : version === AGENT_PROMPT_V5 ? agentV5 : agentV4;
};
export type ScriptBriefDeps = TextRunDeps<ScriptBriefResult | CreationTextResult | AgentResult>;
export const createScriptBriefHandler = (deps: ScriptBriefDeps) => createTextRunHandler<ScriptBriefResult | CreationTextResult | AgentResult>(scriptBriefSpec, deps, scriptBriefSpecFor);
export const productionScriptBriefDeps = (rest: ScriptBriefDeps["db"]) => productionTextRunDeps(rest,
  (snapshot, key, signal) => requestStructuredText(scriptBriefSpecFor(snapshot), snapshot, key, signal));
