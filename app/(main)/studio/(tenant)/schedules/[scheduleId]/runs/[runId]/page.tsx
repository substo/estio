import { studioRouteParams } from "@/lib/studio/route-context";
import { notFound } from "next/navigation";
import { getStudioScheduleRun } from "@/lib/studio/schedule-history";
import { historicalRunStatus } from "@/lib/studio/schedule-history-policy";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { FormPage } from "@/components/form/content";
import { StudioTime } from "../../../../../_components/studio-time";
import { ImportProvenance } from "../../../import-provenance";

export const dynamic = "force-dynamic";
const text = (value: unknown) => typeof value === "string" ? value : "";
const preBox = { overflowX: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: 0, padding: "1rem 1.25rem", borderRadius: "var(--form-radius-field)", background: "var(--form-soft)", font: "var(--form-weight-text) var(--form-text-control) / 1.5 var(--form-font)" } as const;
function When({ value, zone }: { value: string; zone?: string | null }) { return value ? <StudioTime value={value} timeZone={zone} /> : <>not recorded</>; }
export default async function ScheduleRunPage({ params }: {
  params: Promise<{ scheduleId: string; runId: string }>;
}) {
  const { locationId, scheduleId, runId } = await studioRouteParams(params);
  const result = await getStudioScheduleRun(locationId, scheduleId, runId);
  if (!result) notFound();
  const { run } = result;
  const zone = result.access.timeZone;
  return <FormPage width="form">
    <StudioPageHeader items={[{ label: "Schedules", href: "/studio/schedules" }, { label: "Schedule", href: `/studio/schedules/${run.schedule_id}` }, { label: "Imported run" }]}>
      <h1 className="fm-title fm-title--compact">Imported run</h1>
      <p className="fm-meta">{result.access.locationName} · position {run.source_index + 1} in the imported file</p>
    </StudioPageHeader>
    <p className="fm-panel fm-body">{historicalRunStatus(text(run.payload.status))}. This is history only. Nothing is running or queued from this entry.</p>
    <p className="fm-body">Workflow: {text(run.payload.presetId) || "unknown"} · started <When value={text(run.payload.startedAt)} zone={zone} /> · finished <When value={text(run.payload.completedAt)} zone={zone} /></p>
    {([ ["output", "Saved output"], ["error", "Saved error"] ] as const).map(([field, label]) => <section key={field} style={{ display: "grid", gap: "0.6rem" }} aria-labelledby={`run-${field}`}>
      <h2 id={`run-${field}`} className="fm-h3">{label}</h2>
      {text(run.payload[field]) !== "" ? <pre style={preBox}>{text(run.payload[field])}</pre> : <p className="fm-meta">No text was saved.</p>}
    </section>)}
    <details className="fm-details fm-panel"><summary>Original run data</summary><pre className="fm-meta" style={{ ...preBox, background: "transparent", padding: 0, marginTop: "0.5rem" }}>{JSON.stringify(run.payload, null, 2)}</pre></details>
    <ImportProvenance locationId={result.access.locationId} imported={result.imported} timeZone={zone} />
  </FormPage>;
}
