import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";

// Stand-ins for locked authority, an independent route fence and document tickets.
// Only the render creates a reference. A miss in this process is terminal.
export const hex = (bytes = 32) => randomBytes(bytes).toString("hex");
export const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export function scope(h: Headers) {
  const cookie = h.get("cookie")?.split("; ") ?? [];
  if (h.get("host") !== "estio.co" || !cookie.includes("owner=yes") || !cookie.includes("active_location_id=alpha")) return;
  const session = cookie.find(x => x.startsWith("login="));
  if (!session) return;
  const at = h.has("fixture-republished") ? "2026-12-20T10:00:00.000002+00:00" : "2026-12-20T10:00:00.000001+00:00";
  return JSON.stringify([session, "owner", "alpha", "estio-pilot", "saved-sources", "a".repeat(40), "build", "b".repeat(64), "blue", at]);
}

type Delivery = { commitment: string; scope: string; reference: string; expires: number };
const context = Symbol.for("fixture.local");
type Local = AsyncLocalStorage<{ candidate: boolean } | null>;
export const local = (globalThis as typeof globalThis & { [context]?: Local })[context] ??= new AsyncLocalStorage();

const key = Symbol.for("fixture.delivery");
const state = globalThis as typeof globalThis & { [key]?: Map<string, Delivery> };
const pending = state[key] ??= new Map<string, Delivery>();

export function render(commitment: string, scope: string) {
  if (!local.getStore()?.candidate || pending.size >= 32) return;
  const id = hex(16);
  pending.set(id, { commitment, scope, reference: hex(), expires: Date.now() + 30_000 });
  setTimeout(() => pending.delete(id), 30_000).unref();
  return id;
}

export function take(body: string, scope: string) {
  const match = /^([a-f0-9]{32}):([a-f0-9]{64})$/.exec(body);
  if (!match) return;
  const [, id, seed] = match;
  const entry = pending.get(id);
  if (!entry || entry.commitment !== hash("form-v1:" + seed) || scope !== entry.scope || Date.now() >= entry.expires) return;
  pending.delete(id); // No await between compare and delete. Lost reply burns this delivery.
  return entry.reference;
}
