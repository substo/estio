# Phase 5 scheduled conversation import

**16 December 2026, 02:23–02:27 UTC. Phase 5 acceptance remains blocked.** The scheduled import completed zero of the original 33 turns. The saved position still matches the starting position. No work was running when checked.

## What happened

All times are UTC. Each row describes the end of one comparison or one collection attempt. The parent watch records failure separately.

| Date and time | Stage | Turns collected | Recorded operations | Observed native tokens | Result |
|---|---|---:|---:|---:|---|
| 15 Dec 12:35:37 | Companion 88 comparison | 9 | 41 | Unknown | Read limit. The watch failed at 12:35:54. |
| 15 Dec 14:45:55 | Earlier comparison | 2 | 48 | 555,089 | Token limit |
| 15 Dec 15:26:49 | [Companion 92 comparison](../2026-12-15/knowledge-v2-companion-92-live.md#automatic-comparison) | 2 | 44 | 135,595 | Token limit |
| 15 Dec 19:01:04 | Comparison after the [Companion 93 restart](../2026-12-15/knowledge-v2-companion-93-release.md#mac-update-and-remaining-live-check) | 2 | 47 | 183,463 | Token limit |
| 15 Dec 21:14:48 | Companion 96 collection | No batch | 0 comparison operations | No dispatch | Same exchange stopped |
| 15 Dec 23:43:55 | Companion 96 collection | No batch | 0 comparison operations | No dispatch | Same exchange stopped |
| 16 Dec 02:07:56 | Companion 96 collection | No batch | 0 comparison operations | No dispatch | Same exchange stopped |

Companion 93 started at 15:54:43 on 15 December. The only subsequent comparison for this watch collected the first two turns at 18:59:44. The watch recorded failure at 19:01:20. The next Mac startup was at 19:02. Unrelated Mac operations were excluded by matching comparison jobs to their operation records.

The usage receipt confirms Codex. The specific model was unreported. The comparison took 72.548 seconds. Input was 182,762 tokens, including 161,542 cached tokens. Output was 701. The total exceeded the 96,000-token allowance by 87,463. The failure debited 12,000,000 tokens from the run allowance. That debit was an accounting limit. Actual observed usage was 183,463. Paid API allowance was zero. There were zero new paid usage reservations across either edition after the restart.

The Mac recorded two thread reads, three outline reads, 14 searches and 28 section reads. All 47 operations were reads. There were no recorded tool errors, proposals or completion calls. One model request can contain multiple operations. The [86,087-token simulation](../2026-12-15/knowledge-v2-companion-93-scheduled-comparison.md) used a different read pattern. It did not establish live performance.

## Integrity and next check

The collection attempts all started at the same saved position. Successful collections returned the same opening pair. No comparison committed. The watch produced zero pending changes, applied changes or duplicate writes. Ask first is still set. There were no new receipts to test for accessible quotes. Ordered continuation, evidence access and replay after successful publication remain unverified.

Companion 96 started at 19:35:55. Its recovery state retained the single-exchange stop for strategy 4. All three later collectors reported that same stop. None created a comparison job or a usage receipt. The last parent watch failed at 02:08:02. The next eligibility is 12:48 UTC on 16 December. This is backoff, with no queued continuation. An unchanged exchange and strategy will stop again. No additional timer was scheduled.

Before another live check, reproduce the 47 reads on disposable evidence. Test whether a bounded read plan can finish the whole exchange with exact quotes and the existing allowance. Verify rejection of overage, ordered progress and unchanged replay. Recheck the next eligible natural comparison after a tested change. Keep the saved stop and cursor intact.

## Production checks

The green serving manifest, canonical commit, build file, public HTML and version endpoint agreed. Health, the web process, Studio worker and scrape worker passed. The older helper pinned a historical release. The current comparison used the canonical revision. A later deployment includes the video release and all six migrations. The paired Mac still reports Companion 96, Setup 14 and E5 with processing enabled. The newer video workflow still needs Companion 99 and live acceptance.

Both helper manifests and their listed files passed ownership, permissions and checksum checks. Verification used read-only queries and local aggregate counts. No test job, restart, deployment, settings change or provider call ran for this check.
