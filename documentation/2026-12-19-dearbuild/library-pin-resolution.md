# DearBuild 3.3b — Library pin resolution

The [resolver](../../lib/build/library-pin-resolution.ts) has no application caller. Review stays disabled. The base is `e84bea5a306161489767bc56ce3194703999dc97`. This step builds on the [Library declarations](library-placements.md) and the [Phase 3 picker decision](phase-3.md).

## Placement contract

Pass decoded JSON to `normalizeLibraryPinPlacement`. The placement must have exactly the five fields in this example. The point must have exactly `x` and `y`.

```json
{
  "key": "studio.library.add-source",
  "version": 1,
  "routeTemplate": "/studio/library",
  "viewportClass": "narrow",
  "position": { "x": 0.25, "y": 0.75 }
}
```

| Key | Version | Keyboard choice |
| --- | --- | --- |
| `studio.library.add-source` | 1 | Add source in the Library header |
| `studio.library.add-source-empty` | 1 | Add first source in the empty Library |
| `studio.library.search` | 1 | Submit Library search |

Use the numeric version and the literal route template. Use `wide` or `narrow` for the capture viewport. The prototype uses `narrow` at widths up to 599 CSS pixels. A resize can change the current class and still preserve the pin.

Each coordinate must be a finite number from 0 to 1. The resolver rounds valid coordinates to three decimal places. It rejects extra fields, missing fields, accessors and inherited data. Persist only the normalized placement. The placement contains no control text, query values, record IDs, selectors, viewport pixels, release IDs or feature IDs.

## Use in a future Review client

1. Verify the Review session, edition and serving release before reading placements. Withhold the pin if any proof is missing. Use the [Review grant contract](review-grant.md) for the authority checks.
2. Read the current saved-source Library root and rendered view on every call. Supply `sources` or `channels` from the actual browse branch, including its search state. Trends can share the same pathname and remains outside this scope.
3. Use `listLibraryPinTargets` for the current choices. Use the fixed labels for keyboard selection. Count every matching declaration in the root before validating its type, version or visibility. A hidden or malformed collision with the same key makes that placement ambiguous.
4. Call `resolveLibraryPin` immediately before showing a pin. Use the returned button and viewport point synchronously. Discard DOM references and geometry after positioning the pin. Recompute from the current root after render, navigation, scroll or layout change.
5. Carry forward a `reattach` result for that note until the reviewer explicitly selects a new placement. Keep the original comment and goal. The same key returning later does not clear this status. The header and empty-state actions keep separate keys when the first row appears.

The resolver requires the exact browser pathname, a live root in the current document and one visible native button of the declared type. It measures the current button bounds. Label, node and layout changes can preserve placement. Increment the declaration's semantic version when its purpose changes. The DOM check cannot infer a changed handler from unchanged declarations.

Visibility covers layout and CSS visibility, including opacity and hidden ancestors. The resolver requires browser support for `checkVisibility`. The Review client owns viewport clipping, occlusion handling, interaction isolation and stale response disposal.

## Offline evidence

The [permanent Chrome tests](../../tests/dearbuild-picker/library-pin.browser.test.ts) mount the real Library browse, Add source dialog, import form and search toolbar. They use Form styles, synthetic rows, a mock router and stubs at server action boundaries. The test-only [adapter](../../tests/dearbuild-picker/library-pin.test.fixture.tsx) supplies current choices to the existing picker. Chrome runs offline, blocks service workers and permits only intercepted fixture document loads.

- All 26 focused tests passed with zero skips. This includes six new browser tests and seven existing picker tests. The run used Node 26.6.0 and Chrome 159.0.8154.108.
- At 1,280 and 390 CSS pixels, the real controls worked normally outside Review. The test covered empty and populated Imported and Watched channels views, plus searches with and without results.
- During Review, keyboard selection and the nested-icon pointer selections left Library action counters at zero. The first row removed the empty-state pin. Its return still required explicit selection, and reattachment preserved the comment and goal.
- A rename, remount, movement and resize kept the pin on the same placement. Invalid anchors, changed declarations, duplicate keys, hidden buttons, stale roots and wrong views withheld it.
- Strict targeted TypeScript 5.9.3 and Git whitespace checks passed. The focused run used the existing dependency directory and needed no Prisma generation.

Run from the checkout root with installed Chrome and the existing dependencies.

```zsh
python3 scripts/local-heavy-work.py status
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  tests/dearbuild-picker/{library-pin,picker}.browser.test.ts lib/studio/library-search-policy.test.ts \
  'app/(main)/studio/_components/library-auto-enrich.test.ts'
git diff --check
```

The strict TypeScript check uses the repository configuration with `strict: true`, `noEmit: true` and `incremental: false`. Its inputs include the picker tests and fixtures, the resolver, and the two Library test files above. TypeScript also checks their imports. The [combined recipe](combined-checks.md) now includes both picker browser suites. This checkout ran the focused checks.

The fixtures cover component behavior with synthetic data. They do not establish authorization, serving release, edition, feature identity, persistence, the contents of deployed bundles, physical touch or screen-reader behavior.
