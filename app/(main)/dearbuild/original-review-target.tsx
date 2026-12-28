import { feedbackArea } from "@/lib/build/library-feedback-api";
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

// Open a fresh dashboard with a fixed navigation hint. Never carry the
// comment, filing, event ID, coordinates or an existing draft across tabs.
export function OriginalReviewTarget({ note, discuss, feedback }: { feedback?: boolean; note: NonNullable<ReviewNoteDetail>; discuss?: boolean }) {
  const { selection } = note;
  const placementKey = selection.kind === "element" ? selection.placement.key : undefined;
  const viewport = selection.kind === "element" ? selection.placement.viewportClass : selection.viewportClass;
  const key = selection.kind === "page" ? "studio.library" : placementKey;
  const locateKey=selection.kind==="region" ? feedbackArea(selection) : key;
  return <div>
    <dt className="fm-meta">Studio Library target</dt>
    <dd>
      {targetName(selection.kind, placementKey)} · {viewport === "narrow" ? "Narrow view" : "Wide view"}
      {note.selectionSource === "reviewer-reported" && <>
        {" · "}<span className="font-medium">Reviewer-reported</span>
        <p className="fm-meta">This selection comes from the reviewer.</p>
        {feedback && locateKey && <div><a className="font-medium text-form-accent underline" target="_blank" rel="noopener noreferrer"
          href={"/studio/library?dearbuild=feedback#locate-" + locateKey}>Locate in Library</a></div>}
        {discuss && <div className="mt-2 space-y-1">
          {key ? <a className="font-medium text-form-accent underline" target="_blank" rel="noopener noreferrer"
            href={"/dearbuild#plan-" + key}>Open original target in Ask AI</a>
            : <a className="font-medium text-form-accent underline" target="_blank" rel="noopener noreferrer"
              href="/studio/library?dearbuild=plan">Select the area again in Library</a>}
          <p className="fm-meta">{key ? "Only the original target label carries over." :
            "The area can change with the screen size."} Your comment and goal stay private.</p>
        </div>}
      </>}
    </dd>
  </div>;
}
