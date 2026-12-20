import { mountPicker, type ReviewNote, type ReviewTarget } from "./picker.test.prototype";

type Scenario = "original" | "renamed" | "missing" | "duplicate" | "stale" | "wrong-route" | "empty";

declare global {
  interface Window {
    pickerFixture: {
      render: (scenario: Scenario) => void;
      restore: (note: ReviewNote) => void;
      result: () => ReviewNote | undefined;
      actions: Record<"add" | "similar" | "input" | "submit" | "pointer" | "touch", number>;
    };
  }
}

const library = document.querySelector<HTMLElement>("#library")!;
const review = document.querySelector<HTMLElement>("#review")!;
const actions = { add: 0, similar: 0, input: 0, submit: 0, pointer: 0, touch: 0 };
const primaryKey = "studio.library.add-source";
let routeTemplate = "/studio/library";
let targets: ReviewTarget[] = [];
const picker = mountPicker(review, library, () => ({ routeTemplate, targets }));

library.addEventListener("pointerdown", () => { actions.pointer++; });
library.addEventListener("touchstart", () => { actions.touch++; });

function render(scenario: Scenario) {
  routeTemplate = scenario === "wrong-route" ? "/studio/other" : "/studio/library";
  library.innerHTML = `
    <form aria-label="Search Library">
      <label>Find sources<input value="DECOY_FORM_VALUE" type="text"></label>
    </form>
    ${scenario === "empty" ? "<p>No sources yet.</p>" : `
      <ul><li data-record-id="DECOY_RECORD_ID" data-token="DECOY_DOM_TOKEN">DECOY_PRIVATE_TITLE</li></ul>
    `}
    <div class="library-actions"></div>
    <p aria-live="polite" class="library-outcome"></p>
  `;
  const search = library.querySelector("form")!;
  const controls = library.querySelector(".library-actions")!;
  const outcome = library.querySelector(".library-outcome")!;
  search.addEventListener("input", () => { actions.input++; });
  search.addEventListener("submit", event => {
    event.preventDefault();
    actions.submit++;
    outcome.textContent = "Library search submitted.";
  });

  function button(key: string, version: number, label: string, action: "add" | "similar") {
    const element = document.createElement("button");
    element.type = "button";
    const icon = document.createElement("span");
    icon.className = "icon";
    icon.setAttribute("aria-hidden", "true");
    icon.innerHTML = "<span>+</span>";
    element.append(icon, label);
    element.addEventListener("click", () => {
      actions[action]++;
      outcome.textContent = `${label} opened.`;
    });
    controls.append(element);
    return { key, version, label, element };
  }

  targets = [];
  if (scenario !== "missing") {
    targets.push(button(primaryKey, scenario === "stale" ? 2 : 1,
      scenario === "renamed" ? "Import video" : "Add source", "add"));
  }
  targets.push(button(scenario === "duplicate" ? primaryKey : "studio.library.add-example", 1,
    scenario === "missing" ? "Add source" : "Add example source", "similar"));
  picker.refresh();
}

window.pickerFixture = { render, restore: picker.restore, result: picker.result, actions };
render("original");
