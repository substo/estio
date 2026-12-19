import { ownerMemoryPage, ownerMemoryTarget, type OwnerMemoryPage, type OwnerMemoryTarget } from "@/lib/build/product-memory-api";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import { selectTalkSubject } from "./talk-selection";

export type MemoryRow = OwnerMemoryPage["items"][number];

export function memoryTarget(node: WorkspaceNode | undefined, app: OwnerMemoryTarget["app"]) {
  const subject = selectTalkSubject(node, app === "both" ? undefined : app);
  if (!subject || (app === "both" && subject.availableIn !== "both")) return;
  const parsed = ownerMemoryTarget.safeParse({ subjectId: subject.id, kind: node?.spec.kind, nodeRevision: subject.revision, app });
  if (parsed.success) return parsed.data;
}

export const historyKey = (target: OwnerMemoryTarget) => JSON.stringify([target.kind, target.subjectId, target.app]);
export const memoryKey = (target: OwnerMemoryTarget) => JSON.stringify([target.kind, target.subjectId, target.app, target.nodeRevision]);

const statusFor = { record: "recorded", draft: "draft", edit: "draft", accept: "accepted", supersede: "accepted", dismiss: "dismissed" };

// A page can omit predecessors. Check continuity only for the part we
// actually have, including any consecutive revisions supplied as references.
function validRevision(row: MemoryRow, record: Map<number, MemoryRow>, prior: MemoryRow | undefined,
  after: number, items: MemoryRow[]) {
  if (row.kind === "feedback") return true;
  if (row.revision >= row.position || (prior && prior.at > row.at)) return false;
  const completePrefix = after === 0 && items.includes(row);
  if (completePrefix || (prior && items.includes(prior) && items.includes(row))) {
    if (row.revision !== (prior?.revision ?? 0) + 1) return false;
  }
  if (row.status === "accepted") {
    if (row.activeRevision === null || row.activeRevision < row.revision) return false;
    const wasAccepted = [...record.values()].some(r => r.status === "accepted");
    if (row.action === "accept" && wasAccepted) return false;
    if (row.action === "supersede" && (row.revision < 4 || (completePrefix && !wasAccepted))) return false;
  }
  if (!prior || prior.revision + 1 !== row.revision || row.status === "draft") return true;
  return prior.status === "draft" && prior.text === row.text && prior.feedback?.recordId === row.feedback?.recordId;
}

export function readMemoryPage(value: unknown, target: OwnerMemoryTarget, after: number) {
  const parsed = ownerMemoryPage.safeParse(value);
  if (!parsed.success || memoryKey(parsed.data.target) !== memoryKey(target)) return;
  const page = parsed.data;
  if (page.items.some((row, i) => row.position !== after + i + 1) ||
      (after > 0 && !page.items.length) ||
      (page.nextPosition !== null && (page.items.length !== 20 || page.nextPosition !== page.items.at(-1)?.position)) ||
      page.related.some((row, i) => (i > 0 && row.position <= page.related[i - 1].position) ||
        (page.nextPosition === null && row.position > after))) return;

  // References and active guidance must resolve within this one replay.
  const rows = [...page.items, ...page.related].sort((a, b) => a.position - b.position);
  const records = new Map<string, Map<number, MemoryRow>>();
  const events = new Set<string>();
  for (const [i, row] of rows.entries()) {
    const record = records.get(row.recordId) ?? new Map<number, MemoryRow>();
    const prior = [...record.values()].at(-1);
    if (row.position === rows[i - 1]?.position || events.has(row.eventId) ||
        (prior && (prior.revision >= row.revision || prior.head || prior.kind !== row.kind || prior.activeRevision !== row.activeRevision)) ||
        row.status !== statusFor[row.action] || row.current !== (row.activeRevision === row.revision) ||
        (row.current && row.status !== "accepted")) return;
    if (row.kind === "feedback") {
      if (row.status !== "recorded" || row.revision !== 1 || !row.head || row.feedback || row.activeRevision !== null) return;
    } else if (row.status === "recorded" || !row.feedback || (row.revision === 1) !== (row.action === "draft")) return;
    if (!validRevision(row, record, prior, after, page.items)) return;
    events.add(row.eventId);
    record.set(row.revision, row);
    records.set(row.recordId, record);
  }
  if (page.nextPosition === null && [...records.values()].some(record => {
    const latest = [...record.values()].at(-1)!;
    return latest.position > after && !latest.head;
  })) return;
  const inPage = new Set(page.items.map(row => row.recordId));
  const originals = new Set<string>();
  for (const row of rows) {
    if (inPage.has(row.recordId) && row.activeRevision !== null && !records.get(row.recordId)?.get(row.activeRevision)?.current) return;
    if (!row.feedback) continue;
    const source = records.get(row.feedback.recordId)?.get(row.feedback.revision);
    if (source?.kind !== "feedback" || source.position >= row.position || source.at > row.at) return;
    originals.add(source.recordId);
  }
  if (page.related.some(row => row.kind === "feedback" ? !originals.has(row.recordId) : !row.current || !inPage.has(row.recordId))) return;
  return { rows, items: page.items, next: page.nextPosition };
}

export type MemoryPage = NonNullable<ReturnType<typeof readMemoryPage>>;
