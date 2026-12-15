# Knowledge CLI notification state changes

15 December 2026. A synthetic PostgreSQL 17 fixture reproduced the missed recovery on the existing server code. The notice history contained an admission and a later failure for the same CLI version. An admitted heartbeat left the history at two notices. The fixture expected three.

The scheduler now compares each terminal report with the latest notice for that owner, Location, device, provider, version and optional model. It reads legacy payload keys directly and orders history by creation time. The delivery transaction serializes both outcomes and checks the current report again. Unchanged reports, missing checks and transient checking do not trigger notices. Existing rows, read and click times, and links remain intact.

## Selected-model reporting

Companion 90 keeps an unresolved selected-model failure through its retry cooldown. The synthetic companion test confirms that a successful retry removes the model row from the heartbeat. The remaining version admission cannot prove model recovery. A restart, a version change or replacement by another model observation can also remove the row.

To support model recovery, have the companion report explicit failure and recovery for the exact Research model per provider. Keep a bounded latest outcome across heartbeats and restarts, separately from the model admission cache. Send the updated outcome on retry completion. The existing heartbeat accepts two version and two model rows. On the server, require the same fresh, selected Research route for either model outcome. Send model recovery only after a failure notice for that model. Verify the four-row limit, route changes and gaps caused by older companions.

The CLI version correction needs a web release only. Model recovery notices need that separate companion and server change. The sweep reads the latest heartbeat snapshot, so it cannot replay states replaced between sweeps.

## Verification

- Eight disposable PostgreSQL 17 tests passed. They cover same-version recovery and repeat failure, concurrent and interleaved sweeps, key-only payloads, and unchanged read and click history.
- Database fixtures also cover owner, app, Location, device, CLI version and model scope. They check bell links, consent, quiet hours, freshness and fairness beyond 50 candidates.
- All 62 focused tests passed, including companion admission, device policy, notification routing and rendered Computer and AI settings. The render emitted existing React list-key warnings.
- Strict TypeScript passed for all three changed entries and their imports, with `types/*.d.ts` included. Shell syntax and `git diff --check` passed.

Synthetic fixtures and stubbed provider processes supplied all runtime evidence. The release build and live acceptance remain with the release owner.
