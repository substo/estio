// Browser entry for the disposable trial only. Do not mount normal Workspace controls.
import { createRoot } from "react-dom/client";
import { FormButton, FormScope } from "@/components/form";
import { DearBuildAccess } from "./access-boundary";
import { useProductMemory } from "./product-memory";
import { SavedComments } from "./saved-comments";
import Workspace from "./workspace";

function Decisions() {
  const unexpected = (): never => { throw new Error("Unsupported trial action"); };
  const memory = useProductMemory(unexpected, unexpected, { open: unexpected, requireReview: unexpected, reviews: new Set() });
  async function lookup() {
    const response = await fetch("/trial/lookup", {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    });
    if (response.ok) location.reload();
  }
  return <FormScope frame>
    <main className="mx-auto max-w-xl space-y-4 p-6">
      <h1 className="fm-title fm-title--compact">Estio Library · Add source</h1>
      <p className="write">Open the Library page comment. Choose <strong>Project guidance</strong>.
        Write new sample feedback and a rule. Preview all four fields before you share.</p>
      <p className="pending">Expand <strong>Add source · Pending</strong> under Project guidance.
        Review the proposal and preview your reason before you confirm acceptance.</p>
      <p className="accepted">You accepted one sample rule. Switch to read-only lookup to check both citations.</p>
      <div className="flex flex-wrap gap-3">
        <SavedComments session={memory} guidance={{ authority: "owner" }} />
        <div className="accepted"><FormButton variant="primary" onClick={lookup}>Switch to lookup only</FormButton></div>
      </div>
      <p className="fm-meta">All project and production labels refer to this sample. Use invented text.
        Close the window to discard everything.</p>
    </main>
  </FormScope>;
}

createRoot(document.getElementById("root")!).render(document.body.dataset.step === "lookup" ? <Workspace /> :
  <DearBuildAccess current="Workspace" showNavigation={false}><Decisions /></DearBuildAccess>);
