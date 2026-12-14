import db from "@/lib/db";
import { createStudioDb } from "@/lib/studio/db";
import { loadAiConnections } from "./connections-store";
import { CHATGPT_SUBSCRIPTION_DEFAULT_MODEL } from "./chatgpt-subscription";
import { planCrmRoute, runCrmRoute, type CrmRoutedOperation, type CrmRoutePlan, type CrmRouteStep } from "./crm-routing";
import { GEMINI_FLASH_LATEST_ALIAS } from "./models";
import { OPENAI_DEFAULT_TEXT_MODEL } from "./openai-models";
import { calculateAiCost } from "./pricing-engine";
import { calculateRunCost } from "./pricing";
import { AiRouteUnavailableError, classifyAiAttemptFailure } from "./route-errors";
import { getLocationAiBudget, readLocationAiRouting, toAiRouteBudget } from "./routing-store";

const studio = createStudioDb(db);
const MIN_RESERVATION_MICROS = 10_000;
export const CRM_DEFAULT_OUTPUT_TOKENS = 4096;

export async function loadCrmRoutePlan(input: {
  locationId: string; operation?: CrmRoutedOperation; interactive: boolean; hintModel?: string | null; explicitModel?: boolean;
  routing?: Awaited<ReturnType<typeof readLocationAiRouting>>;
}): Promise<CrmRoutePlan> {
  const [routing, connections] = await Promise.all([input.routing ?? readLocationAiRouting(input.locationId), loadAiConnections(input.locationId)]);
  const budget = routing.settings.chain.some(step => step.kind === "openai_key" || step.kind === "gemini_key")
    ? await getLocationAiBudget(input.locationId, studio).catch(() => null)
    : null;
  return planCrmRoute({
    operation: input.operation ?? "crm_text", settings: routing.settings, payload: routing.payload,
    connections: connections.connections ?? [], interactive: input.interactive,
    hintModel: input.hintModel, explicitModel: input.explicitModel,
    budget: budget && toAiRouteBudget(budget, MIN_RESERVATION_MICROS),
    defaults: { gemini_key: GEMINI_FLASH_LATEST_ALIAS, openai_key: OPENAI_DEFAULT_TEXT_MODEL, chatgpt_subscription: CHATGPT_SUBSCRIPTION_DEFAULT_MODEL },
  });
}

export async function runLocationCrmRoute<T>(
  plan: CrmRoutePlan,
  locationId: string,
  estimate: { inputChars: number; outputTokens: number; dispatch?: { jobId: string; workerId: string; leaseToken: string }; maxPaidMicros?: number; budgetTokens?: number },
  execute: (step: CrmRouteStep) => Promise<T>,
  usageOf: (value: T) => { model: string; inputTokens: number; outputTokens: number; reported?: boolean },
) {
  return runCrmRoute(plan, async (step, route) => {
    if (!step.paid) return execute(step);
    const provider = step.kind === "openai_key" ? "openai" : "google_gemini";
    const cost = async (model: string | null, inputTokens: number, outputTokens: number) => {
      const dollars = await calculateAiCost({ provider, model: model ?? "", locationId, inputTokens, outputTokens });
      const fallback = provider === "google_gemini" && model ? calculateRunCost(model, inputTokens, outputTokens) : 0;
      return Math.ceil((dollars || fallback) * 1_000_000);
    };
    const estimatedCost = await cost(step.model, estimate.inputChars, estimate.outputTokens);
    const reservedMicros = Math.max(MIN_RESERVATION_MICROS, estimatedCost);
    if (estimate.maxPaidMicros !== undefined && (!estimatedCost || reservedMicros > estimate.maxPaidMicros)) {
      throw new AiRouteUnavailableError(`${step.label}: check the model price and the per-run spending limit`);
    }
    const dispatch = estimate.dispatch ? {
      dispatchKey: estimate.dispatch.jobId, workerId: estimate.dispatch.workerId, leaseToken: estimate.dispatch.leaseToken,
      ...(estimate.budgetTokens === undefined ? {} : { budgetTokens: estimate.budgetTokens }),
    } : {};
    const usageId = await studio.call<string | null>("studio_reserve_crm_ai_spend", {
      p_location_id: locationId, p_kind: step.kind, p_operation: plan.operation,
      p_estimated_micros: reservedMicros, p_route: { ...route, ...dispatch },
    });
    if (!usageId) throw new AiRouteUnavailableError(`${step.label}: paid fallback permission, connection order or spending limits changed. Check AI settings`);

    const started = performance.now();
    let result: T;
    try {
      result = await execute(step);
    } catch (error) {
      if (classifyAiAttemptFailure(error).stage === "before_generation") {
        await studio.call("studio_release_crm_ai_spend", { p_location_id: locationId, p_usage_id: usageId })
          .catch(releaseError => console.error("[CRM AI budget] Failed to release reservation", usageId, releaseError));
      }
      throw error;
    }
    // Unknown provider outcome or failed settlement leaves the hold in place.
    try {
      const usage = usageOf(result);
      const synthesis = plan.operation === "knowledge_synthesis";
      const reported = !synthesis || usage.reported === true;
      const actualMicros = !reported ? null : await cost(usage.model, usage.inputTokens, usage.outputTokens);
      const reportedZero = actualMicros === 0 && usage.inputTokens === 0 && usage.outputTokens === 0;
      const settledMicros = synthesis ? (reportedZero ? 0 : actualMicros || null) : actualMicros || reservedMicros;
      const model = usage.model.replace(/^models\//, "");
      await studio.call("studio_settle_crm_ai_spend", {
        p_location_id: locationId, p_usage_id: usageId, p_cost_micros: settledMicros,
        p_model: synthesis && !/^[A-Za-z0-9._:-]{1,100}$/.test(model) ? null : model.slice(0, 100),
        p_input_tokens: reported ? usage.inputTokens : null,
        p_output_tokens: reported ? usage.outputTokens : null,
        p_route: { ...route, elapsedMs: Math.round(performance.now() - started), execution: "hosted", actual: { kind: step.kind, model: usage.model } },
      });
    } catch (error) {
      console.error("[CRM AI budget] Failed to settle reservation", usageId, error);
    }
    return result;
  });
}
