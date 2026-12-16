import { redactEvidenceSecrets } from "../companion/knowledge-conversation-redaction";
import { knowledgeMaintenanceComparison } from "../knowledge-maintenance-policy";
import { applicability, checkPeriod, knowledgeAnswerSubmission, knowledgeAnswerWithContext } from "./answer";
import { knowledgeQueryEmbedding } from "../../ai/knowledge-embedding";
import { z } from "zod";
import { projectClaimKind, projectOid } from "./project-policy";
import { zodToJsonSchema } from "zod-to-json-schema";
import { KNOWLEDGE_LENSES } from "../knowledge-base-policy";
import { preparedReadingLevels, preparedReadingLevelIssues } from "../knowledge-reading-levels-policy";

export const knowledgeAgentPasteVersion = 2;
export const knowledgeAgentBudgetVersion = 1;
export const knowledgeAgentSetupOutlineVersion = 1;
export const knowledgeProjectAccessVersion = 1;
export const knowledgeProjectOverviewVersion = 1;
export const knowledgeProjectTopicVersion = 1;
export const knowledgeProjectContinuationVersion = 1;
export const knowledgeProjectOllamaVersion = 1;
export const knowledgeAgentVersion = "studio.knowledge-agent.v1";
const id = z.string().uuid();
const cursor = z.string().regex(/^[A-Za-z0-9_-]+$/).max(2048).optional();
const revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const date = z.string().date();
const text = (max: number) => z.string().trim().min(1).max(max);
const tool = <T extends z.ZodRawShape>(description: string, fields: T) => ({ description, input: z.object(fields).strict() });

const pasteTargets = {
  targetTopicId: id,
  baseVersions: z.record(id, revision).refine(versions => Object.keys(versions).length <= 32),
};
/**
 * A Statement is one independently changeable fact. The agent lists the separate claims its text makes; the contract accepts
 * exactly one, so a text that bundles several facts is sent back with a request to split it. The agent judges what counts as
 * a separate claim; the contract holds no word lists.
 */
const independentClaims = z.array(text(300)).min(1).max(8).describe(
  "Every separate assertion the text makes: each part that could be true or false on its own, one entry per assertion. More than one entry is rejected; split the text into one proposal per assertion.");
/**
 * The agent's own label for how this subject groups the fact. It reuses a label already shown in list_outline when one fits
 * and otherwise names the group in the source's own words. The contract holds no vocabulary; blank means no label.
 */
const category = z.string().max(48).refine(value => !/[\p{Cc}]/u.test(value), "A category has no control characters").describe(
  "Optional. A short label (at most 48 characters) for the group this fact belongs to in this subject. Reuse a label from list_outline categories when it fits; otherwise name the group yourself. Omit it when no group fits.");
const ownerCorrection = z.literal(true).optional().describe("Only for an explicit correction the decision-maker states as their own.");
const pasteStatement = {
  text: text(4000), levels: preparedReadingLevels, independentClaims, category: category.optional(),
};
const pasteEvidence = z.array(z.object({ chunkId: id, quote: z.string().min(1).max(1200) }).strict()).min(1).max(8);
const pasteChangeFields = { requestKey: text(100), ...pasteTargets, evidenceRefs: pasteEvidence, reason: text(600) };
const pasteChange = z.discriminatedUnion("operation", [
  z.object({ ...pasteChangeFields, operation: z.literal("add"), ...pasteStatement, ...applicability }).strict(),
  z.object({ ...pasteChangeFields, operation: z.literal("revise"), targetIds: z.tuple([id]), ...pasteStatement,
    conflict: z.literal(true).optional(), ownerCorrection, ...applicability }).strict(),
  z.object({ ...pasteChangeFields, operation: z.literal("merge"), targetIds: z.array(id).min(2).max(8), ...pasteStatement }).strict(),
  z.object({ ...pasteChangeFields, operation: z.literal("confirm"), targetIds: z.tuple([id]) }).strict(),
]).superRefine((input, ctx) => {
  if (input.operation === "add" || input.operation === "revise") checkPeriod(input, ctx);
  if (input.operation === "revise" && input.ownerCorrection && input.conflict) {
    ctx.addIssue({ code: "custom", path: ["ownerCorrection"], message: "Use conflict for a disputed claim" });
  }
  for (const target of "targetIds" in input ? input.targetIds : []) {
    if (!input.baseVersions[target]) ctx.addIssue({ code: "custom", path: ["baseVersions", target], message: "Include the revision you read" });
  }
  if ("levels" in input) {
    for (const issue of preparedReadingLevelIssues(input.levels, input.text, input.evidenceRefs.length)) {
      ctx.addIssue({ code: "custom", path: ["levels"], message: issue });
    }
  }
  if ("independentClaims" in input && input.independentClaims.length > 1) {
    ctx.addIssue({ code: "custom", path: ["independentClaims"], message: `This text states ${input.independentClaims.length} independent claims (${input.independentClaims.map(claim => `"${claim}"`).join("; ")}). A Statement is one independently changeable fact that can later be confirmed, revised or contradicted on its own. Split it: propose one change per claim, each with its own text, levels and quote.` });
  }
});

const searchKnowledge = tool("Search approved takeaways, topic names and aliases. Use asOf only for a question about a specific past date. Defaults to current accepted facts in the subject. Try short distinct queries. If little or nothing relevant comes back, search again with your own rephrasings and synonyms (2-3 tries) before concluding Knowledge does not cover it.", {
  query: text(120), rootId: id.optional(), includeDescendants: z.boolean().optional(), asOf: date.optional(),
  relatedTo: id.optional(), limit: z.number().int().min(1).max(15).optional(), cursor,
});
const readSection = tool("Read a full approved passage before proposing a change. For historical Ask AI, pass the same asOf date and revision as the search hit.", {
  id, level: z.enum(["full", "bullets", "headline"]).optional(), revision: revision.optional(), asOf: date.optional(), cursor,
});

const deviceTools = {
  list_outline: tool("Read the approved outline, paths and coverage. Defaults to the entire subject.", {
    rootId: id.optional(), depth: z.number().int().min(0).max(10).optional(), cursor,
  }),
  search_knowledge: searchKnowledge,
  read_section: readSection,
  read_comparison: tool("Run up to four scheduled comparison reads together. Results match the input order. Stops at the first error. Use searches for leads and read_section with the full level to compare each relevant Statement.", {
    reads: z.array(z.discriminatedUnion("tool", [
      z.object({ tool: z.literal("search_knowledge"), input: searchKnowledge.input }).strict(),
      z.object({ tool: z.literal("read_section"), input: readSection.input }).strict(),
    ])).min(1).max(4),
  }),
  submit_answer: {
    description: "Stage the final Ask AI receipt in this run after reading the evidence. Studio verifies it after the provider finishes.",
    input: knowledgeAnswerSubmission,
  },
  read_source_chunk: tool("Read source text with sensitive material masked. For a stored paste, read the current section only. Other sources may provide nextCursor.", {
    sourceRevisionId: id, chunkId: id.optional(), cursor,
  }),
  read_thread: tool("Read the next page of the selected source or the current Library video section. Read to the end of the current selection before proposing. Each part ID can anchor an exact quote.", { cursor }),
  propose_change: {
    description: 'Stage a Knowledge change. Base versions map target IDs to versions from reads. Cite a direct quote from the selected source. For insert and revise, give levels for the exact proposed text. Write a headline and 3–6 bullets using "**Bold label:** One plain outcome sentence." Give each bullet and each full-text sentence span its supporting zero-based evidenceRefs indexes in citations. Span offsets count Unicode code points from zero. The end offset is exclusive.',
    input: z.object({
      requestKey: text(100), operation: z.enum(["insert", "revise", "corroborate", "merge", "move", "flag_conflict", "create_topic"]),
      targetTopicId: id, targetIds: z.array(id).max(8).optional(), baseVersions: z.record(id, revision).optional(),
      text: text(4000).optional(), evidenceRefs: z.array(z.union([
        z.object({ chunkId: id, quote: text(1200) }).strict(),
        z.object({ evidenceId: id }).strict(),
        z.object({ turnId: z.string().regex(/^[a-f0-9]{32}$/), start: z.number().int().nonnegative(), end: z.number().int().positive(), quote: z.string().min(1).max(1200) }).strict(),
        z.object({ codePath: z.string().min(1).max(255), from: z.number().int().min(1), to: z.number().int().min(1), quote: text(1200) }).strict(),
        z.object({ codePath: z.string().min(1).max(255), removedFrom: projectOid, quote: text(1200) }).strict(),
      ])).min(1).max(8), reason: text(600), ...applicability,
      structure: z.object({ name: text(100).optional() }).strict().optional(),
      projectClaim: projectClaimKind.optional(),
      conflict: z.literal(true).optional(),
      levels: preparedReadingLevels.optional(),
    }).strict().superRefine((input, ctx) => {
      checkPeriod(input, ctx);
      if (Object.keys(applicability).some(key => key in input) && !["insert", "revise", "flag_conflict"].includes(input.operation)) {
        ctx.addIssue({ code: "custom", path: ["operation"], message: "Use Insert or Revise for applicability or refresh schedule" });
      }
      if (input.conflict && (!input.projectClaim || input.operation !== "revise")) {
        ctx.addIssue({ code: "custom", path: ["conflict"], message: "Only a classified project revision can flag a conflict" });
      }
      if (!input.levels) return;
      if (!input.text || (input.operation !== "insert" && input.operation !== "revise" && !(input.operation === "merge" && input.projectClaim))) {
        ctx.addIssue({ code: "custom", path: ["levels"], message: "Prepared levels require insert or revise text" });
        return;
      }
      for (const issue of preparedReadingLevelIssues(input.levels, input.text, input.evidenceRefs.length)) {
        ctx.addIssue({ code: "custom", path: ["levels"], message: issue });
      }
    }),
  },
  propose_paste_change: {
    description: 'Stage Add, Revise, Merge or Confirm for a stored paste. Search Knowledge and read the full text of every statement you compare. Include those revisions in baseVersions and cite exact quotes from the current paste section. A Statement is one independently changeable fact: if two parts of the text could later be confirmed, revised or contradicted separately, they are two facts and need two proposals. List every separate assertion of Add, Revise and Merge text in independentClaims (each part that could be true or false on its own, such as two editions, two policies or two limits that share a sentence); a list with more than one entry is rejected until you split the text. A proposal is not saved until complete_intake lists its proposal ID. When the paste restates or supports an existing statement in different words or with a new detail, call Confirm and quote the paste: Confirm adds evidence and keeps the statement text. Record Skip (complete_intake with a reason, no proposal) only for the same wording the subject has already learned or for material that supports nothing. For Merge list the survivor first. When the paste contradicts a current statement, set conflict on Revise if the paste is a lower or equally credible source than the statement or its authority is unclear; the change then waits in Review and the statement stays current. Set ownerCorrection on a Revise only when pastedBy is decision_maker and the person states the correction as their own. Use Add for a separate scope or disjoint period. Include the scope in the text and use only source-supported effective dates. Do not copy the date of the paste or check into the effective period. Skip unsupported assertions. Add, Revise and Merge require text and levels. Revise and Confirm require one target ID, and Merge requires two to eight. Only Revise accepts conflict. Add and Revise can give applicability and refreshClass. For new text give a headline, 3–6 labelled bullets, and full-text spans with zero-based evidenceRefs indexes. Span offsets count Unicode code points and exclude the end.',
    // Publish a flat MCP object. The operation-specific parser still enforces the full contract.
    input: z.object({
      ...pasteChangeFields, operation: z.enum(["add", "revise", "merge", "confirm"]),
      targetIds: z.array(id).min(1).max(8).optional(), text: pasteStatement.text.optional(),
      levels: pasteStatement.levels.optional(), independentClaims: independentClaims.optional(), category: pasteStatement.category,
      conflict: z.literal(true).optional(), ownerCorrection, ...applicability,
    }).strict().pipe(pasteChange),
  },
  read_code: tool("Find where something is rendered in the product's code. Give a query to search file names, or a path with from and to line numbers to read a short span. The code is the authority for where things are now.", {
    query: text(120).optional(), path: text(300).optional(), from: z.number().int().min(1).max(1_000_000).optional(), to: z.number().int().min(1).max(1_000_000).optional(),
  }),
  link: tool("Propose a cited relationship between two existing takeaways. Search and read both, then include their current versions. Studio applies the saved approval and authority rules.", {
    requestKey: text(100), targetTopicId: id, targetIds: z.tuple([id, id]), baseVersions: z.record(id, revision),
    relation: z.enum(["related_to", "implements", "contrasts_with"]),
    evidenceRefs: pasteEvidence, reason: text(600),
  }),
  propose_setup: tool("Setup runs only. Propose the subject's goal, lenses and starting topic outline for the owner to review together. The goal says what the subject is for in one or two plain sentences; reason says why this goal and these lenses fit. Record what and why, never who said it.", {
    goal: text(400), lenses: z.array(z.enum(KNOWLEDGE_LENSES)).min(1).max(8), reason: text(600),
    outline: z.array(z.object({ name: text(120), parentIndex: z.number().int().min(0).max(11).nullable().optional() }).strict()).max(12)
      .refine(nodes => nodes.every(({ parentIndex }, index) => parentIndex == null || parentIndex < index), "A parent must appear before its child")
      .optional(),
  }),
  suggest_sources: tool("Setup runs only. Suggest up to 10 public sources worth following for the subject. Each needs its real public URL, a title and why it is relevant to the subject's goal. The owner accepts or dismisses each suggestion. Use sourceType only for a plain public page, section or feed; leave it null for social platforms.", {
    sources: z.array(z.object({
      platform: z.enum(["youtube", "website", "docs", "blog", "changelog", "podcast", "forum", "community", "facebook", "x", "instagram", "tiktok", "linkedin", "reddit", "other"]),
      url: z.string().max(2048).regex(/^https?:\/\/\S+$/), title: text(180), whyRelevant: text(600),
      authority: z.enum(["official", "internal", "expert", "community"]),
      handle: z.string().trim().min(1).max(120).nullable().optional(),
      sourceType: z.enum(["web_page", "web_section", "rss"]).nullable().optional(),
    }).strict()).min(1).max(10),
  }),
  read_project_exchange: tool("Read the selected whole redacted exchanges in order. Follow nextOffset to the end before citing. Fragments of one turn share its ID and give Unicode start and exclusive end. Cite the complete turn coordinates.", { offset: z.number().int().nonnegative().optional() }),
  read_project_map: tool("Project learning only. Page the authorized area map at the pinned commit. Use nextOffset to browse. Each area includes its fingerprint and suggested starting files.", {
    offset: z.number().int().min(0).optional(),
  }),
  read_project_details: tool("Project learning only. Page files and routes in one area, net changes from its last learned commit, first-parent commit metadata, or redacted conversation metadata. Leave area out for project-wide changes, commits or conversations. Use nextOffset for another page.", {
    kind: z.enum(["files", "changes", "commits", "conversations"]), area: text(120).optional(), offset: z.number().int().min(0).optional(),
  }),
  save_project_progress: tool("Project learning runs only. Stage the area names and fingerprints returned by read_project_map. Studio saves them when the run completes. Stage at most 8 areas per run.", {
    areas: z.record(z.string().regex(/^[A-Za-z0-9_./()\[\]@+ -]{1,120}$/), z.string().regex(/^[a-f0-9]{8,64}$/)).refine(value => Object.keys(value).length >= 1 && Object.keys(value).length <= 8 && Object.keys(value).every(key => !key.includes("..") && !key.startsWith("/"))),
    commit: z.string().regex(/^[a-f0-9]{7,64}$/).optional(),
  }),
  complete_intake: tool("Record coverage and accepted receipts. For a stored paste, complete the current section only. Give a plain reason for each covered part without a change.", {
    processedPartIds: z.array(id).min(1).max(220), proposalIds: z.array(id).max(20),
    skipReasons: z.record(id, text(400)).optional(), skipReason: text(400).optional(),
    supersededProposalIds: z.array(id).max(64).optional(),
  }),
} as const;

const comparisonRead = z.discriminatedUnion("tool", [
  z.object({ tool: z.literal("search_knowledge"), input: searchKnowledge.input,
    includeFull: z.boolean().optional().describe("Return the full revisions of every hit on this page in the same round. Set input.limit to bound full reads. Omit for lead-only searches.") }).strict(),
  z.object({ tool: z.literal("read_section"), input: readSection.input }).strict(),
  z.object({ tool: z.literal("list_outline"), input: deviceTools.list_outline.input }).strict(),
]);
const comparisonWrite = z.discriminatedUnion("tool", [
  z.object({ tool: z.literal("propose_change"), input: deviceTools.propose_change.input.innerType().omit({ projectClaim: true, conflict: true })
    .extend({ evidenceRefs: z.array(z.union([
      pasteEvidence.element, z.object({ evidenceId: id }).strict(),
    ])).min(1).max(8) }).pipe(deviceTools.propose_change.input) }).strict(),
  z.object({ tool: z.literal("link"), input: deviceTools.link.input }).strict(),
]);

export const scheduledComparisonTools = ["open_comparison", "read_comparison_context", "stage_comparison"] as const;
export const libraryComparisonTools = ["open_library_section", "read_library_context", "stage_library_section"] as const;
export const knowledgeLibraryComparisonVersion = "studio.knowledge-library-comparison.v3";
const librarySearch = searchKnowledge.input.omit({ asOf: true }).extend({ limit: z.number().int().min(1).max(4).optional() });
const libraryRead = readSection.input.pick({ id: true, revision: true });
const libraryChange = deviceTools.propose_change.input.innerType().omit({ structure: true, projectClaim: true, conflict: true })
  .extend({
    operation: z.enum(["insert", "revise", "merge", "corroborate", "flag_conflict"]),
    evidenceRefs: pasteEvidence,
  }).pipe(deviceTools.propose_change.input);
export const knowledgeAgentTools = {
  ...deviceTools,
  open_comparison: tool("Read the authorized conversation in order, together with the initial approved outline on the last page. Repeat with nextCursor until sourceComplete. Each part ID anchors exact quotes.", { cursor }),
  read_comparison_context: tool("Run up to 16 searches, full Statement reads or outline reads in order. Search with includeFull to get the complete revisions in sections. The first error stops the batch. Retry it and any unserved reads.", {
    reads: z.array(comparisonRead).min(1).max(16),
  }),
  stage_comparison: tool("Stage cited changes or links and finish coverage in one call. The first error stops the batch. Retry with the same request keys and include earlier successful receipts in coverage.proposalIds. Omit coverage only to send an oversized proposal set in multiple calls. Studio checks native usage before saving.", {
    changes: z.array(comparisonWrite).max(20),
    coverage: deviceTools.complete_intake.input.omit({ supersededProposalIds: true })
      .extend({ proposalIds: z.array(id).max(20).optional() }).optional(),
  }),
  open_library_section: tool("Open the whole current video section, timed context, pending leads and the destination summary.", {}),
  read_library_context: tool("Batch ranked lead searches, selected full Statement revisions and focused outline pages. Results follow request order. The first error stops the batch.", {
    reads: z.array(z.discriminatedUnion("tool", [
      z.object({ tool: z.literal("search_knowledge"), input: librarySearch }).strict(),
      z.object({ tool: z.literal("read_section"), input: libraryRead }).strict(),
      z.object({ tool: z.literal("list_outline"), input: deviceTools.list_outline.input }).strict(),
    ])).min(1).max(24),
  }),
  stage_library_section: tool("Stage exact cited changes and request this section's checkpoint. Studio checks native usage and the lease before saving.", {
    changes: z.array(libraryChange).max(20),
    coverage: z.object({ partId: id, proposalIds: z.array(id).max(20).optional(), skipReason: text(400).optional() }).strict().optional(),
  }),
} as const;

export type KnowledgeAgentTool = keyof typeof knowledgeAgentTools;
export const knowledgeAnswerTools: KnowledgeAgentTool[] = ["search_knowledge", "read_section"];
const allKnowledgeAgentToolNames = Object.keys(knowledgeAgentTools) as KnowledgeAgentTool[];
// Grouped operations are local to the Companion. The device accepts only their individual operations.
export const knowledgeAgentToolNames: KnowledgeAgentTool[] = (Object.keys(deviceTools) as Array<keyof typeof deviceTools>)
  .filter(name => name !== "read_comparison");
const setupOnly = new Set<KnowledgeAgentTool>(["propose_setup", "suggest_sources"]);
export const knowledgeProjectTools = new Set<KnowledgeAgentTool>(["read_code", "read_project_map", "read_project_details", "save_project_progress", "read_project_exchange"]);
export const knowledgeAgentToolsFor = (conversation: boolean, setup = false, learn = false, paste = false, setupOutline = false, projectTopic = false): KnowledgeAgentTool[] => knowledgeAgentToolNames.filter(name =>
  name !== "submit_answer" && (projectTopic || name !== "read_project_exchange") && (setup || !setupOnly.has(name)) && (learn || !knowledgeProjectTools.has(name))
  && (!setupOutline || (name !== "propose_change" && name !== "read_code"))
  && (paste ? name !== "propose_change" && name !== "read_thread" && name !== "read_code" : name !== "propose_paste_change"
    && (conversation ? name !== "read_source_chunk" : name !== "read_thread" && name !== "link")));
/** Tools that write; every other tool only reads. */
export const knowledgeAgentWriteTools = new Set<KnowledgeAgentTool>(["propose_change", "propose_paste_change", "complete_intake", "link", "propose_setup", "suggest_sources", "save_project_progress", "stage_comparison", "stage_library_section"]);
export const knowledgeAgentMcpTools = allKnowledgeAgentToolNames.map(name => ({
  name,
  description: knowledgeAgentTools[name].description,
  inputSchema: zodToJsonSchema(knowledgeAgentTools[name].input, { $refStrategy: "none", pipeStrategy: "input" }),
  annotations: { readOnlyHint: !knowledgeAgentWriteTools.has(name), destructiveHint: false },
}));

export function knowledgeAgentPrompt(skill: string, names = knowledgeAgentToolsFor(false), conversationOnly = false, schemasOnMcpOnly = false) {
  const projectTopic = names.includes("read_project_exchange");
  const project = names.includes("read_project_map");
  const projectOverview = project && !projectTopic;
  const instructions = project ? skill.replace(/^# Curate a Knowledge source\n[\s\S]*?(?=^## )/m, "") : skill;
  const scopedSkill = instructions.split(/(?=^## )/m)
    .filter(section => (projectOverview || !section.startsWith("## Learn a project overview\n"))
      && (projectTopic || !section.startsWith("## Learn a project topic\n"))
      && (!(project || conversationOnly) || !/^## (Read a source update|Learn from a stored paste|Set up a subject)\n/.test(section))
      && (project || !section.startsWith("## Project learning rules\n"))).join("");
  let runSkill = schemasOnMcpOnly
    ? scopedSkill.replace("Read the outline for placement and coverage.", "Call read_thread first. After its final page, read the outline for placement and coverage.")
    : scopedSkill;
  if (names.includes("read_comparison")) {
    runSkill = runSkill
      .replace("After its final page, read the outline for placement and coverage.", "After its final page, group related durable claims before retrieval. Read the outline when placement or coverage needs it.")
      .replace("Search the whole subject by names, aliases, identifiers and paraphrases.", "Search the whole subject using the names or identifiers that best distinguish each group.");
  }
  return `${knowledgeAgentVersion}\n\n${runSkill.trim()}\n\n## Available tools\n\n${knowledgeAgentMcpTools.filter(tool => names.includes(tool.name))
    .map(({ name, description, inputSchema }) => schemasOnMcpOnly ? name : `${name}\n${description}\n${JSON.stringify(inputSchema)}`).join("\n\n")}`;
}

export const knowledgeLibrarySectionsVersion = 1;
export const knowledgeLibraryCheckpoint = knowledgeAgentTools.complete_intake.input
  .omit({ supersededProposalIds: true }).extend({ processedPartIds: z.array(id).length(1) }).strict()
  .refine(({ skipReason, skipReasons }) => [skipReason ?? "", ...Object.values(skipReasons ?? {})]
    .every(reason => redactEvidenceSecrets(reason) === reason));

export const knowledgeAgentCompletion = z.union([z.object({
  knowledgeAgent: z.literal(true),
  capability: id,
  provider: z.enum(["codex", "claude", "ollama"]),
  model: text(120),
  actualModel: z.string().regex(/^[A-Za-z0-9._:/-]{1,120}$/).nullable().optional(),
  usage: z.object({ input: z.number().int().min(0).max(10_000_000), cached: z.number().int().min(0).max(10_000_000).nullable(), output: z.number().int().min(0).max(10_000_000) }).nullable(),
  projectPass: z.literal(true).optional(),
  pasteCheckpoint: knowledgeAgentTools.complete_intake.input.optional(),
  sourceCheckpoint: knowledgeLibraryCheckpoint.optional(),
  maintenance: knowledgeMaintenanceComparison.optional(),
  wallMs: z.number().int().min(0).max(900_000),
  /** The agent's plain-words answer when the owner is discussing a pending update. */
  reply: z.string().trim().min(1).max(3000).optional(),
  answer: knowledgeAnswerWithContext.optional(),
}).strict(), z.object({
  knowledgeAgent: z.literal(true),
  capability: id,
  checkpointOnly: z.literal(true),
}).strict(), z.object({
  knowledgeAgent: z.literal(true),
  capability: id,
  checkpointOnly: z.literal(true),
  projectUnchanged: z.literal(true),
  reply: text(3000),
}).strict()]);

// The device attaches this outside the MCP arguments. The subscription model never supplies numbers.
export function readKnowledgeSearchEmbedding(tool: KnowledgeAgentTool, input: unknown, embedding: unknown) {
  if (tool !== "search_knowledge" || embedding === undefined) return undefined;
  const args = knowledgeAgentTools.search_knowledge.input.safeParse(input);
  if (!args.success || args.data.asOf || args.data.cursor || args.data.relatedTo) return undefined;
  return knowledgeQueryEmbedding.safeParse(embedding);
}
