# Knowledge video release checks

## Before the release

On 16 December (Cyprus), the production guard reported green revision `beddd00b`. The canonical build, public HTML and version endpoint agreed on `p1pTo4wgtqNIsTn1Ts1Rv`. Health passed. The application and Studio and scrape workers were online. The Substo Mac reported Companion 96, setup 14, E5 and both CLI subscriptions. This was the version before the video changes.

The [original comparison](../2026-12-15/knowledge-v2-video-intake-baseline.md) still matched both records. The checks compared digests of the applied captures, all ordered speech segments, and all slide text and occurrences. Both recordings belonged to the same Substo Location and owner. Each applied capture was a successful slide pass. Earlier slide passes stayed out of the comparison.

- The 19-minute video had one enabled source and one old import in an existing subject with Automatic approval. A new comparison requires explicit confirmation. Check the historical debit before authorizing a new allowance.
- The 40-minute video had no import. Check that correction alone creates no Knowledge work. For acceptance, create a separate test subject and set Ask first before confirming that destination. Leave its proposals pending. Normal Library imports must create no subject.
- The earlier Harbour Library test subject was absent from the active topic list. The earlier acceptance record remains historical evidence.

## Space

The cleanup removed the verified compiler cache of the retired video-quality checkout. It freed 4,121,808,896 bytes. Filesystem compression reduced allocated space by another 1,027,420,160 bytes across 14 older, detached Knowledge previews. Checks verified 5,478 files against their original bytes and metadata. The previews stayed at their original paths. The canonical build and the other worker's unpublished checkout stayed untouched.

## First production attempt

The [combined release](knowledge-v2-video-integration.md) reached the remote at `357bf3b1`. Its clean canonical checkout started the owned migrate-only script at 22:43 UTC on 15 December, 00:43 Cyprus time on 16 December. The task build and the canonical release build are separate. The task build passed. Its output and evidence remain available. Automatic cleanup deferred because this session was active. The coordinator checked the completed build directly. Only working-directory references to the checkout remained. No process had its build open. Releasing the task's own compiler cache increased free space from 19,270,987,776 to 22,918,324,224 bytes. No temporary database was removed or compressed.

The canonical deployment started with 22,362,012 KiB free. During the build, remote Git verification timed out and then exceeded the 20-second freshness window. The lease client stopped the rollout. The coordinator stopped the remaining local compiler after lease failure. The owned script exited 143. The lowest observed free space was 19,588,145,152 bytes. The interrupted canonical build is ineligible for reuse.

The green manifest and the public version still identified `beddd00b` and `p1pTo4wgtqNIsTn1Ts1Rv`. The database still had 276 completed migrations. None of the six new migrations had applied. Both source digests and approval scopes matched. Companion 96 was idle and had a fresh E5 heartbeat. No repair, new subject, allowance, model call or Mac restart ran for this attempt.

Two independent remote Git reads on the existing SSH connection also stalled. A separate SSH control path returned the expected full SHA in 2.789 seconds, then 0.821 and 0.864 seconds. Keep the existing lease expiry, heartbeat and identity checks. Use a separate SSH connection for Git on an approved retry.

The post-failure check verified public HTML, version, health, the green manifest and the PM2 app and workers. All 15 lease-client tests and 11 server-guard tests passed. A final space reading showed 23.89 GB free. None of the four stopped temporary database copies needed compression.

## Later release and Mac verification

The owner approved a retry. By 04:55 UTC on 16 December, a later release already contained the candidate. A new SSH connection verified the clean canonical and remote tip `98f45bc5`. Git confirmed `357bf3b1` was an ancestor. The companion scripts, companion modules and migration files had no differences between those two revisions.

The green manifest, public HTML, version endpoint and canonical build agreed on `HjkvvRfG9OSr5xfDkORkE`. Health passed. The application, Studio worker, scraper and relay were online. The migration ledger showed 282 completed migrations including all six video migrations. No repeat deployment was needed. No temporary database copies were compressed.

At 04:56:43 UTC the idle Mac restarted from the verified canonical LaunchAgent. The same Substo device reported Companion 99 with processing enabled, Setup 14 and local E5. Both CLI startup checks passed. The original owner, Location, subject link, speech and slide digests matched. Neither video had a new destination or correction job. The 19-minute video retained its old subject link. The 40-minute video still had none.

The correction command marked both videos eligible in a transaction that rolled back. A separate read-only check ran the released matcher on both applied captures. It returned 101 and 105 candidate groups in four batches each. All 249 candidate choices reached their batches once and stayed within the size limit. Both reported “Maubin” occurrences had “Mobbin” as a choice in the second batch. These are candidates. The check did not publish corrections or start learning.

The shared order still allowed Claude as fallback. The supported correction and comparison commands use this order. The preview browser required sign-in. No credentials were entered. Signed-in acceptance, actual corrections, destination confirmation and accepted or pending counts remain open.

### Section coverage on the live captures

The released database functions planned the current speech and slides in a read-only transaction. Both plans had unique section keys, contiguous positions and the expected final position. These counts describe the uncorrected captures. They do not measure finished comparisons.

| Recording | Speech segments | Speech sections | Slides | Slide sections | Missing OCR recorded |
|---|---:|---:|---:|---:|---:|
| 19 minutes | 299 | 29 | 70 | 21 | 2 |
| 40 minutes | 311 | 36 | 35 | 19 | 0 |

The matcher offered one choice for each of the two “Maubin” spans. Both choices were “Mobbin”. It proposed no exact-span replacement for “Rex”, “Grok bot” or “Ross”. The [evidence review](../2026-12-15/knowledge-v2-video-intake-baseline.md#evidence-checks) explains why those examples are uncertain.

The shorter video still has its two original usage receipts, including the zero-token retry. Neither source had an open usage lease or an allowance renewal. No AI order change, correction job, Knowledge destination or renewal was submitted in this check.

## Live video acceptance

The owner approved Codex only for both checks. At 05:01 UTC, Settings changed from version 67 to 68. The effective Knowledge route contained only the paired Codex subscription. Paid API funding was zero. Both real correction jobs started from the applied captures. An earlier command with an ambiguous SQL name rolled back. A fresh check found no jobs from that attempt.

### Transcript correction

Companion 99 completed the checks at 05:09:44 and 05:10:18 UTC. All eight batch receipts identify Codex. The results below come from the stored revisions and receipts.

| Recording | Groups checked | Batches | Corrections |
|---|---:|---:|---:|
| 19 minutes | 101 | 4 | 8 in eight segments |
| 40 minutes | 105 | 4 | 0 |

Both “Maubin” spans now read “Mobbin”. The eight changes used slide evidence and six distinct replacement strings. The check did not change “Rex”, “Grok bot” or “Ross” to a guessed spelling. The 40-minute check completed with no accepted changes. Correction alone started zero new Knowledge comparisons.

### Explicit destinations and limits

At 05:10:47 UTC the two approved tests selected their destinations. The shorter video retained its existing Automatic subject. The longer video used an isolated test subject with Ask first. The test did not approve any proposals. Regular Library imports still require an explicit destination or an authorized watch.

The shorter video stopped before dispatch because earlier attempts had consumed its shared allowance. At 05:11:15 UTC the requester renewed that allowance once. The limit remained 12 million tokens and eight active hours across speech and slides. Each lease still had a 96,000-token limit. The long video needed no renewal.

Four real comparisons on the shorter video used 114,403, 113,492, 108,642 and 108,489 tokens in order. The first interval split three times. The fourth interval contained one whole speech segment. It used 108,199 input tokens and 290 output tokens. Six tool calls included three searches. The model requested completion but the usage check correctly refused the write. Splitting the original source again cannot reduce a single segment. Measure the repeated model input, instructions, tool schemas and search results before changing the comparison path.

The longer video automatically resumed when Mac resource pressure cleared. Five comparisons used 147,158, 142,163, 97,642, 97,268 and 96,822 tokens in order. The final single segment used 96,451 input tokens, including 84,773 cached tokens, and 371 output tokens. The final short-video attempt included 91,343 cached tokens. Cached input is a subset of input. The totals count it once.

### Final result on Companion 99

| Recording | Codex attempts | Comparison tokens | Speech sections saved after splitting | Added | Updated | Pending review |
|---|---:|---:|---:|---:|---:|---:|
| 19 minutes | 4 | 445,026 | 0 of 32 | 0 | 0 | 0 |
| 40 minutes | 5 | 581,053 | 0 of 40 | 0 | 0 | 0 |

Both jobs stopped with `knowledge_token_limit`. The counters mean neither job learned from the video. Slide comparison never started. Both cursors stayed at position zero. The import summary, section outcomes and independent change counts agreed. All nine leases closed. The total of 1,026,079 tokens covers Knowledge comparison alone. It excludes transcript correction and summaries. All nine receipts identified Codex. Both jobs had zero paid allowance and the paid usage ledger recorded no reservations during the tests.

At 05:25 UTC there were zero queued or running jobs. The settings audit matched version 68 exactly. The coordinator restored the original order at version 69. An independent check confirmed that the entire saved payload matched its original value. The device had a fresh heartbeat. A separate digest check verified the original speech, capture identity, slides and timing on both records. The owner, pairing, Location and prior subject were unchanged.

The release includes `05783b79` for section processing, `803bdbe4` and `6867d9d5` for correction, `d4e3caa7` for opt-in destinations, `67ecb2a6` for batch continuation, `ef822a75` for corrected citations and `eeb3b7ac` for allowance renewal. Integration `357bf3b1` shipped in `98f45bc5`, build `HjkvvRfG9OSr5xfDkORkE`.

Keep the destinations and source positions intact. Test a smaller Library-specific request with the observed search, proposal and completion patterns before another live attempt. Retain the current authorization checks, exact citations and limits. Signed-in picker, summary rendering and corrected Knowledge citation checks remain open.
