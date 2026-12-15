# Scheduled conversation watch release checks

15 December 2026, Cyprus time. The clean candidate was `1d29e6c9`, including fix `a41c6235`. The production guard verified `959ecc17` on blue with build `dklDd79cRgUvEKzNe5Qvg`.

## Test and build results

- The full Studio AI routing suite passed on disposable PostgreSQL 17.10 and pgvector 0.8.0. It passed 134 TypeScript tests and the SQL assertions. The new Companion 84 regression verified dispatch, claim, revoked checkout handling, cursor advancement and retry without a duplicate comparison.
- All 101 focused tests and both standalone startup tests passed. TypeScript reported zero diagnostics in the changed collector and database test. The shell syntax and Git whitespace checks passed.
- One full `npm run build` passed on the clean committed candidate with release public configuration and loopback database settings. Build `SVqWN-wnP8UvNmQsUAJia` generated 110 static pages. The build reported warnings about protobuf, browser data and the webpack cache. Next skipped type validation.

## Production rollback rehearsal

- The production ledger contained 275 rows and zero unfinished entries. All 29 rollout checksums matched. The sole pending migration was `20261219268000`. The candidate adds that migration and preserves all deployed migration files.
- The Studio running-job check passed before and inside the transaction. The rehearsal used a two-second lock limit, a ten-second statement limit and a 25-second transaction limit. It applied only the new migration, then explicitly rolled back.
- The new helper matched one eligible live Companion 84 report and watch. The retired capability check matched zero. Removing checkout approval from the in-query report made the helper reject it. These predicates did not dispatch work.
- The new helper denied execution to PUBLIC, anon, authenticated and service_role. The existing entry-point grants matched during rehearsal. A fresh read-only connection confirmed the original Studio schema, privileges, migration ledger and Knowledge fingerprints. All 431 exact citations matched their evidence and quote hashes.

## Build volume and handoff

The build checkout and companion home share one volume. The 10 decimal GB floor and 12 GiB of build headroom required 22,884,901,888 free bytes before build.

| Sample (UTC+02) | Free bytes on both paths |
| --- | ---: |
| 08:12:57 before build | 27,136,909,312 |
| 08:17:40 minimum sampled | 18,459,111,424 |
| 08:19:18 after build | 19,975,892,992 |

No cache cleanup was necessary. The previous worker preview remains at `/private/tmp/estio-watch-release.L1makF/previous-worker-next`. The Phase 7 preview remains at its [recorded path](knowledge-v2-standalone-worker.md). The active checkout is retained for release handoff. This verification used no model calls or paid APIs. Production continues to serve the verified blue release.
