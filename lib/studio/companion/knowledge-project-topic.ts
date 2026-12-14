import { createHash } from "node:crypto";
import { z } from "zod";
import type { ConversationAgent } from "../knowledge-conversations-policy";
import { relevantExchange } from "../knowledge-conversation-learning-policy";
import { projectTopicPositions, type ProjectSourcePolicy } from "../knowledge-agent/project-policy";
import { StudioJobError } from "../worker/handlers";
import { readProjectConversation, type ProjectConversationEntry } from "./knowledge-conversations";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const id = (value: string) => hash(value).slice(0, 32);
export const maxProjectExchangeBytes = 352_000;
const savedPosition = z.object({
  selection: z.string().regex(/^[a-f0-9]{64}$/).nullish(),
  exchanges: projectTopicPositions.optional(),
  exchangeIndex: projectTopicPositions.optional(),
});

type Turn = { id: string; text: string; at: string; role: "user" | "assistant" | "tool"; agent: ConversationAgent };
type Page = { conversation: string; exchange: string; turns: Array<Turn & { start: number; end: number }> };

export function projectExchangeCache() {
  // Native offsets stay on the Mac and are usable only at the same source version.
  // The durable hash remains authoritative after a restart or source edit.
  const entries = new Map<string, Map<string, number | string>>();
  return {
    get(key: string, prefix: string) { return entries.get(key)?.get(prefix); },
    set(key: string, prefix: string, offset: number | string) {
      const positions = entries.get(key) ?? new Map<string, number | string>();
      positions.delete(prefix);
      positions.set(prefix, offset);
      if (positions.size > 32) positions.delete(positions.keys().next().value!);
      entries.delete(key);
      entries.set(key, positions);
      if (entries.size > 720) entries.delete(entries.keys().next().value!);
    },
  };
}

function exchangePages(conversation: string, turns: Turn[]) {
  // Character offsets address the complete original redacted turn.
  const pages: Page[] = [];
  const exchange = turns[0].id;
  let page: Page = { conversation, exchange, turns: [] };
  let pageBytes = 0;
  for (const turn of turns) {
    const { text, ...identity } = turn;
    const points = Array.from(text);
    let start = 0;
    do {
      let end = Math.min(points.length, start + 6000);
      let fragment = { ...identity, start, end, text: points.slice(start, end).join("") };
      let bytes = Buffer.byteLength(JSON.stringify(fragment)) + 1;
      while (bytes > 7500) {
        end = start + Math.floor((end - start) / 2);
        fragment = { ...identity, start, end, text: points.slice(start, end).join("") };
        bytes = Buffer.byteLength(JSON.stringify(fragment)) + 1;
      }
      if (pageBytes + bytes > 7500) {
        pages.push(page);
        page = { conversation, exchange, turns: [] };
        pageBytes = 0;
      }
      page.turns.push(fragment);
      pageBytes += bytes;
      start = end;
    } while (start < points.length);
  }
  if (page.turns.length) pages.push(page);
  return pages;
}

export async function planProjectExchanges(input: {
  entries: ProjectConversationEntry[]; policy: ProjectSourcePolicy; name: string; terms: string[]; saved: unknown;
  check: () => Promise<void>; signal: AbortSignal; cache?: ReturnType<typeof projectExchangeCache>; cacheScope?: string;
  batchBytes?: number;
}) {
  const saved = savedPosition.parse(input.saved);
  const selection = hash(JSON.stringify([2, input.name, input.terms]));
  const unchangedSelection = selection === saved.selection;
  const positions: z.infer<typeof projectTopicPositions> = {};
  const indexed: z.infer<typeof projectTopicPositions> = {};
  const pages: Page[] = [];
  const shown = new Map<string, Turn & { conversation: string }>();
  const limit = input.batchBytes === undefined ? 1 : 16;
  let awaitingReply = false;
  let bytes = 0;
  let count = 0;
  let more = false;

  // Finish a conversation in source order. The new lease reuses byte/row offsets
  // only when the server acknowledged the corresponding complete prefix.
  for (const entry of input.entries) {
    input.signal.throwIfAborted();
    const relative = entry.cwd.slice(input.policy.root.length + 1);
    if (input.policy.include.length && !input.policy.include.some(path => relative === path || relative.startsWith(path + "/"))) continue;
    const previous = unchangedSelection ? saved.exchanges?.[entry.id] : undefined;
    const version = entry.version && hash(entry.version);
    if (previous) positions[entry.id] = previous;
    if (version && unchangedSelection && saved.exchangeIndex?.[entry.id] === version) {
      indexed[entry.id] = version;
      continue;
    }
    if (more) continue;
    const key = version && JSON.stringify([input.cacheScope, selection, entry.id, entry.location, entry.cwd, entry.stamp, version]);
    const from = key && previous ? input.cache?.get(key, previous) : undefined;
    const start = hash(entry.id);
    let prefix = from === undefined ? start : previous!;
    let consumed = !previous || from !== undefined;
    let incomplete = false;
    let lastOffset: number | string | undefined;
    async function scan(offset?: number | string) {
      for await (const exchange of readProjectConversation(entry, input.policy, input.check, input.signal,
        () => { incomplete = true; }, offset)) {
        if (!exchange.turns.length) continue;
        const nextPrefix = hash(prefix + hash(JSON.stringify(exchange.turns)));
        if (!consumed) {
          prefix = nextPrefix;
          if (prefix === previous) {
            consumed = true;
            if (key) input.cache?.set(key, prefix, exchange.position);
          }
          continue;
        }
        if (relevantExchange(exchange.turns.map(turn => turn.text).join("\n"), input.terms)) {
          if (count === limit) { more = true; break; }
          const textBytes = exchange.turns.reduce((sum, turn) => sum + Buffer.byteLength(turn.text), 0);
          if (textBytes > maxProjectExchangeBytes) {
            if (count) { more = true; break; }
            throw new StudioJobError("knowledge_exchange_too_large", "No eligible model can hold this whole exchange. Its position has not advanced.", false);
          }
          const turns = exchange.turns.map((turn, index) => ({
            id: id(JSON.stringify([entry.id, exchange.sourcePositions?.[index], turn.timestamp, turn.role, turn.text])),
            role: turn.role, agent: turn.agent, at: turn.timestamp, text: turn.text,
          }));
          const fragments = exchangePages(entry.id, turns);
          const cost = Buffer.byteLength(JSON.stringify(fragments)) + fragments.length * 160;
          // Keep the first exchange whole so the router can check larger authorized models.
          if (count && bytes + cost > (input.batchBytes ?? 0)) { more = true; break; }
          pages.push(...fragments);
          bytes += cost;
          count++;
          for (const turn of turns) shown.set(turn.id, { ...turn, conversation: entry.id });
        }
        prefix = nextPrefix;
        positions[entry.id] = prefix;
        lastOffset = exchange.position;
      }
    }
    try {
      await scan(from);
      if (!consumed) {
        // The source changed before the saved prefix. Recheck its current scope.
        delete positions[entry.id];
        prefix = start;
        consumed = true;
        await scan();
      }
    } catch (error) {
      input.signal.throwIfAborted();
      if (error instanceof StudioJobError) throw error;
      throw new StudioJobError("knowledge_conversation_unavailable", "An approved conversation could not be read completely.", false);
    }
    if (key && lastOffset !== undefined) input.cache?.set(key, prefix, lastOffset);
    awaitingReply ||= incomplete;
    if (!more && !incomplete && version) indexed[entry.id] = version;
  }
  let next = 0;
  return {
    bytes, count, hasWork: count > 0, more,
    read(offset: number) {
      if (!pages.length) return { turns: [], nextOffset: null };
      if (offset > next || !pages[offset]) return { error: "invalid_input", message: "Read the exchange pages in sequence." };
      if (offset === next) next++;
      return { ...pages[offset], nextOffset: pages[offset + 1] ? offset + 1 : null };
    },
    anchor(ref: { turnId: string; quote: string; start: number; end: number }) {
      const turn = next === pages.length && shown.get(ref.turnId);
      if (!turn || !ref.quote.replace(/\[redacted\]|[\s*]/g, "") || ref.end <= ref.start || [...turn.text].slice(ref.start, ref.end).join("") !== ref.quote) return null;
      return { conversation: turn.conversation, at: turn.at, role: turn.role, agent: turn.agent };
    },
    checkpoint() {
      if (next !== pages.length) throw new StudioJobError("knowledge_comparison_incomplete", "The selected exchanges were not read. Their positions have not advanced.", false);
      return { selection, exchanges: positions, exchangeIndex: indexed, exchangesPending: more, awaitingReply };
    },
  };
}
