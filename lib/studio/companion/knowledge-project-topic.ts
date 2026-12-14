import { createHash } from "node:crypto";
import { z } from "zod";
import type { ConversationAgent } from "../knowledge-conversations-policy";
import { relevantExchange } from "../knowledge-conversation-learning-policy";
import { projectTopicPositions, type ProjectSourcePolicy } from "../knowledge-agent/project-policy";
import { StudioJobError } from "../worker/handlers";
import { readProjectConversation, type ProjectConversationEntry } from "./knowledge-conversations";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const id = (value: string) => hash(value).slice(0, 32);
const savedPosition = z.object({
  selection: z.string().regex(/^[a-f0-9]{64}$/).nullish(),
  exchanges: projectTopicPositions.optional(),
  exchangeIndex: projectTopicPositions.optional(),
});

export async function planProjectExchanges(input: {
  entries: ProjectConversationEntry[]; policy: ProjectSourcePolicy; name: string; terms: string[]; saved: unknown;
  check: () => Promise<void>; signal: AbortSignal;
}) {
  const saved = savedPosition.parse(input.saved);
  const selection = hash(JSON.stringify([1, input.name]));
  const unchangedSelection = selection === saved.selection;
  const positions: z.infer<typeof projectTopicPositions> = {};
  const indexed: z.infer<typeof projectTopicPositions> = {};
  let awaitingReply = false;
  type Candidate = {
    conversation: string; position: string; endedAt: string;
    turns: Array<{ id: string; text: string; at: string; role: "user" | "assistant" | "tool"; agent: ConversationAgent }>;
  };
  const candidates: { first?: Candidate; count: number } = { count: 0 };
  let more = false;
  for (const entry of input.entries) {
    // When a scope lists only selected paths, a repository-wide cwd cannot establish conversation scope.
    const relative = entry.cwd.slice(input.policy.root.length + 1);
    if (input.policy.include.length && !input.policy.include.some(path => relative === path || relative.startsWith(path + "/"))) continue;
    const previous = unchangedSelection ? saved.exchanges?.[entry.id] : undefined;
    const version = entry.version && hash(entry.version);
    if (version && unchangedSelection && saved.exchangeIndex?.[entry.id] === version) {
      indexed[entry.id] = version;
      if (previous) positions[entry.id] = previous;
      continue;
    }
    let prefix = hash(entry.id);
    let consumed = !previous;
    async function scan(resume: boolean) {
      let matches = 0;
      let incomplete = false;
      for await (const exchange of readProjectConversation(entry, input.policy, input.check, input.signal, () => { incomplete = true; })) {
        const revision = hash(JSON.stringify(exchange.turns));
        prefix = hash(prefix + revision);
        if (!consumed) {
          if (prefix === previous) {
            positions[entry.id] = prefix;
            consumed = true;
          }
          continue;
        }
        const relevant = relevantExchange(exchange.turns.map(turn => turn.text).join("\n"), input.terms);
        if (!relevant && !matches) positions[entry.id] = prefix;
        if (!relevant) continue;
        if (matches++) { more = true; break; }
        candidates.count++;
        const endedAt = exchange.turns.at(-1)!.timestamp;
        const first = candidates.first;
        if (!first || endedAt < first.endedAt || endedAt === first.endedAt && entry.id < first.conversation) {
          candidates.first = { conversation: entry.id, position: prefix, endedAt, turns: exchange.turns.map((turn, index) => ({
            id: id(JSON.stringify([entry.id, exchange.sourcePositions?.[index], turn.timestamp, turn.role, turn.text])),
            role: turn.role, agent: turn.agent, at: turn.timestamp, text: turn.text,
          })) };
        }
      }
      if (!consumed && resume) {
        // A replaced or edited prefix must be evaluated again. Exact unchanged citations keep their IDs.
        prefix = hash(entry.id);
        consumed = true;
        await scan(false);
      } else {
        awaitingReply ||= incomplete;
        if (!matches && !incomplete && version) indexed[entry.id] = version;
      }
    }
    try { await scan(true); }
    catch (error) {
      input.signal.throwIfAborted();
      if (error instanceof StudioJobError) throw error;
      throw new StudioJobError("knowledge_conversation_unavailable", "An approved conversation could not be read completely.", true);
    }
  }
  const selected = candidates.first;
  const response = selected ? { conversation: selected.conversation, turns: selected.turns } : { turns: [] };
  // Bound each transport result. The admitted model must accumulate every fragment of the exchange.
  // Character offsets in citations always address the complete original redacted turn.
  const pages: Array<Array<(typeof response.turns)[number] & { start: number; end: number }>> = [];
  let page: (typeof pages)[number] = [];
  let pageBytes = 0;
  for (const turn of response.turns) {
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
        page = [];
        pageBytes = 0;
      }
      page.push(fragment);
      pageBytes += bytes;
      start = end;
    } while (start < points.length);
  }
  if (page.length) pages.push(page);
  const bytes = Buffer.byteLength(JSON.stringify(pages)) + pages.length * 160;
  const shown = new Map(selected?.turns.map(turn => [turn.id, turn]));
  let next = 0;
  let read = !selected;
  return {
    bytes, hasWork: Boolean(selected), more: more || candidates.count > 1,
    read(offset: number) {
      if (!pages.length) return { turns: [], nextOffset: null };
      if (offset > next || !pages[offset]) return { error: "invalid_input", message: "Read the exchange pages in sequence." };
      if (offset === next) next++;
      read ||= next === pages.length;
      return { conversation: response.conversation, turns: pages[offset], nextOffset: pages[offset + 1] ? offset + 1 : null };
    },
    anchor(ref: { turnId: string; quote: string; start: number; end: number }) {
      const turn = read && shown.get(ref.turnId);
      if (!turn || !ref.quote.replace(/\[redacted\]|[\s*]/g, "") || ref.end <= ref.start || [...turn.text].slice(ref.start, ref.end).join("") !== ref.quote) return null;
      return { conversation: selected!.conversation, at: turn.at, role: turn.role, agent: turn.agent };
    },
    checkpoint() {
      if (selected) {
        if (!read) throw new StudioJobError("knowledge_comparison_incomplete", "The selected exchange was not read. Its position has not advanced.", true);
        positions[selected.conversation] = selected.position;
      }
      return { selection, exchanges: positions, exchangeIndex: indexed, exchangesPending: more || candidates.count > 1, awaitingReply };
    },
  };
}
