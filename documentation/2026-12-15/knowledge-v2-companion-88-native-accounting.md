# Companion 88 scheduled comparison accounting

The disposable replay extends the Companion 87 recovery test. It uses the Codex JSONL parser, Unix-socket MCP broker, device queue, hosted watch handler and PostgreSQL scheduler. [Companion 87 recovery test](knowledge-v2-companion-87-comparison-recovery.md)

The fixture follows the failure recorded during the Companion 88 rollout. The runtime paths and migrations match release `756223ab` in local Git. [Companion 88 rollout](knowledge-v2-companion-88-live.md#scheduled-comparison)

## Accounting

- Codex `exec --json` emits one `turn.completed` usage record for this fresh invocation. It reports cumulative usage across model requests within that turn. Each tool completion is an item event. Cached input is already part of total input. Estio counts that input once, records the cached count separately and adds output once. [Codex JSONL emitter](https://github.com/openai/codex/blob/rust-v0.177.3/codex-rs/exec/src/event_processor_with_jsonl_output.rs), [Codex token accounting](https://raw.githubusercontent.com/openai/codex/rust-v0.177.3/codex-rs/protocol/src/protocol.rs)
- The wide run delivered 23 turns, eight user turns and 24,951 UTF-8 bytes. The largest turn was 2,659 bytes. The 36 successful calls included 17 searches, five section reads, four outline calls and three thread reads. Six proposal calls included two idempotent repeats. One coverage request completed staging.
- The synthetic terminal event reported 95,501 input and 500 output tokens, including 86,000 cached input tokens. It stopped before finalization at 96,001 tokens. PostgreSQL recorded no completion, no published proposal and no position change. The normal backoff applied.
- The broker's byte reserve is a conservative transport estimate. It still had about 6,000 context bytes at staged coverage in the wide replay. The injected token totals test the publication boundary. The exact live total and the next live model's tool choices remain unknown.

## Scheduled recovery

- The fixture grouped two adjacent user turns into one exchange. Seven whole exchanges in the failed batch persisted a three-exchange limit. A new handler read that limit from disk. The disposable scheduler resumed at the saved position after the test advanced its due time.
- Three successful batches covered 12, 16 and five turns. The exchange limits widened from three to six and then to twelve after saved receipts. The scripted retries used two searches each. PostgreSQL recorded 95,500 input, 86,000 cached input and 500 output tokens for each completion. This exercised the exact 96,000-token boundary.
- All 33 turns reached the broker in order. Four proposals retained exact quotes and entered Ask first review. An unchanged scheduled check added no comparison or duplicate proposal. Paid usage was zero.

No native usage parser defect was reproduced. The change adds regression coverage only and requires no deployment. The natural live retry remains the acceptance check.

`scripts/test-studio-ai-routing.sh` passed 135 tests and its SQL assertions on disposable PostgreSQL 17.10 with pgvector 0.8.0. All 29 focused tests, strict TypeScript for the changed test and its imports, and `git diff --check` passed.
