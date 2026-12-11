import Link from "next/link";
import { Search } from "lucide-react";
import { hitHref, hitLabel, searchHref, snippetParts, SEARCH_SCOPES, SEARCH_SINCE, SEARCH_TYPES, type SearchRequest, type SearchResult } from "@/lib/studio/library-search-policy";

const field = "h-9 min-w-0 rounded-md border bg-background px-2 text-sm";

/** One GET form: the address holds the whole search, so results can be shared, bookmarked and reached with Back. */
export function LibrarySearchForm({ request }: { request: SearchRequest }) {
  const filtered = request.scope !== "all" || request.type !== "any" || request.sinceDays !== null;
  return <form role="search" action="/studio/library" method="get" className="space-y-2">
    <div className="flex gap-2">
      <label className="relative min-w-0 flex-1"><span className="sr-only">Search the library</span>
        <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <input type="search" name="q" defaultValue={request.q} minLength={2} maxLength={200} placeholder="Search titles, transcripts, slides and scripts" className={`${field} w-full pl-8`} /></label>
      <button type="submit" className="inline-flex h-9 shrink-0 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">Search</button>
    </div>
    <details open={filtered} className="text-sm"><summary className="inline-flex min-h-8 cursor-pointer items-center text-muted-foreground hover:text-foreground">Where to look{filtered ? " · filtered" : ""}</summary>
      <div className="mt-2 flex flex-wrap gap-2">
        <label className="flex items-center gap-1.5"><span className="text-muted-foreground">Look in</span><select name="in" defaultValue={request.scope} className={field}>{SEARCH_SCOPES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}</select></label>
        <label className="flex items-center gap-1.5"><span className="text-muted-foreground">Type</span><select name="type" defaultValue={request.type} className={field}>{SEARCH_TYPES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}</select></label>
        <label className="flex items-center gap-1.5"><span className="text-muted-foreground">Updated</span><select name="since" defaultValue={request.sinceDays ? String(request.sinceDays) : ""} className={field}>{SEARCH_SINCE.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}</select></label>
        <label className="flex items-center gap-1.5"><input type="checkbox" name="archived" value="1" defaultChecked={request.archived} /><span>Include archived</span></label>
      </div></details>
  </form>;
}

const KIND_LABEL = { reference: "Video or post", channel: "Channel", content: "Script" } as const;

export function LibrarySearchResults({ request, results }: { request: SearchRequest; results: SearchResult[] }) {
  const clear = <Link href={searchHref({ archived: request.archived })} className="text-sm font-medium text-primary hover:underline">Clear search</Link>;
  if (!results.length) return <section role="status" className="space-y-2 rounded-xl border border-dashed px-5 py-10 text-center">
    <h2 className="font-medium">No matches for “{request.q}”</h2>
    <p className="text-sm text-muted-foreground">Try fewer or different words, a wider place to look, or check the spelling. Archived items are skipped unless you include them.</p>{clear}</section>;
  return <section aria-label="Search results" className="space-y-3">
    <div className="flex items-center justify-between gap-3"><h2 className="text-sm font-medium text-muted-foreground" role="status">{results.length === 30 ? "Top 30 matches" : `${results.length} ${results.length === 1 ? "match" : "matches"}`} for “{request.q}”</h2>{clear}</div>
    <ul className="space-y-3">{results.map(result => <li key={result.recordId} className="rounded-xl border bg-card p-4">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <h3 className="min-w-0 break-words text-sm font-semibold"><Link href={hitHref(result, { scope: "title", atSeconds: null, slideIndex: null, snippet: "", fuzzy: false })} className="hover:underline">{result.title}</Link></h3>
        <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">{KIND_LABEL[result.kind]}</span>{result.archived ? <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">Archived</span> : null}
      </div>
      <ul className="mt-2 space-y-2">{result.hits.map((hit, index) => <li key={`${hit.scope}:${hit.atSeconds}:${hit.slideIndex}:${index}`} className="text-sm">
        <Link href={hitHref(result, hit)} className="group block rounded-md p-1.5 hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
          <span className="mr-2 inline-block text-xs font-medium text-primary group-hover:underline">{hitLabel(hit)}{hit.fuzzy ? " · close match" : ""}</span>
          <span className="break-words text-muted-foreground">{snippetParts(hit.snippet).map((part, i) => part.match ? <mark key={i} className="rounded bg-yellow-200 px-0.5 text-foreground dark:bg-yellow-500/40">{part.text}</mark> : <span key={i}>{part.text}</span>)}</span>
        </Link></li>)}</ul>
    </li>)}</ul>
  </section>;
}
