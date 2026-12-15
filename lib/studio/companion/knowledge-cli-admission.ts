import { randomUUID } from "node:crypto";
import { open, rename, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { withKnowledgeAgentMcp } from "../knowledge-agent/broker";
import { knowledgeAgentTools, knowledgeAgentToolsFor } from "../knowledge-agent/tools";
import { StudioProviderRejectedError } from "../worker/handlers";
import { defaultConfigDir, writePrivateJson } from "./config";
import { CompanionProcessError, runNativeProcess, type ProcessRunner } from "./process";
import { tmpdir } from "node:os";
import { createLocalTextAdapter, modelPattern, type CliReadiness, type LocalProvider } from "./providers";

// Bump when restricted launch settings, stream validation, or the MCP contract changes incompatibly.
const contract = 4;
export const knowledgeCliVersion = /^\d{1,5}\.\d{1,5}\.\d{1,5}(?:[-+][\w.-]{1,30})?$/;
const providers = ["codex", "claude"] as const;
const entry = z.object({ version: z.string().regex(knowledgeCliVersion), result: z.enum(["admitted", "failed", "checking"]), retryAt: z.number().finite() });
const cacheSchema = z.object({ contract: z.literal(contract), codex: entry.optional(), claude: entry.optional() });
type Cache = z.infer<typeof cacheSchema>;
const modelLimit = 30;
const modelOutcome = z.object({
  provider: z.enum(providers),
  version: z.string().regex(knowledgeCliVersion),
  model: z.string().regex(modelPattern),
  result: z.enum(["admitted", "failed"]),
  checkedAt: z.number().int().positive().max(9_999_999_999_999),
});
type ModelOutcome = z.infer<typeof modelOutcome>;
const outcomesSchema = z.object({ contract: z.literal(contract), rows: z.array(modelOutcome).max(modelLimit) });
const modelKey = ({ provider, version, model }: Pick<ModelOutcome, "provider" | "version" | "model">) =>
  JSON.stringify([provider, version, model]);

async function readPrivateJson(file: string, limit: number): Promise<unknown> {
  try {
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (stat.isFile() && stat.uid === process.getuid?.() && (stat.mode & 0o077) === 0 && stat.size <= limit)
        return JSON.parse(await handle.readFile("utf8"));
    } finally { await handle.close(); }
  } catch { /* Missing or untrusted state requires a new probe. */ }
}

async function verifyProcessControls(signal: AbortSignal, run: ProcessRunner) {
  const request = { command: process.execPath, args: ["-e", "setInterval(() => {}, 1000)"], cwd: tmpdir(), maxOutputBytes: 512 };
  const expected = async (result: Promise<unknown>, code: CompanionProcessError["code"]) => {
    try { await result; }
    catch (error) { if (error instanceof CompanionProcessError && error.code === code) return; }
    throw new Error("knowledge_cli_process_controls");
  };
  signal.throwIfAborted();
  const cancelled = new AbortController();
  const pending = run({ ...request, signal: AbortSignal.any([cancelled.signal, signal]), timeoutMs: 2000 });
  cancelled.abort();
  await expected(pending, "cli_cancelled");
  await expected(run({ ...request, signal, timeoutMs: 80 }), "cli_timeout");
}

export async function probeKnowledgeCli(provider: LocalProvider, version: string, signal: AbortSignal, run?: ProcessRunner, model?: string) {
  await verifyProcessControls(signal, run ?? runNativeProcess);
  const part = randomUUID();
  const topic = randomUUID();
  const source = randomUUID();
  const receipt = randomUUID();
  const quote = "The sample orchard journal exports soil measurements as CSV.";
  const tools = knowledgeAgentToolsFor(false, false, false, true);
  let read = false;
  let proposed = false;
  let completed = false;
  let reportedUsage = false;
  const adapter = createLocalTextAdapter(provider, run, installed => installed === version);
  await withKnowledgeAgentMcp(async (tool, args) => {
    if (tool === "read_source_chunk") {
      const input = knowledgeAgentTools.read_source_chunk.input.parse(args);
      if (input.sourceRevisionId !== source) return { error: "invalid_source" };
      read = true;
      return { partId: part, text: quote };
    }
    if (tool === "propose_paste_change") {
      const input = knowledgeAgentTools.propose_paste_change.input.parse(args);
      if (!read || input.operation !== "add" || input.targetTopicId !== topic
        || input.evidenceRefs.length !== 1 || input.evidenceRefs[0].chunkId !== part || input.evidenceRefs[0].quote !== quote)
        return { error: "invalid_evidence" };
      proposed = true;
      return { proposalId: receipt };
    }
    if (tool === "complete_intake") {
      const input = knowledgeAgentTools.complete_intake.input.parse(args);
      completed = proposed && input.processedPartIds.length === 1 && input.processedPartIds[0] === part
        && input.proposalIds.length === 1 && input.proposalIds[0] === receipt;
      return completed ? { completionPending: true } : { error: "incomplete_coverage" };
    }
    return { error: "unavailable" };
  }, connection => adapter.generate({
    prompt: "Run the synthetic Knowledge contract check described in the system instructions.",
    model, signal, timeoutMs: 65_000, maxResultBytes: 512, quickDerivation: true, jsonSchema: {},
    onUsage: usage => { reportedUsage = usage.input > 0 && usage.output > 0 && (usage.cached === null || usage.cached <= usage.input); },
    validate: value => {
      if (!completed || !reportedUsage) throw new Error("knowledge_cli_contract_incomplete");
      return z.object({ status: z.literal("section_ready") }).strict().parse(JSON.parse(z.string().parse(value)));
    },
    knowledgeAgent: { ...connection, tools, skill: [
      "Use only the supplied Knowledge MCP tools to test their contract. This is a private synthetic fixture.",
      `Call read_source_chunk with sourceRevisionId "${source}". Use its partId as chunkId and copy the exact sentence as the quote.`,
      `Call propose_paste_change with requestKey "cli-test", operation "add", targetTopicId "${topic}", baseVersions {}, reason "Synthetic check", text equal to the exact sentence, independentClaims of [the exact sentence], and evidenceRefs of [{chunkId, quote}].`,
      "For levels, use headline 'Orchard measurements', these bullets each with citations [0]: '**Orchard journal:** The orchard journal records measurements.', '**Soil measurements:** The journal records soil measurements.', '**CSV export:** The journal exports measurements as CSV.', and one sentenceSpan with start 0, end equal to the exact sentence length and citations [0].",
      "Call complete_intake with processedPartIds containing that partId and proposalIds containing the returned proposalId. Then reply with exactly the JSON object {\"status\":\"section_ready\"}.",
    ].join("\n") },
  }), tools);
}

export async function loadKnowledgeCliAdmission(options: {
  file?: string;
  deviceId?: string;
  probe?: typeof probeKnowledgeCli;
  now?: () => number;
  onModelResult?: () => void;
} = {}) {
  const file = options.file ?? join(defaultConfigDir(), "knowledge-cli-admission.json");
  const cached = cacheSchema.safeParse(await readPrivateJson(file, 2048));
  const cache: Cache = cached.success ? cached.data : { contract };
  const modelFile = options.deviceId ? `knowledge-cli-model-outcomes-${z.string().uuid().parse(options.deviceId)}.json` : undefined;
  const directory = dirname(file);
  const saved = modelFile ? outcomesSchema.safeParse(await readPrivateJson(join(directory, modelFile), 8192)) : undefined;
  // These rows describe the last probe. The session cache below authorizes model use.
  const outcomes = new Map(saved?.success ? saved.data.rows.map(row => [modelKey(row), row]) : []);
  let saving = Promise.resolve();
  const now = options.now ?? Date.now;
  const remember = async (key: string, row: ModelOutcome) => {
    outcomes.delete(key);
    outcomes.set(key, row);
    if (outcomes.size > modelLimit) outcomes.delete(outcomes.keys().next().value!);
    if (!modelFile) return;
    saving = saving.then(() => writePrivateJson(directory, modelFile, { contract, rows: [...outcomes.values()] }))
      .catch(() => { /* Keep reporting the outcome from this session. */ });
    await saving;
  };
  const admitted = (provider: LocalProvider, version?: string) =>
    Boolean(version && cache[provider]?.version === version && cache[provider]?.result === "admitted");
  let checking = false;
  const models = new Map<string, number>();
  const modelChecks = new Map<string, Promise<boolean>>();
  return {
    admitted,
    async admitModel(provider: LocalProvider, version: string | undefined, model: string | undefined, signal: AbortSignal) {
      if (!version || !admitted(provider, version)) return false;
      if (!model) return true;
      if (!modelPattern.test(model)) return false;
      signal.throwIfAborted();
      const scope = { provider, version, model };
      const key = modelKey(scope);
      const proof = models.get(key);
      if (proof === 0) return true;
      if (proof && proof > now()) return false;
      const running = modelChecks.get(key);
      if (running) return running;
      const check = (async () => {
        let changed = false;
        try {
          await (options.probe ?? probeKnowledgeCli)(provider, version, signal, undefined, model);
          signal.throwIfAborted();
          models.set(key, 0);
          await remember(key, { ...scope, result: "admitted", checkedAt: now() });
          changed = true;
          return true;
        } catch {
          signal.throwIfAborted();
          models.set(key, now() + 60 * 60_000);
          await remember(key, { ...scope, result: "failed", checkedAt: now() });
          changed = true;
          return false;
        } finally {
          if (models.size > modelLimit) models.delete(models.keys().next().value!);
          modelChecks.delete(key);
          if (changed) options.onModelResult?.();
        }
      })();
      modelChecks.set(key, check);
      return check;
    },
    report(status: Record<LocalProvider, CliReadiness>) {
      const latest = [...outcomes.values()].reverse();
      return providers.flatMap(provider => {
        const version = status[provider].version;
        if (!status[provider].ready || !version || !knowledgeCliVersion.test(version)) return [];
        const result = admitted(provider, version) ? "admitted" : cache[provider]?.version === version ? cache[provider]?.result : "checking";
        const outcome = result === "admitted" && latest.find(row => row.provider === provider && row.version === version);
        const model = outcome && (modelChecks.has(modelKey(outcome)) ? { ...outcome, result: "checking" as const } : outcome);
        return [{ provider, version, result }, ...(model ? [model] : [])];
      });
    },
    async check(status: Record<LocalProvider, CliReadiness>, canProbe: (provider: LocalProvider) => boolean, signal: AbortSignal,
      onResult: (provider: LocalProvider, version: string, result: "admitted" | "failed") => void) {
      if (checking) return;
      checking = true;
      try {
        for (const provider of providers) {
          const { ready, version } = status[provider];
          const prior = cache[provider];
          if (signal.aborted || !canProbe(provider) || !ready || !version || !knowledgeCliVersion.test(version) || admitted(provider, version)
            || prior?.version === version && prior.retryAt > now()) continue;
          let result: "admitted" | "failed" | "checking" = "admitted";
          try { await (options.probe ?? probeKnowledgeCli)(provider, version, signal); }
          catch (error) {
            if (signal.aborted) continue;
            result = error instanceof StudioProviderRejectedError ? "checking" : "failed";
          }
          cache[provider] = { version, result, retryAt: result === "admitted" ? 0 : now() + (result === "checking" ? 5 : 60) * 60_000 };
          const temp = `${file}.${randomUUID()}`;
          try {
            await writeFile(temp, JSON.stringify(cache), { mode: 0o600, flag: "wx" });
            await rename(temp, file);
          } catch { /* This session still holds the real probe result. */ }
          finally { await rm(temp, { force: true }).catch(() => undefined); }
          if (result !== "checking") onResult(provider, version, result);
        }
      } finally { checking = false; }
    },
  };
}
