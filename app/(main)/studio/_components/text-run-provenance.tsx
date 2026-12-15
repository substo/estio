import Link from "next/link";
import type { IdeaSnapshot } from "@/lib/studio/idea-review-policy";
function sourceUrl(url: string | null) { try { const parsed = new URL(url ?? ""); return ["https:", "http:"].includes(parsed.protocol) ? parsed.href : null; } catch { return null; } }
export function TextRunProvenance({ locationId, snapshot }: { locationId: string; snapshot: IdeaSnapshot }) {
  return (
    <section style={{ display: "grid", gap: "0.75rem" }}><h2 className="fm-h3">Input snapshot and provenance</h2>
      <p className="fm-meta">Saved notes and partial research excerpts, not independently verified facts. These inputs were saved for generation. Current records may differ.</p>
      {snapshot.focus ? <p className="fm-body">Focus: {snapshot.focus}</p> : null}
      {snapshot.ideas.map(i => <details key={i.id} className="fm-panel fm-details" style={{ padding: "0.875rem 1.25rem" }}><summary>{i.title} · version {i.version}{i.excerpted ? " · excerpted" : ""}</summary>
        <div className="fm-body" style={{ display: "grid", gap: "0.75rem", marginTop: "0.75rem" }}><div><Link href={`/studio/content/${i.id}`} className="fm-link">Current content record</Link></div><p className="fm-prose">{i.summary}</p><p className="fm-prose">{i.notes}</p>
          {i.sources.map(s => <div key={s.id} className="fm-quote" style={{ display: "grid", gap: "0.25rem" }}><p className="fm-h4">{s.title} · {s.id} · version {s.version}{s.excerpted ? " · excerpted" : ""}</p>{sourceUrl(s.url) ? <a href={sourceUrl(s.url)!} target="_blank" rel="noopener noreferrer" className="fm-link" style={{ overflowWrap: "anywhere" }}>{s.url}</a> : null}<p className="fm-prose">{s.excerpt || "No supporting text was saved."}</p></div>)}
        </div>
      </details>)}
    </section>
  );
}
