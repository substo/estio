# Studio brief editor and Knowledge choices

17 December 2026. Local checks only.

## Writing from a saved idea

The Library and Content routes can open the same editor with `?mode=script&brief=open`.
The brief and the script share one autosave queue. Each write checks the record version.
The brief keeps the original turn reference across edits. Clearing the brief removes that reference.
Write script saves pending changes first. A conflict keeps local text and blocks the request.
The Mac subscription creates a proposal. A separate action applies it.

The empty script accepts text directly. A drag handle, keyboard shortcuts and block options can move each block.
Selected text can open a scoped rewrite in Ask AI.
Details holds the template, review status, content stage and archive controls.
Changing script text clears review and approval. A brief edit preserves both.

## Choosing what to save

The video Knowledge header and the source Ask AI slot use the same Save to Knowledge dialog.
A method choice sends the whole concept, ordered steps, details and quotes to Review after a preview.
It leaves video links unchanged. The whole video choice opens a separate destination confirmation.
When no current synthesis exists, the dialog explains how to prepare concepts.
Private and restricted videos have no new sharing action. Existing destination controls remain available for unlinking.

## Checks

- `npx tsx --test lib/studio/{content-policy,script-blocks,script-brief-edit-policy,script-brief-policy}.test.ts` passed 20 tests.
- `npx tsx --test studio/tests/brief-editor-browser.test.ts` passed in offline Chrome at 1280, 360 and 320 px.
  Checks included direct typing, desktop drag, keyboard reorder, selection, stale versions and undo during a save.
- `npx tsx --test --test-concurrency=1 studio/tests/{video-destination-browser,video-remember-browser}.test.ts` passed both suites.
  The fixture switched between scopes before confirmation. It previewed a two-step method and sent the selected index only.
  It also checked a missing synthesis, private access, duplicate confirmation, keyboard focus and a fresh link after unlinking.
- Scoped TypeScript covered editor and Library page imports. Browser fixtures used simulated server actions and synthetic data.

These checks did not use a live provider, a signed-in production session or a production database.
