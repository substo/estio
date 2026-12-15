import { z } from "zod";
import { redactEvidenceSecrets } from "./companion/knowledge-conversation-redaction";

const count = z.number().int().min(0).max(2_147_483_647);
const totals = z.object({ input: count, output: count, cached: z.unknown() });
const report = z.object({ provider: z.enum(["codex", "claude", "ollama"]), actualModel: z.unknown(), usage: z.unknown() });

/** Optional failure telemetry must never prevent the failure itself from being recorded. */
export function readKnowledgeFailureUsage(value: unknown) {
  const parsed = report.safeParse(value);
  if (!parsed.success) return undefined;
  const { provider, actualModel, usage } = parsed.data;
  const measured = totals.safeParse(usage);
  const model = typeof actualModel === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/.test(actualModel)
    && !actualModel.includes("://") && redactEvidenceSecrets(actualModel) === actualModel ? actualModel : undefined;
  const cached = count.safeParse(measured.data?.cached);
  return { provider, actualModel: model, usage: measured.success
    ? { ...measured.data, cached: cached.success && cached.data <= measured.data.input ? cached.data : null }
    : undefined };
}

export type KnowledgeFailureUsage = NonNullable<ReturnType<typeof readKnowledgeFailureUsage>>;
