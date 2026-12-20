# DearBuild 4.4b and the local checks for 4.4c

Local branch `t3/publication-evidence-helper` started at `353a0a12e2871e79a19aa3cc8e52907f5b81ee2b` after a fast-forward. The [server helper](../../lib/build/release-evidence.ts) has no application caller. Keep Review disabled. This change gives no authority to save a note, start work or deploy.

## What the helper can establish

Call `readLocalReleaseEvidence()` only in the production web process. It accepts no request data, file paths or release overrides. Each call reads fresh local evidence.

- `unknown` carries no identity or diagnostic. Hold Review on this result. A missing file, denied read, interrupted switch or changed input can cause it.
- `local-match` identifies the production environment and the recorded `current` and `previous` identities. Each contains only `revision`, `buildId`, `fingerprint`, `slot` and the exact UTC `at` string. Keep all five fields together. Even a change of one microsecond distinguishes two publications. The previous identity can describe the initial operator bootstrap. It gives no independent evidence of prior traffic.

The [guard](../../scripts/deploy-server-guard.py) writes history before it replaces `current-release.json`. The reader uses only that current record. It never searches history or selects the latest time. It checks both identities, the guard's one-level predecessor shape and the alternating slots used by the [deployment script](../../deploy-local-build.sh). A standalone bootstrap cannot establish a post-soak publication.

The web role, production mode, `ESTIO_WEB_REVISION`, port, physical working directory and local slot link must agree. Blue uses 3001 and green uses 3002. The helper compares the slot's `.next/BUILD_ID`, `.next/estio-source.sha256` and complete `.next/estio-published` line. The script writes the last file after publication. An older marker disqualifies a match even for the same revision. A timestamp alone proves nothing. Any drain entry, including a rollback signal, blocks a match.

The reader limits the record to 4,096 bytes and each artifact file to its field width plus one newline. It checks regular files, lengths, UTF-8, strict fields and duplicate names. It checks file identity and metadata around the reads and checks the process and slot again. It takes no lock and performs no retry. It assumes the trusted local deployment layout and writer. The checks cannot authenticate a forged filesystem, inspect loaded JavaScript, or prevent a later change. The marker contains only a revision. It cannot independently identify a repeated publication.

Keep the projection private. Never pass the source record, lease data, paths, errors or customer details to clients, logs or model input. The helper does not use the [cached build fallback](../../lib/runtime/build-id.ts) or the [task label projection](../../lib/build/release.ts).

## Handoff to Review and release checks

1. Verify the actual web account can read the required files under existing permissions. Hold on denial. The guard creates private state. Do not widen access or copy private state into a response.
2. Obtain independent, authorized evidence for the active proxy route, origin and responding artifact. The slot link cannot establish Caddy routing or what an edge cache returned. Rehearse cutover, rollback and old connections with that evidence.
3. Bind the exact publication to the authenticated Library document, tab and Review session at capture. Verify the actual client view again at submission. Test an old tab, a restored document and republication of the same build. The [app update check](../../app/api/app-update/route.ts) compares a client-supplied build ID. Its boolean cannot attest to the document or publication.
4. Follow the [note handoff](review-note-migration.md#handoff-to-34b2) for authorization, replay and transaction checks. Compare all five current fields after waits and immediately before commit. Preserve the original timestamp string. Use `current` for the [capture binding](../../lib/build/review-note-storage.ts) only after all independent checks agree. Resolve the remaining race between local observation and database commit before enabling writes. On uncertainty, hold the write and preserve the draft.
5. Keep [4.4d and 4.5](phase-4.md) separate. Check Git ancestry in the authorized complete repository against the exact merge and publication. Record behavior through independent tests or observations. A revert can preserve ancestry.

## Local verification

The [eight focused tests](../../lib/build/release-evidence.test.ts) redirect the server root to disposable directories and simulate the web process. One test runs the actual Python guard with private fixture paths, synthetic lease data and no Caddy access. It checks bootstrap, first publication, rollback to an older artifact and republication. Other cases cover history ahead of current, failed switches, marker gaps, stale processes, wrong slots, malformed records, duplicate names, replacements, drain signals and read failures. A switch back to the original link target during the read also fails closed.

The checkout lacked a dependency link. The temporary source copy linked the canonical dependencies for reading. No installation or Prisma generation ran. The local heavy-work check reported no active build, typecheck or deployment. Run these checks from a source copy with those dependencies.

```sh
echo '{"extends":"./tsconfig.json","include":["lib/build/release-evidence*.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/release-evidence.test.ts lib/build/features.test.ts lib/runtime/app-update.test.ts lib/runtime/serving-release.test.ts
```

Node 26.6.0 passed 23 tests with zero skips. Strict targeted TypeScript and Git whitespace checks passed. The task used no live reads, signed-in browser, services, worker, full build, push, release integration or deployment. The registered checkout stays available for unpublished integration.
