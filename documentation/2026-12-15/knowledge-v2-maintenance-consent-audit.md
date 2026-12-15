# Subscription permission for scheduled outline comparisons

15 December 2026. Release `756223ab`. Relevant work includes [ownership and team jobs](../knowledge-v2-architecture.md#113-personal-subscriptions-and-team-jobs), tracker 3.7 and 6.4.

## What the setting permits

[AI Settings](../../components/ai-settings/location-ai-settings-view.tsx#L143) describes team use of the member's Mac subscription for teammates' saved Knowledge pastes. The [routing service](../../lib/ai/routing-service.ts#L61) stores that decision with `studio_set_knowledge_subscription_optin`.

The [maintenance scheduler](../../prisma/migrations/20261219265000_knowledge_v2_maintenance_sections/migration.sql#L178) reads the same opt-in to select automatic outline comparisons. The [schedule command](../../prisma/migrations/20261219265000_knowledge_v2_maintenance_sections/migration.sql#L277) uses its timestamp for execution authority. The [authority checks](../../prisma/migrations/20261219263000_knowledge_v2_subject_maintenance/migration.sql#L226) check the same grant again. A decision maker who allows someone else's paste can therefore also enable scheduled comparisons on their own eligible subjects. The screen does not describe that second use.

The [existing database fixture](../../studio/tests/knowledge-phase6-maintenance-sections-assertions.sql#L21) grants only the paste opt-in. After creating sufficient changes, it expects a scheduled candidate, a queued comparison and a lease. This is a useful regression case.

## Live footprint

At 13:51 Cyprus time, a read-only aggregate check found six subject roots. Three met the change threshold, authorizer, shared subject, decision-maker and ready-device predicates. None had matching subscription consent. The candidate query returned zero rows. The database had zero current membership-bound grants and zero scheduled outline runs. No setting changed. These checks cover automatic outline comparisons only. The already opted-in conversation watch uses separate authorization.

## Acceptance for the correction

- Keep the existing paste permission limited to its stated purpose. Do not copy it into a new grant.
- Let an eligible decision maker explicitly permit and stop scheduled outline comparisons using their own subscription. Show the scope and quota effect.
- Confirm independent behavior with neither permission, each permission alone and both permissions. Manual comparisons retain their existing checks.
- Recheck the grant at scheduling, claim, read and completion. Revocation, removal and rejoining must invalidate old authority. A fresh grant cannot revive a stale lease.
- Preserve access restrictions, local-only behavior, daily scheduling, the change threshold, section continuation and zero paid fallback. Use disposable data only.
