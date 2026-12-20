# DearBuild confirmation focus

## Reproduction

On `353a0a12e2871e79a19aa3cc8e52907f5b81ee2b`, the [release-status fixture](../../app/(main)/dearbuild/release-status.browser.test.ts) opened **Deploy current release** with Enter. Escape closed the dialog and left `document.activeElement` on `BODY` at 1440 × 844 and 390 × 844. Both regression assertions failed before the component fix.

## Behavior

[ConfirmButton](../../app/(main)/dearbuild/confirm.tsx) saves the invoking button when the dialog is dismissed. It consumes that reference during the existing FormDialog close callback. Focus returns only if the same button remains connected, enabled, and available, and focus is still on the document body. The shared Form controls and command handlers retain their existing behavior.

## Local checks

- At both viewport sizes, Enter opens the real workspace confirmation. Tab and Shift+Tab wrap inside the dialog. Escape and keyboard Cancel close it, return focus to the opener, and send zero commands. Enter reopens it directly from the restored focus. Explicit confirmation closes it and produces one captured deploy request with the task revision and candidate SHA.
- The desktop fixture delays the close callback while a refresh removes the opener, a command refresh disables it, or the Talk dialog opens. The removed or disabled trigger does not regain focus when it becomes available. The next dialog keeps focus through a later refresh. Dismissed confirmations stay closed.
- The focused run passed 88 tests with zero skips. One repeat stalled and was stopped. The repeat with a per-test timeout passed all 88 tests. Strict TypeScript passed for the confirmation, workspace, focused test entry points, and their imports. The linked Prisma client lacked the project and memory models. The check used local engines and a private copy with guarded paths, following [combined checks](combined-checks.md). The temporary copy was removed. Git diff checks passed.

```zsh
NODE_ENV=test node --import tsx --test --test-timeout=20000 --test-concurrency=1 --test-reporter=tap \
  lib/build/{features,workspace-view}.test.ts \
  'app/(main)/dearbuild/'{status.test.ts,release-status.browser.test.ts,access-denial.browser.test.ts}
```

The evidence covers local Chrome, synthetic snapshots, and intercepted requests. Signed-in sessions, physical phones, other browsers, and the serving deployment remain unverified. No live requests, database sessions, workers, full build, or release integration were involved.
