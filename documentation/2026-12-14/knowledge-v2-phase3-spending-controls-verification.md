# Knowledge Phase 3 spending controls

AI Settings has optional token and active-time limits for Knowledge agents and hosted synthesis. It also has a per-run paid cap for hosted synthesis. The built-in limits still apply. A cap of $0 blocks paid synthesis.

Jobs → Review AI outcomes uses the existing usage ledger for hosted synthesis. Managers record a confirmed charge or zero with provider evidence. A separate action authorizes a new summary refresh. The original paid dispatch remains fenced.

## Verification

- The [routing suite](../../scripts/test-studio-ai-routing.sh) passed on disposable PostgreSQL 17.10 with pgvector 0.8.0. The [spending assertions](../../studio/tests/knowledge-spending-controls-assertions.sql) exercised lower limits at dispatch and publication, old Settings submissions, unknown holds, lease expiry, replay, manager demotion, realm and Location isolation, and retry and refresh guards.
- The [reservation and review races](../../studio/tests/knowledge-paid-budget-race.sh) used concurrent database sessions. Studio and CRM synthesis competed for one reservation. Two managers competed to settle one hold at the same version. Each race admitted one winner.
- The [paste recovery test](../../studio/tests/knowledge-recovery.test.ts) verified a Settings limit, a lost completion reply and explicit renewal. It recovered 3,300 numbered records in 14 sections with 14 usage receipts and zero API charges.
- 64 focused tests passed. They covered rendered Settings and Jobs, route and command contracts, and simulated synthesis dispatch. The changed-module TypeScript check and `git diff --check` passed.

## Integration limits

- A provider can report usage after a turn finishes. Studio checks the reported amount before publication. Review preserves unknown charges until a manager has evidence. The review does not query provider invoices.
- The new controls cover the existing Knowledge agent allowance and hosted synthesis. Paired Mac text summaries keep their existing subscription execution limits. Paid hosted synthesis still uses the existing $0.01 minimum reservation.
- Signed-in UI acceptance, the full build and release checks remain for integration. Verification used synthetic data and fake transports.
