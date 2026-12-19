import { listLibraryPinTargets, resolveLibraryPin, type LibraryPinContext, type LibraryPinPlacement } from "@/lib/build/library-pin-resolution";
import type { LibraryReviewSelection } from "@/lib/build/review-note";

export type Point = { x: number; y: number };
export type Box = { left: number; top: number; width: number; height: number };
export type Choice = Pick<LibraryPinPlacement, "key" | "version"> & Box & { label: string };
type Region = Extract<LibraryReviewSelection, { kind: "region" }>;

export function pagePlacement() {
  const viewportClass: LibraryPinPlacement["viewportClass"] = matchMedia("(max-width: 599px)").matches ? "narrow" : "wide";
  return { routeTemplate: "/studio/library", viewportClass } as const;
}

function box({ left, top, width, height }: Box): Box {
  return { left, top, width, height };
}

export function browseFrame(application: HTMLElement, { root, routeTemplate, view }: LibraryPinContext) {
  if (routeTemplate !== "/studio/library" || location.pathname !== routeTemplate ||
      (view !== "sources" && view !== "channels") || !root?.isConnected || !application.contains(root) ||
      root.getRootNode() !== document || root.closest('[hidden], [aria-hidden="true"]') ||
      !root.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) return;
  const frame = box(root.getBoundingClientRect());
  if (frame.width > 0 && frame.height > 0) return frame;
}

export function contains(frame: Box, { x, y }: Point) {
  return x >= frame.left && y >= frame.top && x <= frame.left + frame.width && y <= frame.top + frame.height;
}

export function regionSelection(frame: Box, a: Point, b: Point): Region | undefined {
  if (!contains(frame, a) || !contains(frame, b)) return;
  const x = (n: number) => Math.round(1000 * (n - frame.left) / frame.width);
  const y = (n: number) => Math.round(1000 * (n - frame.top) / frame.height);
  const left = x(Math.min(a.x, b.x)), right = x(Math.max(a.x, b.x));
  const top = y(Math.min(a.y, b.y)), bottom = y(Math.max(a.y, b.y));
  if (left < right && top < bottom) return {
    ...pagePlacement(), kind: "region", frame: "library-root-v1", bounds: { left, top, right, bottom },
  };
}

export function regionBox(frame: Box, { bounds }: Region): Box {
  return {
    left: frame.left + bounds.left * frame.width / 1000, top: frame.top + bounds.top * frame.height / 1000,
    width: (bounds.right - bounds.left) * frame.width / 1000, height: (bounds.bottom - bounds.top) * frame.height / 1000,
  };
}

export function pinBox(context: LibraryPinContext, selection: LibraryReviewSelection, frame: Box) {
  if (selection.kind === "page") return frame;
  if (selection.kind === "region") return regionBox(frame, selection);
  const pin = resolveLibraryPin(context, selection.placement, "attached");
  if (pin.status === "attached") return { left: pin.point.x - 7, top: pin.point.y - 7, width: 14, height: 14 };
}

// Inert descendants do not participate in hit testing. Sample synchronously under
// the review shield, restoring inert before dispatch can resume. Never retain nodes.
export function visibleChoices(application: HTMLElement, context: LibraryPinContext, shield: HTMLElement, point?: Point) {
  const choices: Choice[] = [];
  if (!application.inert) return choices;
  const targets = listLibraryPinTargets(context);
  application.inert = false;
  try {
    for (const { key, version, label, button, rect } of targets) {
      const { x, y } = point ?? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      if (!contains(rect, { x, y }) || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
      const hit = document.elementsFromPoint(x, y).find(node => !shield.contains(node));
      if (hit && button.contains(hit)) choices.push({ key, version, label, ...box(rect) });
    }
  } finally {
    application.inert = true;
  }
  return choices;
}
