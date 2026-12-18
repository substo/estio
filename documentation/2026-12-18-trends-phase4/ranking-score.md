# Phase 4 ranking score v1

Call `scoreRankingEvidence(observations, options)` in `lib/studio/trends/ranking/score.ts`. Use the complete authorized evidence window from the ranking reader. Keep `asOf` fixed across the read and score. Pass the actual `evidenceValidationAt` for live reads and a fixed synthetic clock for fixture replay. Both clocks require ISO timestamps with a time zone. `RANKING_SCORE_VERSION` and `RANKING_SCORE_THRESHOLDS` identify the decision rules.

The scorer returns one `RankingAssessment` per contender and provider metric stream. The stream keys are platform, provider, channel, scope, metric and definition. Each assessment has the latest observation's comparable cohort, status, last observed count, current lift and pace, historical breakout, and `strongPick`. Use `strongPick` to qualify proven recommendations. A provisional assessment can still show its measured signal and confidence. Hidden, unavailable and stale assessments have no current lift or pace. They can retain a historical breakout and the last permitted count with its timestamp.

## Comparison rules

- Select up to 30 distinct eligible peers published strictly before the contender and up to 90 days earlier. Pass `maxLookbackDays` to shorten that window. Compare only observations that remain within their permitted retention.
- Match the stream, historical format, explicit sponsorship and audience label. Missing format caps confidence at provisional. Keep unknown sponsorship in its own cohort. Scope supplies the audience boundary when there is no label. A null label stays separate from a known label.
- Require the same common checkpoint and a peer age within ±15% of the contender's actual age. Choose the closest measurement for each checkpoint. A hidden or imprecise measurement at the closest age leaves that peer out.
- Exclude the contender and count a stable external post ID once per stream. Use `creativeGroups` for verified reposts. Map each contender ID to a pre-verified manual group ID, or provide `{ id, observationIds }` for observation-backed membership. The latter requires all proof rows at both cutoffs and contributes its proof deadline when it excludes a peer.
- Drop evidence observed or made available after `asOf`. Use only the historical metadata snapshot available with that observation. For equal observation times, use the later availability time, then the greater numeric observation ID.
- Exclude backfill measurements from checkpoint comparisons and pace endpoints. Later common checkpoints can use observations collected at those ages. Pace requires adjacent common checkpoints, including a match against each actual peer endpoint age. An interval with a decrease, hidden count or imprecise count fails the pace check. The `counter_reset` reason records a decrease and leaves its cause open.
- Freshness ends at the earlier of the next common checkpoint window end and 24 hours after the latest observation. The former indicates a missing measurement when it passes. The deadline makes no claim about a scheduled check.

## Score thresholds

| Rule | Version 1 |
| --- | --- |
| Sample size | Fewer than 8 is cold start. 8–14 is provisional. 15 or more can be strong with known cohort metadata. Apply the same counts to pace pairs. |
| Lift | Exact count divided by a positive peer median. The percentile is the percentage of peer counts strictly below the candidate. |
| Breakout | At least 2× lift and strictly above the nearest-rank p90 count. Preserve the most recent strong historical breakout. Keep the most recent provisional one when no strong one exists. |
| Pace | Exact gain divided by actual elapsed hours. Compare against the median rate of matched peer intervals. Show slowing when the candidate's rate falls below its own previous matched-checkpoint rate. |
| Rising | Current count, at least 2× a positive median peer rate and at least 1.25× current lift. Strong picks require strong lift and interval samples. |
| Tiny denominators | If the median count is below the metric floor, require at least that much excess over the median. For pace, apply the same floor to the expected gain and excess over the candidate's actual elapsed interval. |

| Metric | Initial gain floor |
| --- | ---: |
| Views, plays, reach | 100 |
| Likes, reactions, total interactions | 10 |
| Comments, shares, saves | 5 |

The initial floors are conservative pilot settings. They have no provider validation or performance evidence. Tune them on a permitted pilot and issue a new score version when the thresholds change.

## Replay and expiry

Use `latest`, `lift.observation`, `lift.comparators` and `pace.comparators` to reproduce the measurements. Counts and midpoint medians use decimal strings. The scorer compares count and rate thresholds with integer arithmetic. Observation references retain exact source timestamps and deadlines. The assessment also returns source observation IDs and the earliest expiry of the facts it used. Revalidate permission and expiry before serving a persisted result. Provider response payloads stay outside the result.

The scorer fixtures cover lift, an extreme outlier, exact counts above the JavaScript safe integer range, tiny and zero baselines, hidden and unavailable counts, confidence, cohort isolation, age tolerances, checkpoint gaps, resets, stale counts, corrections, delayed evidence, verified copies and expiry. The fixtures use synthetic counts and metadata.

The focused scorer and monitoring planner run passed all 33 tests. A targeted strict TypeScript check used the repository compiler settings and the scorer and fixture entry points.
