import { randomUUID } from "node:crypto";
import { open, rename, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { withKnowledgeAgentMcp } from "../knowledge-agent/broker";
import { knowledgeAgentTools, knowledgeAgentToolsFor } from "../knowledge-agent/tools";
import { StudioProviderRejectedError } from "../worker/handlers";
import { defaultConfigDir } from "./config";
import { CompanionProcessError, runNativeProcess, type ProcessRunner } from "./process";
import { tmpdir } from "node:os";
import { createLocalTextAdapter, type CliReadiness, type LocalProvider } from "./providers";

// Bump when restricted launch settings, stream validation, or the MCP contract changes incompatibly.
const contract = 4;
export const knowledgeCliVersion = /^\d{1,5}\.\d{1,5}\.\d{1,5}(?:[-+][\w.-]{1,30})?$/;
const providers = ["codex", "claude"] as const;
const entry = z.object({ version: z.string().regex(knowledgeCliVersion), result: z.enum(["admitted", "failed", "checking"]), retryAt: z.number().finite() });
const cacheSchema = z.object({ contract: z.literal(contract), codex: entry.optional(), claude: entry.optional() });
type Cache = z.infer<typeof cacheSchema>;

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
  probe?: typeof probeKnowledgeCli;
  now?: () => number;
} = {}) {
  const file = options.file ?? join(defaultConfigDir(), "knowledge-cli-admission.json");
  let cache: Cache = { contract };
  try {
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = await handle.stat();
      if (stat.isFile() && stat.uid === process.getuid?.() && (stat.mode & 0o077) === 0 && stat.size <= 2048)
        cache = cacheSchema.parse(JSON.parse(await handle.readFile("utf8")));
    } finally { await handle.close(); }
  } catch { /* Missing or untrusted proof requires the canary again. */ }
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
      const key = JSON.stringify([provider, version, model]);
      const proof = models.get(key);
      const now = options.now ?? Date.now;
      if (proof === 0) return true;
      if (proof && proof > now()) return false;
      const running = modelChecks.get(key);
      if (running) return running;
      const check = (async () => {
        try {
          await (options.probe ?? probeKnowledgeCli)(provider, version, signal, undefined, model);
          models.set(key, 0);
          return true;
        } catch {
          signal.throwIfAborted();
          models.delete(key);
          models.set(key, now() + 60 * 60_000);
          return false;
        } finally {
          if (models.size > 30) models.delete(models.keys().next().value!);
          modelChecks.delete(key);
        }
      })();
      modelChecks.set(key, check);
      return check;
    },
    report(status: Record<LocalProvider, CliReadiness>) {
      return providers.flatMap(provider => {
        const version = status[provider].version;
        if (!status[provider].ready || !version || !knowledgeCliVersion.test(version)) return [];
        const result = admitted(provider, version) ? "admitted" : cache[provider]?.version === version ? cache[provider]?.result : "checking";
        // Keep reporting unresolved failures after the retry cooldown. A successful retry clears the failure.
        const failedModel = [...models].reverse().find(([key, retryAt]) => {
          const [name, testedVersion] = JSON.parse(key) as [string, string, string];
          return name === provider && testedVersion === version && retryAt > 0;
        });
        return [{ provider, version, result }, ...(failedModel ? [{
          provider, version, result: "failed" as const, model: (JSON.parse(failedModel[0]) as [string, string, string])[2],
        }] : [])];
      });
    },
    async check(status: Record<LocalProvider, CliReadiness>, canProbe: (provider: LocalProvider) => boolean, signal: AbortSignal,
      onResult: (provider: LocalProvider, version: string, result: "admitted" | "failed") => void) {
      if (checking) return;
      checking = true;
      const now = options.now ?? Date.now;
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
