# Companion 86 release gate

15 December 2026, Cyprus time. The recorded live base and the observed release tip were `4c91a9f7730cc70a119dbe206ab6db8af84a55ef`. The build candidate was `f182a75a4fed722120837970183f4c7850a323d5`.

## Release blocked

The deployed migration set still makes scheduled conversation review rows reference legacy Insights. A synthetic ordinary Knowledge v2 Statement has an approved head and full revision but no legacy Insight. The native adapter fixture read the full text, authority, citation IDs and current revision over the Unix-socket MCP broker. PostgreSQL accepted the exact-quote revision with prepared reading levels and accepted source coverage. The device's final job completion then failed with SQLSTATE `23503`, “Update target unavailable in subject.” The job failed, no review row was published, and the watch retained its saved position.

[The live-base trigger and foreign key](../../prisma/migrations/20261218100000_studio_knowledge_base/migration.sql) both require `studio_knowledge_insights` for `target_insight_id`. The [conversation completion function](../../prisma/migrations/20261218400000_studio_knowledge_agent_pilot/migration.sql) stores the target there. The newer v2 receipt path applies to source-item intake. Scheduled conversation comparison still uses the earlier completion path. Fixing this requires a compatible server-side Statement review write path. The current companion client cannot make that database transaction accept a v2-only target.

No push or deployment ran. The release owner must verify the corrected Statement revision path before promotion. Arrange an idle paired Mac and confirm Companion 86 readiness before the first schedule sweep on a corrected release. Only the release owner deploys the clean, freshly fetched canonical release with `PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh`.

## Other checks

- The application changes cover the Companion comparison runtime, native prompt and version. The device commands and capability fields are unchanged. The migration tree is `0aa2e3e2485697ba13618bea72c227e7b509fc42`. The Prisma schema blob is `faebd4de41e4f1586bb1a96be3250dded0b2fd42`. Both match the release base.
- The broker rejected an early outline request and recovered after ordered thread reads. The replay covered capped search pagination, overlapping results, complete sections, stale target revisions, altered quotes, revoked membership and malformed receipts. The 18-, 15- and 2-turn batches retained 7,769, 18,271 and 12,782 context bytes. The 23-turn replay kept its position through a context refusal and advanced once after a successful retry.
- A simulated native result with 96,500 tokens exceeded its existing 96,000-token allowance. It failed with `knowledge_token_limit` before the device received `complete_intake`. PostgreSQL kept an empty final receipt. The watch preserved its position. The disposable fixture recorded zero paid usage.
- Forty-five focused tests, strict changed-module TypeScript and both standalone startup tests passed. The disposable PostgreSQL 17.10 and pgvector 0.8.0 routing run passed 134 tests and its SQL assertions. After diagnosing the broker replay, that test and the remainder ran against the same disposable migration chain. The broker test reproduced the release blocker.

## Build and handoff

One clean `npm run build` passed in 4 minutes 43 seconds. It used release public settings and a loopback database placeholder. Build `J1lgAs9A2p6_B8ZIUDCmS` generated all 110 static pages. Next skipped type validation. The separate strict check passed.

The shared volume had 26,333,421,568 bytes free at startup, above the 22,884,901,888-byte startup threshold. The lowest two-second sample was 18,539,798,528 bytes, above the 10 decimal GB companion floor. The final sample was 20,681,515,008 bytes.

The previous preview `V-fFMbORYdyWwccBwpqTt` remains at `/private/tmp/estio-companion86-gate.dIPPj1/previous-companion85-next`. Its build ID and file identity matched after the move. Keep the active task checkout for the release owner. Production, the canonical checkout and live devices were untouched.
