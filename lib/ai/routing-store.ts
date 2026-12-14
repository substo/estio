import { Prisma } from "@prisma/client";
import db from "@/lib/db";
import { settingsService } from "@/lib/settings/service";
import { SETTINGS_DOMAINS } from "@/lib/settings/constants";
import { createStudioDb } from "@/lib/studio/db";
import { usagePeriodStarts } from "./usage-periods";
import { readAiRoutingSettings, type AiRoutingSettings } from "./routing";

/**
 * Worker-safe reads behind the Location AI routing (both apps): the saved order/task models and the one monthly cap.
 * Callers authorise the Location first. lib/ai/routing-service.ts adds access checks and saving.
 */
export type AiSpendingLimits = {
  dailyMicros: number | null;
  openaiMonthlyMicros: number | null;
  geminiMonthlyMicros: number | null;
  paidFallbackEnabled: boolean;
};
export type AiRoutingBudget = {
  capMicros: number;
  spentMicros: number;
  heldMicros: number;
  month: string;
  limits?: AiSpendingLimits;
  knowledge?: { tokens: number | null; seconds: number | null; paidMicros: number | null };
  todaySpentMicros?: number;
  openaiUsedMicros?: number;
  geminiUsedMicros?: number;
};
export function toAiRouteBudget(budget: AiRoutingBudget, estimateMicros: number) {
  return { ...budget, usedMicros: budget.spentMicros + budget.heldMicros, estimateMicros };
}
export const aiRoutingDocument = (locationId: string) => ({ scopeType: "LOCATION" as const, scopeId: locationId, domain: SETTINGS_DOMAINS.LOCATION_AI });
const currentMonth = () => { const now = new Date(); return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`; };

/** `payload` is the whole Location AI document: the legacy per-task model fields are read from it as migration defaults. */
export async function readLocationAiRouting(locationId: string): Promise<{ settings: AiRoutingSettings; saved: boolean; version: number; payload: Record<string, unknown> }> {
  const doc = await settingsService.getDocument<Record<string, unknown> & { aiRouting?: unknown }>(aiRoutingDocument(locationId));
  const payload = doc?.payload ?? {};
  return { settings: readAiRoutingSettings(payload.aiRouting), saved: payload.aiRouting !== undefined, version: doc?.version ?? 0, payload };
}

/** Advisory snapshot. SQL checks current limits again when it creates a hold. */
export async function getLocationAiBudget(locationId: string, studio = createStudioDb(db)): Promise<AiRoutingBudget> {
  const { startOfToday, startOfMonth } = usagePeriodStarts(new Date());
  const month = startOfMonth.toISOString().slice(0, 10);
  const row = await studio.one<{
    monthly_budget_micros: bigint; daily_budget_micros: bigint | null;
    openai_monthly_budget_micros: bigint | null; gemini_monthly_budget_micros: bigint | null;
    paid_fallback_enabled: boolean;
    knowledge_run_tokens: number | null; knowledge_run_seconds: number | null; knowledge_run_paid_micros: number | null;
    spent: bigint; held: bigint; today: bigint; openai: bigint; gemini: bigint;
  }>(Prisma.sql`
    select s.monthly_budget_micros, s.daily_budget_micros, s.openai_monthly_budget_micros,
      s.gemini_monthly_budget_micros, s.paid_fallback_enabled,
      s.knowledge_run_tokens, s.knowledge_run_seconds, s.knowledge_run_paid_micros, u.*
    from studio.studio_location_ai_settings s
    cross join lateral (
      select sum(cost_micros) filter (where status='settled') as spent,
        sum(reserved_micros) filter (where status='reserved') as held,
        sum(cost_micros) filter (where status='settled' and reserved_at >= ${startOfToday}) as today,
        sum(coalesce(cost_micros,reserved_micros)) filter (where provider='openai') as openai,
        sum(coalesce(cost_micros,reserved_micros)) filter (where provider='google_gemini') as gemini
      from studio.studio_ai_usage
      where location_id=s.location_id and (status='reserved' or status='settled' and usage_month=${month}::date)
    ) u
    where s.location_id=${locationId}`);
  return {
    capMicros: Number(row?.monthly_budget_micros ?? 0), spentMicros: Number(row?.spent ?? 0), heldMicros: Number(row?.held ?? 0), month,
    todaySpentMicros: Number(row?.today ?? 0), openaiUsedMicros: Number(row?.openai ?? 0), geminiUsedMicros: Number(row?.gemini ?? 0),
    knowledge: { tokens: row?.knowledge_run_tokens ?? null, seconds: row?.knowledge_run_seconds ?? null,
      paidMicros: row?.knowledge_run_paid_micros ?? null },
    limits: {
      dailyMicros: row?.daily_budget_micros == null ? null : Number(row.daily_budget_micros),
      openaiMonthlyMicros: row?.openai_monthly_budget_micros == null ? null : Number(row.openai_monthly_budget_micros),
      geminiMonthlyMicros: row?.gemini_monthly_budget_micros == null ? null : Number(row.gemini_monthly_budget_micros),
      paidFallbackEnabled: row?.paid_fallback_enabled ?? false,
    },
  };
}
