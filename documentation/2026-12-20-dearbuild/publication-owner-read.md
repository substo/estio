# DearBuild 4.5d4 · Read one historical comparison as the pilot owner

Local candidate on `test/dearbuild-phase-1`. The [Product memory POST](../../app/api/build/product-memory/route.ts) now has one private comparison action. It stays unavailable without separate server setup. No browser calls it yet. The [lookup-only trial](owner-lookup.md) still allows only `read`, `overview` and `preview`.

## Handoff for the optional Product reader

Keep the control hidden without an explicitly supplied reader. Use the existing Workspace access boundary and its same-origin Product memory request. Send only this JSON to `POST /api/build/product-memory` with no query or custom selectors.

```json
{"action":"publication-summary","edition":"estio"}
```

Use exactly `estio` or `substo`. Keep requests under the Workspace session and the reader lifetime. Reject redirects. Disable caching. Keep the reader identity stable across renders. Follow the [dialog contract](publication-summary-view.md) and [rollback journey](publication-summary-journey.md).

| Response | Reader behavior |
| --- | --- |
| 200 | Validate the entire reply with `publicationSummaryFor(edition)`. Supply `{ kind: "summary", value }` only for a valid result. |
| 200 with `missing-comparison` | Show the missing state without dates or features. An observation can be absent, unreadable, invalid or outside the selected sequence. |
| 401 or 403 | Close access across the Workspace immediately. If the reader remains mounted, return `{ kind: "denied" }`. Apply even a late denial. |
| 400, 404, 503, invalid reply or network failure | Clear old details. Report unavailability. Never substitute another pair or retain an earlier result. |

Clear results on edition changes. Ignore obsolete successes. Treat the [summary](publication-summary.md) as possible source impact only. It cannot establish deployment, behavior, links at publication or owner intent. Do not start work or change a decision.

## Authority and server selection

The [reader](../../lib/build/publication-owner.ts) requires normal mode and the existing `DEARBUILD_OWNER_MEMORY_ENABLED=1` gate. This switch also enables normal memory operations. Keep it off for the first lookup trial. A disabled memory route returns 404 after its existing entry checks.

The reader checks the Estio apex origin, proxy headers and active original Clerk session. It reuses the issued POST actor and [owner checks](../../lib/build/owner-lookup.ts). Before body streaming, it records the Estio administrator row version and unrevoked pilot OWNER membership version. The database releases its locks before the body read. Only the comparison consumes this extra check or its failure. Without valid setup, other memory actions incur no extra owner query.

The reader checks the same account, membership, headers and session after parsing and again after reading. The last check runs independently for missing history and success. A changed binding gives 403. The server cannot detect revocation hidden from request authentication or changes after the last check. An idle dialog receives no automatic notice. The route relies on [trusted proxy forwarding](saved-comments-proxy.md). It adds no raw socket binding.

The server requires all four private inputs. Never place values in client configuration, requests, responses, prompts or logs.

| Server input | Requirement |
| --- | --- |
| `DEARBUILD_PUBLICATION_EARLIER_ID` and `DEARBUILD_PUBLICATION_LATER_ID` | Two distinct lowercase UUID v4 values selected in order from an independent retained inventory. Both editions use this pair. |
| `DEARBUILD_PUBLICATION_KEY_ID` | The shared seal key ID for both records. Use 1–48 ASCII letters, digits, underscores or hyphens. |
| `DEARBUILD_PUBLICATION_KEY` | A dedicated 32-byte random HMAC key encoded as 64 lowercase hexadecimal characters. |

Absent, malformed or changed configuration gives 503. The adapter rejects exact reuse of configured Build worker, external reporting and association keys. It cannot prove randomness or detect reuse elsewhere. Both records must verify with one key. A pair across key rotation stays unavailable. Preserve old keys separately. HMAC verification requires secret material that can also sign. Restrict its custody accordingly.

The reader never chooses the latest observations. It uses [private history](publication-map-storage.md) and its existing login, permission, seal, repository and adjacency checks. Missing storage permissions cannot produce a comparison. No capture, grant, migration, key provisioning, deployment or release change accompanies this action.

## Local verification

Use the [private archive procedure](../2026-12-19-dearbuild/combined-checks.md) under the local typecheck gate. Start a temporary Git index from `acc45a95aefb9dbca44f96bd0e0d73f2c7666bb7`. Add only the six TypeScript files for this change. Use private Prisma packages. Generate the current and pre-project clients as in the archive procedure. Set `DEARBUILD_TEST_LEGACY_CLIENT` for the older memory compatibility check. Use an empty home, dummy database URLs, blocked fetch and disposable PostgreSQL.

```zsh
node --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-timeout=90000 --test-reporter=tap \
  lib/build/{publication-owner.db,publication-summary.db,publication-summary-api,owner-lookup.db,product-memory-api.db,review-history-api.db,review-note-features-api.db,feature-comments.db,routing-owner-status.db,subject-discussions.db,pending-decisions.db,product-memory-store.db,product-memory.db,product-memory,release-impact-preview,review-note-history.db,routing-owner-preview-api}.test.ts
```

Run strict TypeScript with no emit or incremental output. Include the route and the `lib/build/` patterns `publication-owner*.ts`, `publication-summary*.ts`, `publication-map*.ts`, `owner-lookup*.ts` and `product-memory-api*.ts`.

The [POST fixture](../../lib/build/publication-owner.db.test.ts) uses simulated sign-in, synthetic releases and three retained observations. The original pair returns **Add source** and **Import video** after rollback. Substo returns **Browse library**. The fixture checks missing evidence, damaged seals, host and permission mismatches, session changes, revocation and membership replacement. It compares stored data before and after reads. Changes to test authority and intentional damage occur separately from the reader.

Code tree `6d9c09389d1530af5fb2b6d8a8d19e2bf83ee195` passed **162 tests with zero skips**, focused strict TypeScript and Git whitespace checks. The first expanded run skipped the pre-project client check. The repeat included both private clients. Node 26.6.0 and PostgreSQL 17.10 ran locally. Prisma 6.19.2 retained the existing unrelated `SetNull` warning. This report followed the code snapshot. No live sign-in, shared database, full build or deployment ran.
