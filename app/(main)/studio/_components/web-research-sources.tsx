import type { WebResearchSource } from "@/lib/studio/knowledge-consumer-policy";

export function WebResearchSources({ sources }: { sources?: WebResearchSource[] | null }) {
  if (!sources?.length) return null;
  return <details className="space-y-2 text-sm">
    <summary className="cursor-pointer">Internet sources ({sources.length})</summary>
    <ul className="space-y-2">
      {sources.map((source, i) => <li key={`${source.url}:${i}`}>
        <a href={source.url} target="_blank" rel="noopener noreferrer" className="break-words text-primary underline">{source.title}</a>
        <blockquote className="border-l pl-2 text-muted-foreground">{source.quote}</blockquote>
      </li>)}
    </ul>
  </details>;
}
