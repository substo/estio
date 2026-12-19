import { z } from "zod";
import { fresh, minute, rollout, type Rollout, type Role } from "../../lib/platform-health/report";
import { read } from "../../lib/platform-health/state";

const token = z.string().regex(/^[A-Za-z0-9_-]{8,128}$/);
const revision = z.string().regex(/^[a-f0-9]{40}$/);
const lease = z.object({ token, expectedRevision: revision, heartbeatAt: z.number().positive() });
const current = z.object({ token, revision, slot: z.enum(["blue", "green"]) });
const record = rollout.pick({ slot: true, steps: true, fix: true }).extend({ token, revision });
const state = "/home/martin/.deploy-state/";

// Never copy a deployment token or lease contents into the report.
export async function readRollout(now: number, dir = state): Promise<Rollout | undefined> {
  const [live, owner, blue, green] = await Promise.all([
    read(current, dir + "current-release.json"),
    read(lease, dir + "lease.json"),
    read(record, dir + "rollout-blue.json"),
    read(record, dir + "rollout-green.json"),
  ]);
  if (!live) return;
  const candidate = live.slot === "blue" ? green : blue;
  const serving = live.slot === "blue" ? blue : green;
  const staging =
    candidate &&
    owner &&
    owner.expectedRevision === live.revision &&
    candidate.slot !== live.slot &&
    candidate.token === owner.token &&
    !candidate.steps.aborted &&
    fresh(owner.heartbeatAt * 1000, now, 30000) &&
    fresh(candidate.steps.start, now, 15 * minute);
  const selected = staging ? candidate : serving;
  if (
    !selected ||
    (!staging &&
      (selected.slot !== live.slot || selected.token !== live.token || selected.revision !== live.revision))
  )
    return;
  return rollout.parse({
    slot: selected.slot,
    revision: selected.revision.slice(0, 8),
    steps: selected.steps,
    fix: selected.fix,
    passes: 0,
  });
}

export function expectedStart(r: Rollout, role: Role, since: number, now: number) {
  const s = r.steps;
  if (s.aborted || since < s.start || since > now + 2000) return false;
  const window =
    role === r.slot
      ? [s.start, s.web]
      : role === "crm-" + r.slot
        ? [s.web, s.paused]
        : role === "studio"
          ? [s.paused, s.studio]
          : role === "scraper"
            ? [s.published, s.scraper]
            : role === "relay"
              ? [s.scraper ?? s.published, s.relay]
              : [];
  const [from, to] = window;
  return !!from && since >= from && (to ? since <= to : !s.saved && fresh(s.start, now, 15 * minute));
}
