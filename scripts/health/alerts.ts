import { z } from "zod";
import { delivery } from "../../lib/platform-health/evidence";
import { fresh, minute } from "../../lib/platform-health/report";
import type { signal } from "./heartbeat";

export const state = delivery.extend({
  sent: z.string().max(512),
  lastAttempt: z.number(),
  lastTest: z.number(),
  attemptsAt: z.array(z.number()).max(4),
});
type State = z.infer<typeof state>;
type Kind = NonNullable<State["lastKind"]>;
export const initial: State = {
  at: 0,
  failed: false,
  attempts: 0,
  retry: null,
  lastAccepted: null,
  lastKind: null,
  sent: "",
  lastAttempt: 0,
  lastTest: 0,
  attemptsAt: [],
};
export function problems(beat: z.infer<typeof signal> | null, estio: boolean, substo: boolean, now: number) {
  const codes = beat && fresh(beat.at, now, 15 * minute) ? ([...beat.issues] as string[]) : ["heartbeat"];
  if (!estio) codes.push("estio");
  if (!substo) codes.push("substo");
  return [...new Set(codes)].sort().join(",");
}
// Persist the rate-limit reservation before Gmail submission. After an ambiguous timeout the
// next attempt uses the same Message-ID for the same transition.
export async function dispatch(
  last: State,
  signature: string,
  now: number,
  test: boolean,
  persist: (s: State) => Promise<void>,
  send: (kind: Kind, codes: string, id: string) => Promise<void>,
) {
  const s = { ...last, at: now, attemptsAt: last.attemptsAt.filter((t) => now - t < 60 * minute) };
  const changed = signature !== s.sent;
  if (test && (changed || (s.lastTest && now - s.lastTest < 60 * minute))) throw Error("Test unavailable");
  if (!test && !changed) {
    // A failed manual test stays visible until a successful send. Never retry
    // a test automatically or send a recovery for an unreported incident.
    if (s.lastTest !== s.lastAttempt || !s.failed) {
      s.failed = false;
      s.attempts = 0;
    }
    s.retry = null;
    await persist(s);
    return s;
  }
  const eligible = Math.max(
    s.retry ?? 0,
    s.lastAttempt ? s.lastAttempt + 10 * minute : 0,
    s.attemptsAt.length >= 4 ? s.attemptsAt[0] + 60 * minute : 0,
  );
  if (now < eligible) {
    if (test) throw Error("Rate limited");
    s.retry = eligible;
    await persist(s);
    return s;
  }
  const kind = test ? "test" : signature ? "incident" : "recovery";
  s.lastAttempt = now;
  s.attemptsAt.push(now);
  s.attempts++;
  if (test) s.lastTest = now;
  s.failed = true;
  s.retry = now + Math.min(60, 10 * 2 ** Math.min(3, s.attempts - 1)) * minute;
  await persist(s);
  try {
    await send(kind, signature, [kind, signature, last.lastAccepted ?? 0].join("|"));
  } catch {
    return s;
  }
  s.sent = signature;
  s.lastAccepted = now;
  s.lastKind = kind;
  s.attempts = 0;
  s.failed = false;
  s.retry = null;
  await persist(s);
  return s;
}
