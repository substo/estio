# Library Brainstorm in Ask AI · 17 December 2026

Open a Library video with organized points. Select **Knowledge**, then **Brainstorm** in Ask AI. Select **Resume brainstorm** to return to a saved session. The first round uses the existing Mac subscription route. An optional goal can guide it. Opening Ask AI alone sends nothing.

The Knowledge pane keeps the overview, concepts, saved points and read controls. The Ask AI pane switches between Chat and Brainstorm. Desktop starts Brainstorm at half the available width. Resizing it leaves the Chat width preference intact. A phone uses the existing full-screen Ask AI sheet. Source permissions and the active read control availability.

## Offline verification

- The integrated Chromium fixture in `studio/tests/video-synthesis-reader-browser.test.ts` passed at 1280, 1024, 360 and 320 CSS pixels. It checked the two desktop widths, mobile sheet, unsent question, existing round, votes, bookmarks, reload, retries, web opt-in and script brief handoff. Re-selecting the active mode did not send a request. The fixture uses simulated responses and dictation.
- Another 23 focused tests passed for the shared panel, navigation, destinations, agent chat and Brainstorm. Strict TypeScript passed for the changed entries and imports. Git reported no whitespace errors.
- The initial phone test expected a closed sheet on reload. It now checks the remembered open sheet and closes it before returning to the source.
- The owner will check live generation and the script workflow on a different video. This change contains no schema, routing or Companion changes.
