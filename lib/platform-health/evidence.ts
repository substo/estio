import { z } from "zod";
import { day, fresh, minute } from "./report";
const n = z.number().int().nonnegative();
const counts = z.object({
  checked: n,
  found: n,
  bytes: n,
  missing: n,
  errors: n,
  mismatch: n,
  verified: n,
  verifiedAt: n.nullable(),
});
const coverage = z.object({ source: counts, copy: counts });
export const sweep = z.object({ start: n, at: n, mirror: z.boolean(), estio: coverage, substo: coverage });
export type Sweep = z.infer<typeof sweep>;
export const mediaReport = z.object({ last: sweep.nullable(), current: sweep.nullable(), failed: z.boolean() });
export type MediaReport = z.infer<typeof mediaReport>;
export function mediaProblem(report: MediaReport | null, now: number) {
  const latest = report?.current ?? report?.last;
  return (
    !latest ||
    report?.failed ||
    !fresh(latest.at, now, 25 * minute) ||
    !fresh(latest.start, now, 3 * day) ||
    [report?.last, report?.current].some(
      (s) =>
        s &&
        [s.estio, s.substo].some((realm) =>
          [realm.source, realm.copy].some((c) => c.errors + c.missing + c.mismatch > 0),
        ),
    )
  );
}
export const delivery = z.object({
  at: n,
  lastAccepted: n.nullable(),
  lastKind: z.enum(["incident", "recovery", "test"]).nullable(),
  failed: z.boolean(),
  retry: n.nullable(),
  attempts: n,
});
export const rehearsal = z.object({
  at: n,
  verifiedAt: z.string().datetime(),
  elapsed: n,
  age: n,
  config: z.boolean(),
  isolated: z.boolean(),
  stage: z.enum(["checksum", "decrypted", "verified", "restored"]),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
});
export const phoneStatus = z.object({ at: n, pending: z.boolean(), incident: z.boolean() });
