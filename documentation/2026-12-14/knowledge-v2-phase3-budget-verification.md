# Knowledge Phase 3 budget verification

## Scope

- [Paid limits migration](../../prisma/migrations/20261219242000_knowledge_v2_paid_limits/migration.sql) uses the existing Location budget row and paid usage ledger. Studio text and CRM synthesis share the same reservation lock. UTC rollover retains unresolved holds. Location admins grant paid fallback separately from saving a key, route or cap.
- [Run limits migration](../../prisma/migrations/20261219243000_knowledge_v2_run_limits/migration.sql) gives each Knowledge agent run eight active hours and 12 million tokens. Leases have a five-minute and 96,000-token ceiling. Retries reuse their allowance. Conversation children under one watch token and the text and slides from an import share usage.
- The companion receives the allowance at claim and returns remaining context and time with tool results. The collector keeps whole exchanges. A paste commits its checkpoint and usage receipt together. A lost completion reply can replay the same receipt. Jobs show execution and usage with a reason when a unit stops.

## Verification

- The disposable PostgreSQL 17.10 and pgvector routing suite passed. It includes [paid dispatch](../../studio/tests/knowledge-paid-budget-assertions.sql), [concurrent Studio and CRM synthesis reservations](../../studio/tests/knowledge-paid-budget-race.sh) and [Knowledge checkpoint and continuation accounting](../../studio/tests/knowledge-run-budget-assertions.sql).
- 206 targeted simulated-provider and rendered Settings tests passed. They cover absent usage, reported zero, expiry, insufficient context, over-limit usage, a whole exchange before an oversized one, and lost replies. The existing routing suite also exercises actor, Location and grant isolation.
- The changed-file TypeScript check found no diagnostics in changed files. Its imported files produced 13 diagnostics also present with the base sources and current generated client. The whole-project check remains part of integration. `git diff --check` passed.

## Integration limits

- Native subscriptions cannot guarantee a hard provider-side token cutoff inside one CLI turn. Studio bounds the submitted context and duration, checks reported totals before publication, and charges the reserved token allowance when usage is unknown. A single exchange above the supported envelope reports its size and holds its cursor. Model-specific context discovery belongs with the adapter work.
- The current Jobs view shows the stop reason. There is no separate budget-stop notification. Unknown API cost stays held. The original CRM attempt cannot dispatch again on the same synthesis job. A dedicated CRM hold reconciliation screen remains outside this change.
- A companion must advertise `knowledgeAgentBudgetVersion:1` before it can claim new Knowledge jobs. Verify the coordinated upgrade and resume on a signed-in Mac.
- The signed-in desktop, mobile and keyboard checks, integrated build and production rollback rehearsal remain open. No live model calls or production operations were used.
