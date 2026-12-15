# Knowledge usage on a failed attempt

15 December 2026. Local implementation for Phase 3.4 and architecture §11.4. The earlier production audit found a refused comparison with a budget charge and no provider totals. Its historical receipt still has unknown usage. [Position and usage audit](knowledge-v2-position-and-usage-audit.md)

## What the receipt records

The companion sends the allowed provider, a safe native model identifier when reported, and reported input, cached input and output totals through the existing failure command. Cached input is part of input. The lease authority accepts the report only when the device can fail that current lease. The report carries no prompts, replies, evidence, tool output or provider errors. A failure saves no completion hash. An old companion can still send the original failure request.

The lease meter settles the failure before it saves observations. A token refusal uses the original remaining allowance even if the native report is absent, zero or higher than the allowance. Later jobs in the same continuation use the original charge. Jobs and subject Quality show reported totals and the token charge separately. A missing model or count stays unknown. Quality keeps its existing shared-source scope.

## Disposable verification

The fixture from `472cc0e6` submits 95,501 input and 500 output tokens on the 96,000-token lease. The 86,000 cached tokens count within the input. The device failure records those totals and exhausts the original allowance. It saves no completion, proposal or position change. The normal watch backoff and smaller exchange limit apply.

The scheduler then recovers 12, 16 and five turns. It accepts exactly 96,000 reported tokens in each reduced comparison. Four exact quotes go to Ask first review. Repeating the failure cannot update the closed receipt. Repeating the unchanged watch creates no duplicate work. Other checks cover the wrong worker, wrong or expired leases, disabled agent access, absent cache totals, malformed reports and explicit zero. A zero report on a token refusal still leaves its continuation with zero tokens. A stale revision still blocks finalization. Paid usage stays at zero.

The PostgreSQL 17.10 and pgvector 0.8.0 routing suite passed all 135 test cases and its SQL assertions. The 133 focused tests, strict TypeScript for changed entries and imports, and `git diff --check` also passed.

## Release requirements and limits

The release needs the forward migration `20261219270000_knowledge_v2_failed_usage` and the updated web app before the updated companion. The release owner owns the rollback rehearsal and deployment from the clean `release/studio-go-live` tip under the server lease. Use `PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh`. Update to Companion 89 after the server rollout to collect observations on new refusals.

These checks use synthetic CLI streams and a disposable database. Live provider reporting, signed-in Jobs and Quality rendering, and the natural production retry still require verification. A CLI may omit its model or fail before it emits a usage event. The normal lease-expiry path cannot recover observations that never reached the failure endpoint.
