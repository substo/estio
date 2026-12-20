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
const attempts: {
  note: PreparedLibraryReviewNote;
  signal: AbortSignal;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}[] = [];
const receipts: unknown[] = [];
const access = new AbortController();
let suspend: (value: boolean) => void;
let setReported: (value: boolean) => void;
let unsupported = false;
const readContext = () => unsupported ? { ...library.context(), view: "trends" } : library.context();

function Fixture() {
  const button = useRef<HTMLButtonElement>(null);
  const [active, setActive] = useState(false);
  const [paused, setPaused] = useState(false);
  const [reported, updateReported] = useState(false);
  suspend = setPaused;
  setReported = updateReported;
  return <FormScope theme={innerWidth === 390 ? "dark" : "light"} reduceMotion>
    <FormButton ref={button} onClick={() => setActive(true)}>Review</FormButton>
    {active && <LibraryReviewSelection access={access.signal} application={application}
      {...(reported ? { selectionSource: "reviewer-reported" as const } : {})}
      suspended={paused} readContext={readContext} returnFocus={button}
      onSaved={receipt => receipts.push(receipt)} onExit={() => setActive(false)}
      save={(note, signal) => new Promise((resolve, reject) => attempts.push({ note, signal, resolve, reject }))} />}
  </FormScope>;
}

const root = createRoot(document.getElementById("review")!);
flushSync(() => root.render(<Fixture />));
const fixture = {
  ...library,
  pause: (value: boolean) => flushSync(() => suspend(value)),
  reported: (value: boolean) => flushSync(() => setReported(value)),
  deny: () => flushSync(() => access.abort()),
  trends: (value: boolean) => { unsupported = value; window.dispatchEvent(new Event("popstate")); },
  answer(index: number) {
    const { note, resolve } = attempts[index];
    resolve({ eventId: note.eventId, recordedAt: "2026-12-19T13:00:00.001Z" });
  },
  loseReply: (index: number) => attempts[index].reject(new Error("Fixture lost the reply")),
  state: () => ({
    events: library.actions, navigation: window.libraryPinNavigation, receipts,
    attempts: attempts.map(({ note, signal }) => ({ ...note, aborted: signal.aborted })),
    originalReused: attempts.every(({ note }) => note === attempts[0].note),
  }),
};
declare global { interface Window { selectionFixture: typeof fixture } }
window.selectionFixture = fixture;
