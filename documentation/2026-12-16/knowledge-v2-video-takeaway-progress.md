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

## Natural recovery

The original request resumed without intervention. The first part finished at 11:47:27 UTC. It saved three points. Four completed parts yielded 14 displayable points. Six completed parts yielded 23, then the Mac paused again. It reported memory and CPU pressure at different times. Two later heartbeat timeouts briefly made the device appear offline. The same process reconnected and the seventh part finished at 12:00:07 UTC. No second outline, restart or forced retry was necessary. The first claim error near the request was a device-side 503 after enqueue. That cannot establish which error the browser saw.

The first verification used the outline reader in a read-only transaction. Its source check takes a share lock, which PostgreSQL refused. The second verification selected the same saved review results and unit positions without locks. The production outline presenter processed them in memory. Only counts were retained.

## Integrated changes

[The Library panel](knowledge-v2-video-takeaways-ui.md) entered the task at `9166a981`. The [queue and request checks](knowledge-v2-video-takeaways-server.md) entered at `c16cc0ff`. The stored provider preference is `location_order`. Actual jobs use the paired Mac. The UI now takes the server's device flag into account. A progress bar counts saved parts, including parts with zero points. The active time range comes from the current part. Checked text appears before the full read finishes. The action and the result are separate from sharing a video with a subject.

The review also checked the served Library input path. It reads corrected speech alongside available slide text. It does not derive points from the saved summary. The earlier settings report described the old page copy. That description was incorrect for the transcript selection. The unrelated Phase 5 comparison candidate stays on its own branch. This release requires no Mac restart.
