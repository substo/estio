import { Prisma, type PrismaClient } from "@prisma/client";
import { createStudioDb, type StudioDb } from "./db";
import type { ErasureJournal, JournalRecord } from "./knowledge-erasure-journal";

export type KnowledgeErasureOriginal = {
  kind: "paste" | "watch" | "library";
  originalId: string;
};

export type KnowledgeErasureImpact = KnowledgeErasureOriginal & {
  version: 1;
  stamp: string;
  counts: Record<string, number>;
  subjectIds: string[];
};

export type KnowledgeErasureStore = "object" | "device" | "browser" | "restore" | "backup_expiry" | "database_retention";

export type KnowledgeErasureStatus = KnowledgeErasureOriginal & {
  outcome: "accepted";
  requestId: string;
  databaseAppliedAt: string;
  verifiedDeviceCaches?: number;
  pending: Partial<Record<KnowledgeErasureStore, number>>;
  pendingReasons?: Partial<Record<KnowledgeErasureStore, Record<string, number>>>;
};

export type KnowledgeErasureResult =
  | (KnowledgeErasureStatus & { replayed: boolean })
  | { outcome: "stale"; impact: KnowledgeErasureImpact }
  | { outcome: "unavailable" };

export type KnowledgeErasureWork = { store: KnowledgeErasureStore; address: string };

export type KnowledgeErasureLedgerEntry = KnowledgeErasureOriginal & {
  requestId: string;
  app: "estio" | "substo";
  actor: string;
  createdAt: string;
  dependencies: { kind: string; address: string }[];
};

/** Use the actor and active Location from the authenticated server session. SQL rechecks current authority. */
export type ErasureActor = { locationId: string; app: "estio" | "substo"; userId: string };

function actorArgs({ locationId, app, userId }: ErasureActor) {
  return { p_location: locationId, p_app: app, p_user: userId };
}

export function previewKnowledgeErasure(db: StudioDb, actor: ErasureActor, original: KnowledgeErasureOriginal) {
  return db.call<KnowledgeErasureImpact | null>("studio_preview_knowledge_erasure", {
    ...actorArgs(actor), p_kind: original.kind, p_original: original.originalId,
  });
}

function applyKnowledgeErasureRequest(
  db: StudioDb,
  actor: ErasureActor,
  requestId: string,
  preview: Pick<KnowledgeErasureImpact, "kind" | "originalId" | "version" | "stamp">,
) {
  return db.call<KnowledgeErasureResult>("studio_request_knowledge_erasure", {
    ...actorArgs(actor), p_request: requestId, p_kind: preview.kind, p_original: preview.originalId,
    p_version: preview.version, p_stamp: preview.stamp,
  });
}

export function readKnowledgeErasure(db: StudioDb, actor: ErasureActor, requestId: string) {
  return db.call<KnowledgeErasureStatus | null>("studio_read_knowledge_erasure", {
    ...actorArgs(actor), p_request: requestId,
  });
}

/** Use the privileged database connection for inventory and receipt writes. */
export function listKnowledgeErasureWork(db: StudioDb, locationId: string, requestId: string) {
  return db.call<KnowledgeErasureWork[]>("studio_list_knowledge_erasure_work", {
    p_location: locationId, p_request: requestId,
  });
}

export function confirmKnowledgeErasureStore(db: StudioDb, locationId: string, requestId: string, work: KnowledgeErasureWork) {
  return db.call<boolean>("studio_confirm_knowledge_erasure_store", {
    p_location: locationId, p_request: requestId, p_store: work.store, p_address: work.address,
  });
}

export function exportKnowledgeErasureLedger(db: StudioDb, locationId: string) {
  return db.call<KnowledgeErasureLedgerEntry[]>("studio_export_knowledge_erasure_ledger", { p_location: locationId });
}

export function replayKnowledgeErasure(db: StudioDb, locationId: string, entry: KnowledgeErasureLedgerEntry) {
  return db.call<KnowledgeErasureStatus>("studio_replay_knowledge_erasure", {
    p_location: locationId, p_request: entry.requestId, p_kind: entry.kind, p_original: entry.originalId,
    p_app: entry.app, p_actor: entry.actor, p_created_at: entry.createdAt, p_dependencies: entry.dependencies,
  });
}


export type ErasureJournalMark = {
  locationId: string; requestId: string; position: number | null; mac: string | null;
};

export function erasureJournalMarks(db: StudioDb) {
  return db.rows<ErasureJournalMark>(Prisma.sql`SELECT location_id as "locationId", id as "requestId",
    ledger_position as position, ledger_mac as mac
    FROM studio.studio_knowledge_erasure_requests LIMIT 10001`);
}

export function missingErasureEntries(records: JournalRecord[], marks: ErasureJournalMark[]) {
  const identity = (locationId: string, requestId: string) => JSON.stringify([locationId, requestId]);
  const expected = new Map(records.flatMap(record => record.entry
    ? [[identity(record.entry.locationId, record.entry.requestId), record] as const] : []));
  for (const mark of marks) {
    const key = identity(mark.locationId, mark.requestId);
    const record = expected.get(key);
    if (!record || record.position !== mark.position || record.mac !== mark.mac) {
      throw new Error("Knowledge erasure journal is stale or does not cover the database");
    }
    expected.delete(key);
  }
  return [...expected.values()];
}

async function markJournalPosition(db: StudioDb, record: JournalRecord) {
  if (!record.entry) throw new Error("A request cannot use the genesis journal position");
  await db.call<boolean>("studio_mark_knowledge_erasure_journal", {
    p_location: record.entry.locationId, p_request: record.entry.requestId,
    p_position: record.position, p_mac: record.mac,
  });
}

export async function replayMissingErasureEntries(db: StudioDb, records: JournalRecord[]) {
  for (const record of missingErasureEntries(records, await erasureJournalMarks(db))) {
    if (!record.entry) throw new Error("Unexpected Knowledge erasure journal genesis");
    await replayKnowledgeErasure(db, record.entry.locationId, record.entry);
    await markJournalPosition(db, record);
  }
}

export type ErasureTransactions = Pick<PrismaClient, "$transaction">;

export function withErasureTransaction<T>(prisma: ErasureTransactions, work: (db: StudioDb) => Promise<T>,
  timeout = 60_000) {
  return prisma.$transaction(tx => work(createStudioDb(tx)),
    { isolationLevel: "ReadCommitted", timeout });
}

async function lockErasureJournal(db: StudioDb) {
  const lock = await db.one<{ owned: boolean }>(Prisma.sql`
    SELECT pg_try_advisory_xact_lock(hashtextextended('studio-knowledge-erasure-journal',0)) as owned`);
  if (!lock?.owned) throw new Error("Knowledge erasure journal is busy");
}

export function reconcileKnowledgeErasure(prisma: ErasureTransactions, journal: ErasureJournal) {
  return withErasureTransaction(prisma, async db => {
    await lockErasureJournal(db);
    const records = await journal.load();
    await replayMissingErasureEntries(db, records);
    await journal.verifyTip(records[records.length - 1]);
  });
}

/** External journal durability precedes logical commit. SQL still checks owner authority and the preview. */
export function requestKnowledgeErasure(
  prisma: ErasureTransactions,
  journal: ErasureJournal,
  actor: ErasureActor,
  requestId: string,
  preview: Pick<KnowledgeErasureImpact, "kind" | "originalId" | "version" | "stamp">,
) {
  return withErasureTransaction(prisma, async db => {
    await lockErasureJournal(db);
    const records = await journal.load();
    await replayMissingErasureEntries(db, records);
    const result = await applyKnowledgeErasureRequest(db, actor, requestId, preview);
    if (result.outcome !== "accepted" || result.replayed) return result;
    const entries = await exportKnowledgeErasureLedger(db, actor.locationId);
    const entry = entries.find(candidate => candidate.requestId === result.requestId);
    if (!entry) throw new Error("Knowledge erasure journal entry could not be exported");
    const record = await journal.append(records[records.length - 1], { ...entry, locationId: actor.locationId });
    await markJournalPosition(db, record);
    const status = await readKnowledgeErasure(db, actor, result.requestId);
    if (!status) throw new Error("Knowledge erasure status could not be read");
    return { ...status, replayed: false };
  });
}

export function inventoryRetiredKnowledgeWatches(db: StudioDb, actor: ErasureActor, after?: string) {
  return db.call<{ id: string; subjectId: string | null }[]>("studio_inventory_retired_knowledge_watches", {
    ...actorArgs(actor), p_after: after,
  });
}
