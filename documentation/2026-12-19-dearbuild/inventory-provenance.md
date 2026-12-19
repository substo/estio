# DearBuild 2.1b4c — Independent inventory verification

Local candidate on `t3/dearbuild-inventory-provenance`, based on `4c4e021058f1d027512c1b0187e91926da52e1d4`. No rollout or service activation occurred.

## Acceptance rule

The [worker route](../../app/api/build/worker/route.ts) keeps the existing bearer and strict `{ action: "reconcile", scan }` request. The [store](../../lib/build/store.ts) requires one exact match to the server's `BUILD_INVENTORY_EVIDENCE`. Absent, malformed or different evidence returns HTTP 409 before opening the transaction. Extra request fields cannot supply evidence or select an internal mode.

The [evidence format](../../lib/build/inventory-evidence.ts) is one line.

```text
dearbuild-v1:estio-pilot:estio-repository:github.com/substo/estio:<40 lowercase hex digits>:<64 lowercase hex digits>
```

The SHA-256 input is UTF-8 compact JSON of `[scope, files]`. Scope contains the first five fields as strings. Each file is `[path, id, hash, imports, uncertain]`. Sort files by path and import IDs within each file in JavaScript UTF-16 code unit order. Preserve duplicates for validation. The [scanner](../../lib/build/scanner.ts) determines source coverage, content hashes and static dependencies. Changing the reviewed revision alone changes the digest. The server uses its authenticated project context. No poll value, saved map, worker digest or deployment record establishes review.

Reconciliation takes the existing Build lock. It locks the matching `BuildRepository` row with `FOR SHARE` through commit. The project, record ID and canonical identity must all match. A failed check rolls back the transaction, including any control bootstrap. The previous map stays intact. The direct database fixture call remains available for synthetic maps. Never expose that internal call as an HTTP operation.

## Generate the value offline

1. Obtain the exact full lowercase commit independently from the release review. Verify repository ownership and review the intended additions and removals. Do not derive approval from HEAD, a branch, a worker request or a serving revision.
2. Use a trusted copy of this generator, scanner and installed dependencies. Use local Git with `--no-lazy-fetch` support. Keep the reviewed Git objects in an operator-controlled local repository. Do not run scripts from an untrusted source tree.
3. Set `REPOSITORY` to the absolute repository root. Set `REVIEWED_HEAD` to the independently verified pin. Run from the trusted tooling checkout without a worker environment file.

```sh
node --import tsx scripts/build-inventory-evidence.ts "$REPOSITORY" "$REVIEWED_HEAD"
```

The [generator](../../scripts/build-inventory-evidence.ts) prints only the evidence line to stdout on success. Require exit status zero. Keep the line without its final newline. Record it with the review and tooling revision. A future release job can capture this same output after independent approval. Generation grants no authority and changes no configuration.

Git must report one configured and effective Estio origin. The generator disables replacement objects, lazy fetch, transports and hooks. It checks Git object IDs from the pinned commit through the source trees and blobs. It ignores the index and working files. The [worker source checks](inventory-source.md) still require the local checkout to match the pin. Missing local objects, unusable sources, unsupported entries, no pages or an oversized scan stop generation. The local origin check cannot establish publication, human approval or remote freshness.

## Coordinate rollout, revision changes and recovery

- Require the [project migration](project-migration.md) and the correct repository row. Verify the web role can read and lock it. PostgreSQL requires an UPDATE privilege on at least one column for `FOR SHARE`. Check this in isolation before rollout. Do not broaden runtime privileges implicitly.
- Stop inventory writers and drain in-flight requests before changing the pin. A queue pause still permits inventory. Preserve existing checkpoints, leases, approvals, worker settings, the previous evidence and the last known good map.
- Provision the exact line as private server runtime configuration on every serving instance through the authorized release process. Retire old writers and old server instances before resuming. Never install the value in worker settings, browser configuration or the recovery file. An older instance may accept a stale map.
- For each new commit, repeat review and generation. Coordinate the server setting with the worker's separate `REVIEWED_HEAD`, checkout and scanner version. Restarting a worker clears its process-local cache and requires separate authorization. A cached upload cannot verify the server's current pin.
- Keep the [diagnostic dry run and explicit apply rules](../build-workspace.md#local-preflight-and-one-shot-inventory). Use a dry run first. Only an independently authorized `--inventory --apply FULL_COMMIT` submits a diagnostic replacement. Read back the saved revision and map after an uncertain response. An unchanged repeat preserves the saved update time.
- On failure, keep writers stopped. Check server configuration, registration, pinned objects and scanner versions independently. Correct the mismatch or explicitly reapprove the previous compatible revision and restore both pins together. Changing the setting alone does not restore data. Review any reverse map changes before a separately authorized apply. Never disable verification to recover.

This guard covers HTTP inventory only. It cannot verify worker identity beyond existing authentication, grant execution, repair older incorrect maps automatically or certify a deployment. Follow [worker recovery](worker-recovery.md) separately.

## Local checks

Used the [isolated source and private Prisma setup](combined-checks.md), Prisma 6.19.2 and PostgreSQL 17.10 on private Unix sockets. Ran these files with one test process at a time.

```sh
node --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{inventory-provenance.db,inventory-scope.db,worker-diagnostics,retired-pages.db,access,build,experience,pages}.test.ts
```

All 59 tests passed with zero skips. Focused strict TypeScript passed for the inventory modules, tests, worker route, generator, access, diagnostics and retired-page tests and their imports. The [new tests](../../lib/build/inventory-provenance.db.test.ts) call the real POST handler in process with synthetic credentials and disposable Git commits. They verify unchanged rows after rejection, reordered repeats, partial maps, substituted content and links, uncertainty, stale replays, approved removal and concurrent registration changes. No shared database, live worker, network request, full build, full typecheck or deployment formed part of these checks.
