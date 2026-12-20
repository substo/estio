# DearBuild 2.1b5e — Local worker files

This change keeps the [single pilot binding](worker-identity.md). It grants no permission to start a worker, send a turn, merge or deploy. Keep execution disabled during recovery. Follow [worker recovery](worker-recovery.md) and [action attempts](action-attempts.md) before any change.

## Find the correct files

The [path helper](../../lib/build/worker-storage.ts) uses these values.

- `C` is the absolute `BUILD_CHECKPOINT_DIR`. It defaults to `$HOME/.estio-build`.
- `D` is the absolute `BUILD_DELIVERY_ROOT`. It defaults to `C/delivery`.
- `S` is `dearbuild-v1-` followed by lowercase SHA-256 of the UTF-8 compact JSON array `["estio-pilot","estio-repository","github.com/substo/estio"]`.
- `J` is the unchanged lowercase SHA-256 of the UTF-8 job ID. `A` is the stable action ID. A new claim attempt never changes either name.

| Artifact | Current location | Pre-upgrade location |
| --- | --- | --- |
| Checkpoint | `C/S/J.json` | `C/J.json` |
| Full result | `C/S/J.json.result.json` | `C/J.json.result.json` |
| Delivery ownership | `D/S/receipts/J.json` | `D/receipts/J.json` |
| Detached delivery | `D/S/worktrees/J` | `D/worktrees/J` |
| Private merge approval | `C/S/actions/A.json` | `$HOME/.estio-build/actions/A.json`, even with custom `C` |

For an offline path calculation, run this from reviewed code with only the intended home and directory settings. The command prints paths locally. Keep them private.

```sh
node --import tsx -e 'console.log(require("./lib/build/worker-storage").workerStorage(process.env))'
```

Use the same account, real absolute paths and settings for the worker and `scripts/build-recheck.ts`. Preserve the existing T3 worktree and branch. Only its ownership receipt moves. The merge prompt supplies the checkpoint base and exact scoped receipt to both helper phases. The CLI checks the path, scope and action ID before Git operations. Retry and status checks compare the saved task details. Do not source the worker environment inside the conversation.

Use private, owner-controlled directories outside the checkout. Use mode 0700 for worker directories and 0600 for files. Check ancestors and ACLs. Use physical paths without links or `..`. The helper checks each directory before descending. It rejects linked or shared files and unsafe permissions. It never repairs existing modes. Checkpoint and result replacements use a new private file and rename. New receipts use exclusive creation. Protect the account against competing writers. These checks cannot isolate hostile processes with the same account privileges.

## Recover without replay

1. Drain old and new callers. Confirm all writers stopped independently. Inspect leases, checkpoints, action dispatch, linked conversations, Git worktrees and any canonical merge in progress. A pause or expired lease cannot prove a stop.
2. Inventory the previous settings and all earlier roots privately. Back up files, modes and Git linkage before any change. Check the home defaults even with custom roots. The worker also checks `C/actions` and default delivery locations. It cannot discover abandoned custom roots.
3. A matching unscoped artifact, even a dangling link, blocks that operation. No automatic import, fallback, removal or retry occurs. A job can already hold a lease when storage checks fail. Preserve it for operator review. Missing scoped receipts for known deliveries or dispatched merges also require review. Do not start a replacement thread.
4. Verify ownership against independent project, repository, job, approved base, scope, checkout, thread, branch and worktree evidence. For an action, compare its exact ID, target, reviewed files, blobs and any recorded task and target commits. Inspect the remote outcome independently under separate authority. Leave ambiguous work blocked.
5. For a separately authorized offline conversion, preserve originals byte-for-byte in a private archive outside the active lookup paths. Use new private copies only after verification. Never overwrite an existing scoped file. Keep the delivery ID and specification fingerprint. The delivery receipt now also requires `root` equal to `D/S`. Keep the actual T3 path. A detached worktree needs a separately reviewed Git move and matching linkage and checkpoint paths. Never copy a linked worktree directory or edit Git metadata by hand.
6. For a verified merge receipt, preserve all original review and preparation evidence. Add `scope` equal to `S` and `actionId` equal to `A` to the scoped copy. Never add a private attempt ID. A raw copy fails verification. If the receipt is missing, do not reconstruct it from a new checkout or send a fresh approval as a test.
7. With separate authority, use the existing failed-result preview or **Check conversation status**. Confirm that the retained evidence agrees. Reserve **Send and retry** for a separate owner decision after confirmed stop. Never run `prepare`, `finish`, `poll` or `--once` to test recovery. For rollback, keep both versions stopped until the original paths and all later work are reconciled. Older versions ignore scoped files.

## Cache review and local rehearsal

The accepted inventory digest belongs to one `workerInventory` closure with a fixed checkout and revision. The guidance digest and in-flight conversation IDs belong to one `runWorker` invocation. None persist to disk or span worker instances. T3 settings, model catalogs, native allowance data and external T3 worktrees remain under their existing owners. No admission, inventory transport or watch behavior changed. Revisit these assumptions before sharing one process or T3 workspace across projects.

Run the following focused tests with a disposable home, file-only Git transport and the [isolated dependencies](combined-checks.md). Use physical scratch paths. The fixtures create local repositories and synthetic remotes. The VM tests use fake worker, database, network and thread responses.

```zsh
set -eu
scratch=$(mktemp -d /private/tmp/dearbuild-storage.XXXXXXXX)
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch/home" "$scratch/tmp"
env -i HOME="$scratch/home" TMPDIR="$scratch/tmp" PATH=/opt/homebrew/bin:/usr/bin:/bin \
  GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_ALLOW_PROTOCOL=file GIT_TERMINAL_PROMPT=0 \
  NODE_ENV=test GOMAXPROCS=2 UV_THREADPOOL_SIZE=2 nice -n 18 node --v8-pool-size=2 --import tsx \
  --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{worker-storage,worker-diagnostics,worker-action-transport,thread-action,delivery}.test.ts
```

The [storage tests](../../lib/build/worker-storage.test.ts) vary each trusted identity with equal IDs and preserve each legacy artifact independently. They check worker writes, operator preview, unsafe paths and copied delivery receipts. The [action tests](../../lib/build/thread-action.test.ts) rehearse a custom root, an old home receipt, blocked duplicates, explicit archive and verified conversion. A status check sends no additional instruction.

## Local evidence

On `t3/isolate-worker-artifacts` from `271a3302`, all 32 focused tests passed with zero skips on Node 26.6.0. Strict TypeScript passed for the five test files, the worker, recheck and thread-merge scripts, and their imports. The scratch configuration extended `tsconfig.json` with `noEmit: true` and `incremental: false`. It used an isolated Prisma 6.19.2 client for the current schema. The checked TypeScript files matched the task checkout byte-for-byte.

The checks ran serially at reduced priority. They used no live worker files, credentials, services, database, external network, provider or actual T3 state. No full build, release integration or deployment ran for this task.
