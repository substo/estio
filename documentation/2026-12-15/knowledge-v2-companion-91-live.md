# Knowledge reader and Companion 91 in production

15 December 2026. Times below are UTC. The owner approved release `6841c700`, the automatic sweep and the idle companion update.

## Release verification

The clean canonical checkout on `release/studio-go-live` matched the fetched tip. Green served `e9727d40`. The [candidate checks](knowledge-v2-companion-91-release.md) preceded the rollout. The owned command `PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh` ran from 14:30:10 until 14:41:46 and exited zero. The build generated 110 pages. The local backup check found a clean working directory. Prisma applied no migrations.

Blue served `6841c700646c0a8a59553794da74ee83e1b28fb5`. The manifest, health response, version endpoint, public Estio HTML and canonical build verified the deployment. All four build IDs matched `F4o8_Nkub3tX2j7Fca6y6`. The 20-second soak passed. The Studio worker, scraper and viewing relay were online. The script scheduled the old green process to drain after 900 seconds. No rollback occurred. A second check after the Mac restart confirmed the same build and services.

All 33 release migration checksums matched. The ledger had 279 rows, zero pending and zero unfinished migrations. All 431 citation snapshots matched. Erasure readiness passed with zero journal entries. No public Knowledge version existed.

Local free space started at 24,561,385,472 bytes. The six-second samples reached 19,800,297,472 bytes at minimum, above the 10 GB device floor. The post-release inventory measured 24,536,539,136 bytes. No registered compiler cache qualified for removal. The eight older retirement candidates still had six T3 bindings and two sets of local ignored files. Keep the active task checkout and the canonical build.

The browser-data, cache and protobuf warnings repeated. Next skipped its built-in type validation. The separate changed-entry check passed before release. The dependency installation reported the same 66 findings as before, including 37 high and three critical. No dependency change was part of this release.

## Signed-in Substo

The existing Harbour Library test contained 18 numbered links with six distinct destinations. All six pages opened. I compared the displayed quote digest against the saved quote for each approved Statement, revision and evidence ID. All matched. The nested Loans link also opened the exact revision 2 quote.

Back from repeated numbered links in Loans returned to the correct page but focused the section list item. The original link still existed. This happened at 1280 and 360 pixels. Both the outline and evidence return code request focus when the page loads with a selected nested topic. The [earlier fixture](knowledge-v2-statement-bullet-citations.md) missed this case.

The ordinary Loans view and Review had matching document and viewport widths of 360 and 390 CSS pixels. The More menu extended from 105.6 to 345.6 pixels at 360 and 134.4 to 374.4 at 390. Escape restored focus to More. Close review returned to the selected topic. One proposal remained pending. The tab was closed. No proposals were decided, messages sent, live sources added or preferences changed.

The bell showed the same-version Claude recovery. A read-only count rose from three to four notices. Exactly one new in-app delivery followed a failure for the same version. Its Computer link matched. There were no duplicate states. Read and click timestamps remained empty. No model-specific transition occurred.

## Automatic comparison

The release sweep woke the opted-in watch at 14:41:44. Companion 90 collected two turns in one whole exchange. The recorded text was 4,076 UTF-8 bytes, with a largest turn of 2,548 bytes. Neither turn had the user role. Codex reached the completion request but the native usage check rejected the attempt at 14:45:55 with `knowledge_token_limit`.

| Meter | Observed |
|---|---:|
| Native input | 550,996 |
| Cached subset of input | 524,960 |
| Output | 4,093 |
| Total input plus output | 555,089 |
| Per-lease token limit | 96,000 |
| Elapsed time | 219,071 ms |
| Per-lease time limit | 300,000 ms |

The failure receipt recorded Codex and no model name. The run stopped with an allowance debit of 12,000,000. That debit represents the remaining run allowance under the stop policy. It is separate from observed token use and from money. The paid allowance was zero. Both editions reported no holds or recent settlements. No paid usage row appeared.

The Mac recorded 48 operations. They included two thread reads, two outline reads, 24 searches, 14 full section reads, five proposal requests and one completion request. No tool error was recorded. The trace counts operations inside grouped reads. It cannot establish the number of model requests. The [earlier scripted replay](knowledge-v2-scheduled-comparison-convergence.md) injected final usage. It did not predict cumulative native usage.

Across five collections including retries, zero comparisons committed. The original 33 turns remain outstanding. The saved position did not advance. There were zero new pending or applied changes. The watch retained Ask first. The scheduler set the next eligible time to 16 December at 01:26 UTC. The one existing read-only follow-up now runs at 01:42 UTC, 03:42 Cyprus time. The single-exchange stop guard can refuse the same input under an unchanged strategy. Never clear the guard or force replay.

## Mac update and remaining gates

At 14:46:15 the idle check confirmed one pairing, zero queued or running jobs, no watch or embedding leases and no paid holds. I restarted the existing LaunchAgent from the clean canonical checkout. Companion 91 started at 14:46:27. Its fresh Substo heartbeat reported Setup 14, E5, 16 handlers, Codex 0.177.3 and Claude 2.1.346 admitted. Claude use was limited to startup checks. Estio had no paired Mac.

Keep the scheduled comparison and nested Back focus open. The [combined acceptance record](../2026-12-14/knowledge-v2-release-acceptance.md) still separates real device interruption, multi-day observation and signed-in checks. The [final source tests](knowledge-v2-final-source-readers.md) used disposable sources only. Production erasure remains off.

## Comparison regression to preserve

A read-only check compared the five subsequent collections with the original 33-turn collection for the same watch. All five started from the same position. Both leading turns matched the original JSON in every collection. Both were assistant turns. The first user turn in the original was number three. This rules out a changed opening pair as the cause of the last retry. The current [exchange reader](../../lib/studio/companion/knowledge-conversation-exchanges.ts) can retain an opening assistant block. Keep its attribution and coverage. Do not treat it as an owner decision or drop the block to advance the saved position.

Use a synthetic leading pair of 1,528 and 2,548 bytes, followed by user and assistant exchanges. Exercise the [comparison broker](../../lib/studio/companion/knowledge-conversation-comparison.ts) and native adapter together. Reproduce many related searches, full target reads and several changes. The refusal control must keep all reported input, including cached input, and leave the cursor unchanged.

A successful fixture must account for repeated native context across requests. A final total injected just below the cap cannot demonstrate lower usage. Reduce model round trips and repeated context while preserving full reads of revision targets, access checks, source coverage, exact quotes and current approval settings. Check the persisted single-exchange stop guard on restart, recovery after commit and unchanged replay. Keep the 96,000-token and 300-second limits. Do not reclassify cached tokens or change the Location order.

## After the green drain

At 14:57 UTC, the serving manifest no longer listed green. Blue, the Studio worker, scraper and viewing relay were online. The public HTML and version endpoint still matched the canonical build and manifest. The CLI recovery notice count stayed at one, unread and unclicked. The paired Mac reported all 16 handlers, both CLI startup checks and E5 ready. No new paid usage row existed.
