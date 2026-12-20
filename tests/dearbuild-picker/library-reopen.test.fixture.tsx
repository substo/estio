import { StrictMode, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { FormButton, FormScope } from "../../components/form";
import { LibraryReviewReopen } from "../../components/dearbuild/library-review-reopen";
import { normalizeLibraryReviewSelection, type LibraryReviewSelection } from "../../lib/build/review-note";
import { mountLibrary } from "./library-fixture";

const application = document.createElement("div");
application.id = "application";
document.body.append(application);
application.append(document.getElementById("review")!, document.getElementById("library")!);
window.libraryPinNavigation = [];
const library = mountLibrary(document.getElementById("library")!);
const access = new AbortController();
const pagePlacement = { routeTemplate: "/studio/library", viewportClass: "wide" } as const;
const savedSelections = {
  header: { kind: "element", placement: { ...pagePlacement, key: "studio.library.add-source", version: 1,
    position: { x: 0.3, y: 0.65 } } },
  empty: { kind: "element", placement: { ...pagePlacement, key: "studio.library.add-source-empty", version: 1,
    position: { x: 0.5, y: 0.5 } } },
  search: { kind: "element", placement: { ...pagePlacement, key: "studio.library.search", version: 1,
    position: { x: 0.5, y: 0.5 } } },
  page: { ...pagePlacement, kind: "page" },
  region: { ...pagePlacement, kind: "region", frame: "library-root-v1",
    bounds: { left: 200, top: 100, right: 550, bottom: 300 } },
} satisfies Record<string, LibraryReviewSelection>;
const readContext = () => library.context();
let suspend: (value: boolean) => void;
let selected = normalizeLibraryReviewSelection(savedSelections.header)!;
let reattach = 0;
let exits = 0;

function Fixture() {
  const button = useRef<HTMLButtonElement>(null);
  const [active, setActive] = useState(false);
  const [paused, setPaused] = useState(false);
  suspend = setPaused;
  return <FormScope theme={innerWidth === 390 ? "dark" : "light"} reduceMotion>
    <FormButton ref={button} onClick={() => setActive(true)}>Locate saved placement</FormButton>
    {active && <LibraryReviewReopen application={application} access={access.signal} suspended={paused}
      selection={selected} readContext={readContext} returnFocus={button}
      onExit={() => { exits++; setActive(false); }} onReattachRequired={() => { reattach++; }} />}
  </FormScope>;
}

const root = createRoot(document.getElementById("review")!);
flushSync(() => root.render(<StrictMode><Fixture /></StrictMode>));
const fixture = {
  render: library.render,
  select: (key: keyof typeof savedSelections) => {
    selected = normalizeLibraryReviewSelection(JSON.parse(JSON.stringify(savedSelections[key])))!;
  },
  pause: (value: boolean) => flushSync(() => suspend(value)),
  deny: () => flushSync(() => access.abort()),
  state: () => ({ reattach, exits, navigation: window.libraryPinNavigation, actions: library.actions, inert: application.inert }),
};
declare global { interface Window { reopenFixture: typeof fixture } }
window.reopenFixture = fixture;
