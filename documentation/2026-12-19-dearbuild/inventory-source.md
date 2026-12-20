# DearBuild 2.1b4b1 — Worker inventory source

Local task branch `t3/secure-inventory-scans` started at `11dac6b7644811119d5123876e5e259b698f5f57`. Keep the checkout for integration.

## Source and revision

The [worker](../../scripts/build-worker.ts) uses the [diagnostic scanner](../../lib/build/worker-diagnostics.ts) for the scheduled task cycle and `--once`. Both execution paths require an explicit, persistent `BUILD_CHECKOUT` and the tracked worker script from that checkout. They require the release branch `release/studio-go-live` and one Estio origin. The configured and effective Git fetch URLs must agree.

**Local pin decision.** The worker reads `REVIEWED_HEAD` once from its start environment. This is the full lowercase 40-character commit from the independent [recovery review](worker-recovery.md). Never derive it automatically from HEAD, a moving ref or the worker API. An absent, invalid or mismatched pin blocks the task cycle. A new revision needs a new review and a separately authorized start. The recovery helper still has a closed settings list. Do not add a key to its private file. No service configuration or activation changed.

The diagnostic modes keep their own rules. Preflight checks local prerequisites. Inventory defaults to a local dry run. Only `--inventory --apply FULL_COMMIT` can submit a diagnostic inventory. The environment pin cannot enable apply. Neither diagnostic polls or claims work.

## Replacement and claims

- Before the task poll, read the pinned Git tree once. Match the complete source path set against the index. Check each working file against its Git blob. Keep the existing [path IDs, hashes and import resolution](../../lib/build/scanner.ts) for tracked TypeScript and CSS in `app`, `components` and `lib`. Exclude tests.
- Reject dirty, sparse or hidden index entries, malformed listings, links or submodules under the scanned roots, unreadable files, invalid UTF-8, NUL bytes and blank sources. Require a page, valid scan metadata and a request of at most 4 MiB. A missing tracked page stops the cycle. A reviewed commit that removes it can replace the map if a usable page remains.
- Recheck the checkout after polling and before using an accepted digest or sending the prepared snapshot. A paused queue can still receive inventory. It receives no task claim. The worker keeps the existing bearer request, opt-ins and pause checks.
- Require a successful HTTP response with the exact head and a nonnegative safe integer `changed`. Check `affected` and `renamed` if present. Reject explicit failures. Recheck the checkout after the response. Only then cache the digest and allow the ordinary claim path. Repeated cycles still verify and read all sources. They skip only the unchanged upload.
- Source failure sends no replacement. The last saved map remains available. A lost or invalid acknowledgement can follow a successful server write. The worker cannot undo that write. It skips the claim and leaves that submission uncached. A later scheduled cycle may submit again. [Reconciliation](inventory-scope.md) handles exact repeats. Check the saved head independently before retrying a manual apply.

## Limits

Local Git checks assume a trusted Git installation, configuration, checkout and independently supplied revision. They cannot prove publication, remote freshness, deployed code, actual human review or server acceptance beyond the reply. A local check cannot lock the checkout across a network request. The digest cache is local to one process. It cannot detect another writer changing the saved map.

Server-side authenticated provenance, credential binding and [worker admission](worker-admission.md) remain separate. The task cycle does not gate independent conversation, usage or release loops. A pin grants no authority. Keep activation separate. No database, store, access, API or admission code changed.

## Local verification

The [worker tests](../../lib/build/worker-diagnostics.test.ts) use a VM with fake worker dependencies, timers and HTTP. Disposable Git repositories supply real commits and index states behind a simulated persistent checkout path. The tests cover missing and staged pages, reviewed deletion, sparse and hidden entries, origin conflicts, unusable inputs, revision drift, uncertain acknowledgements, retry, pause and cache behavior. They also count source reads and check log redaction.

```sh
NODE_ENV=test node --import tsx --test --test-reporter=tap lib/build/{atlas-inventory,build,experience,pages,worker-diagnostics}.test.ts
node_modules/.bin/tsc --noEmit --strict --skipLibCheck --target es2022 --module esnext --moduleResolution bundler --esModuleInterop --isolatedModules lib/build/{worker-diagnostics,worker-diagnostics.test,scanner}.ts scripts/build-worker.ts
git diff --check
```

All 50 tests passed with no skips. Targeted strict TypeScript and whitespace checks passed. The fixtures removed their temporary repositories. No real worker, credentials, API, database, external provider, full build, full typecheck or deployment was used.
