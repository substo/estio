import Link from "next/link";
import { notFound } from "next/navigation";
import { Plus } from "lucide-react";
import { studioRouteParams } from "@/lib/studio/route-context";
import { listStudioScriptTemplates } from "@/lib/studio/script-templates";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { EmptyState, FormPage, ListRow } from "@/components/form/content";
import { formButtonClass } from "@/components/form/button";

export const dynamic = "force-dynamic";

export default async function StudioScriptTemplatesPage() {
  const { locationId } = await studioRouteParams(Promise.resolve({}));
  const result = await listStudioScriptTemplates(locationId);
  if (!result) notFound();
  const create = result.canEdit ? <Link className={formButtonClass({ variant: "primary" })} href="/studio/content/templates/new"><Plus aria-hidden="true" />New template</Link> : null;

  return <FormPage width="form">
    <StudioPageHeader items={[{ label: "Content pipeline", href: "/studio/content" }, { label: "Script templates" }]}>
      <div className="fm-page-head">
        <h1 className="fm-title fm-title--compact">Script templates</h1>
        {result.templates.length ? create : null}
      </div>
      <p className="fm-meta">A template lists the beats of a script, in order. An approved template appears in the script editor.</p>
    </StudioPageHeader>
    {result.templates.length ? <div className="fm-list">
      {result.templates.map(template => <ListRow key={template.template_id} href={`/studio/content/templates/${template.template_id}`} title={template.name}
        sub={<>{template.purpose}<br />{template.approved_at ? `Approved · v${template.version}` : `Draft · v${template.version}${template.approved_version ? ` · v${template.approved_version} available for scripts` : ""}`}</>} />)}
    </div> : <EmptyState title="No script templates yet" action={create}>
      {result.canEdit ? "Save the beats of a script that works, or extract them from a saved video. Approved templates appear in the script editor." : "A Location admin can add templates. Approved templates appear in the script editor."}
    </EmptyState>}
  </FormPage>;
}
