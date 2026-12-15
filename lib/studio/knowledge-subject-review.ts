import "server-only";
import type { StudioAccess } from "./access";
import type { KnowledgeSubjectDetail } from "./knowledge-base";
import { getInlineUpdate } from "./knowledge-inline-updates";
import { listImportReviewEntries } from "./import-results";
import { listReviewEntries } from "./knowledge-update-review";
import { subjectUpdateNavigation, subjectUpdatesHref, type SubjectReview } from "./knowledge-update-review-policy";
import { listV2ReviewEntries } from "./knowledge-v2-review";

function reviewNavigation(entries: Awaited<ReturnType<typeof listSubjectReviewEntries>>, subjectId: string, updateId?: string) {
  const navigation = subjectUpdateNavigation(entries, subjectId, updateId);
  // Keep the entire mixed queue on its subject. Pure legacy queues keep their existing cross-subject links.
  return navigation.local.some(entry => entry.v2) ? subjectUpdateNavigation(navigation.local, subjectId, updateId) : navigation;
}

export async function listSubjectReviewEntries(access: StudioAccess, subjectId: string, review: SubjectReview, includeLegacy: boolean, decidedId?: string) {
  if (review.invalidScope) return [];
  const { locationId } = access;
  if (review.sourceId) {
    return listImportReviewEntries(access, review.sourceId, { subjectId, bindingId: review.bindingId, jobIds: review.jobIds }, review.applied, decidedId);
  }
  if (review.recent) return listV2ReviewEntries(locationId, subjectId, "recent");
  const [legacy, current] = await Promise.all([
    includeLegacy ? listReviewEntries(locationId) : [],
    listV2ReviewEntries(locationId, subjectId, "pending", decidedId),
  ]);
  return [...legacy, ...current];
}

export async function readSubjectReview(access: StudioAccess, subject: Pick<KnowledgeSubjectDetail, "id" | "name" | "tree" | "pendingUpdates">, review: SubjectReview) {
  const { locationId } = access;
  const list = () => listSubjectReviewEntries(access, subject.id, review, Boolean(review.open || subject.pendingUpdates));
  let entries = await list();
  let navigation = reviewNavigation(entries, subject.id, review.updateId);
  const detailId = navigation.current?.id ?? (!review.sourceId && !review.recent ? review.updateId : undefined);
  const detail = review.open && !review.invalidScope && detailId
    ? await getInlineUpdate(locationId, detailId, subject, navigation.current ? !!navigation.current.v2 : undefined)
    : null;
  const status = detail?.v2?.state ?? detail?.card?.update.status;
  const pending = status === "pending" || status === "proposed";
  const applied = status === "applied" || status === "auto_applied";
  const stateMatches = review.recent ? !pending : review.applied ? applied : pending;
  const selected = !!detail && stateMatches && detail.update.id === navigation.current?.id;
  if (review.open && navigation.current && !selected) {
    // A decision or source removal can land after the metadata read. Refresh the count without opening a different receipt.
    entries = await list();
    navigation = reviewNavigation(entries, subject.id, detailId);
  }
  return {
    entries,
    navigation,
    // Existing exact links can still display a saved decision outside the pending queue.
    detail: selected || (!review.sourceId && !review.recent && !pending) ? detail : null,
    selected,
  };
}

/** Resolve the successor from current metadata after a confirmed write, with the original receipt as the anchor. */
export async function nextSubjectReviewHref(access: StudioAccess, subjectId: string, review: SubjectReview, decidedId: string) {
  if (review.invalidScope || review.applied || review.recent) return undefined;
  const entries = await listSubjectReviewEntries(access, subjectId, review, true, decidedId);
  const { current, previous, next, local } = reviewNavigation(entries, subjectId, decidedId);
  const adjacent = next ?? previous;
  if (adjacent) return subjectUpdatesHref(adjacent.subjectId, { ...review, updateId: adjacent.id });
  if (review.sourceId || (!current && local.length > 0)) return subjectUpdatesHref(subjectId, { ...review, updateId: undefined });
  return undefined;
}
