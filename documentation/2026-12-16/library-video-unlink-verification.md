# Library video unlink verification

## Scope

Unlink in subject settings revokes all direct destinations for the item in that subject. Unlink on the Library item revokes the selected destination. The source leaves the active list after the final link to that subject is removed.

The migration carries earlier subject detachments into destination revocation. A fresh confirmation through the subject and topic picker can restore the selected path. Replaying a prior confirmation leaves its revocation in place.

## Local checks

- The Chrome fixture uses the real controls with stubbed commands. It checks keyboard use, focus return, stale previews, retry feedback, explicit allowance renewal and picker confirmation at 1280 × 800 and 360 × 667.
- Disposable PostgreSQL 17 checks passed for revocation, queued and leased jobs, saved Knowledge and citations, unrelated destinations and deliberate re-linking. A separate upgrade fixture used the previous unlink command first. The migration kept that unlink revoked after a different destination was confirmed.
- The database reader test verified the Library destination list, subject Sources and subject count after each fresh read. It covered a legacy registration, a waiting destination, unlink, receipt replay and a fresh confirmation.
- The changed-module TypeScript check and Git diff check passed. The test runs use synthetic evidence with live model flags off. Signed-in acceptance, the full release build and deployment are outside this run.
