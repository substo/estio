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
