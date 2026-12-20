import { FormButton } from "@/components/form";
import type { OverviewCitation } from "@/lib/build/product-overview-api";
import { editionName } from "./talk-selection";

export const scopeName = { ...editionName, both: "Shared" };

export function Citation({ label, citation, open }: {
  label: string; citation: OverviewCitation; open?: (citation: OverviewCitation) => void;
}) {
  const title = `${label} · ${scopeName[citation.app]} · revision ${citation.revision}`;
  const reference = `Subject ${citation.subjectId} · Record ${citation.recordId}`;
  return <div>
    <p>{title}<span className="block font-mono text-xs">{reference}</span></p>
    {open && <FormButton size="sm" variant="link" aria-label={`Open ${title} · ${reference}`}
      onClick={() => open(citation)}>Open {label.toLowerCase()}</FormButton>}
  </div>;
}
