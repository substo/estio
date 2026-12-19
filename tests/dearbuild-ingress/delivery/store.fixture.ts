import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";

export const hex = (bytes = 32) => randomBytes(bytes).toString("hex");
export const hash = (value: string) => createHash("sha256").update(value).digest("hex");

// Synthetic verifier. Only two predefined sessions exist. A changed session
// cannot inherit a reservation, even for the same owner and Location.
export function authority(h: Headers) {
  const cookies = h.get("cookie")?.split(/; */) ?? [];
  function single(name: string) {
    const matches = cookies.filter(pair => pair.startsWith(name + "="));
    return matches.length === 1 ? matches[0].slice(name.length + 1) : undefined;
  }
  const login = single("login");
  if (h.get("host") !== "estio.co" || h.get("x-forwarded-host") !== "estio.co" ||
      h.get("x-forwarded-proto") !== "https" || h.get("x-forwarded-port") !== "443" ||
      single("owner") !== "yes" || single("active_location_id") !== "alpha" ||
      (login !== "one" && login !== "two")) return;
  return [login, "owner", "alpha", "estio-pilot", "estio", "production", "saved-sources"];
}

// Only "one" matches the opener host snapshot in client.fixture.ts.
// A real integration must compare the live host to verified request state.
export function openerAuthority(h: Headers) {
  return authority(h)?.[0] === "one";
}

// Independent stand-in for the publication fence. Test controls can simulate
// a generation change or a one-microsecond publication difference.
function publication(h: Headers) {
  const at = h.has("fixture-republished") ? "2026-12-20T10:00:00.000002+00:00" : "2026-12-20T10:00:00.000001+00:00";
  return [h.has("fixture-generation") ? 2 : 1, "a".repeat(40), "build", "b".repeat(64), "blue", at];
}

export function scope(h: Headers) {
  const actor = authority(h);
  if (actor) return hash(JSON.stringify([actor, publication(h)]));
}

const context = Symbol.for("fixture.local");
type Local = AsyncLocalStorage<{ path: string; scope?: string } | null>;
export const local = (globalThis as typeof globalThis & { [context]?: Local })[context] ??= new AsyncLocalStorage();

type Reservation = { scope: string; expires: number };
type Delivery = Reservation & { commitment: string; domain: string; reference: string };
const key = Symbol.for("fixture.delivery");
type Store = { reservations: Map<string, Reservation | null>; pending: Map<string, Delivery> };
const state = globalThis as typeof globalThis & { [key]?: Store };
const { reservations, pending } = state[key] ??= { reservations: new Map(), pending: new Map() };

// Keep spent commitment tombstones for the fixture lifetime. Deny at capacity.
// Cancel can arrive before Begin. Neither cancellation nor expiry permits reuse.
export const beginLifetime = 4000;
export function reserve(body: string, scope: string, cancel: boolean) {
  const commitment = /^library-v1:([a-f0-9]{64})$/.exec(body)?.[1];
  if (!commitment) return false;
  const entry = reservations.get(commitment);
  if (entry === undefined ? reservations.size >= 128 : !cancel || entry?.scope !== scope) return false;
  reservations.set(commitment, cancel ? null : { scope, expires: Date.now() + beginLifetime });
  if (!cancel) setTimeout(() => reservations.set(commitment, null), beginLifetime).unref();
  return true;
}

export function render(form: string, scope: string) {
  const observation = local.getStore();
  if (observation?.path !== "/studio/library" || observation.scope !== scope || pending.size >= 32) return;
  const match = /^(review|reserved)=([a-f0-9]{64})$/.exec(form);
  if (!match) return;
  const [, mode, commitment] = match;
  const id = hex(16);
  if (pending.has(id)) return;
  let domain = "form-v1:";
  if (mode === "reserved") {
    const entry = reservations.get(commitment);
    if (!entry || entry.scope !== scope || Date.now() >= entry.expires) return;
    reservations.set(commitment, null); // Synchronous compare and burn, before creating D.
    domain = "library-v1:";
  }
  pending.set(id, { commitment, domain, scope, reference: hex(), expires: Date.now() + 30_000 });
  setTimeout(() => pending.delete(id), 30_000).unref();
  return id;
}

export function take(body: string, scope: string) {
  const match = /^([a-f0-9]{32}):([a-f0-9]{64})$/.exec(body);
  if (!match) return;
  const [, id, seed] = match;
  const entry = pending.get(id);
  if (!entry || entry.commitment !== hash(entry.domain + seed) || scope !== entry.scope || Date.now() >= entry.expires) return;
  pending.delete(id); // No await between compare and delete. Lost reply burns this delivery.
  return entry.reference;
}
