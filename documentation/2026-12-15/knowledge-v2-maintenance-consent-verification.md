# Scheduled outline comparison permission

15 December 2026. Local implementation for tracker items 3.7 and 6.4. The [consent audit](knowledge-v2-maintenance-consent-audit.md) records the release behavior that prompted the change.

## Behavior

AI Settings has a separate control for scheduled Knowledge outline comparisons in both editions. It names the current Location and explains whose subjects, Mac and subscription quota the grant covers. A current Knowledge decision-maker can grant access for their own account. The same account can turn it off after a role change if it remains a member. The grant starts off. Paste sharing and conversation watch keep their own permissions.

The [forward migration](../../prisma/migrations/20261219271000_knowledge_v2_maintenance_subscription/migration.sql) binds the grant to the Location, edition, account and current membership. The scheduler reads the grant ID with the candidate and passes it to dispatch. The device command checks the grant under lock before claim and on active lease operations. The existing maintenance authority also checks it when a pending decision is opened or applied. A revoke, replacement membership or fresh grant invalidates the old run. Queued and pending runs admitted under the paste permission become stale. The database retains the stored runs, evidence and historical receipts. Exact completion replay acknowledges a receipt without applying another change.

The existing daily limit, material change threshold, section continuation and manual comparison rules still apply. The author's Mac follows the eligible subscription order. The scheduled job has zero paid allowance. An attempt that lost permission before it produced an outcome does not consume section coverage or a material-change attempt.

## Verification

- Ran `scripts/test-studio-ai-routing.sh` once with disposable PostgreSQL 17.10 and pgvector 0.8.0. All 135 TypeScript tests and the SQL assertions passed.
- The [small-subject fixture](../../studio/tests/knowledge-phase6-maintenance-assertions.sql) checked all four combinations of paste and outline consent. It checked the other edition, Location and account, stale candidate dispatch, legacy claim, revoked leases, failed usage reporting and manual maintenance with both grants off.
- The [large-subject fixture](../../studio/tests/knowledge-phase6-maintenance-sections-assertions.sql) checked section continuation, incomplete evidence, stale pending decisions after membership rejoin, legacy pending decisions and exact completion replay. The disposable suite also exercised paste routing and scheduled conversation collection.
- Passed 18 focused Settings, routing and companion tests. Strict TypeScript passed for the changed entries and their imports. `git diff --check` passed.
- Used a synthetic browser fixture for the shared Settings view. At 390 px, Tab reached the outline control. Enter granted permission and Space revoked it. Requests targeted the outline permission and the paste state stayed on. The scope and quota were available in the button description. At 1280 px, a populated view showed the disabled control and explanation for a regular member and an impersonated session.

## Handoff

Keep the task checkout active. The parent owns tracker updates and integration. The release owner owns the combined rollback rehearsal, full build and signed-in verification on the canonical release workflow.
