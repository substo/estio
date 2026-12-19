import { z } from "zod";
import { id } from "./contract";
import { resolveProductIdentity, type ProductSubject } from "./product-identity";

// One exact scope per history. An edition exception never edits a shared record.
const scopeSpec = z.object({ projectId: id, subjectId: id, app: z.enum(["estio", "substo", "both"]) }).strict();
export type ProductMemoryScope = z.infer<typeof scopeSpec> & { subjects: readonly ProductSubject[] };

// Supplied separately by the authorized server, including on retries.
const attribution = z.object({
  actor: z.enum(["owner", "reviewer", "agent", "system"]), actorId: id,
  at: z.string().datetime({ precision: 3 }),
  source: z.enum(["feedback", "conversation", "story", "release", "check", "review"]), sourceId: id,
}).strict();
export type ProductMemoryAttribution = z.infer<typeof attribution>;

const revision = z.number().int().positive().max(2147483647);
// Reject invalid PostgreSQL text instead of trimming, truncating or replacing bytes.
const prose = z.string().max(4000).refine(s => !!s.trim() && !/[\0\uD800-\uDFFF]/u.test(s));
const evidence = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("source"), id, revision: id }).strict(),
  z.object({ kind: z.literal("memory"), recordId: id, revision }).strict(),
]).readonly();
const content = { text: prose, evidence };
const base = z.object({ recordId: id, eventId: id, reason: prose, expectedRevision: revision }).strict();
const start = base.extend({ expectedRevision: z.literal(0), ...content });
const command = z.discriminatedUnion("action", [
  start.extend({ action: z.literal("record"), kind: z.enum(["feedback", "observation", "check"]) }),
  start.extend({ action: z.literal("draft"), kind: z.enum(["goal", "decision"]) }),
  base.extend({ action: z.literal("edit"), ...content }),
  base.extend({ action: z.literal("dismiss") }),
  base.extend({ action: z.literal("accept") }),
  base.extend({ action: z.literal("supersede"), supersedes: revision }),
]).readonly();
export type ProductMemoryCommand = z.input<typeof command>;

// Persist only these immutable events. expectedRevision points to the preceding
// event on this record. A supersession also names the earlier accepted revision.
const eventSpec = scopeSpec.extend({ ...attribution.shape, revision, change: command }).readonly();
export type ProductMemoryEvent = z.infer<typeof eventSpec>;

export type ProductMemoryRevision = Readonly<{
  event: ProductMemoryEvent;
  recordId: string;
  revision: number;
  kind: "feedback" | "observation" | "check" | "goal" | "decision";
  status: "recorded" | "draft" | "accepted" | "dismissed";
  text: string;
  evidence: z.infer<typeof evidence>;
}>;

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

function approvedScope({ subjects, ...input }: ProductMemoryScope) {
  const scope = scopeSpec.parse(input);
  const { projectId, app, subjectId } = scope;
  const rows = subjects.filter(s => s.projectId === projectId &&
    (s.kind === "feature" ? s.nodeId === subjectId : s.kind === "process" && s.assignedId === subjectId));
  // A shared record needs one shared node, never a pair of edition-specific matches.
  check(rows.length === 1 && (app !== "both" || rows[0].app === "both"), "Ambiguous product subject");
  if (rows[0].kind === "feature") {
    check(!/^(file-|op-|(?:process|area|job|page|tech):)/.test(subjectId), "Invalid feature ID");
  } else {
    check(/^op-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(subjectId), "Invalid process ID");
  }
  const result = resolveProductIdentity({ projectId, app: app === "both" ? "estio" : app }, rows, { id: subjectId });
  check(result.status === "matched", "Unconfirmed product subject");
  return scope;
}

function replay(input: ProductMemoryScope, history: readonly ProductMemoryEvent[]) {
  const scope = approvedScope(input);
  const records = new Map<string, ProductMemoryRevision[]>();
  const current = new Map<string, ProductMemoryRevision>();
  const events = new Map<string, ProductMemoryEvent>();
  const notes = new Set<string>();

  function append(event: ProductMemoryEvent) {
    const { change, actor, source, sourceId } = event;
    const { recordId, eventId, expectedRevision, action } = change;
    check(event.projectId === scope.projectId && event.subjectId === scope.subjectId && event.app === scope.app,
      "Product memory scope mismatch");
    check(!events.has(eventId), "Duplicate memory event");
    const rows = records.get(recordId) ?? [];
    const previous = rows.at(-1);
    check(rows.length === expectedRevision && event.revision === expectedRevision + 1, "Stale memory revision");
    check(!previous || event.at >= previous.event.at, "Memory time moved backwards");

    let status: ProductMemoryRevision["status"];
    if (action === "record") {
      if (change.kind === "feedback") {
        check(source === "feedback" && (actor === "owner" || actor === "reviewer"), "Original feedback required");
        check(!notes.has(sourceId), "Duplicate feedback source");
        notes.add(sourceId);
      } else if (change.kind === "check") {
        check(source === "check" && actor === "system", "Check evidence required");
      } else {
        check((source === "story" && actor !== "reviewer") || (source === "release" && actor === "system"),
          "Observation source required");
      }
      status = "recorded";
    } else {
      check(!previous || previous.kind === "goal" || previous.kind === "decision", "Immutable original evidence");
      if (action === "draft" || action === "edit") {
        check(source === "conversation" && (actor === "owner" || actor === "agent"), "Proposal source required");
        check(!previous || actor === "owner" || previous.status !== "draft" ||
          (previous.event.actor === "agent" && previous.event.actorId === event.actorId), "Cannot overwrite another draft");
        status = "draft";
      } else {
        check(actor === "owner" && source === "review" && previous?.status === "draft", "Owner review of draft required");
        if (action === "dismiss") {
          status = "dismissed";
        } else {
          const active = current.get(recordId);
          check(action === "accept" ? !active : active?.revision === change.supersedes, "Wrong accepted predecessor");
          status = "accepted";
        }
      }
    }

    // Reviews cannot supply replacement text, evidence or a different kind.
    const body = "text" in change ? change : previous;
    const kind = "kind" in change ? change.kind : previous?.kind;
    check(body && kind, "Missing memory predecessor");
    const link = body.evidence;
    if (link.kind === "memory") {
      const cited = records.get(link.recordId)?.[link.revision - 1];
      check(cited && cited.event.at <= event.at, "Missing or future memory evidence");
    }
    const row = Object.freeze({ event, recordId, revision: event.revision, status, kind, text: body.text, evidence: link });
    rows.push(row);
    records.set(recordId, rows);
    events.set(eventId, event);
    if (status === "accepted") current.set(recordId, row);
    return row;
  }

  const revisions = z.array(eventSpec).parse(history).map(append);
  return { scope, events, revisions, current, append };
}

/** Validates the complete journal. Historical acceptance alone does not mean current guidance. */
export function readProductMemory(scope: ProductMemoryScope, history: readonly ProductMemoryEvent[]) {
  const { revisions, current } = replay(scope, history);
  return { revisions, current: [...current.values()] };
}

/** Append the returned event only when duplicate is false. Never use a retry as the current head. */
export function reviseProductMemory(
  scope: ProductMemoryScope, history: readonly ProductMemoryEvent[],
  server: ProductMemoryAttribution, input: ProductMemoryCommand,
) {
  const state = replay(scope, history);
  const change = command.parse(input);
  const event = eventSpec.parse({ ...state.scope, ...attribution.parse(server), revision: change.expectedRevision + 1, change });
  const prior = state.events.get(change.eventId);
  if (prior) {
    // Strict schemas give a stable field order. Only the server clock may differ.
    check(JSON.stringify({ ...event, at: prior.at }) === JSON.stringify(prior), "Conflicting memory retry");
    return { event: prior, duplicate: true };
  }
  state.append(event);
  return { event, duplicate: false };
}
