# Conversation comparison with high read fan-out

15 December 2026. Local candidate from Knowledge v2 base `e24a6bbf`. The last recorded release is `4c91a9f7`. See [Companion 85 live evidence](knowledge-v2-companion-85-live.md).

## Reproduction and change

The disposable fixture uses 50 outline nodes, 49 approved Statements, escaped conversation text and queries with distinct and overlapping results. It runs the native Codex adapter with a simulated CLI, the Unix-socket MCP broker, device commands and the hosted watch handler. Companion 85 refused a search result of 13,516 context bytes when 3,538 remained. The live failure involved a different search result size and a different call sequence. The live call log records no overlap information.

Companion 86 reads the whole conversation batch before it spends context on related Knowledge. It removes transport and repeated display fields from comparison pages. Search returns three previews by default and up to four per page. A repeated hit or section can refer to an identical result already delivered in the same run. Each repeat still goes through the device. The native prompt uses the tool schemas supplied by MCP.

The comparison meters the serialized content, tool arguments, budget fields and call framing. It protects room for proposals and the final coverage receipt. A smaller search can clear its earlier context refusal. A refused full passage cannot satisfy a proposal or coverage receipt. The device and database still verify the lease, current revisions, exact quotes and all source parts before the watch saves its position.

## Verification

- PostgreSQL 17.10 and pgvector 0.8.0 ran three whole-exchange batches of 18, 15 and 2 turns. The first two comparisons each read six outline pages including a repeat, 12 search pages and three sections including a repeat. The 45,000-byte exchange used focused reads. The batches retained 8,172, 18,675 and 13,185 context bytes after their coverage receipts.
- A 23-turn batch contained eight user turns and 24,951 UTF-8 bytes. The largest turn was 2,659 bytes. An oversized related passage stopped completion and preserved the saved position. The retry started at the same position, compared all 23 turns and advanced once.
- The fixture verified the saved exact quote, whole-exchange boundaries, unchanged replay, stale checkout approval and revoked membership. Unchanged replay created zero comparison jobs or duplicate proposals. An oversized exchange preserved the position. All comparison jobs used the existing 96,000-token, 300-second unit and recorded zero paid usage.
- Focused tests also verified a smaller search after refusal, serialized escaped text, the full-read fence and the pre-dispatch allowance check.

The disposable routing suite passed 134 tests and its SQL assertions. All 73 focused tests, strict changed-module TypeScript and the Git whitespace check passed. The fixture used no live provider calls. No full build or push ran.

## Release order

Integrate the reviewed commit into `release/studio-go-live`. Companion 86 uses the existing capability fields and device commands. The disposable fixture also covers the older server response that repeats the read head. The change needs no migration.

Have the release owner start the idle paired Mac on Companion 86 and confirm readiness before the first schedule sweep on the new server revision. Only the release owner deploys the clean, freshly fetched canonical tip with `PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh`. Confirm that the next scheduled check completes from its saved position. Retain the active task checkout.
