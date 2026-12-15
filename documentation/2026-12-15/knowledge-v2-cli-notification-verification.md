# Knowledge CLI notification verification

15 December 2026. Reproduced on `6082ff77` and verified in a disposable PostgreSQL 17 cluster.

- The base delivered zero notices after two sweeps. The eligible Mac followed 54 earlier reports from processed, disabled and quiet-hours accounts. The same fixture now delivers one notice on its first sweep and opens just one delivery transaction across both sweeps.
- The scheduler applies the 50-attempt limit after it checks access, preferences, quiet hours and prior delivery. It gives each owner a turn before it selects another check for that owner. A fixture with 55 checks for an owner whose writes fail still delivers the other owner's notice within the batch.
- Five database tests covered independent Macs and providers, exact owner, app and Location scope, overlapping sweeps, and delivery-time access, preference and device changes. They used the bell's click handler to verify the final destination and reject access from another Location.
- A model failure formerly disappeared when its one-hour retry wait ended. The updated companion reports the most recent unresolved model failure per provider for the installed version during that session. The server requires a current Research route match and a heartbeat within 90 seconds. Tests covered eight hours of elapsed time, recovery, version change, and release from quiet hours with fresh, offline and recovered devices.
- The companion, notification target, Location scope and Settings render suites passed 28 tests. Both destination fragments appear in rendered Settings fixtures. Strict TypeScript passed for the changed runtime modules and companion test. Including the database test's bell imports exposed the existing missing `web-push` declaration. Shell syntax and `git diff --check` passed.

Run the database suite with `bash scripts/test-studio-knowledge-cli-notifications.sh`. The quiet-hours reporting change requires an updated companion. A companion restart clears its in-memory model observations. The tests used synthetic reports, stubbed providers and disabled realtime publication. The release build, push, deployment and signed-in checks remain pending.
