# DearBuild 4.5d1 · Which features could a source change affect?

Local, read-only service. There is no application caller, endpoint, activation switch or automatic action.

## Handoff for Sol · 4.5d2

Use [summarizePublicationMaps](../../lib/build/publication-map.ts) on the server. Pass an issued read operator, the earlier and later [observation handles](publication-map-storage.md) and exactly `estio` or `substo`. Keep all four inputs server-selected. The service reuses the [private comparison](publication-map.md), including operator, repository, predecessor and time checks. It never consults today's Product map or selects an active release.

Import only [publication-summary-api.ts](../../lib/build/publication-summary-api.ts) in Product. Check the value with `publicationSummaryFor(edition).safeParse(value)`. Use a synthetic value for the disconnected view. Clear earlier results on edition change, refresh failure, denial, invalid input or a missing comparison. Never retain a previous result as a fallback.

| Status | Suggested message |
| --- | --- |
| `possible-impact` | A source change could affect these features. |
| `incomplete` | Some links are uncertain. Show the supported features, if any, and the gaps for each observation. |
| `missing-comparison` | We could not compare these observations. |
| `no-source-change` | We detected no change in the scanned sources. |

An invalid edition returns null. Missing, copied, reversed or nonadjacent handles and failed authority checks give the same missing comparison. This result carries no observations. A change with no supported feature never becomes “no source change.”

- Show `earlier.observedAt` and `later.observedAt` as observation times. Preserve UTC microseconds. Neither time dates the link or proves when code served traffic.
- Each `features` row represents one permanent identity. Display the exact names as plain text. Keep the two Product revision numbers secondary. For **Add source** (1) and **Import video** (2), say “The same feature had different names in these observations.” A null side means no supported link on that side. Never infer addition, removal or a rename from a missing side. Never join rows by name.
- Each evidence pair describes a page whose own source changed (`page`) or which imports changed code directly or indirectly (`dependency`). The page link came from an owner description (`owner-described`) or a checked page link (`verified-link`). Repeated evidence pairs appear once. Neither proves feature behavior.
- Explain `ambiguous` as several possible features. For `link-unknown`, the link or display name could not be established safely. For `no-edition-link`, no supported feature link was found for this edition. `link-limit` and `trace-limit` mean the comparison reached a limit. `page-unknown` and `no-page-path` mean a page or a path to it could not be established. `uncertain-imports` and `stylesheet` flag possible gaps in source tracing.

Only the confirmed label is free text. The service withholds labels resembling source paths, long digests or UUIDs. Keep identifiers, publication records, credentials, source paths and original comparisons private. All states keep deployment, behavior and links at publication unknown. Owner intent remains unassessed. Do not offer work, decision review or deployment actions.

## Local evidence

The [PostgreSQL test](../../lib/build/publication-summary.db.test.ts) used the existing publication fixture, simulated sign-in, synthetic releases and a disposable PostgreSQL 17.10 cluster. The reader reloaded the earlier observation after rollback with current Product reads revoked and admission closed. It matched the two names by permanent identity. Equal names on different identities remained separate. An ambiguous Estio link left the Substo result unchanged.

The first run expected the later name to remain visible on the earlier side of the rollback comparison. That expectation was incorrect. The unchanged page retained an older source revision. The rollback pair lacked the preceding scan needed to verify that revision. The other side had a stale link. The corrected test requires two gaps and no feature. The original pair still returns both names.

The [contract tests](../../lib/build/publication-summary-api.test.ts) checked strict rejection and a standalone browser bundle. The service tests also covered omitted links, identical sources, missing handles, impersonation, repository replacement and access loss during a lock wait. No job or memory event appeared.

Run the [private archive procedure](../2026-12-19-dearbuild/combined-checks.md) under the local typecheck gate with only the current private Prisma client. Use an empty home, dummy database URLs and blocked fetch. Include `lib/build/publication-summary*.ts`, `lib/build/publication-map*.ts` and `lib/build/release-impact-*.ts` in strict TypeScript with no emit or incremental output.

```zsh
node --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-timeout=90000 --test-reporter=tap \
  lib/build/publication-summary*.test.ts lib/build/publication-map*.db.test.ts lib/build/release-impact-preview.test.ts
```

All 37 tests passed with zero skips on Node 26.6.0. Strict focused TypeScript and Git whitespace checks passed. Prisma 6.19.2 retained the existing unrelated `SetNull` warning. The four tested TypeScript files matched the candidate byte for byte. Concurrent edits to unrelated browser tests and guides were outside this check. No real sign-in, UI, live service, shared database, full build or deployment ran.

## Combined verification

The combined candidate at `cc276882` passed 67 tests with zero skips and focused strict TypeScript. The run used an isolated copy of the committed tree and a private Prisma client. Add the following suites to the command above to repeat the wider check.

- `lib/build/review-publication-admission.db.test.ts`
- `lib/build/release-evidence.test.ts`
- `lib/build/release-ancestry.test.ts`

The tests used local Git repositories and disposable databases. A supported historical link identifies possible impact. It does not show which release served a request or what the feature did.
