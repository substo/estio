/** Pure: what a Library import asked of the Knowledge agent, and how it reads to the owner. */
export interface ImportKnowledgeRun {
  status: string; createdAt: string; startedAt: string | null; finishedAt: string | null; errorCode: string | null; errorMessage: string | null;
}
export interface ImportTaught { added: number; updated: number; review: number; auto?: number }
export interface ImportKnowledge {
  subjectId: string; subject: string | null; requestedAt: string; transcriptionStatus: string | null;
  /** The notice for "done" or "review" was written: every run of this import has finished. */
  finished: boolean;
  /** Why the import could not start: mac, too_long or evidence. */
  blocked: string | null;
  transcript: ImportKnowledgeRun | null; slides: ImportKnowledgeRun | null; taught: ImportTaught | null;
}

export const BLOCKED_TEXT: Record<string, string> = {
  no_mac: "Pair a Mac in Computer settings, then request transcription from the Library item.",
  transcription_off: "Enable transcription in Computer settings, then request it from the Library item.",
  tools_missing: "Finish setting up local transcription tools on your Mac.",
  companion_outdated: "Update the paired Mac companion to transcribe this source.",
  no_subject: "Create a Knowledge subject, then use Add to subject from the Library item.",
  mac: "Your paired Mac is not ready for the Knowledge agent. It starts by itself when the Mac is ready.",
  too_long: "This source is too long for one Knowledge run.",
  evidence: "There is no transcript or description to learn from.",
};

export const runActive = (run: ImportKnowledgeRun | null) => run !== null && (run.status === "queued" || run.status === "running");

/** True while Studio still expects something to happen, so the page keeps refreshing. */
export function importKnowledgeActive(k: ImportKnowledge | null): boolean {
  if (!k || k.finished) return false;
  if (["failed", "cancelled"].includes(k.transcriptionStatus ?? "") && !k.transcript) return false;
  if (k.blocked) return k.blocked === "mac";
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
