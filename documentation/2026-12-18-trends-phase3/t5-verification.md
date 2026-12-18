# Trends monitor controls verification

18 December 2026. T5 ran in the shared Phase 3 task checkout.

| Check | Result |
| --- | --- |
| `bash scripts/test-studio-trends-monitor.sh` | SQL assertions, six concurrency scenarios, four monitor service tests and three existing worker tests passed on PostgreSQL 17. Each suite used a separate copy of the migrated disposable database, a private Unix socket, `LC_ALL=C LANG=C`, and explicit local database URLs. |
| `tsx --test studio/tests/trends-monitor-static.test.ts studio/tests/trends-monitor-browser.test.ts` | Three policy and route tests and five Chrome fixtures passed. Estio and Substo each ran at 1280 × 800 and 390 × 800. |
| `tsx --test studio/tests/trends-inbox-browser.test.ts` | All nine Phase 2 browser fixtures passed. |
| `git diff --check` | Passed. |
| `npm run typecheck` | An interim run reported the 236 existing diagnostics and none in T5 application files. The active release held the local gate. The final typecheck request stopped while waiting for it. |

The service tests used the production register to check denial and a verified fixture register to exercise consent. They checked the watched account binding, required read grants, missing configuration, stale versions, concurrent start, direct membership and both apps. They also checked explicit sharing of the starter's own credential. A second admin used a team share, and the owner stopped both monitors by removing that share.

A separate service test ran one bounded worker page with an injected YouTube response. It confirmed one retained observation in the member's coverage view and kept the last observation time after pause. It also checked the warning for an overlapping YouTube discovery schedule. The tests used synthetic accounts and no provider access.

The browser fixtures exercised draft setup, team connection selection, explicit consent, pause, resume, refresh, revoke, defaults and coverage. They also checked empty, populated, disabled, member, error and pending-approval states. Keyboard checks covered focus containment, Escape and focus return. The tests used intercepted requests and component fixtures. Signed-in acceptance and live provider approval remain open.
