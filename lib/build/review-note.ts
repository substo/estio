import { normalizeLibraryPinPlacement, type LibraryPinPlacement } from "./library-pin-resolution";

const libraryRoute: LibraryPinPlacement["routeTemplate"] = "/studio/library";
const regionFrame = "library-root-v1";
const regionUnits = 1000;
export const libraryReviewProseLimit = 4000;
const eventIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isLibraryReviewEventId(value: unknown): value is string {
  return typeof value === "string" && value.length === 36 && eventIdPattern.test(value);
}

type LibraryPage = Pick<LibraryPinPlacement, "routeTemplate" | "viewportClass">;
type RegionBounds = { left: number; top: number; right: number; bottom: number };

export type LibraryReviewSelection =
  | { kind: "element"; placement: LibraryPinPlacement }
  | (LibraryPage & { kind: "page" })
  | (LibraryPage & { kind: "region"; frame: typeof regionFrame; bounds: RegionBounds });

export type LibraryReviewNoteDraft = {
  comment: string;
  goal?: string;
  selection: LibraryReviewSelection;
};

export type LibraryReviewNote = LibraryReviewNoteDraft & { eventId: string };

export type PreparedLibraryReviewNote = Readonly<{ eventId: string; body: string }>;

function exactFields(input: unknown, required: readonly string[], optional: readonly string[] = []) {
  if (typeof input !== "object" || input === null) return;
  const prototype = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null) return;

  const keys = Reflect.ownKeys(input);
  const fields: Record<string, unknown> = Object.create(null);
  for (const key of [...required, ...optional]) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor && optional.includes(key)) continue;
    if (!descriptor?.enumerable || !("value" in descriptor)) return;
    fields[key] = descriptor.value;
  }
  if (keys.length !== Object.keys(fields).length || keys.some(key => !(key in fields))) return;
  return fields;
}

export function isLibraryReviewProse(value: unknown): value is string {
  return typeof value === "string" && value.length <= libraryReviewProseLimit && !!value.trim() && !/[\0\uD800-\uDFFF]/u.test(value);
}

function isRegionEdge(edge: unknown): edge is number {
  return typeof edge === "number" && Number.isInteger(edge) && edge >= 0 && edge <= regionUnits && !Object.is(edge, -0);
}

function normalizeSelection(input: unknown): LibraryReviewSelection | undefined {
  if (typeof input !== "object" || input === null) return;
  const kind: unknown = Object.getOwnPropertyDescriptor(input, "kind")?.value;
  if (kind === "element") {
    const fields = exactFields(input, ["kind", "placement"]);
    if (fields?.kind !== kind) return;
    const placement = normalizeLibraryPinPlacement(fields.placement);
    if (placement) return { kind, placement };
    return;
  }

  if (kind !== "page" && kind !== "region") return;
  const pageKeys = ["kind", "routeTemplate", "viewportClass"];
  const fields = exactFields(input, kind === "page" ? pageKeys : [...pageKeys, "frame", "bounds"]);
  if (fields?.kind !== kind || fields.routeTemplate !== libraryRoute) return;
  const { routeTemplate, viewportClass } = fields;
  if (viewportClass !== "narrow" && viewportClass !== "wide") return;
  if (kind === "page") return { kind, routeTemplate, viewportClass };

  if (fields.frame !== regionFrame) return;
  const bounds = exactFields(fields.bounds, ["left", "top", "right", "bottom"]);
  if (!bounds) return;
  const { left, top, right, bottom } = bounds;
  if (!isRegionEdge(left) || !isRegionEdge(top) || !isRegionEdge(right) || !isRegionEdge(bottom) ||
      left >= right || top >= bottom) return;
  return { kind, routeTemplate, viewportClass, frame: regionFrame, bounds: { left, top, right, bottom } };
}

/** Copy a capture without retaining any additional fields. */
export function normalizeLibraryReviewSelection(input: unknown): LibraryReviewSelection | undefined {
  try {
    return normalizeSelection(input);
  } catch {
    return undefined;
  }
}

/** History and read-only handoffs must already be in saved thousandths. */
export function savedLibraryReviewSelection(input: unknown) {
  const saved = normalizeLibraryReviewSelection(input);
  if (saved?.kind !== "element") return saved;
  const { x, y } = (input as typeof saved).placement.position;
  if (Object.is(saved.placement.position.x, x) && Object.is(saved.placement.position.y, y)) return saved;
}

const draftFields = ["comment", "selection"];

function normalizeDraft(fields: Record<string, unknown>): LibraryReviewNoteDraft | undefined {
  const { comment, goal } = fields;
  if (!isLibraryReviewProse(comment)) return;
  const selection = normalizeSelection(fields.selection);
  if (!selection) return;
  if (!("goal" in fields)) return { comment, selection };
  if (isLibraryReviewProse(goal)) return { comment, goal, selection };
}

/** Validate decoded JSON and return a detached copy. Authority is checked separately. */
export function normalizeLibraryReviewNote(input: unknown): LibraryReviewNote | undefined {
  try {
    const fields = exactFields(input, ["eventId", ...draftFields], ["goal"]);
    const eventId = fields?.eventId;
    if (!fields || !isLibraryReviewEventId(eventId)) return;
    const draft = normalizeDraft(fields);
    if (draft) return { eventId, ...draft };
  } catch {
    return undefined;
  }
}

/** Prepare once per explicit submission. An explicit retry reuses this snapshot's body. */
export function prepareLibraryReviewNote(input: LibraryReviewNoteDraft): PreparedLibraryReviewNote | undefined {
  let draft: LibraryReviewNoteDraft | undefined;
  try {
    const fields = exactFields(input, draftFields, ["goal"]);
    if (fields) draft = normalizeDraft(fields);
  } catch {
    return undefined;
  }
  if (!draft) return;

  const eventId = globalThis.crypto.randomUUID();
  return Object.freeze({ eventId, body: JSON.stringify({ eventId, ...draft }) });
}
