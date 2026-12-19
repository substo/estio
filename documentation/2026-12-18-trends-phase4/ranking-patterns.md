# Studio Trends patterns v1

## Recommendation and presentation interfaces

1. Read the active Location's complete evidence with `readTrendsRankingEvidence(access, { asOf, includePatterns: true })`.
2. Pass the observations and the same cutoff to `rankingPatterns.evaluate(access, observations, { asOf, evidenceValidationAt })`.
3. Send only `result.data.patterns` to the presentation layer. Its item type is `RankingPattern` in `lib/studio/trends/ranking/patterns.ts`.

Use an actual validation timestamp for a live request. Use a fixed synthetic clock for replay. Use `evaluateRankingPatterns` directly for fixture replay with authorized observations, explicit rules and split history. The runtime entry point reads split history for the active Location. If it returns an error, the caller can still use the ordinary ranking evidence and the existing inbox.

The server can pass `result.data.creativeGroups` to `scoreRankingEvidence`. Use the same map to limit the feed to one pick per creative. The map uses contender IDs as keys and carries proof observation IDs and the permission deadline. Use the same cutoffs for the map and scorer. Serialize the displayable patterns only. The full `evaluations` array includes reasons for failed candidates and supports replay and quality checks.

Each item reports its window, format, market, scope, creator count, coverage, reason and earliest evidence deadline. The `posts` array includes internal contender and observation IDs. The `countsTowardCreatorTotal` flag identifies the independent supporting examples. The result also includes the observation IDs used by the comparison. A null market means no confirmed market. Render `new_pattern` as **New pattern**, without a share multiplier.

## Qualification and coverage

- Start with one Location's currently authorized scheduled-monitor evidence. Pattern comparisons require an explicit `patterns` field on a current `score.derive` grant, in addition to the ranking and collection grants. Check the app and Location on each pattern permission. Use the earliest grant, observation or metadata deadline. The production capability register grants no pattern access.
- Partition by platform, provider, audience scope, provider audience label, confirmed market and known format. Keep missing audience labels or markets in their own partitions. Stable provider creator IDs count once within the partition. Display names, nationality, country, monitor markets and profile preferences supply no creator or market proof.
- Use the latest authorized post state available at each window end. Require a permitted same-run metadata snapshot, stable post ID, known format, and a publication inside that window. Both publication and availability must fit the window. An observed row supplies evidence of a post. The pattern computation uses no metric value. A newer counts-only or unavailable run can remove older membership.
- Normalize Unicode, case and punctuation. Match contiguous curated phrases and aliases in permitted title or caption fields. Recognize explicit hashtags. The runtime currently uses hashtags. A server rule resolver can supply a Location's curated phrases and time-fenced market or creator confirmations. Current connectors supply no confirmed market or cross-account link. Replay fixtures pin the rules for the cutoff.
- Count at most one vote per creator and creative. Use stable provider post IDs and probable copies. Probable copies use identical normalized title and caption fields in the same format, with at least eight words and 40 characters. Assign distinct creator and creative pairs to avoid a dependence on input order. Creative grouping for score and feed uses retained proof up to 90 days old. It keeps platforms, providers, audience scopes and confirmed market partitions separate.
- Require at least three independent creators in the rolling 72-hour window. Each window includes its end and excludes its start. Run the same qualification against four preceding 72-hour windows. An active creator has at least one post with usable text and a stable identity in that partition and window. The stable panel is the intersection of those five active creator sets.
- Require at least three creators in the stable panel and panel coverage of at least 60% of the current active creators. Use the same stable panel size as the denominator in all windows. Require at least two prior windows with positive pattern use for a baseline. Lower coverage, sparse history or zero history gives **New pattern** when the current example threshold passes.
- A trend requires at least three current supporting creators from the stable panel. Current panel share must reach 2× its mean prior share. Coverage measures the activity of monitored provider accounts. One person can have more than one provider account.
- Evaluate on demand. Revalidate permission and expiry for each read. A result cannot outlive its earliest input deadline. The feed can refresh earlier when the rolling window or authorized evidence changes.

## Split command

Send `POST /api/studio/trends/patterns/split` with the signed-in session and the active `X-Studio-Tenant` header. The request uses the standard Studio same-origin policy. Its body type is `RankingPatternSplitCommand` in `lib/studio/trends/ranking/patterns-service.ts`.

```ts
{
  action: "split",
  patternId: pattern.id,
  contenderId: post.contenderId,
  asOf: pattern.window.endInclusive,
  idempotencyKey: crypto.randomUUID(),
}
```

A successful response has type `RankingPatternSplitResponse`. It returns `{ split: { patternId, contenderId, asOf, decidedAt, idempotencyKey } }`. Reuse the same key and payload after a lost reply. A reused key with a different payload returns `409 request_key_reused`. A stale event, source change or competing split returns `409 conflict`. Reload the feed on success or conflict.

A split applies to the selected contender and topic partition while that post is in the event window. Overlapping live windows honor it. A replay cutoff before `decidedAt` ignores it. The command checks the displayed and current events using current source permission. SQL fences membership, opt-in, expiry, scan changes and concurrent judgments. The private event row stores the internal actor and contender references, request key, opaque pattern ID and timestamps. It leaves contenders, observations and metadata intact.

## Verification

- `LC_ALL=C node_modules/.bin/tsx --test lib/studio/trends/ranking/{patterns,score}.test.ts lib/studio/trends/monitoring/planner.test.ts`
- `bash scripts/test-studio-trends-monitor.sh`
- `bash scripts/test-studio-trends-monitor-migration.sh`

The database runners use disposable PostgreSQL 17.10 on private Unix sockets. They set `LC_ALL=C`, `DATABASE_URL` and `DIRECT_URL`. The pattern database suite asserts the real `estio_app` role, tenant isolation and table denial. It checks correction, revocation and expiry during a write, concurrent retries, competing judgments and replay. The migration runner also checks that the SQL applies with the app role and legacy roles absent. Fixtures supply synthetic grants and data. Live provider permission and pattern quality remain unverified.

Verification passed 42 focused tests, 18 database service tests, the monitoring SQL assertions and six monitoring concurrency scenarios. The targeted compiler check used the pattern tests and split route as entry points.
