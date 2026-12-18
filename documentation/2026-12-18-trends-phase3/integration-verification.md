# Studio Trends Phase 3 integration verification

18 December 2026 · `t3/phase-three-monitor-api` · Estio and Substo

Phase 1 `b218534c` and Phase 2 `46a65265` are ancestors of the recovered `218a9776` commit. The saved T4 patch covered 23 files. Its SHA-256 matched `2c089105915f736d0cf5fb629ea38ac771cde3ed1be448ea7e9f049a2a7505cf`. `git apply --check` passed before application. T4 and T5 ran sequentially under Codex Sol 6.2 with high reasoning effort. The original implementation checkout, shared root and canonical checkout were left available for their owners.

| Check | Result |
| --- | --- |
| Focused Trends, auth, worker and monitor route tests with `tsx --test` | 517 passed. The command skipped 24 DB cases that require a disposable URL. |
| `bash scripts/test-studio-trends-monitor.sh` | Runtime privilege checks, SQL assertions, six concurrency scenarios, four monitor-service DB cases and three worker DB cases passed. The service cases used the restricted `estio_app` role for application requests. |
| `bash scripts/test-studio-trends-monitor-migration.sh` | Forced rollback preserved the catalog. A duplicate apply was rejected. SQL assertions and the runtime-grant migration passed on a cluster without the app or legacy roles. |
| Phase 2 inbox database and migration runners | SQL assertions, eight concurrency scenarios and all 13 service cases passed. The role-free migration also passed the 13 service cases. Temporary runner copies set `LC_ALL=C LANG=C`. |
| `bash scripts/test-studio-trends-connections.sh` | SQL assertions and four service DB cases passed on each role layout. |
| `tsx --test studio/tests/trends-monitor-browser.test.ts` | Five Chrome fixtures passed. Estio and Substo each ran at 1280 × 800 and 390 × 800. |
| `tsx --test studio/tests/trends-inbox-browser.test.ts` | All nine fixtures passed. The run used a temporary copy with screenshots routed to scratch. |
| Guarded `npm run typecheck` | 236 baseline diagnostics. A file-by-file comparison found zero diagnostics in changed or new files. |

All database runs used disposable PostgreSQL 17.10 and private Unix sockets. Prisma tests used explicit local `DATABASE_URL` and `DIRECT_URL` values. Fixtures supplied all account, provider and WebSub data. No live platform, paid service or production database participated.

The SQL suite exercised concurrent claim, revoke and commit, expired leases, retries, budgets, notification batches, retention and cross-app denial. The real Knowledge erasure command triggered `KW010` for the erased record ID. A deliberate re-import of the same URL can still create a new record ID. Monitoring and its retries produced no Library records or unrelated processing jobs.

The browser fixtures exercised setup, connection selection, consent, refresh, defaults, pause, resume, revoke and coverage. They also checked empty, populated, disabled, member, error and pending-approval states. Keyboard checks covered focus containment, Escape and focus return. The routes used synthetic intercepted requests.

The production register remains closed to scheduled provider requests. Live account matching, provider approvals and signed callback delivery still need verification. TikTok OAuth data does not establish a match to a watched handle. The dedicated Facebook Reels edge, Facebook public counters and Insights, and new YouTube Shorts detection remain unavailable. Signed-in acceptance on the two hosted domains remains open.

An earlier broad CRM isolation check reported two unrelated failures in its Settings AI action-order and notification mocks. The focused host-routing tests passed. No part of Phase 3 changed those two CRM paths.

At handoff, the release ref pointed to `f5a26297341a03c523614d62097b07182087c1de`. This task did not merge or deploy that ref.
