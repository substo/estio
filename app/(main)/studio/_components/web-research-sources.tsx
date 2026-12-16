import type { WebResearchSource } from "@/lib/studio/knowledge-consumer-policy";

export function WebResearchSources({ sources }: { sources?: WebResearchSource[] | null }) {
  if (!sources?.length) return null;
  return <details className="fm-details fm-meta">
    <summary>Internet sources ({sources.length})</summary>
    <ul style={{ display: "grid", gap: "0.5rem", marginTop: "0.5rem" }}>
      {sources.map((source, i) => <li key={`${source.url}:${i}`}>
        <a href={source.url} target="_blank" rel="noopener noreferrer" className="fm-link" style={{ overflowWrap: "anywhere" }}>{source.title}</a>
        <blockquote className="fm-quote">{source.quote}</blockquote>
      </li>)}
    </ul>
  </details>;
}
