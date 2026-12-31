import { CODEX_EFFORTS, type CodexEffort, DEFAULT_API_TEXT_MODEL, modelFacts, STUDIO_STRUCTURED, supportsIO, UPLOAD_TRANSCRIPTION_MODEL } from "./model-policy";
import { GEMINI_FLASH_LATEST_ALIAS } from "./models";
import { z } from "zod";
import { AI_MODEL_ID_PATTERN, type AiConnection } from "./connections-model";
import {
  AI_CONNECTION_KINDS, AI_DEVICE_ADAPTERS, AI_ROUTED_OPERATIONS, AI_TASK_FAMILIES, PAID_CONNECTION_KINDS, PERSONAL_CONNECTION_KINDS, aiFundingRank,
  type AiConnectionKind, type AiRoutedOperation, type AiTaskFamily,
} from "./workflow-capabilities";

/**
 * One Location AI routing model for Estio and Substo (client-safe, pure). The admin orders connections once per Location;
 * every operation takes the first eligible step before generation starts. Stored as `aiRouting` in the Location AI settings
 * document (settings domain `location.ai`). The monthly cap is the Location AI budget (`studio.studio_location_ai_settings`),
 * which the atomic paid reservation reads; it is surfaced here, not copied.
 */
export const AI_ROUTING_VERSION = 1;
const model = z.string().trim().max(120).regex(AI_MODEL_ID_PATTERN, "Use a model id such as gpt-5.5 or sonnet.");
export const aiRouteStepSchema = z.object({ kind: z.enum(AI_CONNECTION_KINDS), model: model.nullish().transform(v => v ?? null),
  reasoning: z.enum(CODEX_EFFORTS).optional(),
}).strict().refine(step => !step.reasoning || (step.kind === "chatgpt_subscription" && !!step.model),
  "Choose a Location ChatGPT model before setting its reasoning level.");
export type AiRouteStep = z.infer<typeof aiRouteStepSchema>;
export const aiRoutingSettingsSchema = z.object({
  version: z.literal(AI_ROUTING_VERSION).default(AI_ROUTING_VERSION),
  chain: z.array(aiRouteStepSchema).max(AI_CONNECTION_KINDS.length)
    .refine(steps => new Set(steps.map(s => s.kind)).size === steps.length, "Each connection can appear once in the order."),
  knowledgeEmbeddingOrder: z.tuple([z.literal("device_local_e5")]).or(z.tuple([])).optional(),
  /** Model per task family and connection kind, e.g. extraction → { device_codex: "gpt-5.5" }. Overrides the step's model. */
  taskDefaults: z.record(z.enum(AI_TASK_FAMILIES), z.record(z.enum(AI_CONNECTION_KINDS), model).default({})).default({}),
}).strict();
export type AiRoutingSettings = z.infer<typeof aiRoutingSettingsSchema>;
/** Until an admin saves an order: own subscriptions, then the Location's hosted ChatGPT. Never a paid API by default. */
export const DEFAULT_AI_ROUTING: AiRoutingSettings = {
  version: AI_ROUTING_VERSION,
  chain: [{ kind: "device_codex", model: null }, { kind: "device_claude", model: null }, { kind: "chatgpt_subscription", model: null }],
  taskDefaults: {},
};
export function readAiRoutingSettings(value: unknown): AiRoutingSettings {
  const parsed = aiRoutingSettingsSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_AI_ROUTING;
}

export const AI_KIND_LABELS: Record<AiConnectionKind, string> = {
  device_ollama: "Ollama", device_codex: "Codex", device_claude: "Claude", chatgpt_subscription: "Location ChatGPT", openai_key: "OpenAI API", gemini_key: "Gemini API",
};
export type AiRouteBudget = Partial<Pick<import("./routing-store").AiRoutingBudget, "limits" | "knowledge" | "heldMicros" | "todaySpentMicros" | "openaiUsedMicros" | "geminiUsedMicros">>
  & { capMicros: number; usedMicros: number; estimateMicros: number };
export type AiRouteCandidate = { reasoning?: CodexEffort; kind: AiConnectionKind; model: string | null; connectionId: string; deviceId?: string; delegated?: boolean; paid: boolean; label: string };
export type AiRouteSkip = { kind: AiConnectionKind; reason: string };
export type AiRouteDecision = {
  operation: AiRoutedOperation;
  /** First step the admin ordered (with its resolved model): what was asked for before any switch. */
  requested: { kind: AiConnectionKind; model: string | null } | null;
  candidates: AiRouteCandidate[];
  skipped: AiRouteSkip[];
  /** Short note when the first candidate is not the requested step, e.g. "Codex limit reached → Claude". */
  switchReason: string | null;
  /** Why nothing can run, when there is no candidate. */
  stopReason: string | null;
};

const meteredStudio = new Set<AiRoutedOperation>(["knowledge_extract", "idea_review", "script_brief", "video_template", "source_assist", "knowledge_code", "knowledge_curate"]);
/** The value returned here is what the adapter must receive. Never choose a catalog row by position. */
function resolveStepModel(operation: AiRoutedOperation, step: AiRouteStep, settings: AiRoutingSettings, connection?: AiConnection) {
  const spec = AI_ROUTED_OPERATIONS[operation];
  const selected = settings.taskDefaults[spec.family]?.[step.kind] ?? step.model;
  const paidOpenAI = step.kind === "openai_key";
  const fixed = paidOpenAI && meteredStudio.has(operation) ? STUDIO_STRUCTURED.model
    : paidOpenAI && operation === "audio_transcription" ? UPLOAD_TRANSCRIPTION_MODEL : null;
  const value = selected ?? fixed ?? connection?.defaultModel ??
    (paidOpenAI ? DEFAULT_API_TEXT_MODEL : step.kind === "gemini_key" ? GEMINI_FLASH_LATEST_ALIAS : null);
  const model = value && paidOpenAI ? value.replace(/^openai:/, "") : value;
  if (fixed && model !== fixed) return { model, reason: "This operation requires " + fixed + ". Choose that model or another connection." };
  if (!model) return { model: null, reason: step.kind === "device_ollama" ? "choose an installed model in Research settings" : null };
  if (connection && !connection.models.some(m => m.id === model)) return { model, reason: "model " + model + " isn't available" };
  if (step.reasoning && model === step.model && !connection?.models.find(m => m.id === model)?.efforts?.includes(step.reasoning))
    return { model, reason: "This model no longer reports the selected reasoning level. Choose the provider default in AI settings." };
  if (paidOpenAI || step.kind === "gemini_key") {
    const id = paidOpenAI ? "openai:" + model : model;
    if (!supportsIO(id, [spec.modality], "text") || (spec.modality !== "audio" && !modelFacts(id)?.structured))
      return { model, reason: "Choose a model with confirmed " + spec.modality + " input and compatible text output." };
  }
  return { model, reason: null };
}
const capabilityReason = (kind: AiConnectionKind, modality: string, operation: string) =>
  modality !== "text" && !PAID_CONNECTION_KINDS.includes(kind)
    ? `${AI_KIND_LABELS[kind]} can't handle ${modality}`
    : `${AI_KIND_LABELS[kind]} isn't supported for ${operation.replaceAll("_", " ")}`;
const statusReason = (c: AiConnection) => {
  const base = c.reason ?? c.status.replaceAll("_", " ");
  return c.status === "limit_reached" && c.resetsAt ? `${base} (resets ${c.resetsAt})` : base;
};

/**
 * Ordered eligible candidates for one operation, plus why every other step was skipped. Rules: capability first
 * (AI_ROUTED_OPERATIONS); personal steps only on the authorized Account’s own Mac; paid steps only
 * when in the chain and within the monthly cap; a step's connection must be ready; a Mac-reported model list must contain
 * the chosen model. Admission in SQL rechecks everything atomically.
 */
export function resolveAiRoute(input: {
  operation: AiRoutedOperation; settings: AiRoutingSettings; connections: AiConnection[];
  /** Clerk user id of the person asking; null for background work. */
  requester: { userId: string } | null;
  budget: AiRouteBudget | null;
  background?: boolean;
  paidApproved?: boolean;
  optedInOwners?: readonly string[];
  /** A source that needs a specific device cannot move to another Mac or hosted adapter. */
  requiredDeviceId?: string;
  /** A local-only source cannot be sent to a subscription CLI or hosted service. */
  localOnly?: boolean;
}): AiRouteDecision {
  const spec = AI_ROUTED_OPERATIONS[input.operation];
  const candidates: AiRouteCandidate[] = [];
  const skipped: AiRouteSkip[] = [];
  const skip = (kind: AiConnectionKind, reason: string) => { skipped.push({ kind, reason }); };
  let requested: AiRouteDecision["requested"] = null;
  const chain = orderAiRouteSteps(input.settings.chain);
  let missingSubscriptionModel = false;
  const owners = new Set(input.requester ? [input.requester.userId] : []);
  if (input.background && input.requester && AI_DEVICE_ADAPTERS[input.operation]?.teamSubscription) {
    for (const owner of input.optedInOwners ?? []) owners.add(owner);
  }
  for (const step of chain) {
    const label = AI_KIND_LABELS[step.kind];
    if (!(spec.kinds as readonly AiConnectionKind[]).includes(step.kind)) { skip(step.kind, capabilityReason(step.kind, spec.modality, input.operation)); continue; }
    const personal = PERSONAL_CONNECTION_KINDS.includes(step.kind);
    const local = step.kind === "device_ollama";
    // Never a teammate's Mac unless that teammate opted in: only the requester's connections and opted-in owners are considered.
    const pool = input.connections.filter(c => c.kind === step.kind && (local ? !!input.requester && c.ownerUserId === input.requester.userId : !personal || (!!c.ownerUserId && owners.has(c.ownerUserId))));
    const resolve = (connection?: AiConnection) => resolveStepModel(input.operation, step, input.settings, connection);
    const firstModel = resolve(pool[0]).model;
    const pinnedSubscription = (personal || step.kind === "chatgpt_subscription") && !!(input.settings.taskDefaults[spec.family]?.[step.kind] ?? step.model);
    if (pinnedSubscription && !pool.some(c => c.status === "ready" && !resolve(c).reason)) missingSubscriptionModel = true;
    requested ??= { kind: step.kind, model: firstModel ?? null };
    if (input.localOnly && !local) { skip(step.kind, `${label}: unavailable for local-only evidence`); continue; }
    if (personal && !owners.size) { skip(step.kind, `${label}: this job has no authorised subscription owner`); continue; }
    if (PAID_CONNECTION_KINDS.includes(step.kind) && input.background && !input.paidApproved) {
      skip(step.kind, `${label}: unattended work needs explicit approval to spend`);
      continue;
    }
    if (!pool.length) { skip(step.kind, (personal || local) ? `${label} isn't set up on your Mac` : `${label} isn't connected`); continue; }
    if (PAID_CONNECTION_KINDS.includes(step.kind)) {
      // A stale model preference is not permission to move work to a paid API.
      if (missingSubscriptionModel) { skip(step.kind, "Choose an available subscription model before using paid fallback."); continue; }
      const limits = input.budget?.limits;
      const runCap = input.budget?.knowledge?.paidMicros;
      if (input.operation === "knowledge_synthesis" && runCap != null && runCap < (input.budget?.estimateMicros ?? 0)) {
        skip(step.kind, `${label}: Knowledge paid cost limit`); continue;
      }
      if (limits?.paidFallbackEnabled === false) { skip(step.kind, `${label}: paid fallback permission is off`); continue; }
      if (!input.budget || input.budget.capMicros <= 0) { skip(step.kind, `${label}: no monthly cap set`); continue; }
      if (input.budget.usedMicros + input.budget.estimateMicros > input.budget.capMicros) { skip(step.kind, `${label}: monthly cap reached`); continue; }
      const { heldMicros = 0, todaySpentMicros = 0, openaiUsedMicros = 0, geminiUsedMicros = 0, estimateMicros } = input.budget;
      if (limits?.dailyMicros != null && todaySpentMicros + heldMicros + estimateMicros > limits.dailyMicros) {
        skip(step.kind, `${label}: daily Location cap reached`); continue;
      }
      const providerCap = step.kind === "openai_key" ? limits?.openaiMonthlyMicros : limits?.geminiMonthlyMicros;
      const providerUsed = step.kind === "openai_key" ? openaiUsedMicros : geminiUsedMicros;
      if (providerCap != null && providerUsed + estimateMicros > providerCap) {
        skip(step.kind, `${label}: monthly provider cap reached`); continue;
      }
    }
    const own = (c: AiConnection) => Number(!!input.requester && c.ownerUserId === input.requester.userId);
    const available = pool.filter(c => !input.requiredDeviceId || c.deviceId === input.requiredDeviceId);
    if (!available.length) { skip(step.kind, `${label}: unavailable on the required device`); continue; }
    const ready = available.filter(c => c.status === "ready").sort((a, b) => own(b) - own(a) || (b.remainingPercent ?? 50) - (a.remainingPercent ?? 50));
    if (!ready.length) { const why = statusReason(available[0]); skip(step.kind, why.startsWith(label) ? why : `${label}: ${why.charAt(0).toLowerCase()}${why.slice(1)}`); continue; }
    const connection = ready.find(c => !resolve(c).reason);
    if (!connection) {
      const problem = resolve(ready[0]);
      if (problem.model && (personal || local || step.kind === "chatgpt_subscription")) missingSubscriptionModel = true;
      skip(step.kind, label + ": " + problem.reason);
      continue;
    }
    const chosen = resolve(connection).model;
    candidates.push({ kind: step.kind, model: chosen ?? null, ...(step.reasoning && chosen === step.model ? { reasoning: step.reasoning } : {}), connectionId: connection.id, ...(connection.deviceId ? { deviceId: connection.deviceId } : {}),
      ...(personal && !own(connection) ? { delegated: true } : {}), paid: PAID_CONNECTION_KINDS.includes(step.kind), label });
  }
  const first = candidates[0];
  const switched = first && requested && (requested.kind !== first.kind) ? skipped.find(s => s.kind === requested!.kind) : undefined;
  return {
    operation: input.operation, requested, candidates, skipped,
    switchReason: switched && first ? `${switched.reason} → ${first.label}` : null,
    stopReason: first ? null : !input.settings.chain.length ? "No AI connections are ordered for this Location." : skipped.map(s => s.reason).join("; "),
  };
}

/** Respect the saved order within each funding group. Paid fallbacks always follow subscriptions and local models. */
export function orderAiRouteSteps<T extends { kind: AiConnectionKind }>(steps: readonly T[]): T[] {
  return [...steps].sort((a, b) => aiFundingRank(a.kind) - aiFundingRank(b.kind));
}

/** What an unattended job does with a resolved route: run on the first eligible step, or wait. It never fails over to paid on its own. */
export type AiAdmission =
  | { state: "run"; candidate: AiRouteCandidate; switchReason: string | null }
  | { state: "wait"; reasons: string[] };

/**
 * Admission for unattended work (background learning). Subscriptions and local models come before user-added fallbacks,
 * each group in the Location's own order. A paid step is admitted only when `paidApproved` is true for this run, which only an
 * explicit, separately confirmed choice sets. With no eligible step the job waits with the reasons; it neither fails nor
 * falls back to a paid provider.
 */
export function admitUnattendedRoute(decision: AiRouteDecision, options: { paidApproved?: boolean } = {}): AiAdmission {
  const eligible = decision.candidates.filter(c => !c.paid || options.paidApproved === true);
  const first = orderAiRouteSteps(eligible)[0];
  if (first) return { state: "run", candidate: first, switchReason: decision.requested && decision.requested.kind !== first.kind ? decision.switchReason ?? `${first.label} runs this` : null };
  const held = decision.candidates.filter(c => c.paid).map(c => `${c.label}: paid, needs your explicit approval`);
  const reasons = [...decision.skipped.map(s => s.reason), ...held];
  return { state: "wait", reasons: reasons.length ? reasons : [decision.stopReason ?? "No AI connection in this Location's order is ready."] };
}

/** Where a failed attempt stands. Only `before_generation` (capacity/limit/admission, or a provider 429/quota rejection before output) may move on. */
export type AiAttemptFailure = { stage: "before_generation" | "started" | "uncertain"; reason: string };
/**
 * The next candidate after a failure, or a stop. A run that already started, or whose outcome is uncertain, is never
 * replayed automatically on any step (the existing replay fences stay authoritative).
 */
export function nextAiRoute(decision: AiRouteDecision, current: AiConnectionKind, failure: AiAttemptFailure):
  { next: AiRouteCandidate; switchReason: string } | { next: null; stopReason: string } {
  if (failure.stage !== "before_generation") return { next: null, stopReason: "This run already started, so it isn't replayed automatically. Start a new request." };
  const index = decision.candidates.findIndex(c => c.kind === current);
  const next = index >= 0 ? decision.candidates[index + 1] : undefined;
  if (!next) return { next: null, stopReason: `${failure.reason}; no further step in this Location's order can run it` };
  return { next, switchReason: `${failure.reason} → ${next.label}` };
}

/** One plain sentence for the UI: which route will run and, when it is not the first choice, why. Null when nothing runs. */
export function describeTextRoute(decision: AiRouteDecision): string | null {
  const step = decision.candidates[0];
  if (!step) return null;
  const via = step.kind === "device_codex" || step.kind === "device_claude" ? `${step.label} on ${step.delegated ? "an opted-in Mac" : "your Mac"}` : `${step.label}${step.paid ? " (paid)" : ""}`;
  const asked = decision.requested;
  if (!asked || asked.kind === step.kind) return `Using ${via}${step.model ? ` · ${step.model}` : ""}.`;
  const why = decision.skipped.find(s => s.kind === asked.kind)?.reason ?? `${AI_KIND_LABELS[asked.kind]} isn't available`;
  const label = AI_KIND_LABELS[asked.kind];
  const clean = (why.toLowerCase().startsWith(label.toLowerCase()) ? why.slice(label.length).replace(/^:?\s*/, "") : why).replace(/\s*\(resets[^)]*\)/, "");
  return `${AI_KIND_LABELS[asked.kind]}: ${clean.charAt(0).toLowerCase()}${clean.slice(1)}. Using ${via}${step.model ? ` · ${step.model}` : ""} instead.`;
}

