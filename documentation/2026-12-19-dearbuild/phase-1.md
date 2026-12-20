# DearBuild phase 1 integration log

## Task 1.1 — Worker diagnostics and inventory

Local review accepted commit `083627ac94c552cdbe251f5af06511ef98475e85` on `t3/build-worker-safe-preflight`. Its source parent is `bff199e2`. The branch and clean checkout remain available for the combined candidate. No release merge or deployment occurred.

The diagnostic modes exit before the worker creates checkpoints, starts conversation loops or claims jobs. Unknown combinations exit with code 2. A dry run reads local source only. An explicit map update requires the reviewed commit and sends a single reconcile request. The API handles that request separately from the worker poll. Inventory time does not establish worker availability. An uncertain reply needs reconciliation before retry.

The orchestration review checked the entry point, scan rules, target checks, response handling and server dispatch. It found no blocking issue in this scope. The focused run passed 33 tests with zero skips.

```sh
NODE_ENV=test DATABASE_URL=postgresql://127.0.0.1:1/dearbuild_test node --import tsx --test lib/build/worker-diagnostics.test.ts lib/build/build.test.ts lib/build/t3.test.ts lib/build/cli.test.ts lib/build/conversations.test.ts
```

A credential-free CLI check in the task checkout refused inventory with exit 1. The mixed arguments `--inventory --once` returned exit 2. The task diff passed whitespace checks. A Git tree comparison with the planning commit `b9a8bdb2` found no conflicts. There was no build cache to reclaim.

The implementation agent also reported a matching disposable inventory of 2,424 files, 161 page files and 9,127 imports. Those are fixture counts. Live inventory, server authentication, T3 execution and LaunchAgent recovery remain unverified. Keep execution disabled during diagnostics. Task 1.5 owns deployment of the worker configuration after pending work and approvals are checked.

## Independent map correction

Task 1.6a covers the [baseline Settings failure](baseline.md). It can run independently because it changes how existing Settings routes appear on the map. The remaining 1.6 inventory reconciliation still depends on 1.3 and 1.5.

## Task 1.3 — Edition scope

Local review accepted `afb83a78` on `t3/dearbuild-edition-scope`. Forty product-map, host-brand and routing tests passed. A read-only local scan with one synthetic job per page produced 161 linked jobs for 161 page sources. Checks covered shared Studio Library, Contacts and Team settings, plus Estio-only Properties, Build and WhatsApp settings. These are source classifications. They do not establish an individual Location's permissions.

For the product guide at integration, replace the earlier one-app-per-product rule. Estio and Substo both offer CRM and Studio. The Product list honors explicit edition scope, host route policy and direct work evidence. Shared entries appear under either edition. Unknown entries remain searchable with no edition filter. Keep existing names and work links.

## Task 1.6a — Moved WhatsApp settings

Local review accepted `ae444f7b` on `t3/fix-whatsapp-settings-product-map`. The classifier now recognizes the WhatsApp integration and its children as CRM settings. Shared settings and similarly named siblings retain their previous classification. The original failing assertion is intact.

## Combined fixture before the new workspace lands

The orchestration check used a disposable archive of `083627ac` with the two features files from `afb83a78` and the two experience files from `ae444f7b`. This preserves the three disjoint changes without merging branches. The fixture used the release checkout's linked dependencies and the loopback placeholder from the [baseline](baseline.md).

```sh
node --import tsx --test lib/build/*.test.ts lib/auth/host-brand.test.ts lib/auth/estio-public-site-policy.test.ts lib/auth/host-routing-policy.test.ts 'app/(main)/settings/integrations/whatsapp/whatsapp-routes.contract.test.ts'
```

All 126 tests passed, with zero skipped. The temporary fixture was removed. Both task checkouts are clean and retained for integration. No production service or database changed.

A separate check of `lib/auth/substo-crm-isolation.test.ts` reproduced two failures on both the unmodified source and 1.3. The generic assertion expects a specific first statement in the AI settings action. The generation-source store calls requireVoiceManager downstream. The push-subscription harness lacks a stub for ./targets. Both checks remain unresolved outside this product-map change. No authorization test was weakened. Repeat the combined checks with the private workspace before 1.4.

Task 1.6b covers the offline comparison of synthetic Atlas and Build page metadata. Live import, reconciliation and worker activation remain separate.

## Task 1.2 — Private entry and combined local candidate

Local review accepted `75cedc99` on `t3/dearbuild-entry-routes`. See [route acceptance and release limits](../2026-12-19/dearbuild-1-2.md) for the agent's desktop, phone, typed module and host checks. The new operator pages and the two old redirects require an Estio administrator without impersonation. The operator API also checks the host. Worker endpoints still require the worker credential. Public websites cannot claim the reserved path.

The local test branch `test/dearbuild-phase-1` contains `0ad2054d`. It combines tasks 1.1, 1.2, 1.3 and 1.6a, retains both sets of route assertions in the overlapping test file and corrects the edition guide. The release branch and shared checkout did not change. The four task checkouts remain available for integration. The entry checkout has no compiler output to clear.

The following local run passed all 158 checks with no skips. This test selection excludes the two previously recorded baseline isolation failures. No live login or database was used.

```sh
NODE_ENV=test DATABASE_URL=postgresql://127.0.0.1:1/dearbuild_fixture node --import tsx --test --test-concurrency=3 lib/build/*.test.ts lib/auth/{host-brand,host-routing-policy,estio-public-site-policy}.test.ts lib/website-redirects/{editor-path,policy}.test.ts lib/website/{action-authority.test.ts,knowledge-publication.test.tsx} components/app-shell/app-shell.test.ts 'app/(main)/settings/integrations/whatsapp/whatsapp-routes.contract.test.ts'
```

A fresh source scan linked one synthetic job to each of 161 page sources. It identified two DearBuild pages, both Estio-only, and no legacy Build page sources. This check also covered the Library, Contacts, Properties, Team and WhatsApp routes. It did not load persisted historical nodes.

**Follow-up for 1.6.** The current reconcile operation marks removed files stale. The snapshot and app map still include old page records. Rehearse a populated pre-move map with the old Build and Design screens. Preserve historical links and decisions. Show each active screen once, exclude removed screens from new reviews and verify an unchanged second scan. Check site slug and redirect collisions before release. Live authentication and an owned full build remain outstanding.

**Next dependencies.** Task 1.4 uses this candidate for queue and worker status. Task 2.1a can proceed independently on the same candidate. It owns additive schema and disposable migration evidence only. Keep the second project disabled until 2.1b scopes reads, writes, API authorization, claims, cache keys and credentials and passes isolation tests.

## Task 1.6b — Offline comparison

Reviewed `1465ec4d` from `t3/dearbuild-atlas-comparison` and included it in local candidate `5464af2c`. See [comparison contract](atlas-comparison.md). All 168 combined checks passed with zero skips using the 1.2 command. This includes the Settings correction absent from the task base. The two unrelated isolation tests were outside this selection.

A second check projected old page metadata from Git revision `3b7c7ee7` with synthetic identifiers. It compared those paths and routes against a fresh source scan of `5464af2c`. Of 161 historical pages, 159 kept their identities. The old Build workspace and Design screens were missing. The two DearBuild screens appeared as additions. Reversing the historical input order gave the same report. This was an offline check with no access to the private Atlas database.

Both the source path and public route changed for these two screens. The comparator cannot prove a move from either identifier here. Task 1.6c covers explicit links for the two known replacements and excludes removed pages from automatic review. Keep unknown moves for human review. Live import, persistent worker setup and reconciliation remain separate.

The task checkout was clean and had no compiler cache. It remains available for integration. No service, live record or release changed.

## Task 1.4 — Execution queue, worker and inventory

Reviewed `82ba52b9` on `t3/dearbuild-status-ux`. Added it to the local test candidate as `fa1711bf`. [Status acceptance](../2026-12-19/dearbuild-1-4.md) records the agent's synthetic browser results. An enabled execution queue does not prove that the Mac is available. The heartbeat ages out at two minutes. A successful inventory can remain unchanged for a day or more. After a failed refresh the queue action remains unavailable until the server confirms the state.

Review correction `527e2b29` aligns the pause wording with the server heartbeat and T3 execution code. Pausing requests a stop at the next task heartbeat. T3 may continue until interrupted. The start message now names the linked conversation. No execution behavior changed.

The combined command above plus `'app/(main)/dearbuild/status.test.ts'` passed 173 tests with zero skips before and after the wording correction. The status tests cover missing and future readings, expiry, unconfirmed refreshes and pending blockers. The two unrelated baseline isolation tests remain outside this run. No full build or real service action occurred. The status checkout remains clean for integration with no compiler output to reclaim.

Task 1.5 uses this candidate for an isolated worker recovery and rollback rehearsal. The workspace snapshot limits jobs to the newest 200. It cannot certify the absence of pending work. Check all jobs, conversations, approved actions and unresolved leases before any activation.

## Task 1.6c — Previous screens and daily review

Reviewed `ac6fcf1c` from `t3/dearbuild-map-reconciliation` and included it as `e0a611cf`. The two known moves keep [historical links](retired-pages.md) between their previous and current records. The scanner can restore a returned file under its original ID. Daily reviews skip removed targets. Existing manual approvals and curated links remain on the original records.

The original database test used the pre-project workspace schema. Combined check `fd185384` adds the talk and project migrations to the fixture. The [Phase 2 log](phase-2.md) records the combined database and client results. Both task checkouts remain clean and unpublished. Neither had build output to reclaim.

Task 1.6d will turn the [comparison](atlas-comparison.md) into a preview of selected historical observations. Use explicit identifiers, source dates and a fixed scan revision. Show uncertain dependencies and unresolved identities. Keep the preview offline. Any later import requires separate review and a project-scoped destination.

## Task 1.5 — Worker recovery and the startup gap

Reviewed `99a6608e` on `t3/dearbuild-worker-recovery`. Added it to the local test candidate as `cd5bb76c`. Repeated all seven Python recovery tests and six worker diagnostic tests. The [recovery rehearsal](worker-recovery.md) used a temporary home, simulated contact, simulated launchctl and an isolated PostgreSQL 17 backend. It checked the full ledger beyond the UI limits, prepared a disabled preflight configuration and restored the original bytes and mode.

A clear report can become stale before startup. The normal worker starts conversation, usage and release loops independently of the queue. A queue pause does not stop these loops. The recovery command refuses activation even with a clear report. The live LaunchAgent state remains unknown.

| Follow-up | Acceptance |
| --- | --- |
| 1.5b | Recheck the project ledger inside the transaction that consumes a short-lived, single-use owner authorization. Require an exact revision, configuration, worker identity and separate stopped-writer confirmation. A late job, conversation, outstanding action or second start must fail safely. Exercise this step without any production caller. |
| 1.5c | After the shared project boundary and 1.5b pass review, check authorization at each service operation. Cover poll, conversation relay, actions, usage, watches, claims, inventory and retries. Verify revocation, restart, expiry and post-admission changes. Preserve diagnostic-only modes and handle old writers explicitly. |
| Live acceptance | Check actual service ownership, stopped processes, server revision, authenticated connectivity and inventory under separate authority. Require explicit permission for any service change. Keep merge and deployment authorization separate. |

## Task 1.6d — Selected Atlas evidence

Reviewed `1c061752` on `t3/dearbuild-atlas-preview`. Included it as `7c0e3071`. Repeated the [documented example](atlas-preview.md). Both observations stayed pending. The duplicate selection counted once. There is no import command.

A separate offline check projected 161 historical page paths and routes from Git revision `3b7c7ee7` with synthetic IDs. The new scan of `7c0e3071` contained 2,432 files and 161 page sources. Two selection batches kept all 161 observations pending. Reversing the inputs gave identical results. The preview matched 159 identities, flagged six observations with uncertain imports and reported the two old Build routes missing. Both DearBuild replacements were additions. The [explicit history links](retired-pages.md) handle those moves separately. No private Atlas data was read. The caller must still verify snapshot provenance.

### Combined local evidence

The combined suite at `7c0e3071` passed 185 Node tests with zero skips, including the six diagnostic tests. The seven Python tests passed separately. The [isolated Prisma setup](phase-2.md) ran the migrated database fixture. Focused TypeScript passed for the Atlas preview, page history tests and Product view. The complete candidate passed Git whitespace checks. No full build or live verification took place. Both task checkouts were clean and unpublished. They had no compiler cache to reclaim. Temporary fixtures were removed.

The remaining Phase 1 release checks include actual host and path collisions, signed-in navigation, trusted source provenance, worker recovery and a reviewed inventory update. Do not treat synthetic matches as authorization to import history.

## Task 1.5b — Single-use worker startup authorization

Reviewed `99d2b6d3` on `t3/build-worker-admission` and included it as `6d61350a` for local tests. The [internal transaction](worker-admission.md) checks an independent stopped-writer confirmation, the exact worker, revision and configuration, and a current owner. It checks the ledger again when consuming the authorization. A receipt records one startup attempt. It grants no permission to run work. There is no production caller. The project migration creates no owner memberships.

A separate disposable test used a clear ledger with 32, 33 and 2,432 synthetic nodes. The first size admitted one attempt. The other two failed even with zero outstanding watches. The initial solution locks individual rows to exclude direct writers. Its 32-row limit per table blocks normal use at the size of the offline inventory. Keep recovery disabled. Do not remove historical records or increase the limit to permit startup.

Task 1.5b2 must replace the row limit with project-level synchronization for ordinary and direct writers. It must use the shared project context. Test large clear inventories, late blockers, competing starts, old writers, revoked authority, disabled database protection, rollback and restoration. Review the migration separately if required. Defer 1.5c wiring until this passes. Before any service change, verify how the owner receives explicit membership and how each worker operation checks current authority.

### Combined local evidence

The first combined TypeScript check found a missing `NODE_ENV` in the fixture's isolated child environment. Revision `88ea0f32` sets it to `test`. The combined suite passed 218 Node tests with zero skips, including 26 worker admission results. All seven Python recovery tests and focused strict TypeScript passed. Git whitespace checks passed. Temporary sources and databases were removed. The clean unpublished task checkout remains available for integration. It had no compiler cache to reclaim. No worker, account, live database or release changed.

## Task 1.4a — Saved inventory time

Reviewed `7f4d71e8` from `t3/72e8338b` and included it as `11dac6b7`. Settings now labels the last saved update. An identical scan leaves this time unchanged. The Mac heartbeat and execution queue stay separate. See [the full-map check](phase-2.md) for the repeated scan result.

Repeated all five status tests on the combined candidate. The task reported twelve offline Chrome fixtures from 320 to 1440 pixels with no horizontal overflow. Those fixtures used simplified styles outside the full app shell. The task checkout is clean, unpublished and retained for integration. It had no compiler cache. No live verification or deployment occurred.

## Task 1.5b2 — Startup checks at full map size

Reviewed `0c8fa1b6` on `t3/scalable-project-admission-sync` and included it as `e4dc0c35`. The [new migration and admission logic](worker-admission.md) replace the 32-row limit. Ordinary writers take a shared key lock on the project row. The startup transaction requires exclusive access and checks the ledger again. Disabled or incomplete database protection prevents authorization. The recovery command still refuses activation.

The [combined fixture](combined-checks.md) at `d139507f` applied both project migrations before workspace and inventory tests. The full-map rehearsal saved 2,436 nodes, 9,161 links and 161 pages. An identical second scan changed zero records. One synthetic startup succeeded and a replay failed. The workspace response contained neither the authorization ID nor the receipt ID. No job or conversation was created.

The suite included migration rollback, legacy client writes before and after restore, competing requests and late work beyond the former cutoff. This resolves the test-size blocker only. There is no production caller. Keep the separate operation checks, owner membership and service authorization requirements for 1.5c. Measure live contention separately before enabling the service.
