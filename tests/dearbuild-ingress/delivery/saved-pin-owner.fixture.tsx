import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { DearBuildAccess } from "../../../app/(main)/dearbuild/access-boundary";
import { useProductMemory } from "../../../app/(main)/dearbuild/product-memory";
import { savedPinSession } from "../../../app/(main)/_review/saved-pin";
import { recentReviewNotes, reviewNoteDetail } from "../../../lib/build/review-history-api";
import { host } from "./reserved-host.fixture";

function Owner() {
  const unexpected = (): never => { throw new Error("Unexpected action"); };
  const memory = useProductMemory(unexpected, unexpected, { open: unexpected, requireReview: unexpected, reviews: new Set() });
  const [pins] = useState(() => savedPinSession(host, memory));
  const [attempt, setAttempt] = useState<Awaited<ReturnType<typeof pins.prepare>>>();
  useEffect(() => {
    async function prepare() {
      setAttempt(undefined);
      const list = recentReviewNotes.parse(await memory.request({ action: "recent-review-notes" }));
      const { eventId } = list.items[0];
      const original = reviewNoteDetail.parse(await memory.request({ action: "read-review-note", eventId }));
      if (!original || original.eventId !== eventId) return unexpected();
      document.title = pins.needsReattachment(eventId) ? "Detached" : "Chosen";
      const next = await pins.prepare(original, () => original, () => { document.title = "Reattach"; });
      document.querySelector("#change")!.addEventListener("click", () => {
        if (original.selection.kind === "element") original.selection.placement.position.x = 0.1;
      }, { once: true });
      if (!next) document.title = "Blocked";
      setAttempt(next);
    }
    void prepare();
    const reopen = document.querySelector<HTMLButtonElement>("#reopen")!;
    reopen.onclick = () => void prepare();
    return pins.cancel;
  }, [pins]);
  return <button disabled={!attempt || attempt.signal.aborted} onClick={event => {
    if (attempt) void attempt.launch(event.nativeEvent);
  }}>Locate</button>;
}

createRoot(document.querySelector("main")!).render(<DearBuildAccess current="Workspace"><Owner /></DearBuildAccess>);
