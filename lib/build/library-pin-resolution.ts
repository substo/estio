const libraryRoute = "/studio/library";
const placementAttribute = "data-dearbuild-placement";
const versionAttribute = "data-dearbuild-placement-version";
const placements = {
  "studio.library.add-source": { version: 1, type: "button", label: "Add source in the Library header" },
  "studio.library.add-source-empty": { version: 1, type: "button", label: "Add first source in the empty Library" },
  "studio.library.search": { version: 1, type: "submit", label: "Submit Library search" },
} as const;

type PlacementKey = keyof typeof placements;
export const libraryPlacementKeys = Object.freeze(Object.keys(placements) as PlacementKey[]);
type Point = { x: number; y: number };

export type LibraryPinPlacement = {
  key: PlacementKey;
  version: 1;
  routeTemplate: typeof libraryRoute;
  viewportClass: "narrow" | "wide";
  position: Point;
};

/** Read the root and view from the current render inside the authorized Review client. */
export type LibraryPinContext = {
  root: HTMLElement | null;
  routeTemplate: string;
  view: string;
};

export type LibraryPinStatus = "attached" | "reattach";

type LibraryPinTarget = {
  key: PlacementKey;
  version: 1;
  label: string;
  button: HTMLButtonElement;
  rect: DOMRectReadOnly;
};

type LibraryPinResolution =
  | { status: "attached"; target: LibraryPinTarget; placement: LibraryPinPlacement; point: Point }
  | { status: "reattach" };

export function isPlacementKey(key: unknown): key is PlacementKey {
  return typeof key === "string" && Object.prototype.hasOwnProperty.call(placements, key);
}

function exactFields(input: unknown, keys: string[]): Record<string, unknown> | undefined {
  if (typeof input !== "object" || input === null) return;
  const prototype = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null) return;
  if (Reflect.ownKeys(input).length !== keys.length) return;

  const fields: Record<string, unknown> = {};
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor?.enumerable || !("value" in descriptor)) return;
    fields[key] = descriptor.value;
  }
  return fields;
}

function isRatio(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

/** Validate decoded JSON and copy only the approved anchor fields. */
export function normalizeLibraryPinPlacement(input: unknown): LibraryPinPlacement | undefined {
  try {
    const fields = exactFields(input, ["key", "version", "routeTemplate", "viewportClass", "position"]);
    if (!fields) return;
    const { key, version, routeTemplate, viewportClass, position } = fields;
    if (!isPlacementKey(key) || version !== placements[key].version || routeTemplate !== libraryRoute) return;
    if (viewportClass !== "narrow" && viewportClass !== "wide") return;
    const point = exactFields(position, ["x", "y"]);
    if (!point || !isRatio(point.x) || !isRatio(point.y)) return;
    const round = (ratio: number) => Math.round(ratio * 1000) / 1000 || 0;
    return { key, version, routeTemplate, viewportClass, position: { x: round(point.x), y: round(point.y) } };
  } catch {
    return undefined;
  }
}

/** Read current choices for synchronous use. Discard DOM references after each read. */
export function listLibraryPinTargets({ root, routeTemplate, view }: LibraryPinContext): LibraryPinTarget[] {
  if (routeTemplate !== libraryRoute || (view !== "sources" && view !== "channels") ||
      typeof document === "undefined" || document.location.pathname !== libraryRoute ||
      !root?.isConnected || root.getRootNode() !== document) return [];

  const declarations = new Map<PlacementKey, Element | null>();
  for (const element of root.querySelectorAll(`[${placementAttribute}]`)) {
    const key = element.getAttribute(placementAttribute);
    if (isPlacementKey(key)) declarations.set(key, declarations.has(key) ? null : element);
  }

  const targets: LibraryPinTarget[] = [];
  for (const [key, element] of declarations) {
    const { version, type, label } = placements[key];
    if (!(element instanceof HTMLButtonElement) || element.getAttribute("type") !== type ||
        element.getAttribute(versionAttribute) !== String(version) ||
        element.closest('[hidden], [aria-hidden="true"]') ||
        !element.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) continue;

    const rect = element.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) targets.push({ key, version, label, button: element, rect });
  }
  return targets;
}

/** Carry forward a reattach result until the reviewer explicitly selects a new placement. */
export function resolveLibraryPin(
  context: LibraryPinContext, input: unknown, status: LibraryPinStatus,
): LibraryPinResolution {
  if (status !== "attached") return { status: "reattach" };
  const placement = normalizeLibraryPinPlacement(input);
  if (!placement) return { status: "reattach" };
  const target = listLibraryPinTargets(context).find(({ key }) => key === placement.key);
  if (!target) return { status: "reattach" };

  const { rect } = target;
  return {
    status: "attached",
    target,
    placement,
    point: { x: rect.left + rect.width * placement.position.x, y: rect.top + rect.height * placement.position.y },
  };
}
