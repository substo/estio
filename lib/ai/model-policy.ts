import {
  GEMINI_DRAFT_FAST_DEFAULT, GEMINI_FLASH_LATEST_ALIAS, GEMINI_FLASH_LITE_LATEST_ALIAS,
  GEMINI_FLASH_STABLE_FALLBACK, GEMINI_IMAGE_FAST_DEFAULT, GEMINI_IMAGE_GENERAL_DEFAULT,
  GEMINI_IMAGE_LEGACY_FALLBACK, GEMINI_IMAGE_PRO_DEFAULT,
} from "./models";

/** Exact adapter evidence, independent of account access, freshness and funding.
 * Unknown IDs have no inferred API capabilities. Do not copy model family prefixes.
 * Sources and review boundaries in documentation/2026-12-31-ai-selection/audit.md. */
export const DEFAULT_API_TEXT_MODEL = "gpt-4o-mini";
export const MODEL_POLICY_VERSION = "2026-12-31.1";
export const STUDIO_STRUCTURED = { model: "gpt-6-luna", rateVersion: "gpt-6-luna-standard-2026-10-23" } as const;
export const DEFAULT_API_IMAGE_MODEL = "gpt-image-2";
export const REPLAY_SPEECH_MODELS = ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"] as const;
export const LIVE_TRANSLATION = { google: "gemini-3.5-live-translate-preview", openai: "gpt-realtime-translate" } as const;
export const SEARCH_EMBEDDING_MODEL = "gemini-embedding-001";
// Operation cost targets. The Gemini adapter must also check this exact model's allowed range.
export const CRM_THINKING_BUDGET = { short: 0, complexDraft: 128, propertyMatch: 1024 } as const;
export const QUICK_ASSIST = {
  google: [GEMINI_DRAFT_FAST_DEFAULT, GEMINI_FLASH_STABLE_FALLBACK],
  openai: [DEFAULT_API_TEXT_MODEL],
  transcription: ["gpt-4o-mini-transcribe", "gpt-4o-transcribe"],
} as const;
export const UPLOAD_TRANSCRIPTION_MODEL = "whisper-1";
export type Modality = "text" | "image" | "audio" | "video";
export type ModelFacts = {
  input: readonly Modality[];
  output: readonly Modality[];
  structured?: boolean;
  webSearch?: boolean;
  temperature?: boolean;
  streaming?: boolean;
  interpreter?: boolean;
  thinkingBudget?: readonly [number, number];
  source: string;
};
const profiles = new Map<string, ModelFacts>();
function register(ids: string[], facts: ModelFacts) {
  for (const id of ids) profiles.set(id, facts);
}
const gemini = { input: ["text","image","audio","video"], output: ["text"], structured: true } as const;
register([GEMINI_FLASH_STABLE_FALLBACK], { ...gemini, source: "Google Gemini 2.5 Flash", thinkingBudget: [0,24576] });
register([GEMINI_DRAFT_FAST_DEFAULT], { ...gemini, source: "Google Gemini 2.5 Flash-Lite", thinkingBudget: [512,24576] });
register(["gemini-2.5-pro"], { ...gemini, source: "Google Gemini 2.5 Pro", thinkingBudget: [128,32768] });
// Moving aliases have a text adapter only. Do not infer the destination's reasoning or media support.
register([GEMINI_FLASH_LATEST_ALIAS, GEMINI_FLASH_LITE_LATEST_ALIAS, "gemini-3-flash-preview","gemini-3-pro-preview"],
  { input: ["text"], output: ["text"], structured: true, source: "CRM Gemini text adapter" });
const responses = { input: ["text", "image"], output: ["text"], structured: true, streaming: true } as const;
register(["openai:" + DEFAULT_API_TEXT_MODEL, "openai:gpt-4o", "openai:gpt-4.1", "openai:gpt-4.1-mini"],
  { ...responses, temperature: true, source: "OpenAI Responses adapter" });
register(["openai:gpt-5.4"], { ...responses, webSearch: true, source: "OpenAI GPT-5.4 tools" });
register(["openai:" + STUDIO_STRUCTURED.model], { input: ["text"], output: ["text"], structured: true, source: STUDIO_STRUCTURED.rateVersion });
register(["openai:" + DEFAULT_API_IMAGE_MODEL,"openai:gpt-image-1.5",GEMINI_IMAGE_LEGACY_FALLBACK,
  GEMINI_IMAGE_FAST_DEFAULT, GEMINI_IMAGE_GENERAL_DEFAULT, GEMINI_IMAGE_PRO_DEFAULT, "gemini-3-pro-image-preview"],
  { input: ["text","image"], output: ["image"], source: "Property image edit adapters" });
register(["openai:" + UPLOAD_TRANSCRIPTION_MODEL,"openai:gpt-4o-transcribe","openai:gpt-4o-mini-transcribe"],
  { input: ["audio"], output: ["text"], source: "Audio transcription adapters" });
register([LIVE_TRANSLATION.google,"openai:" + LIVE_TRANSLATION.openai],
  { input: ["audio"], output: ["audio"], streaming: true, interpreter: true, source: "Live Assist translation engines" });
register([...REPLAY_SPEECH_MODELS],
  { input: ["text"], output: ["audio"], source: "Live Assist replay speech" });

export const modelFacts = (value: string) => profiles.get(value.trim());
export function supportsIO(value: string, input: readonly Modality[], output: Modality) {
  const facts = modelFacts(value);
  return !!facts && input.every(m => facts.input.includes(m)) && facts.output.includes(output);
}
export function geminiThinkingBudget(model: string, requested?: number): number | undefined {
  const bounds = modelFacts(model)?.thinkingBudget;
  if (!bounds || requested === undefined || !Number.isSafeInteger(requested)) return undefined;
  if (requested === 0 && model === GEMINI_DRAFT_FAST_DEFAULT) return 0;
  return requested >= bounds[0] && requested <= bounds[1] ? requested : undefined;
}
export const CATALOG_TTL_MS = 48 * 60 * 60 * 1000;
export function currentCatalogDate(date: Date, now = Date.now()) {
  const age = now - date.getTime();
  return age >= 0 && age < CATALOG_TTL_MS;
}

// Only accept the transport's documented enum, intersected with this login's exact model report.
export const CODEX_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh"] as const;
export type CodexEffort = typeof CODEX_EFFORTS[number];
export function reportedEfforts(rows: unknown): CodexEffort[] {
  return Array.isArray(rows) ? CODEX_EFFORTS.filter(value => rows.some(row => row?.reasoningEffort === value)) : [];
}
