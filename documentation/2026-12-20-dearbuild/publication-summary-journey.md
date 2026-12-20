# DearBuild 4.5d3 · Reopen a comparison after rollback

The [offline journey](../../app/(main)/dearbuild/publication-summary-journey.browser.test.ts) connects the existing [Product fixture](../../app/(main)/dearbuild/publication-summary.test.fixture.tsx) to the [historical summary service](../../lib/build/publication-map.ts). Chrome supplies only the edition. The [test adapter](../../lib/build/publication-summary-journey.test.fixture.ts) selects the pair and supplies the checked summary or an explicit denial. Production still has no reader or endpoint.

## What the owner saw

The fixture retained three observations in private PostgreSQL. It simulated a change to an imported Library helper, then a rollback. It closed admission, removed the inventory pin and revoked access to the current Product map. Each authorized read reopened both observations by their server IDs. It used no capture handles from setup.

- **Estio** showed **Add source** at revision 1 and **Import video** at revision 2 in one row. Both UTC observation times matched the saved values. The page used changed code. An owner described the page link.
- **Substo** showed **Browse library** on both sides. A delayed Estio success left that result intact.
- Comparing the later observation with the rollback showed a gap on each side and no supported feature. A missing earlier observation gave **We could not compare these observations** with no times or features.

The comparison cannot establish deployment, behavior, links at publication or owner intent.

## Access changes

The service returns `missing-comparison` for both unavailable evidence and failed authority. That status proves neither authorization nor denial. The adapter binds an issued read operator and the active session when Product opens. Before and after each read, it checks the original project, internal account, Clerk user, administrator role and session. Only an independent access failure produces `denied`.

- After role removal, the displayed result remained visible for a simulated minute. No read ran automatically. **Refresh comparison** cleared the previous details immediately. The access check stopped the read before the summary.
- During a PostgreSQL lock wait, the fixture removed the role. The summary returned `missing-comparison`. The final account check denied the request.
- An older Estio read paused after a successful summary. Substo appeared before the session changed. The older read failed its final session check. Its late denial cleared Substo, focused the alert and blocked more reads even after the dialog reopened.

An idle dialog receives no revocation notice. A change after the final check can also precede delivery. These checks cannot detect every temporary loss and restoration of access. Live sign-in, session invalidation and a production transport remain unverified.

## Local verification

Chrome ran at 390 × 844 with intercepted requests. The browser bundle excluded the server reader and Prisma. The test checked replies and page markup for private IDs, key material, paths and source evidence. Product records, edges, control, jobs, conversations, memory events, admission and sealed observations stayed unchanged across reads.

Use the [private archive procedure](../2026-12-19-dearbuild/combined-checks.md) with a temporary Git index and only the current private Prisma client. Run the checks under the typecheck gate with an empty home, dummy database URLs and blocked fetch.

```zsh
node --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-timeout=90000 --test-reporter=tap \
  'app/(main)/dearbuild/publication-summary-journey.browser.test.ts' \
  'app/(main)/dearbuild/publication-summary.browser.test.ts' \
  lib/build/publication-summary{.db,-api}.test.ts
```

All 20 tests passed with zero skips on Node 26.6.0 and disposable PostgreSQL 17.10. Strict TypeScript passed for the Product comparison, summary and publication map files and their imports. Git whitespace checks passed. The tested tree `125e94d50112ea94e6331159fde4a30708d80a0d` used `d1d2f4e2` plus the two new TypeScript files. This report followed. Prisma 6.19.2 kept the existing unrelated `SetNull` warning. The run used simulated sign-in and release files. It used no shared database, live service, full build or deployment.
