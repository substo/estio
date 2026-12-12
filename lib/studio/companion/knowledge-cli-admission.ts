import { randomUUID } from "node:crypto";
import { open, rename, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { withKnowledgeAgentMcp } from "../knowledge-agent/broker";
import { isAdmittedKnowledgeAgentCli, knowledgeAgentCompletion, knowledgeAgentTools, knowledgeAgentToolsFor } from "../knowledge-agent/tools";
import { StudioProviderRejectedError } from "../worker/handlers";
import { defaultConfigDir } from "./config";
import { createLocalTextAdapter, type CliReadiness, type LocalProvider } from "./providers";

// Bump when restricted launch settings, stream validation, or the MCP contract changes incompatibly.
const contract = 1;
export const knowledgeCliVersion = /^\d{1,5}\.\d{1,5}\.\d{1,5}(?:[-+][\w.-]{1,30})?$/;
const providers = ["codex", "claude"] as const;
const entry = z.object({ version: z.string().regex(knowledgeCliVersion), result: z.enum(["admitted", "failed", "checking"]), retryAt: z.number().finite() });
const cacheSchema = z.object({ contract: z.literal(contract), codex: entry.optional(), claude: entry.optional() });
type Cache = z.infer<typeof cacheSchema>;

export async function probeKnowledgeCli(provider: LocalProvider, version: string, signal: AbortSignal) {
  const part = randomUUID();
  const topic = randomUUID();
  const receipt = randomUUID();
  const capability = randomUUID();
  const quote = "The sample orchard journal exports soil measurements as CSV.";
  const tools = knowledgeAgentToolsFor(true);
  let read = false;
  let proposed = false;
  let completed = false;
  const adapter = createLocalTextAdapter(provider, undefined, installed => installed === version);
  await withKnowledgeAgentMcp(async (tool, args) => {
    if (tool === "read_thread") {
      read = true;
      return { parts: [{ partId: part, text: quote }], nextCursor: null };
    }
    if (tool === "propose_change") {
      const input = knowledgeAgentTools.propose_change.input.parse(args);
      if (!read || input.operation !== "insert" || input.targetTopicId !== topic || !input.levels ||
        !input.evidenceRefs.some(ref => "chunkId" in ref && ref.chunkId === part && ref.quote === quote))
        return { error: "invalid_evidence" };
      proposed = true;
      return { proposalId: receipt };
    }
    if (tool === "complete_intake") {
      const input = knowledgeAgentTools.complete_intake.input.parse(args);
      completed = proposed && input.processedPartIds.length === 1 && input.processedPartIds[0] === part
        && input.proposalIds.length === 1 && input.proposalIds[0] === receipt;
      return completed ? { completeRequested: true } : { error: "incomplete_coverage" };
    }
    return { error: "unavailable" };
  }, connection => adapter.generate({
    prompt: "Run the synthetic Knowledge contract check described in the system instructions.",
    signal, timeoutMs: 65_000, maxResultBytes: 512, quickDerivation: true, jsonSchema: {},
    validate: value => z.string().parse(value),
    knowledgeAgent: { ...connection, tools, skill: [
      "Use only the supplied Knowledge MCP tools to test their contract. This is a private synthetic fixture.",
      "Call read_thread. Use its partId as chunkId and copy the exact sentence as the quote.",
      `Call propose_change with requestKey "cli-test", operation "insert", targetTopicId "${topic}", a short reason and text, the evidenceRefs, and levels with a headline, three concise cited bullets and cited sentenceSpans, using the tool schema.`,
      "Call complete_intake with processedPartIds containing that partId and proposalIds containing the returned proposalId. Then reply with a short confirmation.",
    ].join("\n") },
  }), tools);
  if (!completed) throw new Error("knowledge_cli_contract_incomplete");
  knowledgeAgentCompletion.parse({ knowledgeAgent: true, capability, provider, model: "native-default", usage: { input: 0, cached: 0, output: 0 }, wallMs: 0 });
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
    isAdmittedKnowledgeAgentCli(provider, version) || Boolean(version && cache[provider]?.version === version && cache[provider]?.result === "admitted");
  let checking = false;
  return {
    admitted,
    report(status: Record<LocalProvider, CliReadiness>) {
      return providers.flatMap(provider => {
        const version = status[provider].version;
        if (!status[provider].ready || !version || !knowledgeCliVersion.test(version) || isAdmittedKnowledgeAgentCli(provider, version)) return [];
        const result = admitted(provider, version) ? "admitted" : cache[provider]?.version === version ? cache[provider]?.result : "checking";
        return [{ provider, version, result }];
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
