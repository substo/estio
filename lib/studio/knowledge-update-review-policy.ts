import { recordLinkId } from "./record-link-policy";

const reviewId = (value: unknown) => typeof value === "string" && recordLinkId(value) ? value.toLowerCase() : undefined;

export function subjectUpdatesHref(subjectId: string, options: { sourceId?: string; updateId?: string; applied?: boolean } = {}) {
  const params = new URLSearchParams({
    updates: options.sourceId ? `${options.applied ? "applied" : "source"}:${options.sourceId}` : "1",
  });
  if (options.updateId) params.set("update", options.updateId);
  return `/studio/knowledge/subjects/${subjectId}?${params}`;
}

export function parseSubjectUpdates(updates: unknown, update: unknown) {
  const updateId = reviewId(update);
  const [mode, source, extra] = typeof updates === "string" ? updates.split(":") : [];
  const sourceId = extra === undefined && (mode === "source" || mode === "applied")
    ? reviewId(source) : undefined;
  return { open: updates === "1" || update === "next" || !!updateId || !!sourceId, sourceId, updateId, applied: !!sourceId && mode === "applied" };
}

export type ReviewEntry = { id: string; subjectId: string; targetInsightId: string | null; action: string };

export function subjectUpdateNavigation(entries: ReviewEntry[], subjectId: string, updateId?: string) {
  const local = entries.filter(entry => entry.subjectId === subjectId);
  const current = local.find(entry => entry.id === updateId) ?? local[0];
  const index = current ? entries.indexOf(current) : -1;
  return {
    local, current, position: current ? local.indexOf(current) + 1 : 0,
    previous: index > 0 ? entries[index - 1] : index === 0 && entries.at(-1)?.subjectId !== subjectId ? entries.at(-1) : undefined,
    next: (index >= 0 ? entries[index + 1] : undefined) ?? (entries[0]?.subjectId !== subjectId ? entries[0] : undefined),
  };
}
