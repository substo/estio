# DearBuild 3.1a — First-party element picker

The prototype runs in a synthetic Studio Library on local Chrome. All code lives in [the test fixture](../../tests/dearbuild-picker). The task branch started from `35ee2ba97dbc31512aeb5446ab73ee717cbdd541` and stays registered for unpublished integration.

## Fixture contract

| Input or change | Expected behavior |
| --- | --- |
| Open the original Library at 1280 × 844 | Show search, one synthetic source, **Add source**, **Add example source** and **Enter Review mode**. Library actions work normally. |
| Enter Review mode | Disable interaction with the Library using `inert`. Focus the first selectable overlay button. Tab and Shift+Tab move between controls with visible focus. |
| Click or tap the nested plus icon | Select its parent **Add source** control. Keep the point relative to the control. Library click, pointer, touch and input handlers stay idle. |
| Use Enter or Space on a focused target | Select the center point. Move focus to **Comment**. |
| Press Escape while selecting or writing | Discard the pending selection and text. Restore focus to the control that opened Review mode. Restore normal Library interaction. |
| Keep a note | Require a comment with at least one non-whitespace character. Keep the exact comment and any nonblank goal as plain text in memory. |
| Resize to 390 × 844, replace the button node, reload and rename it **Import video** | Resolve the same key and semantic version. Recompute the pin from the current button bounds. Replay the original JSON after reload from the test harness. |
| Remove the target, change its semantic version, duplicate the key or change the page context | Hide the pin and show **Reattach note**. Keep the original text. In that session, require explicit selection even if the original target returns. The missing fixture gives another button the exact **Add source** label. |
| Change the fixture to an empty Library | Show its empty message. Keep Review mode and the creation controls available. |

The application declares target keys and versions beside actual button references. The prototype resolves the declared route template, one matching key and that key's semantic version. The version changes when a control changes purpose. A label change keeps the version. The viewport class describes capture conditions. A viewport class change still allows recovery. The picker uses each element's current bounds to place the pin.

An example record follows. The pointer coordinates range from 0 to 1 and round to three decimal places. The narrow class applies at 599 CSS pixels or less.

```json
{
  "anchor": {
    "key": "studio.library.add-source",
    "version": 1,
    "routeTemplate": "/studio/library",
    "viewportClass": "wide",
    "position": { "x": 0.18, "y": 0.54 }
  },
  "comment": "Keep the original notes.",
  "goal": "Preserve human notes."
}
```

The browser test checks the full record, including absence of the synthetic form value, source title, record ID, token, query and fragment. The picker reads note fields and declared UI metadata. It uses no text or selector fallback when resolving a pin. The fixture keeps screenshots, clipboard contents and network data outside the record. The test only supplies the original document through request interception. Chrome runs offline with service workers blocked, a restrictive content security policy and a request count check.

## Repeat the checks

Run from the checkout root with the existing dependencies and local Google Chrome. The targeted TypeScript configuration includes the prototype, fixture and browser tests.

```zsh
python3 scripts/local-heavy-work.py status
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap tests/dearbuild-picker/picker.browser.test.ts
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc --noEmit --strict --skipLibCheck --target es2017 --module esnext --moduleResolution bundler tests/dearbuild-picker/*.ts
git diff --check
```

At the original revision, all six tests passed with zero skips on Node 26.6.0 and local Chrome. Strict targeted TypeScript 5.9.3 and Git whitespace checks passed. The browser tests saw only the expected intercepted document loads.

| Picker asset | Minified | Gzip |
| --- | ---: | ---: |
| JavaScript | 4,218 B | 1,820 B |
| CSS | 679 B | 359 B |

The browser test measures each asset with esbuild and Node gzip. The estimate excludes the synthetic Library and test runner.

## Selection during a Library update

Local integration included `cbbe8f62` as `587c86ca`. The original picker restored a saved pin after a rename. During active selection, replacing a button left zero selectable controls. The integration correction rebuilds the choices on refresh. Focus follows the control only if its route, unique key and semantic version still match. Otherwise, focus moves to **Cancel review**. A route change clears all choices. A change of meaning during writing blocks the save and keeps the text visible.

The [seventh test](../../tests/dearbuild-picker/picker.browser.test.ts) covers these changes. All seven passed with zero skips. Strict targeted TypeScript and whitespace checks passed. The updated JavaScript measured 4,601 bytes minified and 1,965 bytes compressed. CSS remained 679 and 359 bytes respectively. Use 5,280 bytes minified and 2,324 bytes compressed for the revised baseline.

### Two controls for one feature

The [Library view](../../app/(main)/studio/_components/library-browse.tsx) can show both **Add source** in its header and **Add your first source** in its empty state. Both use the [same dialog](../../app/(main)/studio/_components/library-add-dialog.tsx). Assign a distinct stable key to each placement. Both can refer to the same product feature. Preserve a pin's placement when the label changes. Require reattachment if the placement disappears.

A temporary fixture used the actual server-rendered closed buttons and nested SVG icons. A direct Node import reached the Next.js server-only guard. For the isolated test, a stub threw if React tried to render the closed import form. Both existing button tests passed with that stub. The fixture used static markup and synthetic event handlers. It did not hydrate Studio or open a real import dialog.

All three additional offline checks passed after the correction.

- Pin the empty-state button at 390 px. Populate the Library. The note stays unattached until the reviewer explicitly selects the header. The comment and goal survive. The header pin follows the rename.
- Change the target version during writing. Saving fails. The comment remains available until cancellation.
- Replace the focused control while selecting. Keyboard focus moves to the equivalent renamed control.

The scratch copy was removed. The unpublished task checkout stays available for integration. It had no build output to reclaim.

## Limits

- The fixture covers mouse clicks, keyboard selection and Chrome touch emulation. Physical phones, stylus input, screen readers and other browser engines still need checks.
- The fixture supports visible buttons in one document. It refreshes geometry on viewport resize and document scroll. The fixture calls refresh after it replaces its Library DOM. Page, region, iframe and shadow DOM selection are outside this prototype.
- The fixture replaces one note in memory. A real Chrome reload clears it. The test passes back the original JSON to simulate recovery from an authorized application.
- The prototype has no production entry point. Grant exchange, edition and release identity, authorization, persistence, duplicate submissions and candidate comparison are separate tasks.
