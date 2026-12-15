import type { ScheduleImportProvenance } from "@/lib/studio/schedule-history-reader";
import { StudioTime } from "../../_components/studio-time";

export function ImportProvenance({ locationId, imported, timeZone }: { locationId: string; imported: ScheduleImportProvenance | null; timeZone?: string | null }) {
  if (!imported) return <p className="fm-meta">No import record is available.</p>;
  const issues = Array.isArray(imported.preview_evidence.issues) ? imported.preview_evidence.issues : [];
  return <section className="fm-panel" style={{ gap: "0.75rem", padding: "1.25rem" }} aria-labelledby="import-provenance">
    <h2 id="import-provenance" className="fm-h3">Import record</h2>
    <p className="fm-body">Imported <StudioTime value={imported.created_at} timeZone={timeZone} /> by workspace account {imported.imported_by_clerk_user_id}.</p>
    <p className="fm-meta" style={{ overflowWrap: "anywhere" }}>Import {imported.id} · source SHA-256 {imported.source_digest}</p>
    <details className="fm-details"><summary>Snapshot counts and source files</summary>
      <pre className="fm-meta" style={{ overflowX: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere", marginTop: "0.5rem" }}>{JSON.stringify({ counts: imported.counts, sourceFiles: imported.preview_evidence.sourceFiles }, null, 2)}</pre>
    </details>
    <p className="fm-meta">{issues.length} {issues.length === 1 ? "item" : "items"} flagged during the import preview. The download lists every flag and the full source snapshot, with all schedules and run history from this import.</p>
    <div><a href={`/studio/schedules/imports/${imported.id}/download`} className="fm-btn fm-btn--sm">Download full import record</a></div>
    <p className="fm-meta">The download contains private workspace content. Imported “on” states and runs that were in progress do not start any work here.</p>
  </section>;
}
