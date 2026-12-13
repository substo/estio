import type { KnowledgeSourceImpact } from "./knowledge-source-lifecycle-policy";

/** What deleting a Library item takes with it, as the preview shows it. Pure: shared by the server action, the dialog and the tests. */
export interface LibraryCascadeScript { id: string; title: string; hasScript: boolean }
export interface LibraryCascadePoint { id: string; status: "approved" | "pending"; onlyThisSource: boolean; statement: string }
export interface LibraryCascade {
  id: string; title: string; kind: "reference" | "channel"; archived: boolean; version: number;
  processing: { active: boolean; reasons: Array<"transcription" | "summary" | "knowledge"> };
  slides: number; transcript: { segments: number; chars: number }; summary: boolean;
  uploads: { count: number; names: string[] }; highlights: number;
  knowledge: { excerpts: number; points: number; approved: number; pending: number; onlyThisApproved: number; onlyThisPending: number; samples: LibraryCascadePoint[] };
  scripts: LibraryCascadeScript[]; linkedRecords: number;
  impact?: KnowledgeSourceImpact;
  impactVersion?: string;
}
export interface LibraryDeleteChoice { keepScripts: string[]; keepKnowledge: boolean }

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Things that only make sense with the item. They are removed with it and cannot be kept. */
export function travellingParts(c: LibraryCascade): string[] {
  const parts: string[] = [];
  if (c.slides) parts.push(plural(c.slides, "slide"));
  if (c.transcript.chars > 0 || c.transcript.segments > 0) parts.push("saved transcript");
  if (c.summary) parts.push("summary");
  if (c.uploads.count) parts.push(plural(c.uploads.count, "uploaded file"));
  if (c.highlights) parts.push(plural(c.highlights, "highlight"));
  return parts;
}

/** One sentence for the whole cascade, e.g. "44 slides, saved transcript, 3 Knowledge excerpts cited by 5 approved points, 1 script". */
export function cascadeSentence(c: LibraryCascade): string {
  const parts = travellingParts(c);
  if (c.knowledge.excerpts || c.knowledge.points) {
    const cited = [c.knowledge.approved ? plural(c.knowledge.approved, "approved point") : "", c.knowledge.pending ? plural(c.knowledge.pending, "pending point") : ""].filter(Boolean).join(" and ");
    parts.push(`${plural(c.knowledge.excerpts, "Knowledge excerpt")}${cited ? ` cited by ${cited}` : ""}`);
  }
  if (c.scripts.length) parts.push(plural(c.scripts.length, "script"));
  return parts.join(", ");
}

/** The default is to keep everything you made or approved. Unticking a box is the only way anything of yours is deleted. */
export const defaultChoice = (c: LibraryCascade): LibraryDeleteChoice => ({ keepScripts: c.scripts.map(s => s.id), keepKnowledge: true });

export function toDeleteArguments(c: LibraryCascade, choice: LibraryDeleteChoice) {
  const known = new Set(c.scripts.map(s => s.id));
  return { keepScripts: choice.keepScripts.filter(id => known.has(id)), keepKnowledge: choice.keepKnowledge };
}

/** How many points a "don't keep" would reject: only those resting solely on this item. Points with another source always stay. */
export const pointsRejectedWithoutKeep = (c: LibraryCascade) => c.knowledge.onlyThisApproved + c.knowledge.onlyThisPending;
