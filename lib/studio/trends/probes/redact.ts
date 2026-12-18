/**
 * Studio Trends phase 1: redaction for probe reports.
 *
 * A probe report records which fields a platform returned, never what they held.
 * `redactShape` keeps field names, types, array sizes and string length buckets.
 * It never outputs a string value, id, username, URL, caption or number.
 * `hashRef` stands in for an id with a per-run salted HMAC prefix. `countsChanged`
 * compares two raw responses and reports only the direction of change.
 */
import { createHmac } from "node:crypto";

export type StringLength = "0" | "1-50" | "51-500" | ">500";

export type Shape =
  | { type: "null" | "boolean" | "number" | "url" | "string_cursor" }
  | { type: "string"; length: StringLength }
  | { type: "array"; count: number; item: Shape | null }
  | { type: "object"; fields: Record<string, Shape>; optional?: string[] }
  | { type: "mixed"; of: string[] };

/** Keys whose property is dropped entirely. */
const DROPPED_KEYS: ReadonlySet<string> = new Set(["access_token", "token", "refresh_token", "client_secret"]);
/** Keys whose value is a paging cursor: keep the key and its type only. */
const CURSOR_KEYS: ReadonlySet<string> = new Set(["cursor", "before", "after", "next", "nextpagetoken", "next_page_token", "prevpagetoken", "prev_page_token"]);
const SAFE_KEY = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const REDACTED_KEY = "<redacted_key>";
const MAX_DEPTH = 10;
const MAX_ARRAY_SAMPLE = 5;
const MAX_KEYS = 200;
const LENGTH_ORDER: readonly StringLength[] = ["0", "1-50", "51-500", ">500"];

function lengthBucket(length: number): StringLength {
  if (length === 0) return "0";
  if (length <= 50) return "1-50";
  if (length <= 500) return "51-500";
  return ">500";
}

const URL_LIKE = /^[a-z][a-z0-9+.-]*:\/\//i;

function typeLabel(shape: Shape): string {
  return shape.type === "string_cursor" ? "string" : shape.type;
}

/** Merge two shapes of the same position (array items). Keys missing from one side become optional. */
export function mergeShapes(a: Shape, b: Shape): Shape {
  if (a.type === "object" && b.type === "object") {
    const fields: Record<string, Shape> = {};
    const optional = new Set<string>([...(a.optional ?? []), ...(b.optional ?? [])]);
    for (const key of new Set([...Object.keys(a.fields), ...Object.keys(b.fields)])) {
      const left = a.fields[key];
      const right = b.fields[key];
      if (left && right) fields[key] = mergeShapes(left, right);
      else { fields[key] = (left ?? right) as Shape; optional.add(key); }
    }
    return { type: "object", fields, ...(optional.size ? { optional: [...optional].sort() } : {}) };
  }
  if (a.type === "array" && b.type === "array") {
    const item = a.item && b.item ? mergeShapes(a.item, b.item) : a.item ?? b.item;
    return { type: "array", count: Math.max(a.count, b.count), item };
  }
  if (a.type === "string" && b.type === "string") {
    const longest = LENGTH_ORDER[Math.max(LENGTH_ORDER.indexOf(a.length), LENGTH_ORDER.indexOf(b.length))];
    return { type: "string", length: longest };
  }
  if (a.type === b.type) return a;
  const types = new Set<string>([...(a.type === "mixed" ? a.of : [typeLabel(a)]), ...(b.type === "mixed" ? b.of : [typeLabel(b)])]);
  return { type: "mixed", of: [...types].sort() };
}

/** Turn a raw provider JSON value into a redacted shape. */
export function redactShape(value: unknown, depth = 0): Shape {
  if (value === null || value === undefined) return { type: "null" };
  if (typeof value === "boolean") return { type: "boolean" };
  if (typeof value === "number") return { type: "number" };
  if (typeof value === "string") {
    return URL_LIKE.test(value) ? { type: "url" } : { type: "string", length: lengthBucket(value.length) };
  }
  if (Array.isArray(value)) {
    if (depth >= MAX_DEPTH) return { type: "array", count: value.length, item: null };
    let item: Shape | null = null;
    for (const entry of value.slice(0, MAX_ARRAY_SAMPLE)) {
      const shape = redactShape(entry, depth + 1);
      item = item ? mergeShapes(item, shape) : shape;
    }
    return { type: "array", count: value.length, item };
  }
  if (typeof value === "object") {
    const fields: Record<string, Shape> = {};
    if (depth >= MAX_DEPTH) return { type: "object", fields };
    for (const [rawKey, entry] of Object.entries(value as Record<string, unknown>).slice(0, MAX_KEYS)) {
      const lower = rawKey.toLowerCase();
      if (DROPPED_KEYS.has(lower)) continue;
      // Keys that look like data (ids, names) are never emitted.
      const key = SAFE_KEY.test(rawKey) ? rawKey : REDACTED_KEY;
      if (CURSOR_KEYS.has(lower)) {
        fields[key] = typeof entry === "string" ? { type: "string_cursor" } : redactCursorType(entry);
        continue;
      }
      fields[key] = key in fields ? mergeShapes(fields[key], redactShape(entry, depth + 1)) : redactShape(entry, depth + 1);
    }
    return { type: "object", fields };
  }
  return { type: "null" };
}

function redactCursorType(value: unknown): Shape {
  if (typeof value === "number") return { type: "number" };
  if (typeof value === "boolean") return { type: "boolean" };
  if (value === null || value === undefined) return { type: "null" };
  // An object under a cursor key (Meta `paging.cursors`) keeps its structure, with cursor values typed only.
  return redactShape(value, 1);
}

/** Sorted dotted leaf paths of a shape. Array items use `[]`. Used to compare field availability between samples. */
export function fieldPaths(shape: Shape, prefix = ""): string[] {
  const here = prefix || "$";
  if (shape.type === "object") {
    const keys = Object.keys(shape.fields);
    if (keys.length === 0) return [here];
    return keys.flatMap(key => fieldPaths(shape.fields[key], prefix ? `${prefix}.${key}` : key)).sort();
  }
  if (shape.type === "array") return shape.item ? fieldPaths(shape.item, `${prefix}[]`) : [`${here}[]`];
  return [`${here}:${typeLabel(shape)}`];
}

/** First 12 hex chars of HMAC-SHA256(salt, value). The salt is per run and is never written. */
export function hashRef(value: string, salt: string | Buffer): string {
  return createHmac("sha256", salt).update(String(value)).digest("hex").slice(0, 12);
}

export type CountChange = "increased" | "decreased" | "same" | "appeared" | "disappeared";
/** hashRef(item id) -> numeric field path -> direction of change. Item-level changes use the key "(item)". */
export type CountChanges = Record<string, Record<string, CountChange>>;

const COUNT_KEY = /(count|views|likes|comments|shares|saved|reach|value|interactions|total)/i;

function numericOf(key: string, value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^\d{1,15}$/.test(value) && COUNT_KEY.test(key)) return Number(value);
  return null;
}

function itemId(value: Record<string, unknown>): string | null {
  const id = value.id;
  if (typeof id === "string" && id) return id;
  if (typeof id === "number" && Number.isFinite(id)) return String(id);
  return null;
}

/** Numeric leaves of an object, not descending into nested objects that are items themselves. */
function numericLeaves(value: unknown, path: string, out: Map<string, number>, depth: number): void {
  if (depth > MAX_DEPTH) return;
  if (Array.isArray(value)) {
    value.forEach((entry, index) => {
      if (entry && typeof entry === "object" && !Array.isArray(entry) && itemId(entry as Record<string, unknown>)) return;
      numericLeaves(entry, `${path}[${index}]`, out, depth + 1);
    });
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (DROPPED_KEYS.has(key.toLowerCase()) || CURSOR_KEYS.has(key.toLowerCase())) continue;
      const safeKey = SAFE_KEY.test(key) ? key : REDACTED_KEY;
      const child = path ? `${path}.${safeKey}` : safeKey;
      if (entry && typeof entry === "object" && !Array.isArray(entry) && itemId(entry as Record<string, unknown>)) continue;
      const number = numericOf(safeKey, entry);
      if (number !== null) out.set(child, number);
      else numericLeaves(entry, child, out, depth + 1);
    }
  }
}

function collectItems(value: unknown, items: Map<string, Map<string, number>>, depth = 0): void {
  if (depth > MAX_DEPTH || value === null || typeof value !== "object") return;
  if (Array.isArray(value)) { for (const entry of value) collectItems(entry, items, depth + 1); return; }
  const record = value as Record<string, unknown>;
  const id = itemId(record);
  if (id !== null && !items.has(id)) {
    const leaves = new Map<string, number>();
    numericLeaves(record, "", leaves, 0);
    items.set(id, leaves);
  }
  for (const [key, entry] of Object.entries(record)) {
    if (DROPPED_KEYS.has(key.toLowerCase())) continue;
    collectItems(entry, items, depth + 1);
  }
}

/**
 * Compare two raw responses, item by item (items are objects with an `id`). The result
 * is keyed by the item's `hashRef`; it holds only directions of change, never values.
 */
export function countsChanged(prev: unknown, next: unknown, salt: string | Buffer): CountChanges {
  const before = new Map<string, Map<string, number>>();
  const after = new Map<string, Map<string, number>>();
  collectItems(prev, before);
  collectItems(next, after);
  const result: CountChanges = {};
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(id);
    const b = after.get(id);
    const ref = hashRef(id, salt);
    if (!a) { result[ref] = { "(item)": "appeared" }; continue; }
    if (!b) { result[ref] = { "(item)": "disappeared" }; continue; }
    const changes: Record<string, CountChange> = {};
    for (const path of new Set([...a.keys(), ...b.keys()])) {
      const left = a.get(path);
      const right = b.get(path);
      changes[path] = left === undefined ? "appeared" : right === undefined ? "disappeared"
        : right > left ? "increased" : right < left ? "decreased" : "same";
    }
    result[ref] = changes;
  }
  return result;
}
