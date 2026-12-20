type Position = { x: number; y: number };
type Anchor = {
  key: string;
  version: number;
  routeTemplate: string;
  viewportClass: "narrow" | "wide";
  position: Position;
};
export type ReviewNote = { anchor: Anchor; comment: string; goal?: string };
export type ReviewTarget = {
  key: string;
  version: number;
  label: string;
  element: HTMLButtonElement;
};

function targetRect(target: ReviewTarget) {
  const rect = target.element.getBoundingClientRect();
  if (target.element.isConnected && rect.width > 0 && rect.height > 0 &&
      getComputedStyle(target.element).visibility === "visible") return rect;
}

function pointOnTarget(event: MouseEvent, rect: DOMRect): Position {
  if (event.detail === 0) return { x: 0.5, y: 0.5 };
  const ratio = (offset: number, size: number) =>
    Math.round(1000 * Math.max(0, Math.min(1, offset / size))) / 1000;
  return { x: ratio(event.clientX - rect.left, rect.width), y: ratio(event.clientY - rect.top, rect.height) };
}

export function mountPicker(
  review: HTMLElement,
  library: HTMLElement,
  context: () => { routeTemplate: string; targets: ReviewTarget[] },
) {
  review.innerHTML = `
    <button type="button" class="review-start">Enter Review mode</button>
    <button type="button" class="review-reattach" hidden>Reattach note</button>
    <button type="button" class="review-cancel" hidden>Cancel review</button>
    <p role="status" class="review-status"></p>
    <form class="review-note" aria-label="Review note" hidden>
      <label>Comment<textarea required maxlength="2000"></textarea></label>
      <label>Goal (optional)<input maxlength="240"></label>
      <button type="submit">Keep note</button>
    </form>
    <div class="review-targets" role="group" aria-label="Review targets" hidden></div>
    <span class="review-pin" aria-hidden="true" hidden></span>
    <div class="review-result" role="group" aria-label="Draft note" hidden></div>
  `;
  const start = review.querySelector<HTMLButtonElement>(".review-start")!;
  const reattach = review.querySelector<HTMLButtonElement>(".review-reattach")!;
  const cancel = review.querySelector<HTMLButtonElement>(".review-cancel")!;
  const status = review.querySelector<HTMLElement>(".review-status")!;
  const editor = review.querySelector<HTMLFormElement>("form")!;
  const comment = editor.querySelector("textarea")!;
  const goal = editor.querySelector("input")!;
  const choices = review.querySelector<HTMLElement>(".review-targets")!;
  const pin = review.querySelector<HTMLElement>(".review-pin")!;
  const result = review.querySelector<HTMLElement>(".review-result")!;
  const narrow = matchMedia("(max-width: 599px)");

  let note: ReviewNote | undefined;
  let unattached = false;
  let mode: "idle" | "select" | "write" = "idle";
  let selection: Anchor | undefined;
  let opener = start;
  let selectionRoute = "";
  let candidates: { target: ReviewTarget; button: HTMLButtonElement }[] = [];

  function resolve(anchor: Anchor) {
    const { targets, routeTemplate } = context();
    const matches = targets.filter(target => target.key === anchor.key);
    if (routeTemplate !== anchor.routeTemplate || matches.length !== 1 ||
        matches[0].version !== anchor.version ||
        !["wide", "narrow"].includes(anchor.viewportClass) ||
        ![anchor.position.x, anchor.position.y].every(value => value >= 0 && value <= 1)) return;
    return targetRect(matches[0]);
  }

  function placePin(position: Position, rect: DOMRect) {
    pin.style.left = `${rect.left + position.x * rect.width}px`;
    pin.style.top = `${rect.top + position.y * rect.height}px`;
    pin.hidden = false;
  }

  function refresh() {
    pin.hidden = true;
    if (mode === "select") {
      const { targets, routeTemplate } = context();
      const focused = candidates.find(c => c.button === document.activeElement)?.target;
      const unique = routeTemplate !== selectionRoute ? [] :
        targets.filter(target => targets.filter(other => other.key === target.key).length === 1);
      if (unique.length !== candidates.length || unique.some((target, i) => target !== candidates[i].target)) {
        choices.replaceChildren();
        candidates = unique.map(target => {
          const button = document.createElement("button");
          button.type = "button";
          button.setAttribute("aria-label", `Select ${target.label}`);
          button.addEventListener("click", event => select(event, target));
          choices.append(button);
          return { target, button };
        });
      }
      for (const { target, button } of candidates) {
        const rect = targetRect(target);
        button.hidden = !rect;
        if (rect) {
          button.style.left = `${rect.left}px`;
          button.style.top = `${rect.top}px`;
          button.style.width = `${rect.width}px`;
          button.style.height = `${rect.height}px`;
        }
      }
      const available = candidates.some(c => !c.button.hidden);
      const message = available ? "Review mode. Select a highlighted control." : "Review mode. No controls to select.";
      if (status.textContent !== message) status.textContent = message;
      if (focused && !choices.contains(document.activeElement)) {
        const same = candidates.find(c => !c.button.hidden && c.target.key === focused.key && c.target.version === focused.version);
        (same?.button ?? cancel).focus();
      }
      return;
    }

    if (mode === "write" && selection) {
      const rect = resolve(selection);
      if (rect) placePin(selection.position, rect);
      return;
    }

    result.hidden = !note;
    const text = note ? [note.comment, note.goal && `Goal: ${note.goal}`].filter(Boolean).join("\n") : "";
    if (result.textContent !== text) result.textContent = text;
    if (!note) return;
    const rect = unattached ? undefined : resolve(note.anchor);
    unattached = !rect;
    reattach.hidden = !unattached;
    start.hidden = unattached;
    const message = rect ? "Note attached." : "Target unavailable. Reattach this note.";
    if (status.textContent !== message) status.textContent = message;
    if (rect) placePin(note.anchor.position, rect);
  }

  function close() {
    mode = "idle";
    selection = undefined;
    library.inert = false;
    start.hidden = false;
    cancel.hidden = true;
    choices.hidden = true;
    editor.hidden = true;
    candidates = [];
    choices.replaceChildren();
    editor.reset();
    status.textContent = "";
    refresh();
    (opener.hidden ? start : opener).focus();
  }

  function select(event: MouseEvent, target: ReviewTarget) {
    const rect = targetRect(target);
    if (!rect || context().routeTemplate !== selectionRoute || !context().targets.includes(target)) return;
    const anchor: Anchor = {
      key: target.key,
      version: target.version,
      routeTemplate: context().routeTemplate,
      viewportClass: narrow.matches ? "narrow" : "wide",
      position: pointOnTarget(event, rect),
    };
    if (!resolve(anchor)) return;
    selection = anchor;
    mode = "write";
    choices.hidden = true;
    editor.hidden = false;
    status.textContent = "Add a comment and an optional goal.";
    refresh();
    comment.focus();
  }

  function begin(button: HTMLButtonElement) {
    opener = button;
    mode = "select";
    library.inert = true;
    start.hidden = reattach.hidden = true;
    cancel.hidden = choices.hidden = false;
    result.hidden = true;
    if (button === reattach && note) {
      comment.value = note.comment;
      goal.value = note.goal ?? "";
    }

    selectionRoute = context().routeTemplate;
    refresh();
    const first = candidates.find(({ button }) => !button.hidden)?.button;
    (first ?? cancel).focus();
  }

  start.addEventListener("click", () => begin(start));
  reattach.addEventListener("click", () => begin(reattach));
  cancel.addEventListener("click", close);
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || mode === "idle") return;
    event.preventDefault();
    close();
  });
  editor.addEventListener("submit", event => {
    event.preventDefault();
    if (!comment.value.trim()) {
      status.textContent = "Enter a comment.";
      comment.focus();
      return;
    }
    if (!selection || !resolve(selection)) {
      status.textContent = "Target unavailable. Cancel and select a control again.";
      return;
    }
    note = { anchor: selection, comment: comment.value };
    if (goal.value.trim()) note.goal = goal.value;
    unattached = false;
    close();
  });
  window.addEventListener("resize", refresh);
  window.addEventListener("scroll", refresh, { passive: true });

  return {
    refresh,
    result: () => note,
    restore(restored: ReviewNote) {
      note = restored;
      unattached = false;
      refresh();
    },
  };
}
