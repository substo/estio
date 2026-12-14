export type ProjectLearningStatus = {
  state: "preparing" | "ready" | "none" | "stopped";
  reason?: string;
  proposed: number;
  applied: number;
  firstUpdateId?: string;
  passes?: number;
  progress?: { remaining: number; historyPending: boolean; metadataPending: boolean; exchangesPending?: boolean };
};

export function projectLearningDetail(reason?: string) {
  switch (reason) {
    case "scope_changed":
    case "knowledge_project_scope": return "Project access changed. Check the saved project scope.";
    case "knowledge_project_ref_changed": return "The branch moved. Start a new run to compare its current revision.";
    case "cancelled": return "Learning was cancelled. Completed passes are saved.";
    case "knowledge_exchange_too_large":
    case "knowledge_context_limit": return "The evidence exceeds the available model context or run allowance. The last complete position is saved.";
    case "allowance":
    case "knowledge_run_limit":
    case "knowledge_token_limit":
    case "knowledge_time_limit": return "Learning reached a token or time limit. Start a new run to authorize a new allowance.";
    case "pass_limit": return "Learning reached the pass limit. Start a new run to continue from the saved position.";
    case "knowledge_conversation_scan_limit": return "A conversation exceeds the local scan limit. Its last complete position is saved.";
    case "knowledge_conversation_unavailable":
    case "metadata_unavailable": return "An approved conversation source could not be read. The last complete position is saved.";
    case "awaiting_reply": return "An unfinished conversation is waiting for its final reply.";
    case "recent_index_limit": return "The conversation index reached its recent-session limit.";
    case "no_progress": return "Learning stopped where the Mac could not verify more evidence. Completed passes are saved.";
    case "device_wait": return "Waiting for processing to resume on the paired Mac.";
    case "resources_wait": return "Waiting for resources on the paired Mac.";
    case "local_model_unavailable": return "Open Ollama, disable its cloud features and check the installed Research model on the paired Mac.";
    case "provider_wait": return "Waiting for a permitted Research model on the paired Mac.";
    default: return reason ? "Learning stopped. Check Studio Jobs for the reason." : undefined;
  }
}
