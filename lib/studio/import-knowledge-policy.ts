/** Pure: what a Library import asked of the Knowledge agent, and how it reads to the owner. */
export interface ImportKnowledgeRun {
  runAfter?: string; leaseExpiresAt?: string | null;
  status: string; createdAt: string; startedAt: string | null; finishedAt: string | null; errorCode: string | null; errorMessage: string | null;
}
export interface ImportTaught { added: number; updated: number; review: number; auto?: number }
export interface ImportKnowledge {
  subjectId: string; subject: string | null; requestedAt: string; transcriptionStatus: string | null;
  /** The notice for "done" or "review" was written: every run of this import has finished. */
  finished: boolean;
  /** Why the import could not start: mac, too_long or evidence. */
  blocked: string | null;
  transcriptionWait?: string | null; waitingReason?: string | null; retryAfter?: string | null;
  transcript: ImportKnowledgeRun | null; slides: ImportKnowledgeRun | null; taught: ImportTaught | null;
}

export const RECOVERABLE_KNOWLEDGE_ERRORS = new Set(["worker_lease_expired", "subscription_capacity", "processing_paused"]);

export const BLOCKED_TEXT: Record<string, string> = {
  no_mac: "Pair a Mac in Computer settings, then request transcription from the Library item.",
  transcription_off: "Enable transcription in Computer settings, then request it from the Library item.",
  tools_missing: "Finish setting up local transcription tools on your Mac.",
  companion_outdated: "Update the paired Mac companion to transcribe this source.",
  no_subject: "Create a Knowledge subject, then use Add to subject from the Library item.",
  mac_offline: "Waiting for your paired Mac to reconnect.",
  mac_paused: "Waiting for your Mac’s processing settings to allow Knowledge work.",
  cli_checking: "Waiting for the new CLI version to pass its Knowledge tool check.",
  cli_check_failed: "The installed CLI did not pass its Knowledge tool check. Waiting for an approved subscription in your AI settings.",
  subscription_unavailable: "Waiting for a signed-in Mac subscription in your AI settings with available capacity.",
  knowledge_disabled: "Knowledge processing is disabled for this workspace.",
  mac: "Your paired Mac is not ready for the Knowledge agent. It starts by itself when the Mac is ready.",
  too_long: "This source is too long for one Knowledge run.",
  evidence: "There is no transcript or description to learn from.",
};

export function importTranscriptionWait(reason: string) {
  if (reason === "no_mac") return "Waiting for a paired Mac. The import retries automatically once a Mac is available.";
  if (reason === "transcription_off") return "Waiting for transcription to be enabled in Computer settings. The import retries automatically.";
  return BLOCKED_TEXT[reason] ?? "Waiting for your Mac’s transcription tools.";
}

export const runActive = (run: ImportKnowledgeRun | null) => run !== null && (run.status === "queued" || run.status === "running");

/** True while Studio still expects something to happen, so the page keeps refreshing. */
export function importKnowledgeActive(k: ImportKnowledge | null): boolean {
  if (!k || k.finished) return false;
  if (["failed", "cancelled"].includes(k.transcriptionStatus ?? "") && !k.transcript) return false;
  if (k.transcriptionWait || k.waitingReason || k.blocked) return false;
  if (runActive(k.transcript) || runActive(k.slides)) return true;
  return !k.transcript || k.transcriptionStatus === "queued" || k.transcriptionStatus === "running";
}

/** The "what it taught" line parts. Null when the import has nothing to show yet. */
export function taughtSummary(k: ImportKnowledge | null): { kind: "nothing" | "taught"; added: number; updated: number; review: number; auto?: number } | null {
  if (!k?.taught || (!k.finished && k.transcript?.status !== "succeeded")) return null;
  const { added, updated, review, auto } = k.taught;
  if (!k.finished && added + updated + review === 0) return null;
  return added + updated + review === 0 ? { kind: "nothing", added, updated, review, auto } : { kind: "taught", added, updated, review, auto };
}


export function formatImportTaught({ added = 0, updated = 0, review = 0 }: Partial<ImportTaught>, subject?: string): string {
  const changes = [added ? `Added ${added}` : null, updated ? `Updated ${updated}` : null].filter(Boolean).join(" · ");
  if (!changes && !review) return subject ? `Nothing new: already known in ${subject}.` : "Nothing new: already known.";
  const destination = subject ? (changes ? ` in ${subject}` : `In ${subject}`) : "";
  return `${changes}${destination}${review ? `${changes || destination ? " · " : ""}Review ${review}` : ""}`;
}
