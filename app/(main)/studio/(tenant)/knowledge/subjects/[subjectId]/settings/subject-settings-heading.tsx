import { Crumbs } from "@/components/form/content";
import { FormButtonLink } from "@/components/form/button";

export function SubjectSettingsHeading({ subjectId, subjectName }: { subjectId: string; subjectName: string }) {
  return <header className="space-y-3">
    <div className="[&_a]:[overflow-wrap:anywhere] [&_nav]:flex-wrap">
      <Crumbs items={[
        { label: "Knowledge", href: "/studio/knowledge" },
        { label: subjectName, href: `/studio/knowledge/subjects/${subjectId}` },
        { label: "Subject settings" },
      ]} />
    </div>
    <div className="fm-page-head">
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <h1 className="fm-title fm-title--compact">Subject settings</h1>
        <p className="fm-meta">{subjectName}</p>
      </div>
      <FormButtonLink href="/settings/knowledge?from=studio">Knowledge settings</FormButtonLink>
    </div>
  </header>;
}
