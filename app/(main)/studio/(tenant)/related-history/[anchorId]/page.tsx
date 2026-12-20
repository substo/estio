import { notFound } from "next/navigation";
import { studioRouteParams } from "@/lib/studio/route-context";
import { listRelatedRuns, type RelatedRunView } from "@/lib/studio/related-history";
import { getStudioAccess } from "@/lib/studio/access";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { EmptyState, FormPage } from "@/components/form/content";
import { StudioTime } from "../../../_components/studio-time";

export const dynamic = "force-dynamic";
const routeLabels: Record<string, string> = { mac_browser: "Your Mac's browser", device_network: "Connected device network", api: "YouTube API" };
const modeLabels: Record<string, string> = { plan_search_rank: "Model planned queries, searched, then ranked", rank: "API candidates ranked by your Mac's model", search: "Plain search (no model)", heuristic: "Keyword search (no model)" };
const byLabels = { model: "model", heuristic: "keywords from the source", user: "you" } as const;
const pre = { margin: "0.25rem 0 0", maxHeight: "24rem", overflow: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere", padding: "0.75rem 1rem", borderRadius: "var(--form-radius-field)", background: "var(--form-surface)", font: "var(--form-weight-text) var(--form-text-small) / 1.5 var(--form-font)" } as const;

function Step({ title, step }: { title: string; step: NonNullable<RelatedRunView["trace"]["planner"]> }) {
  return <details className="fm-panel fm-details">
    <summary>{title} · {step.provider} · {step.model} · {(step.ms / 1000).toFixed(1)}s</summary>
    <div style={{ display: "grid", gap: "0.75rem", paddingTop: "0.6rem" }}>
      <div><p className="fm-meta">Exact prompt sent to the model</p><pre style={pre}>{step.prompt}</pre></div>
      <div><p className="fm-meta">Model reply</p><pre style={pre}>{step.response}</pre></div>
    </div>
  </details>;
}

export default async function RelatedHistoryPage({ params }: { params: Promise<{ anchorId: string }> }) {
  const { locationId, anchorId } = await studioRouteParams(params);
  const history = await listRelatedRuns(locationId, anchorId);
  if (!history) notFound();
  const timeZone = (await getStudioAccess(locationId))?.timeZone;
  const back = history.anchor.kind === "content" ? `/studio/content/${history.anchor.id}` : `/studio/library/${history.anchor.id}`;
  return (
    <FormPage width="form">
      <StudioPageHeader items={[{ label: history.anchor.title, href: back }, { label: "How related videos were chosen" }]}>
        <h1 className="fm-title fm-title--compact">How related videos were chosen</h1>
        <p className="fm-lead">Each search run keeps its queries, the exact prompts, the model that judged relevance, and every video’s score and reason. Newest first.</p>
      </StudioPageHeader>
      {history.runs.length === 0 ? <EmptyState title="No runs yet">Open the source and let Related YouTube videos run a search. Each run is kept here.</EmptyState> : null}
      {history.runs.map(run => <section key={run.id} aria-labelledby={`run-${run.id}`} className="fm-panel" style={{ gap: "0.9rem", padding: "1.25rem" }}>
        <div className="fm-split">
          <h2 id={`run-${run.id}`} className="fm-h4"><StudioTime value={run.createdAt} timeZone={timeZone} /></h2>
          <p className="fm-meta">{routeLabels[run.route] ?? run.route} · {modeLabels[run.mode] ?? run.mode}</p>
        </div>
        {run.trace.focus ? <p className="fm-body"><b>What the model thinks the source is about:</b> {run.trace.focus}</p> : null}
        <div>
          <p className="fm-body"><b>Search queries</b></p>
          <ul className="fm-body" style={{ margin: "0.25rem 0 0", paddingLeft: "1.25rem" }}>{run.trace.queries.length ? run.trace.queries.map((q, i) => <li key={i}><code>{q.query}</code> <span className="fm-meta">· by {byLabels[q.by]} · {q.found} results</span></li>) : <li className="fm-meta">No new search: the candidates came from the YouTube API search.</li>}</ul>
        </div>
        {run.trace.planner ? <Step title="Query planning" step={run.trace.planner} /> : null}
        {run.trace.ranker ? <Step title="Relevance ranking" step={run.trace.ranker} /> : null}
        {run.trace.notes?.length ? <ul className="fm-note" style={{ margin: 0, paddingLeft: "1.25rem" }}>{run.trace.notes.map((note, i) => <li key={i}>{note}</li>)}</ul> : null}
        {run.trace.candidates.length ? <div style={{ overflowX: "auto" }}>
          <table className="fm-body" style={{ width: "100%", textAlign: "left", borderCollapse: "collapse" }}>
            <thead><tr className="fm-meta"><th scope="col" style={{ padding: "0.25rem 0.75rem 0.25rem 0", fontWeight: 600 }}>Score</th><th scope="col" style={{ padding: "0.25rem 0.75rem 0.25rem 0", fontWeight: 600 }}>Video</th><th scope="col" style={{ padding: "0.25rem 0", fontWeight: 600 }}>Reason</th></tr></thead>
            <tbody>{run.trace.candidates.map(c => <tr key={c.id} style={{ verticalAlign: "top", borderTop: "1px solid var(--form-line)" }}>
              <td style={{ padding: "0.5rem 0.75rem 0.5rem 0", fontVariantNumeric: "tabular-nums" }}>{c.score ?? "—"}<span className="fm-meta" style={{ display: "block" }}>{c.band.replace("_", " ")}</span></td>
              <td style={{ padding: "0.5rem 0.75rem 0.5rem 0", overflowWrap: "anywhere" }}><a className="fm-link" href={`https://www.youtube.com/watch?v=${c.id}`} target="_blank" rel="noreferrer">{c.title}<span className="fm-sr"> (opens YouTube in a new tab)</span></a>{c.channel ? <span className="fm-meta" style={{ display: "block" }}>{c.channel}</span> : null}</td>
              <td className="fm-meta" style={{ padding: "0.5rem 0", overflowWrap: "anywhere" }}>{c.reason || "Not scored"}</td></tr>)}</tbody>
          </table>
        </div> : <p className="fm-meta">This run produced no candidate videos.</p>}
      </section>)}
    </FormPage>
  );
}
