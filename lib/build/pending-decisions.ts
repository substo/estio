import "server-only";
import type { BuildMemoryEvent, Prisma } from "@prisma/client";
import { pendingDecisionLimit, pendingDecisions, type PendingDecision } from "./pending-decisions-api";
import { confirmedProductSubject } from "./product-identity-store";
import type { OwnerMemoryTarget } from "./product-memory-api";
import { verifyOwnerJournal } from "./product-memory-store";
import type { BuildAdmin } from "./project-access";
import { maxCandidates, withBriefingSnapshot } from "./subject-briefing";

const eventLimit = 1024;
const specBytes = 128 * 1024;
const overflow = { status: "incomplete", reason: "limit" } as const;
const unresolved = { status: "incomplete", reason: "evidence" } as const;
type Node = { id: string; revision: number; spec: unknown };

function projectPending(projectId: string, rows: BuildMemoryEvent[], nodes: Node[]) {
  const identities = new Map(nodes.map(node => [node.id, {
    nodeRevision: node.revision, subject: confirmedProductSubject(projectId, node),
  }]));
  if (identities.size !== nodes.length) return unresolved;

  const journals = new Map<string, BuildMemoryEvent[]>();
  const records = new Set<string>(), events = new Set<string>(), originals = new Set<string>();
  for (const row of rows) {
    // IDs are unique across the project, even across different editions.
    if (events.has(row.eventId) || (row.revision === 1 && records.has(row.recordId)) ||
        (row.kind === "feedback" && originals.has(row.sourceId))) return unresolved;
    events.add(row.eventId);
    if (row.revision === 1) records.add(row.recordId);
    if (row.kind === "feedback") originals.add(row.sourceId);
    const key = row.subjectId + "/" + row.app;
    if (!journals.has(key)) journals.set(key, []);
    journals.get(key)!.push(row);
  }

  const items: PendingDecision[] = [];
  for (const journal of journals.values()) {
    const { subjectId, app } = journal[0];
    const identity = identities.get(subjectId);
    if (!identity || (app !== "estio" && app !== "substo" && app !== "both")) return unresolved;
    const { subject, nodeRevision } = identity;
    const target: OwnerMemoryTarget = { subjectId, app, kind: subject.kind, nodeRevision };
    const { revisions, heads } = verifyOwnerJournal({ projectId, subjectId, app, subjects: [subject] }, journal);
    for (const [index, row] of revisions.entries()) {
      const { recordId, revision, kind } = row;
      if (row.status !== "draft" || heads.get(recordId) !== revision) continue;
      if (kind !== "decision" && kind !== "goal") return unresolved;
      items.push({ target, kind, recordId, eventId: row.event.change.eventId, revision, position: index + 1 });
    }
  }
  items.sort((a, b) => a.recordId < b.recordId ? -1 : a.recordId > b.recordId ? 1 : 0);
  return pendingDecisions.parse({
    status: items.length > pendingDecisionLimit ? "truncated" : "complete",
    items: items.slice(0, pendingDecisionLimit),
  });
}

async function read(tx: Prisma.TransactionClient, projectId: string) {
  // Start with all event kinds. Filtering on draft, or joining only confirmed
  // nodes here, could hide a later review or an unresolved journal.
  const rows = await tx.buildMemoryEvent.findMany({
    where: { projectId }, orderBy: [{ subjectId: "asc" }, { app: "asc" }, { position: "asc" }],
    take: eventLimit + 1,
  });
  const ids = [...new Set(rows.map(row => row.subjectId))];
  if (rows.length > eventLimit || ids.length > maxCandidates) return overflow;
  const nodes = ids.length ? await tx.$queryRaw<Node[]>`
    SELECT id, revision, CASE WHEN octet_length(spec::text) <= ${specBytes} THEN spec END AS spec
    FROM "BuildNode" WHERE "projectId" = ${projectId} AND id = ANY(${ids}::text[])
    ORDER BY id LIMIT ${maxCandidates + 1} FOR SHARE` : [];
  if (nodes.length > maxCandidates || nodes.some(node => node.spec === null)) return overflow;
  try { return projectPending(projectId, rows, nodes); }
  catch { return unresolved; }
}

/** Retain the original request actor across the fresh gate and snapshot. */
export function readPendingDecisions(issued: BuildAdmin) {
  if (!issued) return Promise.resolve({ status: "denied" } as const);
  return withBriefingSnapshot(read, issued);
}
