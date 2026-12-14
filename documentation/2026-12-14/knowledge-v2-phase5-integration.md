# Knowledge v2 Phase 5 integration

14 December 2026. The release base was `cbd5aa7db3bef1b514c90cdf355a7bd24b0634a3`. The build input was `cfea179b03aa277b75b3b176f0d8eaa5acf35ca9`. Production was `da9a59c1eb5d25f4c8d41be46358830969dbebc9` on green during the rehearsal.

The fast-forward preserves the prior release and migration order. It retains the existing planning and regression notes for Phases 6 and 7. The runtime changes cover Phase 5. The Phase 5 tracker stays with its owner.

## Disposable verification

- All 213 focused tests passed. They covered rendered Knowledge screens, the coding grant dialog in Chrome at 390 × 844 and 1280 × 800, and first-party host routing.
- The focused tests exercised companion 83's claim and completion contracts. They checked scoped project tools, lease revocation, redacted committed code, exact anchors, incremental dependencies, and unchanged runs. Unbound Library, watch, topic, setup, and paste runs had no project tools. The local-only route had one Ollama candidate and exercised context and budget limits.
- PostgreSQL 17.10 ran with pgvector. The first script launch stopped at PostgreSQL startup before running any checks. With `LC_ALL=C`, the canonical run passed its setup, SQL checks, races, and 111 TypeScript tests before the recovery fixture exceeded its four-second deadline.
- The recovery fixture also let two test callers compete for the same diagnostic. The fixture now assigns that claim to the inspecting caller and allows 15 seconds per worker run. A targeted replay on a fresh cluster passed all three recovery tests and the remaining routing gates. Live evaluations stayed off. The test transports used synthetic data and made no provider calls.
- The [five-question fixture](../../studio/tests/knowledge-project-topic-assertions.sql) passed. It covered current behavior, rationale, unimplemented proposals, changes, and an unresolved issue. It retained the old revision's exact quote and checked the attributed conversation position.
- The [coding transport test](../../studio/tests/knowledge-coding-reader.test.ts) passed through stdio, loopback HTTP, the real route, and PostgreSQL. It checked the current actor, edition, Location, subject, revocation, expiry, restricted evidence, and retained citations. The evaluation test checked credential isolation.
- The integration fix preserves explicitly configured repository watch paths. It rejects alternate symlinks outside the allowlist. It leaves registered project identity requirements in place.
- TypeScript used 4,608 MiB. The candidate matched the 361 source diagnostics in `da9a59c1` by file and diagnostic code. Changed modules had zero diagnostics. Ten existing SIMRelay TS7016 message hashes differ with the shared dependency path. The eight generated diagnostics also remained at baseline.

## Production rollback rehearsal

The ledger had 246 entries and no unfinished migration. The checksum for `20261219240000` matched. The 16 pending migrations ran in order from `20261219241000` through `20261219256000`.

Studio had zero running jobs at preflight. The rehearsal used one rollback transaction with NOWAIT table locks and short timeouts. It took 29.78 seconds, including the fresh connection check. The fresh connection matched the original Studio schema, data and ledger fingerprints.

| Check | Result |
| --- | --- |
| Knowledge data | 337 Statements, 356 revisions, 431 evidence rows, 431 anchors, 378 excerpts, 378 addresses, 27 answers, two owner decisions and 82 topics matched. |
| Saved citations | All 431 quotes matched their evidence and stored SHA-256 inside the transaction and after rollback. |
| Project readiness | Schema 29 passed. The intake additions, overview start, topic start, and continuation functions were present. |
| Reader privileges | Grant storage has row-level security. Anonymous, authenticated, and service roles have no direct table privileges. Only the service role can execute the public entry functions among those roles. Internal helpers deny all three. Both editions rejected a missing grant. |
| Erasure and spend | Erasure stayed inactive. The request and installation tables remained empty. The rehearsal produced zero new grant, usage, or stop-notice rows. |

## Standalone build and companion

`npm run build` passed with release public configuration and database placeholders. Build `9QagytpWa_T6UB-atb2Lt` generated 110 static pages. Next reported the existing dependency and Browserslist warnings.

The approved cache preflight protected the active checkout. Its previous build is preserved at `/private/tmp/estio-phase5-gate.NbdFiM/phase4-next`. The build checkout and companion home share one APFS volume. Both paths exceeded the applied 10 GB floor plus 12 GiB before the build. Both stayed above the floor during and after the build.

| Sample, local time UTC+02 | Free bytes on both paths |
| --- | ---: |
| Before build, 18:29:18 | 28,822,818,816 |
| Peak disk use, 18:33:01 | 21,995,614,208 |
| After build, 18:33:56 | 22,517,915,648 |

The read-only samples confirmed zero paid holds and zero settlements in the preceding hour on both editions. Estio had no paired device. The same Substo companion 77 process stayed enabled with Setup 14 applied. Its reported disk space was 28.8, 27.6, and 23.1 GB before, during, and after the build.

## Handoff

The checkout stays active with a keep decision. Production deployment, the idle companion 83 upgrade, signed-in acceptance on both editions, and real Estio project learning remain open.

The release owner deploys from the clean, freshly fetched `release/studio-go-live` tip in `~/Projects/Estio-release`. Use `PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh` under the owned lease.
