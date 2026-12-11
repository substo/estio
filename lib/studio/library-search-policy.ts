/** Studio search: what the box accepts, how a place to look maps to the database filters, and how a hit opens its source. Pure and shared by the page, server code and tests. */
export const SEARCH_SCOPES = [
  { value: "all", label: "Everywhere" },
  { value: "details", label: "Titles & descriptions" },
  { value: "transcript", label: "Transcripts" },
  { value: "slides", label: "Slides" },
  { value: "scripts", label: "Scripts" },
] as const;
export type SearchScope = typeof SEARCH_SCOPES[number]["value"];
export const SEARCH_TYPES = [
  { value: "any", label: "Any type" },
  { value: "source", label: "Videos & posts" },
  { value: "channel", label: "Channels" },
  { value: "script", label: "Scripts" },
] as const;
export type SearchType = typeof SEARCH_TYPES[number]["value"];
export const SEARCH_SINCE = [
  { value: "", label: "Any time" }, { value: "7", label: "Last 7 days" }, { value: "30", label: "Last 30 days" }, { value: "90", label: "Last 90 days" },
] as const;
export const MIN_QUERY = 2, MAX_QUERY = 200;

export interface SearchRequest { q: string; scope: SearchScope; type: SearchType; sinceDays: number | null; archived: boolean }

const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value;
export function readSearchRequest(query: Record<string, string | string[] | undefined>): SearchRequest {
  const q = (first(query.q) ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_QUERY);
  const scope = SEARCH_SCOPES.find(s => s.value === first(query.in))?.value ?? "all";
  const type = SEARCH_TYPES.find(s => s.value === first(query.type))?.value ?? "any";
  const days = Number(first(query.since));
  return { q, scope, type, sinceDays: [7, 30, 90].includes(days) ? days : null, archived: first(query.archived) === "1" };
}
export const isSearching = (request: SearchRequest) => request.q.length >= MIN_QUERY;

const DETAIL_SCOPES = ["title", "description", "summary"];
/** Database filters for a request. `null` means no restriction. */
export function searchFilters(request: Pick<SearchRequest, "scope" | "type">): { scopes: string[] | null; kinds: string[] | null } {
  let scopes: string[] | null = null; let kinds: string[] | null = null;
  if (request.scope === "details") scopes = DETAIL_SCOPES;
  if (request.scope === "transcript") scopes = ["transcript"];
  if (request.scope === "slides") scopes = ["slide"];
  if (request.scope === "scripts") { scopes = [...DETAIL_SCOPES, "script"]; kinds = ["content"]; }
  const typed = request.type === "source" ? ["reference"] : request.type === "channel" ? ["channel"] : request.type === "script" ? ["content"] : null;
  if (typed) kinds = kinds ? kinds.filter(kind => typed.includes(kind)) : typed;
  return { scopes, kinds };
}

export interface SearchHit { scope: "title" | "description" | "summary" | "script" | "transcript" | "slide"; atSeconds: number | null; slideIndex: number | null; snippet: string; fuzzy: boolean }
export interface SearchResult { recordId: string; kind: "reference" | "channel" | "content"; title: string; archived: boolean; updatedAt: string; score: number; hits: SearchHit[] }

export const clock = (seconds: number) => { const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = Math.floor(seconds % 60); return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s).padStart(2, "0")}`; };
const SCOPE_LABEL: Record<SearchHit["scope"], string> = { title: "Title", description: "Description", summary: "Summary & notes", script: "Script", transcript: "Transcript", slide: "Slide" };
export function hitLabel(hit: SearchHit): string {
  if (hit.scope === "slide") return `Slide${hit.atSeconds !== null ? ` at ${clock(hit.atSeconds)}` : ""}`;
  if (hit.scope === "transcript" && hit.atSeconds !== null) return `Transcript ${clock(hit.atSeconds)}`;
  return SCOPE_LABEL[hit.scope];
}

/** Where a hit opens: the exact transcript time or slide for a Library source, the piece for a script. */
export function hitHref(result: Pick<SearchResult, "recordId" | "kind">, hit: SearchHit): string {
  if (result.kind === "content") return `/studio/content/${result.recordId}`;
  const base = `/studio/library/${result.recordId}`;
  if (hit.scope === "transcript" && hit.atSeconds !== null) return `${base}?t=${hit.atSeconds}`;
  if (hit.scope === "slide" && hit.slideIndex !== null) return `${base}?slide=${hit.slideIndex}`;
  return base;
}

const START = "", STOP = "";
/** Splits a database snippet into plain and matched pieces. The text is never treated as markup. */
export function snippetParts(snippet: string): Array<{ text: string; match: boolean }> {
  const parts: Array<{ text: string; match: boolean }> = [];
  let match = false;
  for (const piece of snippet.split(new RegExp(`([${START}${STOP}])`))) {
    if (piece === START) match = true; else if (piece === STOP) match = false; else if (piece) parts.push({ text: piece, match });
  }
  return parts;
}

export function searchHref(request: Partial<SearchRequest> & { view?: string; platform?: string }): string {
  const query = new URLSearchParams();
  if (request.view === "channels") query.set("view", request.view);
  if (request.platform) query.set("platform", request.platform);
  if (request.q) query.set("q", request.q);
  if (request.scope && request.scope !== "all") query.set("in", request.scope);
  if (request.type && request.type !== "any") query.set("type", request.type);
  if (request.sinceDays) query.set("since", String(request.sinceDays));
  if (request.archived) query.set("archived", "1");
  const text = query.toString();
  return `/studio/library${text ? `?${text}` : ""}`;
}
