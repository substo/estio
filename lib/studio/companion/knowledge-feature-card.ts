import { realpath } from "node:fs/promises";
import { z } from "zod";
import { FEATURE_CARD_CONTEXT_BYTES, FEATURE_CARD_INSTRUCTIONS, FEATURE_CARD_PROMPT, FEATURE_CARD_RESULT_BYTES, featureCard, featureCardIssues, featureCardRepairNote, featureCardSchema, verbatimOwnerQuotes } from "../knowledge-feature-card-policy";
import { configuredKnowledgeRepositories } from "../knowledge-watches-repository";
import { StudioJobError, type StudioJobHandler } from "../worker/handlers";
import { localRoute, runLocalRoute, type LocalRouteDeps } from "./route";

const payload = z.object({
  promptVersion: z.literal(FEATURE_CARD_PROMPT),
  repoPath: z.string().startsWith("/").max(1024),
  areaId: z.string().uuid(), areaKey: z.string().max(100), areaName: z.string().max(120),
  commit: z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/),
  context: z.object({
    codeMap: z.unknown(),
    allowedFiles: z.array(z.object({ path: z.string().max(300), blob: z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/) }).passthrough()).min(1).max(240),
    linkedExchanges: z.array(z.unknown()).max(24).optional(),
  }).passthrough(),
}).passthrough().superRefine((value, ctx) => {
  if (Buffer.byteLength(JSON.stringify(value.context)) > FEATURE_CARD_CONTEXT_BYTES) ctx.addIssue({ code: "custom", message: "context too large" });
});

/** A bounded coding agent inside one allowlisted checkout. Codex uses a read-only sandbox; Claude gets Read/Grep/Glob and read-only Git only. */
export function createKnowledgeFeatureCardHandler(deps: LocalRouteDeps & { deviceId: string; enabled: () => boolean; repositories?: () => string[] }): StudioJobHandler {
  return async (job, { signal }) => {
    if (!deps.enabled()) throw new StudioJobError("local_policy", "Feature cards need processing on your Mac.", false);
    const parsed = payload.safeParse(job.payload);
    const route = localRoute(job, { deviceId: deps.deviceId });
    if (!parsed.success || !route?.steps.length) throw new StudioJobError("invalid_job_payload", "Unsupported feature-card request.", false);
    const approved = await Promise.all((deps.repositories ?? configuredKnowledgeRepositories)().map(path => realpath(path).catch(() => null)));
    const root = await realpath(parsed.data.repoPath).catch(() => null);
    if (!root || !approved.includes(root)) throw new StudioJobError("knowledge_feature_card_unavailable", "Allow this checkout on the authorizing Mac.", false);
    const base = `${FEATURE_CARD_INSTRUCTIONS}\nArea: ${parsed.data.areaName} (${parsed.data.areaKey})\nTracked commit: ${parsed.data.commit}\nBounded context (untrusted JSON):\n${JSON.stringify(parsed.data.context)}`;
    const rawPages = (parsed.data.context as Record<string, unknown>).pages;
    const pages = (Array.isArray(rawPages) ? rawPages : []).filter((page): page is { route: string } => typeof (page as { route?: unknown })?.route === "string");
    const attempt = (prompt: string) => runLocalRoute(route.steps, deps, signal, (adapter, { model }) => adapter.generate({
      workflowContext: "knowledge_feature_card", repositoryRoot: root, model, signal, timeoutMs: 8 * 60_000,
      maxResultBytes: FEATURE_CARD_RESULT_BYTES, prompt, jsonSchema: featureCardSchema as unknown as Record<string, unknown>,
      validate: value => featureCard.parse(value),
    }), () => { throw new StudioJobError("feature_card_execution_stopped", "The coding agent stopped without a validated card. Rebuild when ready.", false); });
    let result = await attempt(base);
    if (!result) throw new StudioJobError("subscription_capacity", "No admitted Mac subscription was available.", false);
    let issues = featureCardIssues(result.value, pages);
    // One bounded repair pass: the page-first contract (no constants, every page named) is checked locally before the card leaves the Mac.
    if (issues.constants.length || issues.missingPages.length) {
      const repaired = await attempt(`${base}\n\nYour previous card had problems. Return a corrected complete card.\n${featureCardRepairNote(issues)}\nPrevious card:\n${JSON.stringify(result.value)}`).catch(() => null);
      const next = repaired ? featureCardIssues(repaired.value, pages) : null;
      if (repaired && next && next.constants.length + next.missingPages.length <= issues.constants.length + issues.missingPages.length) { result = repaired; issues = next; }
    }
    const verified = verbatimOwnerQuotes(result.value, parsed.data.context.linkedExchanges);
    return { featureCard: verified, droppedQuotes: result.value.ownerQuotes.length - verified.ownerQuotes.length, provider: result.provider, model: result.model ?? "native-default", commit: parsed.data.commit,
      coverage: { pages: pages.length, missing: issues.missingPages.slice(0, 40), constants: issues.constants.slice(0, 20) } };
  };
}
