import { automationHref, studioSchedulesHref } from "@/lib/studio/automation-policy";
import { studioRouteParams } from "@/lib/studio/route-context";
import { randomUUID } from "node:crypto";
import { auth } from "@clerk/nextjs/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { listStudioSchedules } from "@/lib/studio/schedules";
import { knowledgePage } from "@/lib/studio/knowledge-policy";
import { scheduleFrequency, schedulePresets } from "@/lib/studio/schedule-policy";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { FormPage } from "@/components/form/content";
import { ScheduleForm } from "./schedule-form";

import { crmVocabulary } from "@/lib/branding/crm-vocabulary";
import { monitors } from "@/lib/studio/trends/monitors";
import { TrendsMonitorSchedules } from "../../_components/trends-monitor";

export const dynamic = "force-dynamic";
export default async function SchedulesPage({ params, searchParams }: {
  params: Promise<{  }>;
  searchParams: Promise<{ page?: string; from?: string }>;
}) {
  const { locationId } = await studioRouteParams(params);
  const { page: pageParam, from } = await searchParams;
  const page = knowledgePage(pageParam);
  const [result, monitoring] = await Promise.all([listStudioSchedules(locationId, page), monitors.list(locationId)]);
  if (!result) notFound();
  const canEdit = !(await auth()).actor;
  const newId = randomUUID();
  const base = studioSchedulesHref;
  const back = `${automationHref}?from=${from === "crm" ? "crm" : "studio"}`;
  const pageHref = (next: number) => `${base}?page=${next}${from === "crm" ? "&from=crm" : ""}`;
  const empty = result.schedules.length === 0;
  return <FormPage width="form">
    <StudioPageHeader items={[{ label: "Automation", href: back }, { label: "Schedules" }]}>
      <h1 className="fm-title fm-title--compact">Schedules</h1>
      <p className="fm-lead">Repeat a research or content workflow for {result.access.locationName}. A new schedule starts off. Open it to run it once, then turn it on to repeat.</p>
    </StudioPageHeader>
    {!result.schedules.length && page > 0 ? <p className="fm-body">There are no more schedules. <Link className="fm-link" href={pageHref(0)}>Back to the first page</Link></p> : null}
    {result.schedules.length ? <ul style={{ display: "grid", gap: "0.75rem", margin: 0, padding: 0, listStyle: "none" }} aria-label="Saved schedules">
      {result.schedules.map(schedule => <li key={`${schedule.id}:${schedule.version}`} className="fm-panel" style={{ gap: "0.75rem", padding: "1.1rem 1.25rem" }}>
        <div className="fm-split">
          <div style={{ display: "grid", gap: "0.3rem", minWidth: 0 }}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" }}>
              <h2 className="fm-h4">{schedulePresets[schedule.preset_id]}</h2>
              <span className="fm-tag">{schedule.active ? "On" : "Off"}</span>
            </div>
            <p className="fm-meta">{scheduleFrequency(schedule)}{schedule.focus ? ` · ${schedule.focus}` : ""}</p>
          </div>
          <Link href={`${base}/${schedule.id}`} className="fm-btn fm-btn--sm">{canEdit ? "Open, run or turn " + (schedule.active ? "off" : "on") : "Open"}</Link>
        </div>
        {canEdit ? <details className="fm-details"><summary>Edit draft</summary><div style={{ paddingTop: "0.9rem" }}><ScheduleForm locationId={locationId} id={schedule.id} schedule={schedule} locationTimeZone={result.access.timeZone} /></div></details> : null}
      </li>)}
    </ul> : null}
    {canEdit ? <details className="fm-panel fm-details" open={empty}>
      <summary>New schedule</summary>
      <div style={{ paddingTop: "0.9rem" }}>{empty ? <p className="fm-meta" style={{ marginBottom: "0.9rem" }}>No schedules yet. Pick a workflow and when it should repeat.</p> : null}<ScheduleForm key={newId} locationId={locationId} id={newId} locationTimeZone={result.access.timeZone} /></div>
    </details> : <p className="fm-body">Return to your own account to change schedules.</p>}
    {page > 0 || result.hasMore ? <nav aria-label="Schedule pages" className="fm-decision">
      {page > 0 ? <Link className="fm-btn fm-btn--sm" href={pageHref(page - 1)}>Previous</Link> : null}
      {result.hasMore ? <Link className="fm-btn fm-btn--sm" href={pageHref(page + 1)}>Next</Link> : null}
    </nav> : null}
    {monitoring.ok && monitoring.data ? <TrendsMonitorSchedules workspace={{
      board: monitoring.data, locationId, locationName: result.access.locationName, tenantWord: crmVocabulary(result.access.app).tenant,
    }} /> : null}
    {!monitoring.ok && monitoring.error.status === 503 ? <p role="alert" className="fm-meta">{monitoring.error.message}</p> : null}
  </FormPage>;
}
