# Video key points and live progress

## The reported problem

The Library showed “Starting takeaway extraction…”, “Queuing…” and “Finding supporting evidence…” for one action. None indicated whether the Mac had begun reading. The last line also disappeared as soon as the first point arrived. A successful section with zero findings could look identical to a pending section. The user saw a red error before a second click succeeded. The error text was not retained.

## Read-only production check

At 11:34 UTC on 16 December, Studio accepted one transcript request for the reported Library video. The source version matched. The request produced 16 sections. At 11:40 UTC, all 16 jobs were due, queued for Codex on the paired Mac and had zero attempts. There was no second saved outline. This does not identify which error the first click returned.

- The Mac reported a fresh heartbeat with processing enabled. It reported memory pressure and later CPU pressure. The scheduler only claims this type of job on a normal resource turn. A queued section is not proof of reading.
- The 367 saved input units contained 299 speech segments and 68 units of slide text. Fifteen sections contained slide text. The previous box incorrectly said it skipped slide text. The transcript selection includes available on-screen text. A saved summary is separate.
- A subscription text job returns a structured result for a section. Only checked, saved points can be displayed as results. A section can produce no points. Count completed sections separately from the number of points.
- The two browser attempts reached sign-in. No password, session export, retry or new provider call was requested. The stored checks used a read-only transaction and counts. No source text was copied into this report.

## Acceptance checks

Check a first click, a repeated click after a slow response, waiting for the Mac, a partial result and completion. Reload the page during the request. Verify the count and saved text survive. Include a completed part with no points, completion out of order, an interrupted part and an old result. A new Library request must not relink the video to a subject. Test keyboard operation and a narrow phone layout.
