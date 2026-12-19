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
