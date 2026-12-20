import { mountLibrary } from "./library-fixture";
import {
  listLibraryPinTargets, normalizeLibraryPinPlacement, resolveLibraryPin,
} from "../../lib/build/library-pin-resolution";
import { mountPicker, type ReviewTarget } from "./picker.test.prototype";

function mountFixture(library: HTMLElement, review: HTMLElement) {
  const { actions, context, render: show } = mountLibrary(library);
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
  function render(scenario: Parameters<typeof show>[0] = {}) {
    show(scenario);
    picker.refresh();
  }
  picker.refresh();
  return { actions, context, render, picker, listLibraryPinTargets, normalizeLibraryPinPlacement, resolveLibraryPin };
}

declare global {
  interface Window {
    libraryPinFixture: ReturnType<typeof mountFixture>;
  }
}

window.libraryPinNavigation = [];
window.libraryPinFixture = mountFixture(document.getElementById("library")!, document.getElementById("review")!);
