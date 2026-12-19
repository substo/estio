import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { FormButton, FormScope } from "../../components/form";
import { LibraryReviewSelection } from "../../components/dearbuild/library-review-selection";
import type { PreparedLibraryReviewNote } from "../../lib/build/review-note";
import { mountLibrary } from "./library-fixture";

const application = document.createElement("div");
application.id = "application";
document.body.append(application);
application.append(document.getElementById("review")!, document.getElementById("library")!);
window.libraryPinNavigation = [];
const library = mountLibrary(document.getElementById("library")!);
const attempts: { note: PreparedLibraryReviewNote; signal: AbortSignal; resolve: (value: unknown) => void }[] = [];
const receipts: unknown[] = [];
const access = new AbortController();
let suspend: (value: boolean) => void;
let unsupported = false;
const readContext = () => unsupported ? { ...library.context(), view: "trends" } : library.context();

function Fixture() {
  const button = useRef<HTMLButtonElement>(null);
  const [active, setActive] = useState(false);
  const [paused, setPaused] = useState(false);
  suspend = setPaused;
  return <FormScope theme={innerWidth === 390 ? "dark" : "light"} reduceMotion>
    <FormButton ref={button} onClick={() => setActive(true)}>Review</FormButton>
    {active && <LibraryReviewSelection access={access.signal} application={application}
      suspended={paused} readContext={readContext} returnFocus={button}
      onSaved={receipt => receipts.push(receipt)} onExit={() => setActive(false)}
      save={(note, signal) => new Promise(resolve => attempts.push({ note, signal, resolve }))} />}
  </FormScope>;
}

const root = createRoot(document.getElementById("review")!);
flushSync(() => root.render(<Fixture />));
const fixture = {
  ...library,
  pause: (value: boolean) => flushSync(() => suspend(value)),
  deny: () => flushSync(() => access.abort()),
  trends: (value: boolean) => { unsupported = value; window.dispatchEvent(new Event("popstate")); },
  answer(index: number) {
    const { note, resolve } = attempts[index];
    resolve({ eventId: note.eventId, recordedAt: "2026-12-19T13:00:00.001Z" });
  },
  state: () => ({
    events: library.actions, navigation: window.libraryPinNavigation, receipts,
    attempts: attempts.map(({ note, signal }) => ({ ...note, aborted: signal.aborted })),
  }),
};
declare global { interface Window { selectionFixture: typeof fixture } }
window.selectionFixture = fixture;
