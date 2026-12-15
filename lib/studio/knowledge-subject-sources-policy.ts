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
  detached?: boolean;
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

/** A readable position such as "Lines 12-30", "Page 3" or "1:05" from the collector's position object. */
export function describeExcerptPosition(position: Record<string, unknown>): string | null {
  const num = (key: string) => typeof position[key] === "number" && Number.isFinite(position[key]) ? position[key] as number : null;
  const parts: string[] = [];
  if (position.type === "project_exchange") {
    const agent = position.agent === "t3_code" ? "T3 Code" : position.agent === "claude_code" ? "Claude Code" : "Codex";
    const role = position.role === "user" ? "Participant" : "Agent";
    const date = typeof position.at === "string" ? position.at.slice(0, 10) : "";
    const from = num("startChar");
    const to = num("endChar");
    return [`${agent} ${role.toLowerCase()}`, date, from !== null && to !== null && `Characters ${from}–${to}`].filter(Boolean).join(" · ");
  }
  const path = typeof position.path === "string" && position.path ? position.path : null;
  if (path) parts.push(path);
  if (position.type === "project_removal") parts.push("Deleted from the committed tree");
  const [from, to] = [num("line_start") ?? num("lineStart"), num("line_end") ?? num("lineEnd")];
  if (from !== null) parts.push(to !== null && to !== from ? `Lines ${from}-${to}` : `Line ${from}`);
  if (typeof position.commit === "string" && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(position.commit)) {
    parts.push(`Commit ${position.commit.slice(0, 12)}`);
  }
  const page = num("page");
  if (page !== null) parts.push(`Page ${page}`);
  const slide = num("slide");
  if (slide !== null) parts.push(`Slide ${slide}`);
  const sec = num("start_sec");
  const endSec = num("end_sec");
  const time = (seconds: number) => {
    const millis = Math.round(seconds * 1000);
    const whole = String(Math.floor(millis / 1000) % 60).padStart(2, "0");
    const fraction = String(millis % 1000).padStart(3, "0").replace(/0+$/, "");
    return `${Math.floor(millis / 60000)}:${whole}${fraction ? `.${fraction}` : ""}`;
  };
  if (sec !== null) parts.push(endSec !== null && time(endSec) !== time(sec) ? `${time(sec)}–${time(endSec)}` : time(sec));
  const turn = num("turn");
  if (turn !== null) parts.push(`Turn ${turn}`);
  const index = num("index");
  if (!parts.length && index !== null) parts.push(`Part ${index + 1}`);
  return parts.length ? parts.join(" · ") : null;
}
