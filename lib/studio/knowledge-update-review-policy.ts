import { recordLinkId } from "./record-link-policy";

const reviewId = (value: unknown) => typeof value === "string" && recordLinkId(value) ? value.toLowerCase() : undefined;

export function importReviewJobIds(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") return [];
  const parts = value.split(":");
  return parts.length <= 2 && parts.every(part => reviewId(part))
    ? [...new Set(parts.map(part => part.toLowerCase()))] : [];
}

export function subjectUpdatesHref(subjectId: string, options: {
  sourceId?: string; updateId?: string; applied?: boolean; recent?: boolean; bindingId?: string; jobIds?: string[];
} = {}) {
  const params = new URLSearchParams({
    updates: options.recent ? "recent" : options.sourceId ? `${options.applied ? "applied" : "source"}:${options.sourceId}` : "1",
  });
  if (options.bindingId) params.set("binding", options.bindingId);
  if (options.jobIds) params.set("runs", options.jobIds.join(":"));
  if (options.updateId) params.set("update", options.updateId);
  return `/studio/knowledge/subjects/${subjectId}?${params}`;
}

export function parseSubjectUpdates(updates: unknown, update: unknown, binding?: unknown, runs?: unknown) {
  const updateId = reviewId(update);
  const [mode, source, extra] = typeof updates === "string" ? updates.split(":") : [];
  const importFilter = mode === "source" || mode === "applied";
  const sourceId = extra === undefined && importFilter ? reviewId(source) : undefined;
  const recent = updates === "recent";
  const result = { open: updates === "1" || recent || update === "next" || !!updateId || !!sourceId, sourceId, updateId, applied: !!sourceId && mode === "applied", recent };
  if (importFilter && !sourceId) return { ...result, invalidScope: true, bindingId: undefined, jobIds: undefined };
  const scoped: typeof result & { bindingId?: string; jobIds?: string[]; invalidScope?: boolean } = sourceId && (binding !== undefined || runs !== undefined) ? {
    ...result,
    bindingId: reviewId(binding),
    jobIds: binding !== undefined && !reviewId(binding) ? [] : importReviewJobIds(runs),
  } : result;
  return scoped;
}

export type ReviewEntry = { id: string; subjectId: string; targetInsightId: string | null; action: string; v2?: boolean };

export type SubjectReview = ReturnType<typeof parseSubjectUpdates>;

export function subjectUpdateNavigation(entries: ReviewEntry[], subjectId: string, updateId?: string) {
  const local = entries.filter(entry => entry.subjectId === subjectId);
  const current = updateId ? local.find(entry => entry.id === updateId) : local[0];
  const index = current ? entries.indexOf(current) : -1;
  return {
    local, current, position: current ? local.indexOf(current) + 1 : 0,
    previous: index > 0 ? entries[index - 1] : index === 0 && entries.at(-1)?.subjectId !== subjectId ? entries.at(-1) : undefined,
    next: index >= 0 ? entries[index + 1] ?? (entries[0]?.subjectId !== subjectId ? entries[0] : undefined) : undefined,
  };
}
