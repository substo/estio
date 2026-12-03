import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import type { BusinessProfile } from "../business-profile/schema";
import { getBusinessProfileCompleteness } from "../business-profile/completeness";

export const LEARN_STAGES = ["preflight", "core", "surface", "map", "conversations", "extract", "compare", "verify", "write"] as const;
export type LearnStage = typeof LEARN_STAGES[number];
export const LEARN_RESULT_BYTES = 380_000;
export const LEARN_PAYLOAD_BYTES = 125_000;

const text = (max: number) => z.string().trim().min(1).max(max);
const digest = z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/);
export const learnTarget = z.object({
  repoPath: z.string().startsWith("/").max(1000),
  branch: z.string().regex(/^(?:[A-Za-z0-9][A-Za-z0-9._/-]{0,99})?$/),
  includeCommits: z.boolean(),
}).strict();
export type LearnTarget = z.infer<typeof learnTarget>;
export const learnQuestion = z.object({ text: text(300), guess: z.string().max(800), why: text(400), findings: z.array(z.number().int().nonnegative()).max(12) }).strict();
export type LearnQuestion = z.infer<typeof learnQuestion>;
const line = z.object({ text: text(320), status: z.enum(["confirmed", "guess"]), facts: z.array(text(160)).max(8) }).strict();
export const learnCore = z.object({ oneLine: line, lines: z.array(line).length(5), questions: z.array(learnQuestion).max(5) }).strict();
export const learnArea = z.object({ name: text(85), purpose: text(240), pages: z.array(text(200)).max(80), internal: z.boolean(), confidence: z.enum(["high", "medium", "low"]) }).strict();
export const learnMap = z.object({ areas: z.array(learnArea).min(1).max(20) }).strict();
export type LearnArea = z.infer<typeof learnArea>;
export const learnExtraction = z.object({
  findings: z.array(z.object({
    kind: z.enum(["description", "how_it_works", "decision", "owner_quote", "history", "open_item"]),
    statement: text(650), exchanges: z.array(text(90)).max(5),
  }).strict()).max(24),
  questions: z.array(learnQuestion).max(5),
}).strict();
export const learnComparison = z.object({
  decisions: z.array(z.object({
    finding: z.number().int().nonnegative(), action: z.enum(["add", "corroborate", "revise", "contradict", "ignore"]),
    existingId: z.string().uuid().nullable(), reason: text(380),
  }).strict()).max(24),
}).strict();
const anchor = z.object({ path: text(300), line: z.number().int().positive(), blob: digest }).strict();
const verificationClaim = z.object({ text: text(500), evidence: z.array(anchor).min(1).max(4) }).strict();
export const learnVerification = z.object({
  claims: z.array(verificationClaim).max(18), questions: z.array(learnQuestion).max(5),
}).strict();
const verificationDraft = z.object({
  claims: z.array(verificationClaim.extend({ evidence: z.array(anchor.omit({ blob: true })).min(1).max(4) })).max(18),
  questions: z.array(learnQuestion).max(5),
}).strict();
const indexes = z.array(z.number().int().nonnegative()).min(1).max(12);
const cardLine = z.object({ text: text(700), claims: indexes }).strict();
export const learnCard = z.object({
  headline: cardLine, summary: cardLine,
  steps: z.array(cardLine.extend({ pages: z.array(text(200)).max(25) })).min(1).max(16),
  decisions: z.array(z.number().int().nonnegative()).max(16),
  quotes: z.array(z.number().int().nonnegative()).max(12),
  history: z.array(z.number().int().nonnegative()).max(16),
  openItems: z.array(z.number().int().nonnegative()).max(16),
}).strict();

export const learnContracts = {
  core: [learnCore, "Describe the project in one line and five supporting lines. Every confirmed line must rely exclusively on the listed confirmed profile facts and list their exact paths in its facts array; a line with no listed paths is a guess. Mark uncertain or suggested details guess. Ask only questions requiring owner judgement."],
  map: [learnMap, "Group the pages by what a user does. Reuse the product's navigation labels. Assign each supplied page to exactly one area, distinguish internal tooling, and use a descriptive one-line purpose. Keep Knowledge Base and Research library separate when the product has both."],
  extract: [learnExtraction, "Triage and extract lasting product intent, decisions, rejected options, exact owner wording and dated history. Ignore task orders, status pings, tool chatter and copied text. Cite exchange IDs. Record a decision only when the owner stated or accepted it; a proposal made only by the assistant is an open_item. Always include two to four owner_quote findings when the evidence contains them: a short, enduring sentence copied character for character from the owner's message, with no paraphrase. Current behavior will be checked against code later."],
  compare: [learnComparison, "Decide add, corroborate, revise, contradict or ignore for each indexed finding. Cite an existing ID for anything except add or ignore. Never let a former decision replace a newer explicit decision. Ignore incidental chatter and unsupported claims."],
  verify: [verificationDraft, "Inspect only the supplied numbered excerpts from the pinned Git revision. Describe up to eighteen user-visible current behaviors with precise path and one-based line citations copied from the supplied evidence manifest. Cover the area's pages. If there are owner questions, keep each question under three hundred characters. If the code and conversation disagree, ask an owner question instead of treating the conversation as proof. Do not verify intent, history or owner quotes."],
  write: [learnCard, "Write a short area card from the indexed verified code claims and accepted conversation findings. Cite claim indexes for all prose. Mention every supplied route exactly once in the step page lists and explain what the user does there. Use no numbers in the headline or summary. Select finding indexes for the decisions, quotes, history and open items. Follow the supplied style rules."],
} as const;

const nativeSchemaKeywords = new Set(["type", "properties", "required", "additionalProperties", "items", "enum", "const", "anyOf", "maxLength", "minLength", "minItems", "maxItems", "minimum", "maximum"]);
function nativeSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(nativeSchema);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => nativeSchemaKeywords.has(key)).map(([key, child]) =>
    [key, key === "properties" ? Object.fromEntries(Object.entries(child).map(([field, schema]) => [field, nativeSchema(schema)])) : nativeSchema(child)]));
}

export function learnJsonSchema(stage: keyof typeof learnContracts) {
  // Native structured response providers support different JSON Schema dialects.
  // Local Zod validation still enforces the full bounds and string formats.
  return nativeSchema(zodToJsonSchema(learnContracts[stage][0] as z.ZodTypeAny, { $refStrategy: "none", target: "openAi" })) as Record<string, unknown>;
}

export type LearnSeed = ReturnType<typeof learnSeed>;
export function learnSeed(profile: BusinessProfile | null, app: "estio" | "substo", clean: (text: string) => string) {
  const confirmed: Record<string, string> = {};
  const suggested: Record<string, string> = {};
  const visit = (value: unknown, path: string, parentConfirmed = true) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}.${index}`, parentConfirmed));
      return;
    }
    const node = value as Record<string, unknown>;
    if ("status" in node) {
      if (node.status !== "known") return;
      const verified = parentConfirmed && Boolean(node.confirmedAt);
      if (typeof node.value === "string" || typeof node.value === "number" || typeof node.value === "boolean") {
        const statement = clean(String(node.value)).slice(0, 1000);
        if (statement && statement !== "[redacted]") (verified ? confirmed : suggested)[path] = statement;
      } else visit(node.value, path, verified);
      return;
    }
    for (const [key, child] of Object.entries(node)) visit(child, path ? `${path}.${key}` : key, parentConfirmed);
  };
  if (profile) {
    for (const section of ["identity", "offer", "audienceMarket", "brandVoice"] as const) {
      if (section === "identity") visit({ summary: profile.identity?.summary, tagline: profile.identity?.tagline }, section);
      else visit(profile[section], section);
    }
  }
  const completeness = getBusinessProfileCompleteness(profile ?? { schemaVersion: 1 }, app);
  const missing = [...new Set(Object.values(completeness.sections).flat().filter(item => item.reason === "missing").map(item => item.path))];
  const cap = (facts: Record<string, string>) => Object.fromEntries(Object.entries(facts).slice(0, 35));
  const style = [
    "Label planned, partial and prototype capabilities explicitly.",
    ...Object.entries({ ...suggested, ...confirmed }).filter(([path]) => path.startsWith("brandVoice.")).map(([path, value]) => `${path}: ${value}`),
  ].slice(0, 15);
  return { confirmed: cap(confirmed), suggested: cap(suggested), missing, style };
}
