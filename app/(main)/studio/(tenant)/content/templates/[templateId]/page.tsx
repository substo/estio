import { auth } from "@clerk/nextjs/server";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getStudioAccess } from "@/lib/studio/access";
import { studioRouteParams } from "@/lib/studio/route-context";
import { proofFirstScriptTemplate } from "@/lib/studio/script-template-policy";
import { getStudioScriptTemplate } from "@/lib/studio/script-templates";
import { Crumbs, FormPage } from "@/components/form/content";
import { formButtonClass } from "@/components/form/button";
import { ScriptTemplateBeats } from "../../../../_components/script-template-beats";
import { approveScriptTemplateAction, proposeScriptTemplateAction } from "../actions";
import { ApproveScriptTemplateForm, ScriptTemplateForm } from "../template-form";

export const dynamic = "force-dynamic";
const path = "/studio/content/templates";

export default async function StudioScriptTemplatePage({ params, searchParams }: {
  params: Promise<{ templateId: string }>;
  searchParams: Promise<{ example?: string | string[] }>;
}) {
  const { locationId, templateId } = await studioRouteParams(params);
  
  if (templateId === "new") {
    const [access, state, query] = await Promise.all([getStudioAccess(locationId), auth(), searchParams]);
    if (!access || state.actor) notFound();
    const useExample = query.example === "proof-first";
    const action = proposeScriptTemplateAction.bind(null, locationId, randomUUID(), randomUUID(), 0);
    return <FormPage width="narrow">
      <header style={{ display: "grid", gap: "0.6rem" }}>
        <Crumbs items={[{ label: "Script templates", href: path }, { label: "New template" }]} />
        <h1 className="fm-title fm-title--compact">New script template</h1>
        {!useExample ? <div><Link className={formButtonClass({ variant: "surface", size: "sm" })} href={`${path}/new?example=proof-first`}>Start from the proof-first example</Link></div> : null}
      </header>
      <ScriptTemplateForm key={useExample ? "example" : "blank"} action={action} initial={useExample ? proofFirstScriptTemplate : undefined} />
    </FormPage>;
  }

  const result = await getStudioScriptTemplate(locationId, templateId);
  if (!result) notFound();
  const [latest, ...history] = result.versions;
  const sourceReview = result.versions.find(version => version.source_review_id)?.source_review_id;
  return <FormPage width="narrow">
    <header style={{ display: "grid", gap: "0.6rem" }}>
      <Crumbs items={[{ label: "Script templates", href: path }, { label: latest.name }]} />
      <h1 className="fm-title fm-title--compact" style={{ overflowWrap: "anywhere" }}>{latest.name}</h1>
      <p className="fm-lead" style={{ overflowWrap: "anywhere" }}>{latest.purpose}</p>
      <div className="fm-item-tags"><span className="fm-tag">{latest.approved_at ? "Approved" : "Draft awaiting approval"}</span><span className="fm-tag">v{latest.version}</span></div>
    </header>
    <section className="fm-panel" style={{ padding: "1.25rem" }} aria-label="Beats"><h2 className="fm-h3">Beats</h2><ScriptTemplateBeats beats={latest.beats} /></section>
    {sourceReview ? <div><Link className={formButtonClass({ variant: "surface", size: "sm" })} href={`${path}/from-video/${sourceReview}`}>Review original video extraction and citations</Link></div> : null}
    {result.canApprove && !latest.approved_at ? <ApproveScriptTemplateForm
      action={approveScriptTemplateAction.bind(null, locationId, templateId, latest.id)} version={latest.version} /> : null}
    {result.canEdit ? <details className="fm-panel fm-details" style={{ padding: "1rem 1.25rem" }}>
      <summary>Propose a new version</summary>
      <div style={{ marginTop: "1rem" }}><ScriptTemplateForm key={latest.id} initial={latest}
        action={proposeScriptTemplateAction.bind(null, locationId, templateId, randomUUID(), latest.version)} /></div>
    </details> : null}
    {history.length ? <section style={{ display: "grid", gap: "0.5rem" }}>
      <h2 className="fm-h3">Earlier versions</h2>
      {history.map(version => <details key={version.id} className="fm-panel fm-details" style={{ padding: "0.875rem 1.25rem" }}>
        <summary style={{ overflowWrap: "anywhere" }}>v{version.version} · {version.approved_at ? "Approved" : "Superseded draft"} · {version.name}</summary>
        <div style={{ marginTop: "0.75rem", display: "grid", gap: "0.5rem" }}><p className="fm-meta" style={{ overflowWrap: "anywhere" }}>{version.purpose}</p>
        <ScriptTemplateBeats beats={version.beats} /></div>
      </details>)}
    </section> : null}
  </FormPage>;
}
