import type { ConversationAgent, ConversationTurn } from "../knowledge-conversations-policy";
import { redactConversation } from "./knowledge-conversation-redaction";
import { ExchangeShaper, ToolRollup } from "./knowledge-conversation-shaping";

/**
 * Evidence is never cut by character count. The unit is the exchange: the owner's message(s) followed by the final answer(s) of that loop.
 * Budgets are in "cost" bytes: the message text plus the fixed per-turn overhead the server adds (speaker header and evidence-unit fields).
 */
export const TURN_OVERHEAD_BYTES = 340;
/** One saved conversation record, and so one extraction call. About 60k tokens at four bytes per token. It stays under the server's 260 KB evidence limit and its 300 KB batch plan. */
export const RECORD_BUDGET_BYTES = 240_000;
export const MAX_RECORD_TURNS = 400;
/** One device result. Several small conversations travel together. */
export const MAX_BATCH_BYTES = 480_000;
export const MAX_BATCH_TURNS = 1000;
export const turnCost = (text: string) => Buffer.byteLength(text) + TURN_OVERHEAD_BYTES;

export type RawTurn = Pick<ConversationTurn, "timestamp" | "role" | "text" | "branch">;
export interface Exchange<P> {
  turns: ConversationTurn[]; /** Source position just after the exchange. */ position: P;
  consumed: number; redactions: number; cost: number; dropped: number;
  sourcePositions?: P[];
}

/** Groups the turns of one conversation into exchanges, dropping whole messages that carry nothing. */
export class ExchangeBuilder<P> {
  private turns: ConversationTurn[] = [];
  private sourcePositions: P[] = [];
  private rollup: ToolRollup | null = null;
  private answered = false;
  private other = false;
  private consumed = 0;
  private redactions = 0;
  private dropped = 0;
  private last: P | null = null;
  constructor(private agent: ConversationAgent, private id: string, private since: string, private shaper = new ExchangeShaper(),
    private preserve?: (turn: RawTurn) => RawTurn) {}

  /** Feed one source line. `raw` is null for lines that are not turns. `before` and `after` are the positions around the line. Returns the exchange this line closed, if any. */
  push(raw: RawTurn | null, before: P, after: P): Exchange<P> | null {
    this.last = after;
    if (!raw) return null;
    if (!raw.text || raw.timestamp < this.since) { this.consumed++; return null; }
    if (this.preserve) {
      const closed = raw.role === "user" && this.answered ? this.close(before) : null;
      this.turns.push({ ...this.preserve(raw), agent: this.agent, conversation: this.id });
      this.sourcePositions.push(after);
      if (raw.role === "assistant") this.answered = true;
      this.consumed++;
      return closed;
    }
    const clean = redactConversation(raw.text);
    const verdict = clean.text.replaceAll("[redacted]", "").trim() ? this.shaper.shape(this.id, raw.role, clean.text) : { drop: "acknowledgement" as const };
    if ("drop" in verdict) {
      this.consumed++; this.dropped++; this.redactions += clean.redactions;
      return null;
    }
    // A new owner message after an answer starts the next exchange. Consecutive owner messages stay together.
    const closed = raw.role === "user" && this.other ? this.close(before) : null;
    if (raw.role === "tool") {
      const previous = this.turns.at(-1);
      if (previous?.role === "tool") {
        this.rollup = (this.rollup ?? new ToolRollup().add(previous.text)).add(verdict.text);
        this.turns[this.turns.length - 1] = { ...previous, text: this.rollup.text() };
      } else {
        this.rollup = new ToolRollup().add(verdict.text);
        this.turns.push({ ...raw, text: this.rollup.text(), agent: this.agent, conversation: this.id });
      }
    } else this.turns.push({ ...raw, text: verdict.text, agent: this.agent, conversation: this.id });
    if (raw.role !== "user") this.other = true;
    if (raw.role === "assistant") this.answered = true;
    this.consumed++; this.redactions += clean.redactions;
    return closed;
  }

  /** At the end of the source. An exchange with no answer yet is held back unless `force` (an old conversation, or Quick test). */
  flush(force = false): Exchange<P> | null {
    if (this.last === null || (this.turns.length && !this.answered && !force)) return null;
    return this.consumed ? this.close(this.last) : null;
  }

  /** Lines of an unfinished exchange have been read but not delivered. */
  pending() { return this.turns.length > 0 || this.consumed > 0; }

  private close(position: P): Exchange<P> {
    const exchange = { turns: this.turns, position, consumed: this.consumed, redactions: this.redactions, dropped: this.dropped,
      cost: this.turns.reduce((sum, turn) => sum + turnCost(turn.text), 0),
      ...(this.preserve ? { sourcePositions: this.sourcePositions } : {}) };
    this.turns = []; this.sourcePositions = []; this.rollup = null; this.answered = false; this.other = false;
    this.consumed = 0; this.redactions = 0; this.dropped = 0;
    return exchange;
  }
}
