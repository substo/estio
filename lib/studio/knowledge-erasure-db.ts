import type { StudioDb } from "./db";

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

export type KnowledgeErasureStore = "object" | "device" | "browser" | "restore" | "database_retention";

export type KnowledgeErasureStatus = KnowledgeErasureOriginal & {
  outcome: "accepted";
  requestId: string;
  databaseAppliedAt: string;
  pending: Partial<Record<KnowledgeErasureStore, number>>;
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
type ErasureActor = { locationId: string; app: "estio" | "substo"; userId: string };

function actorArgs({ locationId, app, userId }: ErasureActor) {
  return { p_location: locationId, p_app: app, p_user: userId };
}

export function previewKnowledgeErasure(db: StudioDb, actor: ErasureActor, original: KnowledgeErasureOriginal) {
  return db.call<KnowledgeErasureImpact | null>("studio_preview_knowledge_erasure", {
    ...actorArgs(actor), p_kind: original.kind, p_original: original.originalId,
  });
}

export function requestKnowledgeErasure(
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
