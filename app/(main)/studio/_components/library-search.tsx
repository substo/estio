import Link from "next/link";
import { LibraryItemActions } from "./library-item-menu";
import { hitHref, hitLabel, searchHref, snippetParts, type SearchRequest, type SearchResult } from "@/lib/studio/library-search-policy";

const KIND_LABEL = { reference: "Video or post", channel: "Channel", content: "Script" } as const;

export function LibrarySearchResults({ request, results, locationId, view, platform }: { request: SearchRequest; results: SearchResult[]; locationId: string; view: string; platform: string }) {
  const clear = <Link href={searchHref({ archived: request.archived, view, platform })} className="fm-link">Clear search</Link>;
  if (!results.length) return <section role="status" className="fm-empty">
    <h2 className="fm-h3 [overflow-wrap:anywhere]">No matches for “{request.q}”</h2>
    <p className="fm-body">Try fewer or different words, a wider place to look, or check the spelling. Archived items are skipped unless you include them.</p>{clear}</section>;
  return <section aria-label="Search results" className="space-y-3">
    <div className="fm-split"><h2 className="fm-h4 min-w-0 [overflow-wrap:anywhere]" role="status">{results.length === 30 ? "Top 30 matches" : `${results.length} ${results.length === 1 ? "match" : "matches"}`} for “{request.q}”</h2>{clear}</div>
    <ul className="grid list-none gap-3 p-0">{results.map(result => <li key={result.recordId} className="fm-source-card p-4">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <h3 className="fm-h4 min-w-0 [overflow-wrap:anywhere]"><Link href={hitHref(result, { scope: "title", atSeconds: null, slideIndex: null, snippet: "", fuzzy: false })} className="rounded-sm hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-form-accent">{result.title}</Link></h3>
        <span className="fm-tag">{KIND_LABEL[result.kind]}</span>{result.archived ? <span className="fm-tag">Archived</span> : null}
        {result.kind !== "content" ? <LibraryItemActions className="ml-auto" locationId={locationId} recordId={result.recordId} title={result.title} archived={result.archived} /> : null}
      </div>
      <ul className="mt-2 space-y-2">{result.hits.map((hit, index) => <li key={`${hit.scope}:${hit.atSeconds}:${hit.slideIndex}:${index}`} className="text-sm">
        <Link href={hitHref(result, hit)} className="group block rounded-form-field p-2 hover:bg-form-soft-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-form-accent">
          <span className="mr-2 inline-block text-xs font-medium text-form-accent group-hover:underline">{hitLabel(hit)}{hit.fuzzy ? " · close match" : ""}</span>
          <span className="break-words text-form-body">{snippetParts(hit.snippet).map((part, i) => part.match ? <mark key={i} className="fm-mark">{part.text}</mark> : <span key={i}>{part.text}</span>)}</span>
        </Link></li>)}</ul>
    </li>)}</ul>
  </section>;
}
