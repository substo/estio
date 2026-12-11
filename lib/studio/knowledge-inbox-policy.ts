import type { KnowledgeAuthority } from "./knowledge-base-policy";
import { isKnowledgeId } from "./knowledge-policy";
import { summarisePassage } from "./knowledge-inline-updates-policy";

/** The inbox route. Every link into review goes through `inboxHref`, so the contract lives in one place. */
export const INBOX_PATH = "/studio/knowledge/inbox";

/** To review, applied by the agent, kept by the owner. */
export const inboxViews = ["review", "auto", "kept"] as const;
export type InboxView = (typeof inboxViews)[number];
export const inboxViewLabels: Record<InboxView, string> = { review: "To review", auto: "Applied automatically", kept: "Kept by you" };

/** What a change does, in the owner's words. */
export const inboxKinds = ["added", "revised", "merged", "moved", "retired", "conflict", "supports"] as const;
export type InboxKind = (typeof inboxKinds)[number];
export const inboxKindLabels: Record<InboxKind, string> = {
  added: "Added", revised: "Revised", merged: "Merged", moved: "Moved", retired: "Retired", conflict: "Conflict", supports: "Supporting evidence",
};

/** The most rows one list carries. Beyond it the filters narrow the list. */
export const INBOX_ROW_LIMIT = 300;
/** Applied views look back this far. */
export const INBOX_HISTORY_DAYS = 30;
/** One server call keeps, skips or undoes at most this many updates. */
export const INBOX_CHUNK = 25;

export type InboxFilters = { view: InboxView; subject?: string; source?: string; kind?: InboxKind };

export type InboxRow = {
  id: string;
  subjectId: string;
  subjectName: string;
  /** Topic names from just below the subject down to where the update lands. */
  path: string[];
  kind: InboxKind;
  /** One line saying what the change is. */
  summary: string;
  sourceId: string | null;
  sourceTitle: string | null;
  authority: KnowledgeAuthority;
  status: string;
  createdAt: string;
  decidedAt: string | null;
  undoneAt: string | null;
  unconfirmed: boolean;
};

export type InboxFacets = {
  subjects: Array<{ id: string; name: string; count: number }>;
  kinds: Array<{ kind: InboxKind; count: number }>;
  sources: Array<{ id: string; title: string; count: number }>;
};

/** `action` and the agent's operation decide the kind. A merge, a move and a link are all stored as additions. */
export function updateKind(action: string, operation?: string | null): InboxKind {
  if (action === "contradict") return "conflict";
  if (action === "corroborate") return "supports";
  if (action === "retire") return "retired";
  if (operation === "merge") return "merged";
  if (operation === "move") return "moved";
  return action === "add" ? "added" : "revised";
}

/** The SQL twin of `updateKind`, so a kind filter selects exactly what the list labels with that kind. */
export const UPDATE_KIND_SQL = `CASE WHEN u.action='contradict' THEN 'conflict' WHEN u.action='corroborate' THEN 'supports'
  WHEN u.action='retire' THEN 'retired' WHEN u.pilot_change#>>'{input,operation}'='merge' THEN 'merged'
  WHEN u.pilot_change#>>'{input,operation}'='move' THEN 'moved' WHEN u.action='add' THEN 'added' ELSE 'revised' END`;

const asKind = (value: unknown): InboxKind | undefined => inboxKinds.find(kind => kind === value);
const asView = (value: unknown): InboxView => inboxViews.find(view => view === value) ?? "review";
const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value;

/** Reads the URL contract. Anything that is not a known value or a valid ID is dropped, never trusted. */
export function parseInboxQuery(query: { view?: string | string[]; subject?: string | string[]; source?: string | string[]; kind?: string | string[]; open?: string | string[] }) {
  const subject = first(query.subject), source = first(query.source), open = first(query.open);
  return {
    filters: {
      view: asView(first(query.view)),
      ...subject && isKnowledgeId(subject) ? { subject: subject.toLowerCase() } : {},
      ...source && isKnowledgeId(source) ? { source: source.toLowerCase() } : {},
      ...asKind(first(query.kind)) ? { kind: asKind(first(query.kind)) } : {},
    } as InboxFilters,
    open: open && isKnowledgeId(open) ? open.toLowerCase() : undefined,
  };
}

/**
 * The inbox URL. `subject`, `source` and `kind` narrow the list, `view` picks the tab ("review" is the default and is left out)
 * and `open` opens one update beside the list. `source` is a Library record ID: it lists the updates that cite that import.
 */
export function inboxHref(filters: Partial<InboxFilters> & { open?: string } = {}) {
  const params = new URLSearchParams();
  if (filters.view && filters.view !== "review") params.set("view", filters.view);
  if (filters.subject) params.set("subject", filters.subject);
  if (filters.source) params.set("source", filters.source);
  if (filters.kind) params.set("kind", filters.kind);
  if (filters.open) params.set("open", filters.open);
  return `${INBOX_PATH}${params.size ? `?${params}` : ""}`;
}

/** One line for a row: what the change is, led by its kind. */
export function inboxSummary(input: { kind: InboxKind; summary?: string | null; statement?: string | null; retiring?: number }): string {
  const text = (input.summary?.trim() || summarisePassage(input.statement)).trim();
  switch (input.kind) {
    case "added": return text ? `Adds: ${text}` : "Adds a takeaway";
    case "revised": return text ? `Revises: ${text}` : "Revises a takeaway";
    case "merged": return `Merges ${input.retiring && input.retiring > 1 ? `${input.retiring} takeaways` : "takeaways"}${text ? `: ${text}` : ""}`;
    case "moved": return text ? `Moves: ${text}` : "Moves a takeaway";
    case "retired": return text ? `Retires: ${text}` : "Retires a takeaway";
    case "conflict": return text ? `Conflicts: ${text}` : "Conflicts with a saved takeaway";
    case "supports": return text ? `Supports: ${text}` : "Adds supporting evidence";
  }
}

/** "3 h ago", "2 d ago". Used for the age column; the full time is the element's title. */
export function ageLabel(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days < 14 ? `${days} d ago` : `${Math.floor(days / 7)} w ago`;
}

/** A conflict needs the owner to choose a winner, so it never joins a bulk Keep. */
export const bulkKeepable = (row: Pick<InboxRow, "kind">) => row.kind !== "conflict";

/** Shift-click: every row between the anchor and the clicked row, in list order. Without an anchor it is the clicked row. */
export function selectRange(order: readonly string[], anchor: string | null, target: string): string[] {
  const to = order.indexOf(target);
  const from = anchor ? order.indexOf(anchor) : -1;
  if (to < 0) return [];
  if (from < 0) return [target];
  return order.slice(Math.min(from, to), Math.max(from, to) + 1);
}

/** The ids as server calls of at most `INBOX_CHUNK`, in list order. */
export function chunkIds<T>(ids: readonly T[], size = INBOX_CHUNK): T[][] {
  const chunks: T[][] = [];
  for (let at = 0; at < ids.length; at += size) chunks.push(ids.slice(at, at + size));
  return chunks;
}

/** Which row is active after the list changed. The position is kept: the row that slides into the gap becomes active. */
export function nextActive(order: readonly string[], active: string | null, removed: ReadonlySet<string>): string | null {
  const remaining = order.filter(id => !removed.has(id));
  if (!remaining.length) return null;
  if (active && !removed.has(active)) return active;
  const at = active ? order.indexOf(active) : 0;
  return remaining.find(id => order.indexOf(id) > at) ?? remaining.at(-1) ?? null;
}

export type InboxKey = "next" | "previous" | "select" | "open" | "close" | "keep" | "skip" | "all";

/**
 * The shortcuts. j and k move, as in a mail client, so Keep is `a` (accept) and Skip is `s`. Nothing fires while the owner is
 * typing, with a modifier held (except Ctrl or Cmd+A for "select all"), or inside a dialog.
 */
export function inboxKey(event: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean; typing?: boolean; dialog?: boolean }): InboxKey | null {
  if (event.typing || event.dialog) return null;
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "a") return "all";
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  switch (event.key) {
    case "j": case "ArrowDown": return "next";
    case "k": case "ArrowUp": return "previous";
    case "x": return "select";
    case "Enter": case "o": return "open";
    case "Escape": return "close";
    case "a": return "keep";
    case "s": return "skip";
    default: return null;
  }
}

/** The `bulkApply` and `bulkDismiss` wording. */
export function bulkLabel(action: "keep" | "skip" | "undo", count: number, done?: number): string {
  const noun = count === 1 ? "update" : "updates";
  if (done === undefined) return `${action === "keep" ? "Keep" : action === "skip" ? "Skip" : "Undo"} ${count} ${noun}`;
  const verb = action === "keep" ? "Keeping" : action === "skip" ? "Skipping" : "Undoing";
  return `${verb} ${Math.min(done + 1, count)} of ${count}…`;
}
