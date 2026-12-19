# Studio Trends Phase 4 historical replay

The replay covers three synthetic decision windows across Estio and Substo. Phase 4 and the same-format median found more useful cards than Latest in the first window. Latest found both later breakouts in the second window. Phase 4 and the median missed both. The third window exercised the Latest fallback after evidence expired or lost permission.

## Replay contract

Each history represents one app, Location and reviewer. The replay sorts cutoffs by time. It freezes inbox visibility, review state, team and personal preferences, pattern splits and authorized observations at each cutoff. An observation first enters a snapshot when its capture and commit times are both available. A correction adds a new observation with its own availability time. Grant loss and evidence expiry apply from their recorded times. Provider field snapshots carry their own availability and deadlines. Later post changes cannot overwrite the earlier snapshot.

The replay calls production `evaluateRankingPatterns`, `scoreRankingEvidence` and `selectRecommendations` with that snapshot. It uses the pattern engine's creative groups as scoring and selection proof. Existing dismissal and import state affect inbox eligibility. Usefulness and subsequent idea use supply evaluation labels. The evidence fixture models already authorized reads. Database readers and live request confirmation have separate coverage. [Ranking evidence contract](ranking-evidence.md) · [Recommendations verification](recommendations-verification.md)

Each method starts with the same visible post pool in the new or shortlisted review state. Phase 4 applies its production preference, evidence and diversity rules to that pool. Latest sorts by inbox arrival time and descending ID. The median baseline divides the candidate's latest exact count by the median latest exact count of preceding distinct posts from the same channel, format and metric cohort. It uses one measurement per peer at any age and leaves cards without a positive median in Latest order after measured cards. It has no pace or percentile rules. All three methods show the Phase 4 top-pick count, capped at ten. If Phase 4 has no safe ranks, it shows up to ten Latest cards and the median uses that same depth.

The fixture includes routine posts, a large historical outlier, quiet and active creators, two formats, a late accelerator and a fast start that fades. It supplies fictional format permissions and a stable creator identity for each card. The first window presents one New pattern with three independent creators. The other windows have no qualified pattern. The fixture uses one views stream per post and the same view definition across the scenarios.

### Measurements

- **Usefulness.** A synthetic reviewer assigns a useful or not useful label during the following 24 hours. Useful per ten is ten times useful picks divided by rated picks. Ideas used and imports have separate event times. An import counts as useful only when the card also has a positive review.
- **Time to first useful find.** Each inspected card takes 12 simulated seconds, including the first useful card. The displayed time is its position times 12 seconds. The annotation times define label availability for evaluation. This simulation does not measure reviewer latency.
- **24-hour breakouts.** Use the exact views sample at the post's 24-hour age checkpoint if both its observation and availability fall within the following 24-hour decision window. A synthetic rubric sets a threshold of twice ordinary 24-hour views for each channel and format before assigning outcomes. Missing, hidden, late and disallowed samples are unlabeled. Precision uses shown cards with a label. Recall uses all positive labels in the eligible pool. Misses count the positive labels outside the displayed list.
- **Diversity and cold start.** Diversity counts distinct fixture creator identities among shown cards with known creators. Cold-start coverage divides shown candidates with a production cold-start assessment by all eligible candidates with that assessment. Evidence lost to expiry or revocation also reduces the reported evidence-backed pool.
- **Calls.** Each method shares the same synthetic collection budget for the window. Calls per useful import divides that budget by shown cards with both a positive review and an import. The fixture specifies 84 and 76 calls for the first two windows, including synthetic history collection. It supplies no call count for the fallback window.

## Measured output

| Decision window (UTC) | App | Eligible | Evidence-backed | Rated | Breakout labeled | Breakouts | Cold starts | Calls |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Oct 1, 2026 at 12:00 | Estio | 9 | 9 | 9 | 9 | 4 | 1 | 84 |
| Oct 11, 2026 at 12:00 | Substo | 7 | 7 | 7 | 5 | 2 | 1 | 76 |
| Oct 21, 2026 at 12:00 | Substo | 4 | 2 | 4 | 2 | 0 | 2 | Unrecorded |

| Window | Method | Shown / rated | Useful / ten | First useful | Breakout precision | Breakout recall | Misses | Creators / known picks | Cold-start coverage |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Oct 1 | Phase 4 | 5 / 5 | 6 | 12 s | 2 / 5 | 2 / 4 | 2 | 3 / 5 | 0 / 1 |
| Oct 1 | Latest | 5 / 5 | 4 | 12 s | 2 / 5 | 2 / 4 | 2 | 3 / 5 | 1 / 1 |
| Oct 1 | Median | 5 / 5 | 6 | 12 s | 2 / 5 | 2 / 4 | 2 | 3 / 5 | 0 / 1 |
| Oct 11 | Phase 4 | 2 / 2 | 0 | No find | 0 / 2 | 0 / 2 | 2 | 2 / 2 | 0 / 1 |
| Oct 11 | Latest | 2 / 2 | 10 | 12 s | 2 / 2 | 2 / 2 | 0 | 2 / 2 | 1 / 1 |
| Oct 11 | Median | 2 / 2 | 0 | No find | 0 / 2 | 0 / 2 | 2 | 2 / 2 | 0 / 1 |
| Oct 21 | Phase 4 fallback | 4 / 4 | 2.5 | 12 s | 0 / 2 | Undefined | 0 | 3 / 4 | 2 / 2 |
| Oct 21 | Latest | 4 / 4 | 2.5 | 12 s | 0 / 2 | Undefined | 0 | 3 / 4 | 2 / 2 |
| Oct 21 | Median | 4 / 4 | 2.5 | 12 s | 0 / 2 | Undefined | 0 | 3 / 4 | 2 / 2 |

| Window | Method | Imports | Idea uses | Useful imports | Calls / useful import |
| --- | --- | ---: | ---: | ---: | ---: |
| Oct 1 | Phase 4 | 3 | 2 | 2 | 42 |
| Oct 1 | Latest | 2 | 1 | 1 | 84 |
| Oct 1 | Median | 3 | 2 | 2 | 42 |
| Oct 11 | Phase 4 | 1 | 0 | 0 | Undefined |
| Oct 11 | Latest | 2 | 1 | 2 | 38 |
| Oct 11 | Median | 1 | 0 | 0 | Undefined |
| Oct 21 | Phase 4 fallback | 1 | 1 | 1 | Unrecorded |
| Oct 21 | Latest | 1 | 1 | 1 | Unrecorded |
| Oct 21 | Median | 1 | 1 | 1 | Unrecorded |

The Oct 11 pool includes a hidden 24-hour count and a check that arrived outside the evaluation window. Both stay unlabeled. Oct 21 recall is undefined because no eligible post has a positive breakout label. Oct 11 calls per useful import are undefined for Phase 4 and the median because neither has a useful import.

Across 20 eligible candidate-window entries, each method showed 11 cards. Phase 4 and the median each found 4 useful cards and 2 of 6 breakouts. Latest found 5 useful cards and 4 of 6 breakouts. The fallback is included in these counts.

## Tuning and pilot

Keep the current score and pattern thresholds. These fixtures verify temporal and policy behavior. Their sample sizes and fictional reviewer labels cannot establish ranking quality or estimate provider cost. Keep the ranking and pattern switches off pending the permissioned pilot.

The pilot needs approved app, Location, provider, operation, field and retention scope before it can collect or derive evidence. Capture ordinary posts from quiet and active creators at actual checkpoints, with availability timestamps and grant histories. Record reviewer ratings, real inspection and decision times, imports, idea use and billed or counted calls independently. Compare the three methods at equal depth on held-out weeks. Report unknown outcomes and cold-start coverage by platform, format, creator activity and edition. Test score thresholds and metric gain floors on calibration weeks. Version any change and verify it on held-out weeks before activation. Keep the simpler method if ranking quality fails to improve. [Activation controls](recommendations-api.md#activation)

## Verification

```sh
LC_ALL=C node_modules/.bin/tsx --test lib/studio/trends/ranking/{replay,score,patterns,selection}.test.ts
```

The focused run passed 44 tests, including seven replay cases. They check exact list order, equal comparison depth, time ordering, grant loss, expiry, Latest fallback, unknown denominators and stable ties. They verify the app and Location fences and exclude future metadata. A future count correction and a changed review label alter evaluation while the earlier lists and pattern proof stay fixed.
