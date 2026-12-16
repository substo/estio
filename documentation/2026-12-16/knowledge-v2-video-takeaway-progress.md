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

## Completed Library request

At 12:10:06 UTC, all 16 parts of the original request had succeeded. Each job needed one attempt. The updated presenter read the saved parts in memory without modifying production. It showed 55 points after 14 parts, 60 after 15 and 62 at completion. All 62 had a saved quote. This counts quoted results. It does not evaluate the accuracy of each conclusion.

The request took 35 minutes and 41 seconds from acceptance. That includes the initial wait of about 13 minutes for the first saved part. The video still had zero active Knowledge destinations. This was the owner's request on the earlier release. No test submission, forced retry or sharing action ran in production.

## Combined verification

The updated view shows a point when Studio saves its part. It does not stream unfinished model text. The active list puts incoming points first and keeps the open quote in place. The finished list uses video order.

Seven focused checks passed, including phone and desktop Chrome tests with synthetic data. They covered waiting, reading, out-of-order results, quote focus, retries and a finished read with no points. Strict TypeScript passed for the changed entries and their imports.

The first combined database run found a test device token already in use by another fixture. Commit `45a48fa8` gives the disposable device a unique token. The production pairing rules stayed unchanged.

The production rehearsal applied the one pending claim compatibility migration inside a transaction. The function check passed. Explicit rollback finished in 899 ms. A fresh connection confirmed unchanged schema, permissions, migration ledger, 102 Knowledge tables and all 366 exact saved citations.

Routine cleanup left 19,361,091,584 bytes free. The minimum was 22,884,901,888 bytes. With one-time permission, the release coordinator verified and removed only the 23 November webpack server production cache files in the shared checkout. The measured gain was 4,447,703,040 bytes. The next preflight measured 25,171,382,272 bytes free. The paired Mac reported Companion 101, no running jobs and no leased embeddings. Three repository checks remained queued. Neither edition reported a paid hold or recent settlement.

The combined run passed all SQL assertions on disposable PostgreSQL 17 with pgvector. Of 147 Node tests, 146 passed on the first run past the token collision. The final Website fixture did not model the Estio platform administrator lookup introduced by `91d58afe`. Commit `91443fb9` adds that lookup and keeps separate assertions for each realm. All 12 tests in the final group passed on replay. The product permission checks did not change.

## Release candidate

The clean task build at `4c4d12e1` produced `9txVhxfQ9VJ7HKIhcTZn7` and 101 static pages. Free space started at 26,583,371,776 bytes, reached a low of 17,058,304,000 and ended at 19,786,366,976. Clearing the idle task compiler cache recovered 3,677,696,000 bytes. The build repeated the existing protobufjs and browser data warnings. The production build skips whole-project type validation. The separate scoped check covered the changed Library entries and imports.

One fast-forward advanced the remote release from `1ea7033b` to `4c4d12e17e05989281d50af9bfa8bc3e6b01af6a`. The clean canonical checkout matched the verified remote tip. The last confirmed production manifest at this point was blue `1ea7033b`. This step did not publish the new screen.

## Production verification

The approved web release `4c4d12e1` went live on green on 16 December 2026. The clean canonical checkout matched the fetched release tip. The production script exited 0 at 13:10 UTC. No traffic rollback ran.

- The routine space check initially left 21,137,797,120 bytes free. The companion reserve required 22,884,901,888 bytes. After the owner approved the exception, the coordinator checked the four idle production compiler packs in the canonical checkout. Clearing only that cache recovered 3,115,802,624 bytes. The old build ID and fingerprint remained intact until the owned build.
- The release volume had 25,316,110,336 bytes free at the start, 18,480,635,904 at the lowest sample and 21,248,262,144 at exit. Post-release inventory found 21,230,825,472 bytes after routine cleanup. That was 1,654,076,416 bytes below the reserve for a new build.
- The migrate-only deployment applied `20261219286000_studio_transcript_takeaway_claim` once. The live checksum matched the repository. The build produced 101 static pages. It repeated the browser data and protobufjs warnings.
- Health and the post-switch checks passed. The local build ID, release manifest, public version endpoint and HTML agreed on `iz59ItcZsKh7-0eFqhZPO`. PM2 showed green, the Studio and scrape workers and the viewing relay online. The previous blue process was still online during drain.
- Companion 101 stayed online. The settled check found no running jobs, no leased embeddings and the same three queued repository checks. Neither edition recorded a paid hold or recent settlement.
- Read-only checks showed one original request, 16 successful parts, 16 total attempts and no active Knowledge destination. The released component rendered the saved results in memory with a test tenant and router. It showed “Finished reading”, 16 of 16 parts and 62 points with 62 quote controls. The data did not leave the check. No new read or link ran.
- Both browser attempts reached “Sign in to Substo”. The desktop bridge had no available browser window. Signed-in acceptance, Devices and AI Settings screens remain unverified. The first transient browser error remains unidentified.

The owner then reported that the 62 separate items were too fragmented. The map work below follows this release.

## Video map acceptance

The read contains 40 distinct paths across three top-level topics. One topic has 56 points. The other two have five and one. Of 62 items, 47 were marked important. A filter for important items alone therefore leaves most of the list. The saved transcript summary is present.

1. Open a completed video. Start with a short summary and show the outcome. Make the method easy to find without reading the whole list.
2. Follow the workflow across parts. Keep the inputs, rationale, steps, examples and checks together when supported. Leave opinions and unverified claims attributed.
3. Open an exact quote with a pointer, keyboard or touch. Dismiss it without moving the reading position. Preserve source times.
4. Adapt the method to another tool. Separate the proposed change from what the speaker demonstrated. Preserve the conditions and intended outcome.
5. Check non-instructional content and a video with no summary. Avoid inventing steps. Keep earlier progress, Retry and sharing safeguards.
6. Verify that opening a map does not read the transcript again, contact a model, or add anything to shared Knowledge. A user must choose a destination.
