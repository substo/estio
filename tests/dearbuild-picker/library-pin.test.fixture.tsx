import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { LibraryBrowse } from "../../app/(main)/studio/_components/library-browse";
import type { LibraryCardRecord } from "../../app/(main)/studio/_components/library-cards";
import {
  listLibraryPinTargets, normalizeLibraryPinPlacement, resolveLibraryPin, type LibraryPinContext,
} from "../../lib/build/library-pin-resolution";
import { readSearchRequest, type SearchResult } from "../../lib/studio/library-search-policy";
import { mountPicker, type ReviewTarget } from "./picker.test.prototype";

type Scenario = {
  view?: "sources" | "channels";
  populated?: boolean;
  query?: string;
  hits?: boolean;
  remount?: boolean;
};

const record: LibraryCardRecord = {
  id: "SYNTHETIC_RECORD_ID",
  title: "SYNTHETIC_SOURCE_TITLE",
  approved: false,
  archived: false,
  kind: "reference",
  source_url: null,
  summary: "SYNTHETIC_SOURCE_SUMMARY",
};
const result: SearchResult = {
  recordId: record.id,
  title: record.title,
  kind: "reference",
  archived: false,
  updatedAt: "2026-01-01",
  score: 1,
  hits: [{ scope: "title", atSeconds: null, slideIndex: null, snippet: record.title, fuzzy: false }],
};

function mountFixture(library: HTMLElement, review: HTMLElement) {
  const react = createRoot(library);
  let view: "sources" | "channels" = "sources";
  const context = (): LibraryPinContext => ({ root: library.querySelector("main"), routeTemplate: "/studio/library", view });
  const actions = { click: 0, pointerdown: 0, touchstart: 0, submit: 0, input: 0 };
  for (const kind of ["click", "pointerdown", "touchstart", "submit", "input"] as const) {
    library.addEventListener(kind, () => { actions[kind]++; }, { capture: true });
  }

  // The unchanged prototype compares choices by reference during a selection.
  const choices = new WeakMap<HTMLButtonElement, ReviewTarget>();
  const picker = mountPicker(review, library, () => ({
    routeTemplate: context().routeTemplate,
    targets: listLibraryPinTargets(context()).map(({ button, key, version, label }) => {
      const previous = choices.get(button);
      if (previous?.key === key && previous.version === version) return previous;
      const choice = { key, version, label, element: button };
      choices.set(button, choice);
      return choice;
    }),
  }));
  function render(scenario: Scenario = {}) {
    view = scenario.view ?? "sources";
    const records = scenario.populated ? [{ ...record, kind: view === "channels" ? "channel" : "reference" }] : [];
    flushSync(() => react.render(<LibraryBrowse
      key={scenario.remount ? "replacement" : "initial"}
      locationId="SYNTHETIC_LOCATION_ID"
      records={records} view={view} platform="" page={0} hasNext={false}
      search={readSearchRequest({ q: scenario.query })} results={scenario.hits ? [result] : []}
    />));
    picker.refresh();
  }
  render();
  return { actions, context, render, picker, listLibraryPinTargets, normalizeLibraryPinPlacement, resolveLibraryPin };
}

declare global {
  interface Window {
    libraryPinFixture: ReturnType<typeof mountFixture>;
    libraryPinNavigation: string[];
  }
}

window.libraryPinNavigation = [];
window.libraryPinFixture = mountFixture(document.getElementById("library")!, document.getElementById("review")!);
