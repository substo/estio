/** Keyboard rules shared by Form components. Pure functions, so they are unit-tested (keyboard.test.ts). */

type KeyLike = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "defaultPrevented"> & { target: unknown };

/** True for a plain "/" key press that is not typed into a field, so the shortcut never steals a character. */
export function isSlashShortcut(event: KeyLike) {
  if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return false;
  return !isTypingTarget(event.target);
}

/** True when the key goes to a text field, an editable region or an open dialog. */
export function isTypingTarget(target: unknown) {
  const t = target as { tagName?: string; isContentEditable?: boolean; closest?: (selector: string) => unknown } | null;
  if (!t) return false;
  if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName ?? "")) return true;
  return !!t.closest?.("[role='dialog'], [role='alertdialog'], [contenteditable='true']");
}

/** Roving focus in a segmented control: arrows wrap, Home and End jump, disabled options are skipped. */
export function nextSegmentIndex(current: number, key: string, disabled: readonly boolean[]) {
  const count = disabled.length;
  if (!count || disabled.every(Boolean)) return current;
  const step = key === "ArrowRight" || key === "ArrowDown" ? 1 : key === "ArrowLeft" || key === "ArrowUp" ? -1 : 0;
  if (key === "Home" || key === "End") {
    const order = [...Array(count).keys()];
    if (key === "End") order.reverse();
    return order.find(i => !disabled[i]) ?? current;
  }
  if (!step) return current;
  let i = current;
  for (let n = 0; n < count; n++) {
    i = (i + step + count) % count;
    if (!disabled[i]) return i;
  }
  return current;
}

export type ReviewAction = "prev" | "next" | "keep" | "edit" | "skip" | "close";

/** In-place review keys: ← or [ previous, → or ] next, K keep, E edit, S skip, Escape close. Never while typing. */
export function reviewKeyAction(event: KeyLike & { shiftKey?: boolean }): ReviewAction | null {
  if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return null;
  if (event.key === "Escape") return "close";
  if (isTypingTarget(event.target)) return null;
  switch (event.key) {
    case "ArrowLeft": case "[": return "prev";
    case "ArrowRight": case "]": return "next";
    case "k": case "K": return "keep";
    case "e": case "E": return "edit";
    case "s": case "S": return "skip";
    default: return null;
  }
}
