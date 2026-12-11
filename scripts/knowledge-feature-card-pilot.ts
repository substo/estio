#!/usr/bin/env tsx
/** Read-only Phase 15 pilot: the Knowledge Base parent overview plus its Sources and Updates sub-areas. Private output goes only to /tmp/kb-pilot-card.json. */
import { writeFile } from "node:fs/promises";
import { collectKnowledgeConversations } from "../lib/studio/companion/knowledge-conversations";
import { buildCodeMap } from "../lib/studio/companion/knowledge-code-map";
import { codeWorkflowNames, createCodeGit, readCodeSnapshot } from "../lib/studio/companion/knowledge-code";
import { createKnowledgeFeatureCardHandler } from "../lib/studio/companion/knowledge-feature-card";
import { createLocalTextAdapter, type LocalProvider } from "../lib/studio/companion/providers";
import { runNativeProcess } from "../lib/studio/companion/process";
import { areaLinkPaths, selectLinkedExchanges, toolSummaryTouchesPaths } from "../lib/studio/knowledge-feature-card-policy";
import { codeFeatureArea } from "../lib/studio/knowledge-code-policy";

const args = new Map(process.argv.slice(2).flatMap((value, index, all) => value.startsWith("--") && all[index + 1] ? [[value, all[index + 1]]] : []));
const repoPath = args.get("--repo") ?? "/Users/martingreen/Projects/Estio-release";
const chatRepoPath = args.get("--chats") ?? "/Users/martingreen/Projects/Estio";
const ref = args.get("--ref") ?? "release/studio-go-live";
const provider = (args.get("--provider") ?? "claude") as LocalProvider;
const model = args.get("--model") ?? "claude-sonnet-5-5";
const only = args.get("--only")?.split(",");
const agents = (args.get("--agents") ?? "t3_code,codex,claude_code").split(",") as Array<"t3_code" | "codex" | "claude_code">;
const output = "/tmp/kb-pilot-card.json";
if (provider !== "codex" && provider !== "claude") throw new Error("Use --provider codex or --provider claude.");

type Message = { recordId: string; timestamp: string; role: "user" | "assistant"; text: string };
type Exchange = { conversation: string; messages: Message[]; touched: boolean };
const uuid = (conversation: string) => `${conversation.slice(0, 8)}-${conversation.slice(8, 12)}-4${conversation.slice(13, 16)}-8${conversation.slice(17, 20)}-${conversation.slice(20, 32)}`;

/** Every exchange of the conversations, with its tool summary kept so each area can link it. */
function exchangesOf(turns: Awaited<ReturnType<typeof collectKnowledgeConversations>>["turns"]) {
  const grouped = new Map<string, typeof turns>();
  for (const turn of turns) grouped.set(turn.conversation, [...(grouped.get(turn.conversation) ?? []), turn]);
  const result: Array<{ messages: Message[]; tools: string[] }> = [];
  for (const [conversation, rows] of grouped) {
    const recordId = uuid(conversation);
    let active: { messages: Message[]; tools: string[] } | null = null;
    for (const turn of rows) {
      if (turn.role === "user") { if (active) result.push(active); active = { messages: [{ recordId, timestamp: turn.timestamp, role: "user", text: turn.text }], tools: [] }; }
      else if (turn.role === "tool") active?.tools.push(turn.text);
      else if (turn.role === "assistant" && active) active.messages.push({ recordId, timestamp: turn.timestamp, role: "assistant", text: turn.text });
    }
    if (active) result.push(active);
  }
  return result;
}

async function main() {
  const startedAt = Date.now();
  const git = createCodeGit(repoPath);
  const snapshot = await readCodeSnapshot(repoPath, ref, git);
  const workflowFile = snapshot.files.find(file => file.path === "lib/ai/workflow-capabilities.ts");
  const map = buildCodeMap(snapshot.files, { workflows: codeWorkflowNames(workflowFile?.text ?? "") });
  const all = [...map.features.values()];
  const byKey = (key: string) => all.filter(feature => codeFeatureArea(feature).key === key);
  const children = [...new Set(all.map(feature => codeFeatureArea(feature)).filter(area => area.key.startsWith("studio/knowledge/")).map(area => `${area.key}|${area.name}`))].sort();

  let positions = {}; const exchanges: ReturnType<typeof exchangesOf> = [];
  for (let batch = 0; batch < 40; batch++) {
    const conversations = await collectKnowledgeConversations({ repoPath: chatRepoPath, agents, since: "2026-11-01T00:00:00.000Z", positions, quickTest: false });
    exchanges.push(...exchangesOf(conversations.turns));
    positions = { ...positions, ...conversations.positions };
    if (!conversations.more) break;
  }

  let callTokens = 0, areaTokens = 0;
  const adapter = createLocalTextAdapter(provider, async request => {
    const result = await runNativeProcess(request);
    callTokens = 0;
    for (const line of result.stdout.split("\n")) try {
      const event = JSON.parse(line) as { usage?: { output_tokens?: number }; message?: { usage?: { output_tokens?: number } } };
      callTokens = Math.max(callTokens, Number(event.usage?.output_tokens ?? event.message?.usage?.output_tokens ?? 0));
    } catch { /* non-JSON stream lines are handled by the adapter */ }
    areaTokens += callTokens;
    return result;
  });
  const id = "11111111-1111-4111-8111-111111111111";
  const handler = createKnowledgeFeatureCardHandler({ adapter: () => adapter, usage: async () => ({}), deviceId: "pilot-mac", enabled: () => true, repositories: () => [repoPath] });
  const names: Record<string, string> = { "studio/knowledge": "Knowledge Base", ...Object.fromEntries(children.map(item => item.split("|") as [string, string])) };
  const keys = ["studio/knowledge", "studio/knowledge/sources", "studio/knowledge/subjects"].filter(key => !only || only.includes(key.split("/").pop()!));
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    const features = byKey(key);
    if (!features.length) throw new Error(`Area ${key} was not found in the code map.`);
    const allowed = new Map<string, { path: string; blob: string }>();
    for (const feature of features) for (const file of feature.files) if (allowed.size < 240) allowed.set(file.path, { path: file.path, blob: file.blob });
    const link = areaLinkPaths(key, allowed.keys());
    const threadsLinked = exchanges.filter(item => item.tools.some(text => toolSummaryTouchesPaths(text, link)));
    const linked = selectLinkedExchanges(threadsLinked.map(item => ({ messages: item.messages })), 22_000);
    const codeMap = features.slice(0, 160).map(feature => ({ key: feature.key, route: feature.route, title: feature.title, kind: feature.kind,
      files: feature.files.map(file => file.path).slice(0, 40), functions: feature.functions.slice(0, 20), tables: feature.tables, sqlFunctions: feature.sqlFunctions,
      jobs: feature.jobs, handlers: feature.handlers, actions: feature.actions, open: feature.open }));
    const pages = features.filter(feature => feature.kind === "page").map(feature => ({ route: feature.route, title: feature.title })).slice(0, 40);
    const subAreas = key === "studio/knowledge" ? children.map(item => { const [k, name] = item.split("|"); return { key: k, name, routes: byKey(k).map(feature => feature.route).slice(0, 12) }; }) : undefined;
    const context = { areaKey: key, ...(subAreas ? { kind: "parent", subAreas } : {}), pages, codeMap, allowedFiles: [...allowed.values()], linkedExchanges: linked };
    while (Buffer.byteLength(JSON.stringify(context)) > 58_000 && context.codeMap.length > 1) context.codeMap.pop();
    const started = Date.now(); areaTokens = 0;
    const result = await handler({ id, location_id: "pilot", kind: "studio.knowledge_feature_card", lease_token: id, attempts: 1, max_attempts: 1,
      route: { candidates: [{ kind: `device_${provider}`, model, deviceId: "pilot-mac" }] }, payload: { promptVersion: "studio.knowledge-feature-card.v1", repoPath,
        areaId: id, areaKey: key, areaName: names[key] ?? key, commit: snapshot.commit, context } },
      { signal: AbortSignal.timeout(20 * 60_000), workerId: "pilot" });
    const run = { provider: result.provider, model: result.model, commit: snapshot.commit, elapsedSeconds: Math.round((Date.now() - started) / 100) / 10,
      outputTokens: areaTokens, features: features.length, pages: pages.length, linkedExchanges: linked.length, linkedBeforeBudget: threadsLinked.length, coverage: (result as { coverage?: unknown }).coverage };
    out[key] = { name: names[key], card: result.featureCard, run };
    console.log(JSON.stringify({ key, ...run }));
    await writeFile(output, JSON.stringify({ areas: out, exchangesScanned: exchanges.length, totalSeconds: Math.round((Date.now() - startedAt) / 100) / 10 }, null, 2), { mode: 0o600 });
  }
}
main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
