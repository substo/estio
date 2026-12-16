import { buildKnowledgeOutline, evidenceTime, type KnowledgeOutline } from "@/lib/studio/knowledge-outline";

export function videoTakeawaysView(outline: KnowledgeOutline & { waitReason?: string; usesMac?: boolean }) {
  const { batches } = outline;
  const saved = batches.filter(batch => batch.result !== null);
  const reading = batches.filter(batch => !batch.result && batch.status === "running").length;
  const queued = batches.filter(batch => !batch.result && batch.status === "queued").length;
  const stopped = batches.length - saved.length - reading - queued;
  const snapshot = batches[0]?.snapshot;
  const stale = outline.stale || saved.some(batch => batch.stale);
  const failed = batches.findIndex(batch => batch.status === "failed" && !batch.result);
  const usesMac = outline.provider === "subscription" ||
    (outline.provider === "location_order" && outline.usesMac === true);
  const active = reading === 1 ? batches.find(batch => !batch.result && batch.status === "running") : undefined;
  const times = active?.snapshot.units.flatMap(unit => unit.startSeconds == null ? [] : [unit.startSeconds, unit.endSeconds ?? unit.startSeconds]) ?? [];

  return {
    id: outline.id,
    inputId: snapshot?.evidenceInputId,
    mode: snapshot?.evidenceMode,
    hasSlideText: batches.some(batch => batch.snapshot.units.some(unit => unit.evidenceType === "ocr")),
    usesMac,
    readingTime: times.length ? evidenceTime(Math.min(...times), Math.max(...times)) : null,
    total: batches.length,
    saved: saved.length,
    reading,
    queued,
    stopped,
    stale,
    waitReason: outline.waitReason,
    points: buildKnowledgeOutline(saved).allTakeaways.map(({ key, statement, kind, unverified, citations }) => ({
      key, statement, kind, unverified, citations,
    })),
    retry: !stale && usesMac && failed >= 0
      ? { reviewId: batches[failed].reviewId, part: failed + 1 }
      : null,
    reviewIds: batches.map(batch => batch.reviewId),
  };
}

export type VideoTakeawaysView = ReturnType<typeof videoTakeawaysView>;
