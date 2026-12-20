# DearBuild 4.4d — Local release ancestry

Local task `t3/add-release-ancestry-check` started at `60e6c7e2b0d87687a1ea91420b958683487975ba` after a fast-forward. The [ancestry check](../../lib/build/release-ancestry.ts) has no application caller. Review stays disabled. The [existing task labels and controls](release-status.md) stay unchanged.

## Meaning of the result

- `contained` means the release revision equals the supplied integration commit or descends from it. A later revert can remove the feature and preserve this result.
- `excluded` means the release history omits that specific commit. Equivalent changes can still exist through a cherry-pick or independent implementation.
- `unknown` carries no identity or diagnostics. Keep uncertainty visible. Never infer exclusion, a deployment reminder, approval or permission to act from it.

Both definite results include the project ID, repository ID and identity, production environment, exact merge commit and all five publication fields. The check copies and freezes the publication. It returns no paths, Git output, file contents or source record. A timestamp distinguishes publications. It cannot establish ancestry.

## Contract for a future trusted caller

1. Authorize the read independently. Supply the actual [project context](../../lib/build/project-access.ts) and one current registration with `projectId`, `id` and `identity`. Require the Estio pilot and its [registered repository](../../lib/build/inventory-evidence.ts). A project context alone gives no authority. Do not accept client or worker claims as registration evidence.
2. Select the physical absolute checkout root from trusted local configuration. Establish ownership and a complete local copy independently. Use a trusted Git installation, PATH, filesystem and repository configuration. A matching origin cannot authenticate a forged local repository.
3. Establish the exact reviewed integration commit from verified merge evidence. The [recorded checkpoint](release-status.md#evidence-still-required) can identify a later tip. Do not substitute that tip, the task branch, HEAD or an external report. This helper checks commit objects and reachability. It cannot attribute a commit to a task.
4. Obtain the current production publication through the [release evidence checks](release-evidence.md). Supply only `revision`, `buildId`, `fingerprint`, `slot` and the original UTC `at` string. Preserve all six fractional digits when present. The two readers share the [publication schema](../../lib/build/release-publication.ts).
5. Call `checkReleaseAncestry(input, readCurrent)`. The trusted local reader must recheck authority and return fresh complete inputs or null. Honor its abort signal. The helper samples before Git, after the history walk and after the second source check. It compares each sample and the original input with its initial snapshot. A stale copy or an echo of the input cannot establish freshness.
6. Recheck all bindings after later waits and immediately before use. Discard changed or uncertain results. There is no lock across the observations. A change between samples or after return can escape detection. Resolve this race before any dependent write. Keep the observation private.
7. Verify traffic, the responding artifact, the reviewer's actual document and feature behavior separately. The [next phase](phase-4.md) needs independent tests or runtime evidence. No Git result proves a live deployment or authorizes a write.

## Local checks and limits

The helper checks the physical root, registered Git worktree, Git directories, SHA-1 format and the [worker's configured and effective origin rule](../../lib/build/worker-diagnostics.ts) on both sides of the walk. It rejects shallow history, partial clone settings, promisor packs, alternates, replacement refs and grafts. Git receives a restricted environment. Hooks, prompts, optional locks, replacement objects, grafts, commit graphs, lazy fetching and remote transports are disabled. The read uses no index or working file as release evidence.

Both full lowercase IDs must directly name commits. A complete Git object walk from both commits checks for missing reachable commits, trees and blobs, even for equality. A second walk counts at most one commit reachable from the merge but absent from the release. Zero proves containment. One proves exclusion. A failed command, warning, unexpected count or timeout gives only `unknown`. This checks reachable history under the trusted Git installation. It does not audit unrelated objects, validate every byte against its hash or check remote freshness.

The operation has a 15-second total deadline. It limits each Git output stream to 64 KiB and scans at most 4,096 pack directory entries per sample. Oversized or slow repositories can return `unknown`. The timer cancels the trusted read and stops an active Git child with SIGKILL. A caller must cooperate with cancellation. The helper cannot interrupt synchronous caller code.

## Offline evidence

The [14 ancestry tests](../../lib/build/release-ancestry.test.ts) use disposable Git repositories and synthetic publications. Git plumbing created a two-parent integration and the following histories without a merge operation, checkout switch or remote contact.

| Published commit | Result |
| --- | --- |
| Exact integration | contained |
| External descendant without a Build job | contained |
| Revert with the original base tree | contained |
| Independent hotfix from the base | excluded |
| Rollback to the base | excluded |
| Same artifact published one microsecond later | contained with a distinct publication |

The fixtures checked unchanged refs and file metadata, invalid and stale scope, drift in each publication field, copied Git pointers, wrong roots, rewritten or duplicate origins, loose and packed replacements, grafts, shallow and partial repositories, missing objects and non-commit tags. Simulated failures covered unexpected Git output, warnings, a stalled reader and a stalled child. The timeout test verified the child exit signal.

Node 26.6.0 and Git 2.46.0 passed 51 focused tests with zero skips, including release evidence, worker diagnostics, labels and runtime checks. Strict targeted TypeScript and Git whitespace checks passed. The heavy-work status reported no active build, typecheck or deployment. The canonical dependency link was read-only. No installation or Prisma generation ran.

Run these commands from the task checkout.

```zsh
set -eu
python3 scripts/local-heavy-work.py status
config=$(mktemp "$PWD/.ancestry-check.XXXXXX")
trap 'rm -f "$config"' EXIT
echo '{"extends":"./tsconfig.json","include":["lib/build/release-ancestry*.ts","lib/build/release-evidence*.ts","lib/build/worker-diagnostics.test.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > "$config"
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p "$config" --pretty false
NODE_ENV=test nice -n 18 node --v8-pool-size=2 --import tsx --test --test-reporter=tap --test-concurrency=1 \
  lib/build/{release-ancestry,release-evidence,worker-diagnostics,features}.test.ts lib/runtime/{app-update,serving-release}.test.ts
git diff --check
git diff --cached --check
```

The registered checkout stays available for unpublished review. No live access, database, service, worker, full build, push, release integration or deployment ran.
