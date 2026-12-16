import type { ReadingLevels } from "./knowledge-reading-levels-policy";
import type { KnowledgeAuthority } from "./knowledge-base-policy";
import { subjectUpdatesHref } from "./knowledge-update-review-policy";

/**
 * Knowledge v2 review. A change is one recorded change set (`studio_knowledge_changes`). Its update ID is the saved paste
 * receipt ID (the change's idempotency key), which is also the ID the apply, dismiss and undo commands take.
 */
export type V2Kind = "add" | "revise" | "merge" | "link" | "confirm";

/** Why a pending change waits: the subject or a source asks first, or two equal sources disagree. */
export type V2PendingReason = "ask_first" | "conflict";

export type V2Quote = {
  id: string;
  /** The exact saved quote. Null when the citation kept no quote text. */
  quote: string | null;
  title: string;
  authority: KnowledgeAuthority | null;
  /** True when the quote is stored at an exact verified position in its source unit. */
  anchored: boolean;
  /** Where the saved position can be opened. Null for a pasted unit, which shows its position in the card. */
  href: string | null;
  /** Plain words for where the quote sits, for example "Pasted text, section 3". */
  position: string;
};

export type V2Change = {
  localPaste?: boolean;
  localProject?: boolean;
  videoConcept?: boolean;
  /** The receipt ID. Every command uses it. */
  id: string;
  kind: V2Kind;
  state: "pending" | "applied" | "dismissed";
  draftScope?: string;
  edited?: boolean;
  attribution?: string;
  canResolveConflict?: boolean;
  effectiveFrom?: string;
  effectiveUntil?: string;
  priorQuotes?: V2Quote[];
  route?: string;
  levels?: ReadingLevels | null;
  reason: V2PendingReason | null;
  /** Applied without a decision from the owner. */
  automatic: boolean;
  undone: boolean;
  /** Pending: a target moved since the proposal. Applied: a later change moved a head, so Undo would not be safe. */
  stale: boolean;
  topicId: string;
  /** The statement's saved headline, and the name of the topic it sits in. Null when the change has none (a new takeaway has no headline yet). */
  headline: string | null;
  topicName: string | null;
  /** The saved text before the change. Null for a new takeaway and for a link. */
  before: string | null;
  /** The text after the change, or the proposed text while pending. */
  after: string | null;
  /** Text the change linked to, or text a merge replaces. */
  linked: string | null;
  retiring: string[];
  why: string | null;
  quotes: V2Quote[];
  /** After an undo: the text and quotes that the takeaway holds again. */
  restored: { text: string; quotes: V2Quote[] } | null;
  authority: KnowledgeAuthority | null;
  createdAt: string;
  decidedAt: string | null;
};

/** Everything the commands can answer. The UI handles each one. */
export type V2Outcome = {
  outcome: "applied" | "stale" | "pending" | "dismissed" | "undone" | "already_undone";
  reason?: string;
  replayed?: boolean;
};

const outcomeNames = ["applied", "stale", "pending", "dismissed", "undone", "already_undone"] as const;

export function parseV2Outcome(value: unknown): V2Outcome | null {
  if (!value || typeof value !== "object") return null;
  const outcome = (value as { outcome?: unknown }).outcome;
  if (typeof outcome !== "string" || !outcomeNames.includes(outcome as (typeof outcomeNames)[number])) return null;
  const { reason, replayed } = value as { reason?: unknown; replayed?: unknown };
  return { outcome: outcome as V2Outcome["outcome"], reason: typeof reason === "string" ? reason : undefined, replayed: replayed === true };
}

export type V2Feedback = {
  /** done: the change is saved. refresh: nothing was written and the page shows the current state. info: nothing to do. */
  tone: "done" | "refresh" | "info";
  message: string;
  /** Whether the page must read the current state again. */
  refresh: boolean;
};

/** One sentence for each answer to Keep, Skip and Undo. Stale never raises: it explains and refreshes in place. */
export function describeV2Outcome(action: "keep" | "edit" | "skip" | "undo", result: V2Outcome | null): V2Feedback {
  if (!result) return { tone: "info", message: "The result could not be confirmed. Try again to check the same request.", refresh: false };
  switch (result.outcome) {
    case "applied": return { tone: "done", message: result.replayed ? "Already saved." : "Saved.", refresh: true };
    case "dismissed": return { tone: "done", message: "Skipped.", refresh: true };
    case "undone": return { tone: "done", message: "Undone. The earlier text and quotes are back.", refresh: true };
    case "already_undone": return { tone: "info", message: "This change was already undone.", refresh: true };
    case "stale": return {
      tone: "refresh", refresh: true,
      message: action === "undo"
        ? "A later change updated this takeaway, so this change cannot be undone safely. The current text is shown."
        : "This takeaway changed after the proposal was written. Nothing was saved. The current text is shown.",
    };
    case "pending": return {
      tone: "info", refresh: true,
      message: result.reason === "conflict" ? "Two sources disagree, so this change still waits for your decision." : "This change still waits for your decision.",
    };
  }
}

export function v2UndoDisabledReason(change: V2Change, canDecide: boolean) {
  if (change.undone) return "Already undone";
  if (change.state !== "applied") return "Only applied changes can be undone";
  if (!canDecide) return "Requires owner or admin access";
  if (change.stale) return "A takeaway has changed since this change";
  return null;
}

export function v2KeepDisabledReason(change: V2Change, canDecide: boolean) {
  if (!canDecide) return "Requires owner or admin access";
  if (change.stale) return "The takeaway changed after this proposal was written";
  return null;
}

const kindTitles: Record<V2Kind, string> = {
  add: "New takeaway", revise: "Revision", merge: "Merged takeaways", link: "New link", confirm: "Supporting evidence",
};

export function v2Title(change: Pick<V2Change, "kind" | "reason" | "state" | "undone">, subjectName: string) {
  const base = kindTitles[change.kind];
  if (change.reason === "conflict") return `Conflict in ${subjectName}`;
  if (change.undone) return `${base} in ${subjectName} (undone)`;
  return `${base} in ${subjectName}`;
}

const kindNouns: Record<V2Kind, string> = {
  add: "new takeaway", revise: "revision", merge: "merge", link: "link", confirm: "supporting evidence",
};

/** The line above the headline: where the change sits, then what it is. For example "Estio / Knowledge · Proposed revision". */
export function v2ContextLine(change: Pick<V2Change, "kind" | "reason" | "state" | "undone"> & { topicName?: string | null }, subjectName: string, path?: string[]) {
  const where = [subjectName, ...(path ?? (change.topicName ? [change.topicName] : []))].join(" / ");
  const noun = kindNouns[change.kind];
  const what = change.state === "pending" ? `Proposed ${noun}`
    : `${noun[0].toUpperCase()}${noun.slice(1)} ${change.undone ? "undone" : change.state === "dismissed" ? "skipped" : "applied"}`;
  return `${where} · ${change.reason === "conflict" ? "Two sources disagree" : what}`;
}

const headlines: Record<V2Kind, string> = {
  add: "A new takeaway", revise: "A takeaway changes", merge: "Takeaways merge into one", link: "Two takeaways link", confirm: "New supporting evidence",
};

/**
 * The headline of a change: the statement's own saved headline when it has one. Otherwise the change names what happens.
 * A conflict without a headline says so; with a headline the context line and the status already say the sources disagree.
 */
export function v2Headline(change: Pick<V2Change, "kind" | "reason"> & { headline?: string | null }) {
  const own = change.headline?.trim();
  if (own) return own;
  return change.reason === "conflict" ? "Two sources disagree" : headlines[change.kind];
}

/** One short line for a list: the headline, else the first sentence of the text, else what the change does. */
export function v2ListHeadline(change: Pick<V2Change, "kind" | "reason"> & { headline?: string | null; text?: string | null }) {
  const own = change.headline?.trim();
  if (own) return own;
  const sentence = change.text?.replace(/\[[a-z]{1,3}:[0-9a-f-]{8,40}\]/gi, "").trim().split(/(?<=[.!?])\s/)[0]?.trim();
  if (sentence) return sentence.length > 110 ? `${sentence.slice(0, 107).trimEnd()}…` : sentence;
  return v2Headline(change);
}

/** A recent change of any subject, for the Knowledge home. */
export type V2LatestChange = {
  id: string;
  subjectId: string;
  subjectName: string;
  topicName: string | null;
  kind: V2Kind;
  state: "pending" | "applied";
  reason: V2PendingReason | null;
  headline: string | null;
  text: string | null;
  at: string;
};

/** "8 min ago", "1 hr ago", "Yesterday", then a short date. `now` is a parameter so the answer is testable. */
export function relativeTime(iso: string, now: Date = new Date()) {
  const then = new Date(iso);
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return then.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

export function v2StatusLine(change: V2Change) {
  if (change.state === "pending") {
    if (change.stale) return "Out of date";
    return change.reason === "conflict" ? "Two sources disagree" : "Waiting for you";
  }
  if (change.state === "dismissed") return "Skipped";
  if (change.undone) return "Undone";
  if (change.edited) return "Edited and kept";
  return change.automatic ? "Applied automatically" : "Kept";
}

/** The entry the review navigation needs. Conflicts read as contradictions so Keep all never includes them. */
export function v2ReviewAction(kind: V2Kind, reason: V2PendingReason | null) {
  if (reason === "conflict") return "contradict" as const;
  if (kind === "add") return "add" as const;
  return kind === "confirm" || kind === "link" ? "corroborate" as const : "revise" as const;
}

/** Notification and in-app link to one change: the subject page, review open, at that change. */
export function subjectChangeHref(subjectId: string, changeId: string) {
  return subjectUpdatesHref(subjectId, { updateId: changeId });
}

/** Recent decisions of a subject, with Undo available for applied changes. */
export function subjectRecentChangesHref(subjectId: string) {
  return subjectUpdatesHref(subjectId, { recent: true });
}

/** Changes still moving: pending proposals wait on the owner, so only an open review of them needs fresh data. */
export function v2ReviewIsActive(change: V2Change | null | undefined) {
  return !!change && change.state === "pending";
}

export const V2_RECENT_DAYS = 14;
export const V2_RECENT_LIMIT = 20;
