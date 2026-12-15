export type KnowledgeStatus = "pending" | "approved" | "rejected" | "all";
export type KnowledgeReviewAction = "approve" | "reject" | "reopen";

export function availableKnowledgeReviewActions(status: Exclude<KnowledgeStatus, "all">): KnowledgeReviewAction[] {
  return status === "pending" ? ["approve", "reject"] : ["reopen"];
}

export function maySubmitKnowledgeReview(context: { hasLocationAccess: boolean; isImpersonating: boolean }): boolean {
  return context.hasLocationAccess && !context.isImpersonating;
}

/** Keep the review note exact; only constrain its size and the submitted action. */
export function readKnowledgeReviewDraft(form: FormData): { action: KnowledgeReviewAction; reason: string } {
  const action = form.get("action");
  const reason = form.get("reason");
  if (action !== "approve" && action !== "reject" && action !== "reopen") {
    throw new Error("Choose a review decision.");
  }
  if (reason !== null && typeof reason !== "string") throw new Error("Review note must be text.");
  if (reason && reason.length > 2000) throw new Error("Review note must be 2,000 characters or fewer.");
  return { action, reason: reason ?? "" };
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isKnowledgeId(value: string): boolean {
  return uuid.test(value);
}

export function knowledgePage(value: string | string[] | undefined): number {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,4})$/.test(value)) return 0;
  const page = Number(value);
  return page <= 100_000 ? page : 0;
}

export function knowledgeStatus(value: string | string[] | undefined): KnowledgeStatus {
  return value === "approved" || value === "rejected" || value === "pending" ? value : "all";
}

export function knowledgeTopic(value: string | string[] | undefined): string | null {
  return typeof value === "string" && isKnowledgeId(value) ? value.toLowerCase() : null;
}

export function knowledgeSearchQuery(value: string | string[] | undefined): string {
  return typeof value === "string" ? value.trim().slice(0, 160) : "";
}

export function knowledgeRevision(value: string | string[] | undefined): number | null {
  if (typeof value !== "string" || !/^[1-9][0-9]*$/.test(value)) return null;
  const revision = Number(value);
  return Number.isSafeInteger(revision) ? revision : null;
}

export function knowledgeSearchHref(search: string, page: number) {
  return `/studio/knowledge?${new URLSearchParams({ q: search, page: String(page) })}`;
}

export function currentKnowledgeInsightHref(id: string, revision: number, query: string, page: number, evidencePage = 0) {
  const params = new URLSearchParams({ currentRevision: String(revision) });
  if (query) {
    params.set("q", query);
    if (page) params.set("page", String(page));
  }
  if (evidencePage) params.set("evidencePage", String(evidencePage));
  return `/studio/knowledge/${id}?${params}${evidencePage ? "#citations" : ""}`;
}
