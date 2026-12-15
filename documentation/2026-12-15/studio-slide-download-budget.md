# Studio video import download limit

## Evidence

A 1,125-second video saved its 299 transcript segments at 17:33 UTC. The companion tried two slide downloads. The second returned a file above the 500 MiB limit at 17:55 UTC. The import reported a partial result with zero slides. The original filter accepted formats with missing size estimates and selected one format per download.

A later YouTube metadata check returned 186 formats. The highest eligible candidate was 2160p at about 458 MiB. The list also included 1440p at about 223 MiB and 1080p H.264 at about 128 MiB. Downloads can exceed their estimates. These figures describe candidates before a download.

The summary request had no job ID. The device claim returned early when it found no queued jobs. The summary claim handler needs to see a pending request so it can create the job.

Knowledge intake started from the saved transcript during the slide scan. It stopped at its token limit with zero saved updates. It had no OCR evidence for a slide intake. Slide OCR provides separate evidence for Knowledge and leaves the saved speech transcript intact.

## Changes

- Companion 94 ranks formats by resolution within the existing byte limit. It uses exact sizes, estimates, or bitrate and duration.
- The companion checks the temporary and completed file sizes. It removes oversized files before it tries another rendition.
- One format list supplies the retries. The companion retains the existing YouTube request pacing and the 40-minute slide download budget.
- The import shows the resolution and codec from ffprobe. The source offers Redo slides only while Knowledge work continues.
- The scheduled claim can reach the existing Library summary handler when a request belongs to the paired account. The same processing and text gates apply.
- The Knowledge failure card offers a retry with the existing subject selected. The normal Knowledge intake and review rules apply.
- Summary updates share the source page's adaptive refresh.

## First production redo

Companion 94 claimed the job. yt-dlp rejected an unquoted, numeric format ID because the filter compared a number with a string. Companion 95 quotes the ID. The installed yt-dlp selected format 401 at 2160p after this change.

## Long slide scans on older Macs

Companion 95 downloaded the 2160p AV1 stream within the byte limit. The M1 decoded the stream in software and projected a scan beyond the 15-minute limit. Companion 96 prioritizes H.264 and HEVC at 1080p or above for videos of ten minutes or longer on M1 and M2 Macs. A redo checks the cached stream before it reuses high-resolution software video. [Apple media engine specifications](https://support.apple.com/en-us/111902), [Apple AV1 decode specifications](https://support.apple.com/en-gb/117735).

## Verification

The TypeScript tests cover format sizing, the fallback chain, cancellation of an oversized partial file, and the saved transcript during slide work. The frame extractor's Python tests cover OCR and extraction. The scheduled-claim SQL test checks that a partial transcription with failed slides can produce a summary from its saved transcript.

The production migration rehearsal used a transaction with a two-second lock timeout. PostgreSQL accepted the function change and rolled back the transaction.
