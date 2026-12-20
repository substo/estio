import { isPlacementKey, type LibraryPinPlacement } from "@/lib/build/library-pin-resolution";
import type { ReviewNoteDetail } from "@/lib/build/review-history-api";

const savedPlacementNames: Record<LibraryPinPlacement["key"], string> = {
  "studio.library.add-source": "Add source in the Library header",
  "studio.library.add-source-empty": "Add first source in the empty Library",
  "studio.library.search": "Submit Library search",
};

export function targetName(kind: "element" | "region" | "page", placementKey?: string | null) {
  if (kind === "page") return "Library page";
  if (kind === "region") return "Area of the Library page";
  return isPlacementKey(placementKey) ? savedPlacementNames[placementKey] : "Library control";
}

export function OriginalReviewTarget({ note }: { note: NonNullable<ReviewNoteDetail> }) {
  const { selection } = note;
  const placementKey = selection.kind === "element" ? selection.placement.key : undefined;
  const viewport = selection.kind === "element" ? selection.placement.viewportClass : selection.viewportClass;
  return <div>
    <dt className="fm-meta">Studio Library target</dt>
    <dd>
      {targetName(selection.kind, placementKey)} · {viewport === "narrow" ? "Narrow view" : "Wide view"}
      {note.selectionSource === "reviewer-reported" && <>
        {" · "}<span className="font-medium">Reviewer-reported</span>
        <p className="fm-meta">This selection comes from the reviewer.</p>
      </>}
    </dd>
  </div>;
}
