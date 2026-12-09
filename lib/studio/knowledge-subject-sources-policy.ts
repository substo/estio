export type SubjectSourceKind = "local_project" | "coding_threads" | "github" | "youtube_channel" | "website" | "rss" | "pasted_notes" | "library_item" | "library_collection";

export const SUBJECT_SOURCE_LABELS: Record<SubjectSourceKind, string> = {
  local_project: "Local project", coding_threads: "Coding threads", github: "GitHub", youtube_channel: "YouTube channel",
  website: "Website", rss: "RSS feed", pasted_notes: "Pasted notes", library_item: "Library item", library_collection: "Library collection",
};

export interface SubjectSource {
  id: string;
  kind: SubjectSourceKind;
  name: string;
  enabled: boolean;
  watchId: string | null;
  libraryRecordId: string | null;
  excerptCount: number;
  /** Last excerpt saved for this source (the last paste for pasted notes). */
  lastExcerptAt: string | null;
  /** Last read recorded on the source cursor. */
  lastReadAt: string | null;
}

/** Only watch-backed sources are polled; pasted notes and Library references have no schedule. */
export const isPollableSource = (source: Pick<SubjectSource, "watchId">) => source.watchId !== null;

export function excerptCountLabel(count: number) {
  return `${count} ${count === 1 ? "excerpt" : "excerpts"}`;
}

export interface ExcerptView {
  id: string;
  content: string;
  position: Record<string, unknown>;
  createdAt: string;
  sourceName: string;
  sourceKind: SubjectSourceKind;
  subjectId: string | null;
  libraryRecordId: string | null;
  url: string | null;
  /** The imported Library item this excerpt came from was deleted. The saved quote remains. */
  sourceRemoved?: boolean;
}

/** A readable position such as "Lines 12-30", "Page 3" or "1:05" from the collector's position object. */
export function describeExcerptPosition(position: Record<string, unknown>): string | null {
  const num = (key: string) => typeof position[key] === "number" && Number.isFinite(position[key]) ? position[key] as number : null;
  const parts: string[] = [];
  const path = typeof position.path === "string" && position.path ? position.path : null;
  if (path) parts.push(path);
  const [from, to] = [num("line_start") ?? num("lineStart"), num("line_end") ?? num("lineEnd")];
  if (from !== null) parts.push(to !== null && to !== from ? `Lines ${from}-${to}` : `Line ${from}`);
  const page = num("page");
  if (page !== null) parts.push(`Page ${page}`);
  const sec = num("start_sec");
  if (sec !== null) parts.push(`${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`);
  const turn = num("turn");
  if (turn !== null) parts.push(`Turn ${turn}`);
  const index = num("index");
  if (!parts.length && index !== null) parts.push(`Part ${index + 1}`);
  return parts.length ? parts.join(" · ") : null;
}

export const excerptHref = (excerptId: string) => `/studio/knowledge/excerpts/${excerptId}`;
