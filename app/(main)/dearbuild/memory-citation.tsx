import type { OverviewCitation } from "@/lib/build/product-overview-api";
import { editionName } from "./talk-selection";

export const scopeName = { ...editionName, both: "Shared" };

export function Citation({ label, citation }: { label: string; citation: OverviewCitation }) {
  return <p>{label} · {scopeName[citation.app]} · revision {citation.revision}
    <span className="block font-mono text-xs">Subject {citation.subjectId} · Record {citation.recordId}</span>
  </p>;
}
