#!/usr/bin/env tsx
/** Read-only Phase 15 pilot. Private output goes only to /tmp/kb-pilot-card.json. */
import { writeFile } from "node:fs/promises";
import { collectKnowledgeConversations } from "../lib/studio/companion/knowledge-conversations";
import { buildCodeMap } from "../lib/studio/companion/knowledge-code-map";
import { codeWorkflowNames, createCodeGit, readCodeSnapshot } from "../lib/studio/companion/knowledge-code";
import { createKnowledgeFeatureCardHandler } from "../lib/studio/companion/knowledge-feature-card";
import { createLocalTextAdapter, type LocalProvider } from "../lib/studio/companion/providers";
import { runNativeProcess } from "../lib/studio/companion/process";
import { toolSummaryTouchesPaths } from "../lib/studio/knowledge-feature-card-policy";
import { codeFeatureArea } from "../lib/studio/knowledge-code-policy";

const args = new Map(process.argv.slice(2).flatMap((value, index, all) => value.startsWith("--") && all[index + 1] ? [[value, all[index + 1]]] : []));
const repoPath = args.get("--repo") ?? "/Users/martingreen/Projects/Estio-release";
const chatRepoPath = args.get("--chats") ?? repoPath;
const ref = args.get("--ref") ?? "release/studio-go-live";
const provider = (args.get("--provider") ?? "codex") as LocalProvider;
const model = args.get("--model") ?? "gpt-6.1-terra";
const output = "/tmp/kb-pilot-card.json";
if (provider !== "codex" && provider !== "claude") throw new Error("Use --provider codex or --provider claude.");

function linkedExchanges(turns: Awaited<ReturnType<typeof collectKnowledgeConversations>>["turns"], areaPaths: Set<string>) {
  const grouped = new Map<string, typeof turns>();
  for (const turn of turns) grouped.set(turn.conversation, [...(grouped.get(turn.conversation) ?? []), turn]);
  const output: Array<{ conversation: string; messages: Array<{ recordId: string; timestamp: string; role: "user" | "assistant"; text: string }> }> = [];
  for (const [conversation, rows] of grouped) {
    const recordId = `${conversation.slice(0,8)}-${conversation.slice(8,12)}-4${conversation.slice(13,16)}-8${conversation.slice(17,20)}-${conversation.slice(20,32)}`;
    let active: typeof output[number] | null = null; let touched = false;
    for (const turn of rows) {
      if (turn.role === "user") {
        if (active && touched && active.messages.some(message => message.role === "assistant")) output.push(active);
        active = { conversation, messages: [{ recordId, timestamp: turn.timestamp, role: "user", text: turn.text }] }; touched = false;
      } else if (turn.role === "tool") {
        touched ||= toolSummaryTouchesPaths(turn.text, areaPaths);
      } else if (turn.role === "assistant" && active) active.messages.push({ recordId, timestamp: turn.timestamp, role: "assistant", text: turn.text });
    }
    if (active && touched && active.messages.some(message => message.role === "assistant")) output.push(active);
  }
  return output;
}

async function main() {
const startedAt = Date.now();
const git = createCodeGit(repoPath);
const snapshot = await readCodeSnapshot(repoPath, ref, git);
const workflowFile = snapshot.files.find(file => file.path === "lib/ai/workflow-capabilities.ts");
const map = buildCodeMap(snapshot.files, { workflows: codeWorkflowNames(workflowFile?.text ?? "") });
const features = [...map.features.values()].filter(feature => codeFeatureArea(feature).key === "studio/knowledge");
if (!features.length) throw new Error("Knowledge Base area was not found in the code map.");
const allowed = new Map<string, { path: string; blob: string }>();
for (const feature of features) for (const file of feature.files) if (allowed.size < 240) allowed.set(file.path, { path: file.path, blob: file.blob });
const codeMap = features.slice(0, 160).map(feature => ({ key: feature.key, route: feature.route, title: feature.title, kind: feature.kind,
  files: feature.files.map(file => file.path), functions: feature.functions.slice(0, 20), tables: feature.tables, sqlFunctions: feature.sqlFunctions,
  jobs: feature.jobs, handlers: feature.handlers, actions: feature.actions, open: feature.open }));

let positions = {}; let linked: ReturnType<typeof linkedExchanges> = [];
for (let batch = 0; batch < 24 && linked.length < 24; batch++) {
  const conversations = await collectKnowledgeConversations({ repoPath: chatRepoPath, agents: (args.get("--agents") ?? "t3_code,codex,claude_code").split(",") as Array<"t3_code" | "codex" | "claude_code">, since: "2026-11-01T00:00:00.000Z", positions, quickTest: false });
  linked = [...linked, ...linkedExchanges(conversations.turns, new Set(allowed.keys()))].slice(-24);
  positions = { ...positions, ...conversations.positions };
  if (!conversations.more) break;
}
// Whole exchanges only: discard oldest exchanges until the bounded request fits.
while (Buffer.byteLength(JSON.stringify(linked)) > 18_000) linked.shift();
if (process.env.PILOT_DEBUG) for (const e of linked) console.error("LINKED", e.messages.map(m => `${m.role}:${m.text.length}:${m.text.slice(0, 160).replace(/\n/g, " ")}`).join(" || "));
const context = { areaKey: "studio/knowledge", codeMap, allowedFiles: [...allowed.values()], linkedExchanges: linked };
while (Buffer.byteLength(JSON.stringify(context)) > 58_000 && context.codeMap.length > 1) context.codeMap.pop();

let outputTokens = 0;
const adapter = createLocalTextAdapter(provider, async request => {
  let result; try { result = await runNativeProcess(request); } catch (error) { if (process.env.PILOT_DEBUG) console.error("NATIVE", String((error as { stderr?: string }).stderr ?? error).slice(0, 1200)); throw error; }
  if (process.env.PILOT_DEBUG) console.error("STDOUT_TAIL", result.stdout.slice(-600));
  for (const line of result.stdout.split("\n")) try {
    const event = JSON.parse(line) as { usage?: { output_tokens?: number }; message?: { usage?: { output_tokens?: number } } };
    outputTokens = Math.max(outputTokens, Number(event.usage?.output_tokens ?? event.message?.usage?.output_tokens ?? 0));
  } catch { /* structured stream has non-JSON only on a provider failure, handled by the adapter */ }
  return result;
});
const id = "11111111-1111-4111-8111-111111111111";
const handler = createKnowledgeFeatureCardHandler({ adapter: () => adapter, usage: async () => ({}), deviceId: "pilot-mac", enabled: () => true, repositories: () => [repoPath] });
const result = await handler({ id, location_id: "pilot", kind: "studio.knowledge_feature_card", lease_token: id, attempts: 1, max_attempts: 1,
  route: { candidates: [{ kind: `device_${provider}`, model, deviceId: "pilot-mac" }] }, payload: { promptVersion: "studio.knowledge-feature-card.v1", repoPath,
    areaId: id, areaKey: "studio/knowledge", areaName: "Knowledge Base", commit: snapshot.commit, context } },
  { signal: AbortSignal.timeout(9 * 60_000), workerId: "pilot" });
await writeFile(output, JSON.stringify({ card: result.featureCard, run: { provider: result.provider, model: result.model, commit: snapshot.commit,
  outputTokens, elapsedSeconds: Math.round((Date.now() - startedAt) / 100) / 10, features: features.length, linkedExchanges: linked.length } }, null, 2), { mode: 0o600 });
console.log(JSON.stringify({ output, provider: result.provider, model: result.model, outputTokens, elapsedSeconds: Math.round((Date.now() - startedAt) / 100) / 10,
  features: features.length, linkedExchanges: linked.length }));
}
main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
