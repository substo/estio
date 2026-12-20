# DearBuild Review · Locate one saved Library placement

The [read-only view](../../components/dearbuild/library-review-reopen.tsx) has no application caller. Review stays disabled. DearBuild retains the original comment and goal. The Library needs only one [validated selection](../2026-12-19-dearbuild/review-note.md) and current host status.

## Caller contract

1. Verify the owner, current access and the exact saved-source Library document before loading this module. Follow the [reserved Review handoff](reserved-picker-journey.md). The root marker and the DOM check provide placement evidence only.
2. Mount `LibraryReviewReopen` under Form. Supply the `selection` from a saved-source Review with a stable reference for this attempt. Exclude the note ID, prose, publication, work and Library record data. Keep the whole note in DearBuild.
3. Supply the `application` shell, a connected `returnFocus` control and an `onExit` callback. Use one view at a time. Close competing dialogs and the capture picker before opening this view. The view isolates the shell and restores focus on exit.
4. Supply a stable `readContext()` for the current Library root, literal `/studio/library` route template and rendered `sources` view. Keep the pinned root through control rerenders. End the attempt if the original document, shell or host binding changes.
5. Set `suspended` during host checks. Resume only after fresh verification. Abort `access` on permanent loss, including changes observed during suspension. Use a fresh signal for a new authorized attempt. Access loss removes the view. Handle session closure in the caller.
6. Store the reattachment result when `onReattachRequired` runs. Keep it across dismissal and reopening. Require an explicit selection through a separate authorized flow before replacing the placement. The view cannot update the saved selection.

## Placement rules

The [shared resolver](../2026-12-19-dearbuild/library-pin-resolution.md) checks the declared key, semantic version, native button and uniqueness. Labels can change. One matching replacement button can keep the placement in the same root. The view calculates the saved relative point from current bounds. It uses no text or nearby control to recover identity.

A missing, ambiguous or stale declaration requires reattachment. A changed root, route or saved-source view also requires reattachment. A returning key cannot restore a placement after this result. A control outside the visible viewport, clipped or covered at the saved point temporarily loses its marker. It can recover when that point is visible again.

A page selection applies to the whole Library page. A region shows a historical area message because the saved bounds cannot establish today's content. Neither selection marks a control or draws a guessed region.

The browser checks paint visibility as well as a hit at the saved point. This catches covers that ignore pointer input. Browsers without paint visibility support show an unverified status and withhold the marker. Visibility is sampled and can lag a paint change. It can also conservatively withhold a partially covered or visually altered control. The DOM cannot detect a change of purpose under an unchanged key and version.

The view observes layout and DOM changes while it can locate a placement. It stops lookups during suspension or after reattachment becomes required. Scroll and resize refresh the geometry. There is no polling loop. The temporary marker belongs to the matched button so it cannot hide its own target from the browser's visibility check. The view removes it on exit, access loss or a failed check.

## Offline checks

All 44 focused tests passed with zero failures and zero skips. They include 18 reopen cases. Strict targeted TypeScript 5.9.3 and Git whitespace checks passed. The run used Node 26.6.0 and Chrome 159.0.8154.108.

The [Chrome tests](../../tests/dearbuild-picker/library-reopen.browser.test.ts) use the [Library fixture](../../tests/dearbuild-picker/library-reopen.test.fixture.tsx) with actual Library browse, header, empty-state and search controls. The 1280 × 844 desktop and 390 × 844 phone cases use synthetic data and mocked navigation. The browser harness blocks service workers and permits only the intercepted fixture document. It checks request counts, browser errors, cookies and storage.

- The marker followed a label change, replacement button, layout shift, transform, desktop wheel scroll and resize. Offscreen points, clipped controls and painted covers hid it.
- Missing, hidden, duplicated and stale targets required reattachment. A returning key could not revive the marker. Page and region selections displayed text only. The filtered Library and other views could not host the marker.
- Mouse and emulated touch could not activate the marked controls. Tab, Shift+Tab, Escape, Close and abort preserved or restored the correct focus. Ordinary Add source, search and filter controls worked outside Review.
- The idle view made no placement lookups after it settled. Simulated loss of browser paint visibility support withheld the marker.

Run the focused checks in a fresh zsh session from the task checkout. Use the existing dependencies and installed Chrome.

```zsh
python3 scripts/local-heavy-work.py status
focused_config=$(mktemp .reopen-focused.XXXXXX)
offline_guard=$(mktemp /tmp/estio-reopen-offline.XXXXXX.cjs)
trap 'rm -f "$focused_config" "$offline_guard"' EXIT
cat > "$focused_config" <<'JSON'
{"extends":"./tsconfig.json","include":["components/dearbuild/library-review-reopen.tsx","tests/dearbuild-picker/library-reopen.*.ts*","tests/dearbuild-picker/library-pin.browser.test.ts","tests/dearbuild-picker/library-selection.browser.test.ts","lib/build/review-note.test.ts"],"compilerOptions":{"strict":true,"noEmit":true,"incremental":false,"types":["node"]}}
JSON
printf '%s\n' 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > "$offline_guard"
python3 scripts/local-heavy-work.py run typecheck nice -n 18 zsh -ec '
  node --v8-pool-size=2 node_modules/typescript/bin/tsc -p "$1" --pretty false
  node --v8-pool-size=2 --require "$2" --import tsx --test --test-concurrency=1 --test-reporter=tap tests/dearbuild-picker/{library-reopen,library-pin,library-selection}.browser.test.ts lib/build/review-note.test.ts
' zsh "$focused_config" "$offline_guard"
git diff --check
```

This test scope covers component behavior only. Signed-in delivery, production asset isolation, physical touch, assistive technology and other browser engines still need verification. No Prisma generation, database, external service, full build, push or deployment ran.
