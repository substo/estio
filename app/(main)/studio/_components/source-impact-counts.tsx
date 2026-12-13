import type { KnowledgeSourceImpact } from "@/lib/studio/knowledge-source-lifecycle-policy";

export function SourceImpactCounts({ impact }: { impact: KnowledgeSourceImpact }) {
  return <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-md border p-3 text-sm">
    <div><dt>Library items</dt><dd>{impact.libraryItems}</dd></div>
    <div><dt>Current Statements</dt><dd>{impact.statements}</dd></div>
    <div><dt>Saved citations</dt><dd>{impact.citations}</dd></div>
    <div><dt>Statements without other support</dt><dd>{impact.soleSupport}</dd></div>
    <div><dt>Subjects using this material</dt><dd>{impact.subjects}</dd></div>
    <div><dt>Restricted source bindings</dt><dd>{impact.restrictedSources}</dd></div>
    {impact.activeJobs > 0 && <div><dt>Pending Knowledge jobs</dt><dd>{impact.activeJobs}</dd></div>}
  </dl>;
}

