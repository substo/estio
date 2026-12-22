import { createRoot } from "react-dom/client";
import { FormScope } from "../../../components/form";
import { LocateHost, usePilotPins } from "../../../app/(main)/dearbuild/locate-saved-comment";
import { ReportedLauncher } from "../../../app/(main)/_review/reported";
import { DearBuildAccess, useBuildRequests } from "../../../app/(main)/dearbuild/access-boundary";
import { useProductMemory } from "../../../app/(main)/dearbuild/product-memory";
import { SavedComments } from "../../../app/(main)/dearbuild/saved-comments";
import { host } from "./reserved-host.fixture";

function Owner() {
  const unexpected = (): never => { throw new Error("Unexpected product action"); };
  const memory = useProductMemory(unexpected, unexpected, { open: unexpected, requireReview: unexpected, reviews: new Set() });
  const { capability, connect } = usePilotPins(useBuildRequests());
  return <>
    {document.body.hasAttribute("data-review") &&
      <LocateHost.Provider value={connect}><ReportedLauncher host={host} /></LocateHost.Provider>}
    <SavedComments historyOnly pinCorrections={document.body.hasAttribute("data-pin-correction")} ownerFiling={memory.filedComments} session={memory} savedPin={capability} />
  </>;
}

createRoot(document.querySelector("main")!).render(<FormScope theme="light" reduceMotion>
  <DearBuildAccess current="Workspace"><Owner /></DearBuildAccess>
</FormScope>);
