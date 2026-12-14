export const knowledgeBudgetStop = (code: string | null) =>
  code === "knowledge_budget_exhausted" || code === "knowledge_time_limit" ||
  code === "knowledge_token_limit" || code === "knowledge_context_limit";

export const studioJobHref = (jobId: string) => `/studio/jobs?job=${jobId}#job-${jobId}`;

export function knowledgeStopNotice(reason: string) {
  return knowledgeBudgetStop(reason)
    ? "Learning reached a Knowledge limit. Open the job to check saved progress and recovery options."
    : "Learning stopped. Open the job to check saved progress and recovery options.";
}

type PasteRecovery = { pasteRequester: boolean; budgetExhausted: boolean };

export function canResumeKnowledgePaste(job: PasteRecovery) {
  return job.pasteRequester && !job.budgetExhausted;
}

export function canAuthorizeKnowledgePaste(job: PasteRecovery & {
  status: string; pasteProgress?: { done: number; total: number } | null;
}) {
  return job.status === "failed" && job.pasteRequester && job.budgetExhausted &&
    Boolean(job.pasteProgress && job.pasteProgress.done < job.pasteProgress.total);
}

type KnowledgeWait = "authority" | "ready" | "provider" | "mac" | "local_model" | "resources";

export function knowledgeJobState(job: {
  status: string; kind: string; last_error_code: string | null;
  pasteWait?: KnowledgeWait | null; leaseExpired?: boolean; budgetExhausted?: boolean;
}) {
  if (job.kind !== "studio.knowledge_agent") return null;
  if (job.status === "failed" || job.status === "dead") {
    if (job.budgetExhausted) return { label: "Run allowance exhausted" };
    if (job.last_error_code === "knowledge_context_limit" || job.last_error_code === "local_model_unavailable") {
      return { label: "Needs attention", href: "/settings/ai", action: "Check Research settings" };
    }
    if (knowledgeBudgetStop(job.last_error_code)) return { label: "Waiting for budget recovery" };
    return { label: "Needs attention" };
  }
  if (job.status !== "queued" && !job.leaseExpired) return null;
  if (job.pasteWait === "resources") return { label: "Waiting for Mac resources", detail: "Learning resumes automatically when the Mac has capacity." };
  if (job.pasteWait === "authority") return { label: "Needs attention", detail: "The requester needs Location access." };
  if (job.pasteWait === "local_model") return { label: "Waiting for Ollama", detail: "Open Ollama with cloud features disabled. Choose an installed Research model that fits this Mac.", href: "/settings/ai#ai-task-research", action: "Check Research settings" };
  if (job.pasteWait === "provider") return { label: "Waiting for provider", href: "/settings/ai", action: "Check Research settings" };
  if (job.pasteWait === "mac") return { label: "Waiting for Mac", href: "/settings/computer", action: "Check Computer settings" };
  if (job.leaseExpired) return { label: "Waiting to resume" };
  if (job.pasteWait === "ready") return { label: "Ready to continue" };
  return null;
}
