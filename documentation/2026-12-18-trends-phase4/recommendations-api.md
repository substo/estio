# Studio Trends recommendations API

## List and channels

Use `listTrendsRecommendations(locationId, query)` from `lib/studio/trends/ranking/recommendations-runtime.ts` in a server component. In the browser, use `GET /api/studio/trends/recommendations` with the signed-in session and active `X-Studio-Tenant` header. The API returns `RecommendationPage` from `lib/studio/trends/ranking/recommendations.ts`.

Pass `sort=recommended`, `sort=rising`, or `sort=latest`. The default is Recommended. Pass the existing inbox query parameters `state`, `platform`, `q`, `since`, `topic`, `language`, and `market`. The topic filter also matches curated aliases and permitted text on ranked results. Ranked age uses publication time. Latest uses inbox arrival time. Use the same endpoint with `channelRecordId=<watched Studio record UUID>` for a channel's Best recent and Latest lists. Use Recommended for Best recent. An arbitrary creator handle cannot identify a watched channel.

Each `items` or `topPicks` entry contains `{ item, recommendation }`. The item has the Phase 2 `ContenderItem` shape. Render top picks once. The endpoint omits their IDs from the inbox page by default. Pass `includeFeatured=1` for All results and hide the separate top-pick row in that view. Latest can show every Phase 2 inbox state. The original `GET /api/studio/trends/contenders` still returns the Phase 2 shape.

Use `effectiveSort` for the displayed inbox sort. Rank fallback returns Latest when the capability is off, unavailable, or has no qualifying history. A null `recommendation` has no rank. `rankingStatus` reports `off`, `collecting`, `unavailable`, or `ready`. A ready result can have an empty Rising list. `patterns` contains displayable pattern cards on an eligible first page. It omits internal observation identifiers. Pattern split uses the existing command and the card's `id`, `posts[].contenderId` and `window.endInclusive`.

Use `nextCursor` unchanged, with the same filters, sort, channel and featured setting. Each cursor carries the visit's `asOf`. Keep the cards in the same order during review. A new request without a cursor starts a new visit. Present that request as **Show new picks**. A `409 conflict` ends the current cursor chain. Clear its cursor and reload. If a response sets `reset`, replace the current page and discard its old cursor and rank. Never append a reset page. All responses use `Cache-Control: no-store`.

## Explanations

Use `recommendation.kind` for **Proven** or **Exploration**. Use `reason` for **Breakout**, **Rising**, or **Earlier breakout**. `group.id` identifies comparisons with compatible definitions and audience boundaries. Display the metric and platform from `group`. Preserve the returned order in each group and the first occurrence of each group. Do not assign an overall rank number across groups.

Use `lift`, `paceMultiple`, `peerCount`, the observed age and `observedAt` to explain the comparison. A null ratio means the comparison is unavailable. Use `historicalBreakout` for the earlier observation's ratio, age, time and peer count. Use `paceTrend` to show when pace is slowing. The feed carries relative comparisons. Provider payloads, raw counters, authorization data and comparator IDs stay on the server.

Hide a recommendation at the earlier of `freshUntil` and `evidenceExpiresAt`. Hide a pattern at `evidenceExpiresAt`. Clear prior explanations when a refresh loses ranking permission, loses the pattern capability, or changes the active Location. Keep the corresponding Latest link available under the ordinary inbox policy.

## Preferences

`GET /api/studio/trends/preferences` returns `RankingPreferenceBoard` from `lib/studio/trends/ranking/preferences.ts`. It includes `team`, `personal`, `canManageTeam` and editable `suggestions`. Suggestions use confirmed content pillars, products, services, service-area labels, country name and supported language codes. Explicitly save an edited suggestion to use it.

`POST /api/studio/trends/preferences` accepts `RankingPreferenceCommand`. Send `{ scope, expectedVersion, preferences }`. Use `team` or `personal` for scope. Use the version of that scope from GET. The preference object contains arrays named `topics`, `markets`, `languages`, `excludedTopics`, `excludedMarkets`, `excludedLanguages`, and `aliases`. Each alias contains `{ topic, phrases }`. Use language codes such as `en` or `en-GB`. Send empty arrays for unused settings. The response is `RankingPreferenceSaveResponse` with `{ scope, preferences }` and the new version. Reload on a conflict.

Team writes require a direct Location admin. Phase 3 and Phase 4 share the team topic, language and market lists and their version. Each member can save personal rules. Team and personal exclusions both apply. Preferred topics affect relevance. Market and language lists narrow the ranked feed. Missing geography remains eligible. A preferred language list requires a known matching language. These rules apply to ranking and preserve the ordinary Latest inbox.

Patterns use the same team topic and alias rules for evaluation and split validation. Personal rules apply to recommendations. The system has no confirmed per-post market or linked cross-account creator data from the current connectors. Business profile suggestions and monitor settings do not confirm a post's market or identify its creator.

## Feedback

`GET /api/studio/trends/contenders/<id>/feedback` returns `RankingFeedbackState` from `lib/studio/trends/ranking/commands.ts`. It contains `reviewVersion`, `usedAsIdea` and `usefulness`. Read it when opening feedback controls. Null means the signed-in member has not recorded feedback.

Use POST on the same path with `RankingFeedbackCommand`. Send `{ action: "used_as_idea", expectedReviewVersion, expectedVersion: 0, idempotencyKey }` for subsequent idea use. For usefulness, send `{ action: "usefulness", value, expectedReviewVersion, expectedVersion, idempotencyKey }`. Use `"useful"` or `"not_useful"` for value. Use the current usefulness version or 0. Use the review version shown to the member. Use a fresh UUID for each new action. Repeat the exact payload and key if the reply is lost. A successful `RankingFeedbackResponse` contains `{ feedback }` with the event's `action`, `value`, `version` and `recordedAt`. Reload feedback and review on `409 conflict`. A key reused for different data returns `409 request_key_reused`.

Mutations require the Studio same-origin check and the active `X-Studio-Tenant` header. Feedback records store the actor and time. Shortlist, dismissal reason and import remain their existing review events. Feedback never mutes a channel or changes its consent.

## Activation

The existing Trends environment allowlist and Location switch still apply. Enable ranking only with `STUDIO_TRENDS_RANKING_ENABLED=1` and the Location ID in `STUDIO_TRENDS_RANKING_LOCATION_IDS`. Enable patterns and splitting with `STUDIO_TRENDS_PATTERNS_ENABLED=1` and the ID in `STUDIO_TRENDS_PATTERNS_LOCATION_IDS`. Both default off. The evidence reader applies the current provider capability register and consent. The register still denies production ranking and patterns. Turning on either switch does not approve provider access.
