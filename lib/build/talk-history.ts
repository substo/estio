import { createHash } from "node:crypto";
import { z } from "zod";
import { ownerDelimiter } from "./playbook";

export const maxMessages = 1000, maxText = 20000, historyBytes = 3 * 1024 * 1024;
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const talkRunId = z.string().min(1).max(200).regex(/^\S+$/);
export const dispatch = z.object({ digest, runId: talkRunId.optional() }).strict();
export type Dispatch = z.infer<typeof dispatch>;
export const promptDigest = (text: string) => createHash("sha256").update(text).digest("hex");
export const threadMessage = z.object({
  role: z.string().max(40), text: z.string().max(maxText), runId: talkRunId.optional(), echo: digest.optional(),
}).strict().refine(m => !m.echo || (m.role === "user" && !m.text));
export type HistoryMessage = z.infer<typeof threadMessage>;
export type TalkMessage = {
  id: string; role: "owner" | "agent"; text: string; at?: string; sent?: boolean;
  dispatch?: Dispatch & { batch: string };
};

export const pendingOwner = (m: TalkMessage) => m.role === "owner" && m.sent === false;
const submitted = (m: TalkMessage) => m.role === "owner" && typeof m.sent === "boolean";

// Display windows can evict remote rows, never the originals required by a later poll.
export function boundedHistory(rows: TalkMessage[]) {
  // Reserve space before accepting a turn, so an acknowledgement cannot
  // overflow it. JSON can escape each run (200) and batch (40) unit in 6 bytes.
  const reserve = rows.filter(pendingOwner).length * (6 * (200 + 40) + 160);
  let count = rows.length, bytes = Buffer.byteLength(JSON.stringify(rows)) + reserve;
  const messages = rows.filter(m => {
    if (submitted(m) || (count <= maxMessages && bytes <= historyBytes)) return true;
    count--;
    bytes -= Buffer.byteLength(JSON.stringify(m)) + 1;
    return false;
  });
  return { messages, more: count < rows.length, fits: count <= maxMessages && bytes <= historyBytes };
}

/** A snapshot supplies positions, never the words or identity of a page submission.
 * Keep the last known transcript if even one dispatch in the window is ambiguous.
 * No inferred turn, trimmed text or expanded batch goes to the control parsers. */
export function reconcileHistory(current: TalkMessage[], source: HistoryMessage[], more = false, shortened = false) {
  const held = { messages: current, incomplete: true, more, controls: false };
  const sent = current.filter(m => submitted(m) && m.sent);
  const legacy = sent.filter(m => !m.dispatch);
  const batches = new Map<string, TalkMessage[]>();
  for (const m of sent) {
    if (!m.dispatch) continue;
    const { runId, batch } = m.dispatch;
    if (!runId) return held;
    const group = batches.get(runId) ?? [];
    if ((group[0]?.id ?? m.id) !== batch) return held;
    group.push(m);
    batches.set(runId, group);
  }

  const rows = [...legacy];
  const ordered = [...batches.values()];
  let next = 0, incomplete = !!legacy.length || shortened, controls = true;
  const digests = new Set(ordered.map(group => group[0].dispatch!.digest));
  for (const [i, m] of source.entries()) {
    if (m.role !== "user" && m.role !== "assistant") continue;
    const group = m.runId && batches.get(m.runId);
    const hash = m.echo ?? promptDigest(m.text);
    if (m.role === "user" && group) {
      if (group[0].dispatch!.digest !== hash) return held;
      // Only a leading gap is possible when T3 returns the tail of a thread.
      if (more && !next) {
        next = ordered.indexOf(group);
        rows.splice(legacy.length, 0, ...ordered.slice(0, next).flat());
      }
      if (ordered[next++] !== group) return held;
      rows.push(...group);
      continue;
    }
    // A pre-upgrade thread can start with an unbound prompt, even a
    // prefix that lost the delimiter. Never split it or infer an owner ID.
    const suspect = m.echo || m.text.includes(ownerDelimiter) || (shortened && m.text.length >= maxText);
    if (!i && m.role === "user" && !digests.has(hash) && (!more || legacy.length || suspect)) {
      incomplete = true;
      continue;
    }
    if (digests.has(hash) || (m.role === "user" && suspect) || m.text.includes(ownerDelimiter)) {
      if (batches.size) return held;
      incomplete = true;
      controls = false;
      continue;
    }
    if (m.role === "user" && !m.runId) {
      incomplete = true;
      continue;
    }
    if (!m.text.trim()) continue;
    rows.push({ id: `t-${i}-${m.runId ?? ""}`.slice(0, 120), role: m.role === "user" ? "owner" : "agent", text: m.text });
  }
  if (next !== ordered.length) return held;
  const bounded = boundedHistory([...rows, ...current.filter(pendingOwner)]);
  return { messages: bounded.messages, incomplete, more: more || bounded.more, controls };
}
