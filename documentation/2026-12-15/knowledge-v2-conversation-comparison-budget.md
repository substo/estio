# Scheduled conversation comparison budget

15 December 2026. Local verification for Phase 5.4. The [production check](knowledge-v2-conversation-import-live.md) stopped at `list_outline`. It needed 5,121 bytes with 2,052 bytes left. Collection had returned 33 turns, including 10 user turns and 49,555 bytes of turn text.

## Reproduction and fix

On the original code at `1b2a5b9f`, the synthetic conversation had the same counts, byte total and maximum turn size. The real collector saved all 33 turns in one batch. The real CLI adapter, broker and PostgreSQL stopped on the last `read_thread` page before the outline. That page needed 4,316 context bytes with 1,098 left. The fixture reproduced the same context stop at a different read.

The collector used raw text bytes plus a fixed turn cost. The broker charged serialized page results after the native prompt. Those results include escaped text, part IDs and cursor metadata. PostgreSQL also returns the full source for cross-part redaction. The device endpoint strips it before the broker sees the page.

Companion 85 estimates serialized evidence size, targets 40,000 bytes per batch and allows a full exchange up to 56,000 estimated bytes on its own. It keeps whole exchanges and sends the source position after the last selected exchange. The conversation prompt omits instructions for setup, pasted text and Library intake. Later pages omit the repeated read head. The broker and database keep their existing limits and coverage checks. The hosted watch reports context exhaustion and oversized exchanges separately.

## Verification

The disposable regression used PostgreSQL 17.10 and pgvector 0.8.0, a sanitized heartbeat, a synthetic Git repository and a fake Codex CLI. The CLI used the real native adapter and Unix-socket MCP tools. The real job worker and device commands recorded completion and failures.

- Three batches read 18, 15 and 2 turns. The last batch carried one 45,000-byte exchange. Each finished the outline, search, related section read and coverage receipt. They retained 24,716, 34,699 and 8,660 context bytes after completion, respectively.
- The broker exposed every source part in order. The first comparison saved one exact-quote proposal. The hosted watch advanced only after successful comparison. It queued the next two passes with the normal spacing. The unchanged replay created zero comparison jobs or duplicate proposals.
- The broker rejected an oversized related section and the watch reported the context stop. The next check used the same saved position and compared the same evidence once. Collection rejected a whole exchange over its limit and kept the cursor. Missing checkout approval, stale checkout approval and revoked membership blocked the relevant device operations.
- Every comparison used the 96,000-token, 300-second unit and zero paid allowance. The test recorded zero paid usage. The disposable routing suite, 91 focused tests, strict changed-module TypeScript and diff checks passed.

## Release handoff

The release owner integrates this commit into `release/studio-go-live` and deploys its clean canonical tip with `PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh`. Update the idle paired Mac to `studio-companion-85` with its existing pairing. The wire contract remains compatible with 84. The new batch sizing and native prompt require 85. The fix needs no migration. Verify the next scheduled check from its saved position.
