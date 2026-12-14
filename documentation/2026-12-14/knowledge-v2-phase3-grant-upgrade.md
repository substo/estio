# Phase 3 review — Subscription permission during upgrade

**Fixed locally, 14 December 2026.** The upgrade in local commit `7132028f` could attach a prior team subscription grant to a new membership. This issue concerns grants recorded before migration `20261219241000`. The original [routing tests](../../studio/tests/knowledge-route-permission-assertions.sql) exercised removal and rejoining after that migration. The old release exposed the setter in SQL. A repository search found no TypeScript caller on `da9a59c1`. Production grant counts are unknown.

## Reproduction

I ran a focused check on disposable PostgreSQL 17 with TCP disabled. I used the CRM fixture tables, Studio schema, fixture membership writers and the original actor lock. I loaded the old grant table and setter from [autonomy admission](../../prisma/migrations/20261219216000_knowledge_v2_autonomy_admission/migration.sql). I applied the grant-related prefix of [route permissions](../../prisma/migrations/20261219241000_knowledge_v2_route_permissions/migration.sql) through `studio_knowledge_subscription_admits`. This was a targeted check of those definitions. It did not repeat the entire routing suite.

1. Use UTC. Create one requester and two other members in a synthetic Location. Both other members opt in using the original setter.
2. Remove one of those memberships and recreate it with the same account. Verify a new role ID. Keep the other membership unchanged.
3. Apply the upgrade. Check each subscription against the requester. The new membership began 23 ms after the grant in the last run. Both accounts were admitted. The upgrade joined the prior grant to the current membership by account and Location alone.
4. As a control, leave the old grants unbound in the disposable database. The owner list was empty and the replacement membership was denied. A fresh explicit opt-in allowed the request. Removing and recreating that membership again denied it.

## Required regression

Preserve the old records. Grant no new access when continuity of membership cannot be proven. Check the owner list, Settings state and actual claim before and after a new explicit grant. Include revoked and absent memberships. Keep the original requester's own jobs working. Run the upgrade fixture before the new migration and the admission assertions after it. Keep this release on hold until the regression passes.

## Verification after the correction

Commit `7a0f767b` keeps the historical records unbound. The owner must grant permission again before team use. I found a second issue in the test. The fixture used the ID returned by a view trigger that creates the actual ID in the underlying table. The returned ID was null. The member intended to leave still had one membership.

Commit `22bf491c` reads the persisted ID, checks that removal leaves zero memberships and verifies that rejoining produces a different ID. A disposable PostgreSQL 17 check then found zero memberships for the departed account and zero bound grants out of four historical records. The replacement member could supply a subscription only after a new grant.

The full `bash scripts/test-studio-ai-routing.sh` run passed on PostgreSQL 17.10 with pgvector and live evaluation disabled. It included the [corrected fixture](../../studio/tests/knowledge-legacy-grant-fixture.sql), [claim checks](../../studio/tests/knowledge-legacy-grant-assertions.sql) and [interruption test](../../studio/tests/knowledge-recovery.test.ts). No production data was used. The signed-in Settings check remains part of acceptance.
