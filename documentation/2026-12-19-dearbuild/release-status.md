# DearBuild 4.4a — Release status for merged work

Local task `t3/dearbuild-release-status` started from `b017ceb576fcb36b177f3686341ba6d076bad606`. This addresses the [hotfix and rollback examples](phase-4.md) only.

## Reading the task

- **Commit matches the recorded release** means the merged checkpoint and the existing release record have identical full revisions. The record alone cannot identify the serving process or prove behavior.
- **Release inclusion unknown** covers every other revision, an absent merge SHA and missing or invalid release evidence. Earlier, equal and later publication times cannot decide inclusion or exclusion. The existing parser still validates the publication time.
- **Deploy action completed** records an earlier workflow result. The expanded task identifies the action revision when available. Technical details place the saved verification message in the past. Refreshing to another release preserves that history.

**Needs you** continues to show blocked workflows, failed merges, pending work without worker contact and paused queue blockers. A candidate is the worker's report of the canonical head. It gives no evidence that a deployment is due. Therefore, a merged task with only a candidate no longer gets a deployment reminder, including when the release record is older or absent.

The existing manual path remains in **Product → Done → Work** for completed tasks. Action eligibility, the pinned candidate, separate confirmation and retry controls stay unchanged. A completed deploy of the same candidate still suppresses that button, even after a possible rollback. A different candidate can still receive explicit approval. This change starts no work.

## Evidence still required

The [merge verifier](../../lib/build/thread-action.ts) can return the observed remote tip after checking the task's ancestry. The [checkpoint](../../lib/build/store.ts) can therefore identify a later containing commit. A release could contain the work without containing that tip. The status describes only the recorded revision. The earlier timestamp rule in [Software factory](../software-factory.md) is obsolete for this view.

1. Establish the committed current publication for the project and environment after the soak. Exclude history-only writes. Match revision, build ID, source fingerprint and active slot against the serving process, artifact and publication marker. Recheck publication identity across the read. Treat changed, stale or incomplete evidence as unknown.
2. Establish the exact reviewed integration commit for the task. Verify both commit IDs in an authorized complete checkout of the registered repository. Bind the ancestry result to that task commit and the same publication. Missing objects, shallow history, errors and timeouts must remain unknown. Reads must never fetch, switch or merge.
3. Check behavior separately against the released artifact. A revert can preserve ancestry. A successful deployment action does not prove that the behavior remains available.

## Local verification

All 85 tests passed with zero skips. The final focused repeat passed 20 unit tests and seven offline browser cases with zero skips. The strict check covered the same entry points plus `release.ts`, `progress.tsx`, `workspace.tsx` and their imports. Both Git diff checks passed.

```zsh
NODE_ENV=test node --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{features,workspace-view}.test.ts \
  'app/(main)/dearbuild/'{status.test.ts,release-status.browser.test.ts,access-denial.browser.test.ts}
```

The [unit tests](../../lib/build/features.test.ts) use synthetic commit IDs. The [offline Chrome tests](../../app/(main)/dearbuild/release-status.browser.test.ts) exercise the real workspace with intercepted requests at 1440 × 844 and 390 × 844. They cover the Done filter, expanded details, empty and blocked Needs you states, a changed candidate, queued and running actions, and an unconfirmed writer stop. Refreshing and cancelling sent no commands. Explicit confirmation produced only a captured fixture request with the task revision and candidate SHA.

The dialog accepted keyboard input and contained Tab and Shift+Tab. Escape closed it. On both widths, focus returned to the document body. A separate offline run reproduced this on the unchanged starting revision. The test focuses the button again before confirming. The shared confirmation dialog remains outside this task.

The linked Prisma client lacks the project and memory types. The strict targeted TypeScript check passed with the [guarded private copy](combined-checks.md) of Prisma and the current schema. The isolated script checked all generation paths and removed its temporary directory on exit. No database, worker, live service, signed-in session, full build, integration or deployment was used.
