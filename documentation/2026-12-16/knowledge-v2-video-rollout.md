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
