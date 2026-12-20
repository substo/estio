import { ownerMemoryProse, ownerMemoryReceipt, type OwnerMemoryRequest, type OwnerMemoryTarget } from "@/lib/build/product-memory-api";
import { memoryKey, type MemoryPage, type MemoryRow } from "./memory-page";

export type Write = Extract<OwnerMemoryRequest, { action: "write" }>;
type Command = Write["command"];
export type Mode = "decision" | "goal" | "edit" | "review";
export type Choice = "propose" | "approve" | "dismiss";
type Version = { row: MemoryRow; original: MemoryRow };
export type Change = {
  target: OwnerMemoryTarget;
  mode: Mode;
  version: Version;
  active?: Version;
  source: MemoryRow;
  text: string;
  reason: string;
  rejected?: string;
  intent?: Write;
};

export function validReceipt(value: unknown, command: Command) {
  const receipt = ownerMemoryReceipt.safeParse(value);
  return receipt.success && receipt.data.recordId === command.recordId &&
    receipt.data.eventId === command.eventId && receipt.data.revision === command.expectedRevision + 1;
}

// Both rows come from the strict schema, which emits the fields in schema order.
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export function changeKey({ target, mode, version }: Change) {
  return JSON.stringify([memoryKey(target), mode, version.row.eventId]);
}

function version(page: MemoryPage, row: MemoryRow): Version | undefined {
  const link = row.feedback;
  const original = link ? page.rows.find(r => r.recordId === link.recordId && r.revision === link.revision) : row;
  if (original?.kind === "feedback") return { row, original };
}

export function startChange(target: OwnerMemoryTarget, page: MemoryPage, mode: Mode, row: MemoryRow): Change | undefined {
  if (!row.head || !page.rows.includes(row)) return;
  if ((mode === "decision" || mode === "goal") !== (row.kind === "feedback")) return;
  if (mode === "review" && (row.status !== "draft" || !page.items.includes(row))) return;
  const proposed = version(page, row);
  if (!proposed) return;
  const current = page.rows.find(r => r.recordId === row.recordId && r.current && r.revision === row.activeRevision);
  const active = current && version(page, current);
  if (row.activeRevision !== null && !active) return;
  return { target, mode, version: proposed, active, source: proposed.original,
    text: mode === "edit" ? row.text : "", reason: "" };
}

// The earlier selection is only a comparison key. Never fill gaps from another page.
export function matchChange(page: MemoryPage, selected: Change): Change | undefined {
  const row = page.rows.find(r => r.eventId === selected.version.row.eventId);
  const fresh = row && startChange(selected.target, page, selected.mode, row);
  if (!fresh || !same(fresh.version, selected.version) || !same(fresh.active, selected.active)) return;
  const source = page.rows.find(r => same(r, selected.source));
  if (!source) return;
  return { ...selected, ...fresh, source, text: selected.text, reason: selected.reason };
}

export function signature(change: Change, choice: Choice) {
  return JSON.stringify([choice, change.text, change.reason, change.source.recordId]);
}

export function canSend(change: Change, choice: Choice) {
  return !change.intent && (choice === "propose") === (change.mode !== "review") &&
    ownerMemoryProse.safeParse(change.reason).success &&
    (change.mode === "review" || ownerMemoryProse.safeParse(change.text).success) &&
    change.rejected !== signature(change, choice);
}

export function changeRequest(change: Change, choice: Choice): Write {
  const { target, mode, reason, text, source, version: { row } } = change;
  const eventId = crypto.randomUUID();
  const base = { eventId, reason, recordId: row.recordId, expectedRevision: row.revision };
  if (mode === "review") {
    const review = { ...base, draftEventId: row.eventId };
    const activeRevision = row.activeRevision;
    const command: Command = choice === "dismiss" ? { ...review, action: "dismiss", activeRevision }
      : activeRevision === null ? { ...review, action: "accept", activeRevision }
      : { ...review, action: "supersede", activeRevision };
    return { action: "write", target, command };
  }
  const proposal = { ...base, text, feedbackRecordId: source.recordId, feedbackRevision: 1 as const };
  return { action: "write", target, command: mode === "edit" ? { ...proposal, action: "edit" }
    : { ...proposal, action: "draft", kind: mode, recordId: crypto.randomUUID(), expectedRevision: 0 } };
}

// A later page need not include the predecessor. If it does, its immutable
// fields and citation must still match, even if its status as head changed.
function consistentPredecessor(page: MemoryPage, expected: Version) {
  const prior = expected.row;
  const row = page.rows.find(r => r.recordId === prior.recordId && r.revision === prior.revision);
  if (!row) return true;
  return same(row, { ...prior, current: row.current, head: row.head, activeRevision: row.activeRevision }) &&
    same(version(page, row)?.original, expected.original);
}

// The event may already be historical. Its disposition today is irrelevant to
// reconciliation. Check all immutable fields exposed by the journal.
export function recordedChange(page: MemoryPage, change: Change) {
  const command = change.intent?.command;
  if (!command || command.action === "feedback") return false;
  const row = page.rows.find(r => r.eventId === command.eventId);
  if (!row || row.recordId !== command.recordId || row.action !== command.action ||
      row.revision !== command.expectedRevision + 1 || row.reason !== command.reason) return false;
  if (!consistentPredecessor(page, change.version) || (change.active && !consistentPredecessor(page, change.active))) return false;
  const parent = change.version.row;
  return row.kind === (command.action === "draft" ? command.kind : parent.kind) &&
    row.text === ("text" in command ? command.text : parent.text) &&
    same(version(page, row)?.original, change.source);
}

export function resultMessage(action: Command["action"]) {
  switch (action) {
    case "feedback": return "Feedback recorded.";
    case "draft": case "edit": return "Proposal recorded.";
    case "dismiss": return "Dismissal recorded.";
    case "accept": return "Acceptance recorded.";
    case "supersede": return "Replacement recorded.";
  }
}
