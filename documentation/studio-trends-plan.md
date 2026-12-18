# Studio Library · Trends

Product and engineering proposal · 18 December 2026 · Estio and Substo · No runtime changes

## Product decision

Give the team one place to answer “What should we study today, and why now?” Keep **Imported** as the default collection. Add **Trends** as the review inbox. A contender is a pointer to a post with evidence. Only a deliberate import makes it a Studio source.

The unit of discovery is a post. The unit of a trend is a pattern across independent creators. A team should see both a surprising post from a small creator and a pattern that several creators started using this week.

### First visit and daily use

1. Open Library → Trends. Offer existing watched channels for explicit monitoring. Show which accounts support automatic updates, manual links or reconnection. Watching alone grants no permission.
2. Select markets, languages and topics from the existing business profile, then edit them. Estio might suggest “Paphos rentals” and “buyer costs”. Substo uses the Brand's own topics. Neither app silently infers a market from the device IP.
3. Add a channel, paste a post, or share a link from a signed-in browser or phone. Confirm the destination Location or Brand. A shared link enters the inbox. The existing **Add source** action still imports directly.
4. Review the first ten **Top picks** in a horizontally scrollable row. Under it, show **Inbox** with New, Shortlisted and Dismissed filters. Keep a compact **Manage channels** action available in both views. Keep existing channel links working.
5. Open a card for the original post, observation times, metric definition, comparison set and other examples of the pattern. Use **Shortlist**, **Dismiss** with undo, or **Import**. Shortlisting never starts processing. Imported cards link to the source and leave the active inbox.

Use a platform filter, channel search, age window and topic filters across the row and inbox. Offer Recommended, Rising and Latest sorts. Give each channel a “Best recent” and a “Latest” list. Return to the same filters and scroll position after review. Keep picks stable during a visit. Offer “Show new picks” when the order changes. Avoid repeating featured cards in the list. Provide an All results option.

Show an allowed thumbnail or neutral placeholder, platform, creator, age, title, observed count, reason and last check. One example with illustrative data follows.

> **What €250k buys in Paphos** · Reel · 6h old
>
> 24,000 views at 6h · **4× usual** · 18 comparable Reels normally reach 6,000 by 6h.
>
> Added 16,000 since 3h · Matches “Paphos buyers” · Checked 8 min ago.

Keep the reason factual. Do not claim that a hook caused performance. Distinguish “4× usual likes” from “4× usual views”. A hidden count means unknown. A post without measurements can still be worth saving.

Use a touch scroll area with visible next/previous buttons and a keyboard path. No autoplay. Restore focus after close or dismissal. Show distinct states for no channels, no filter matches, caught up, collecting history, unsupported monitoring and interrupted sync. Keep existing results visible with their last update. Show setup and connection problems beside the affected channel.

## Collection and permissions

Use official APIs for scheduled data where available. Use real signed-in sessions for user-led discovery and authorized browser operations. Keep three decisions independent. Who can see a post? Which fields may Studio collect and use? Which device can perform the operation?

| Platform | First supported path to test | Boundary and fallback |
| --- | --- | --- |
| Instagram, first priority | Test [Meta's professional account API with Facebook Login](https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api?entity=request-23987686-fc851f39-7194-4522-a475-2cea8de46d16) for Business Discovery on eligible public professional accounts. Verify media IDs, links, timestamps and visible counts. Test owned Insights separately. | Do not assume rival Reel plays, reach or saves. If permitted, use a separately labelled likes comparison when plays are unavailable. Otherwise show recent links. Personal accounts do not have equivalent coverage. |
| TikTok | Use [Display API](https://developers.tiktok.com/doc/display-api-get-started) for the authorizing user's videos. Support signed-in review and sharing selected rival links immediately. | Do not promise arbitrary competitor polling. [Research access](https://developers.tiktok.com/products/research-api) has eligibility restrictions. [Commercial Content](https://developers.tiktok.com/products/commercial-content-api) covers a different dataset. Require an approved route for unattended rival metrics. |
| Facebook | Test managed Pages first. Verify [Page access](https://developers.facebook.com/docs/graph-api/reference/page/) and Page Public Content Access for other Pages. Test Reels separately. | A Page post grant does not establish access to rival video insights. Offer links when unavailable. Exclude private groups and personal feeds from unattended collection. |
| YouTube | Reuse existing discovery and [channel notifications](https://developers.google.com/youtube/v3/guides/push_notifications) with periodic reconciliation. Check current statistics in batches. | Default to permitted display and latest links. Confirm the [derived metrics amendment](https://developers.google.com/youtube/terms/derived-metrics-policy) covers the exact video comparison, ranking and storage before enabling them. Verify cross-service use separately. |
| Other platforms | Accept validated links where supported. Add independent adapters as permissions become available. | A recognizable URL does not imply monitoring, embedding, download or transcription support. |

Treat each cell as a capability to verify against the app's actual grants. Neither production grants nor real sessions were tested for this plan. Keep an evidence register per app, platform, account type and operation. Record reviewed terms, granted scopes, allowed fields, provenance, sample response shape, usage, retention, review date and expiry. Default unknown operations to unavailable.

[Meta requires permission for automated collection](https://about.fb.com/news/2021/04/how-we-combat-scraping/). [YouTube's developer policies](https://developers.google.com/youtube/terms/developer-policies) restrict scraping and audiovisual downloads. User login and device routing do not expand those permissions. For YouTube, expire non-authorized statistics within 30 days by default. Refresh or delete other covered metadata on schedule. Never treat refreshing today's count as renewal of old snapshots. Apply any accepted exception only to its covered data. Expire dependent comparisons and caches too.

### Execution routes

- **API**. Run with the appropriate grant through the hosted Studio worker. Keep account tokens in the existing credential boundary. Make API jobs independent of browser availability unless the connection explicitly requires a device route.
- **Local browser, preferred**. Add a separately authorized browser capability to the paired Mac. Let the user sign in directly in a dedicated persistent browser profile. Support “Send to Trends” for a selected public URL. Use only permitted fields for any approved automated reads. Do not inspect unrelated tabs, private feeds or messages.
- **Cloud browser through a device**. Offer this only when enabled by the user. Run a separate interactive browser per app, Location, Account and platform connection. Sign in there separately. Explain that the remote host holds that session. Never copy a personal browser profile or its cookies. Bind traffic to one explicitly selected, healthy Mac or supported phone for the entire job. A phone carrying traffic does not supply a logged-in session.
- **No device**. Pause device-bound jobs. Never silently switch to direct cloud traffic, another user's device or a different collection method. Keep the inbox, sharing and separately permitted API work available. Stop for expired login, challenge, revoked access, unsupported destination or lost tunnel. Require user action for login and challenges.

The [Android relay](whatsapp/android-device-egress.md) currently serves WhatsApp. [iPhone support](sim-relay-ios-release-runbook.md) is interactive SMS only. Mac transcription pairing is not a browser or relay grant. Introduce separate Studio capabilities for local browser operation and restricted network routing. Reuse lease, revocation and connection health patterns. Do not broaden WhatsApp credentials or expose a general proxy.

Require short-lived, revocable device assignments, destination restrictions and network isolation. Deny private network and cloud metadata access. Test DNS, browser subrequests and route loss for direct traffic leaks. Block remote execution until those tests pass. Encrypt session state, restrict interactive control to its owner and erase it on disconnect. Keep cookies, credentials, page HTML and screenshots out of job payloads, logs and team results. Apply explicit time and mobile data limits. Notify the user when a remote session is active.

## How to find contenders

### 1. Observe all eligible uploads, including ordinary ones

Start with opted-in channels. Add searches for topics and hashtags where supported. A search hit can suggest a channel. It cannot provide an unbiased channel history. Never auto-follow a creator. Keep own-account results separate from rivals by default.

Use event notifications when available. Otherwise start with hourly checks on active channels and less frequent checks on quiet channels, subject to quotas. Collect observations near 1h, 3h, 6h, 12h, 24h, 48h, 72h and 7d from publication. Schedule fewer checks when budgets require it. Preserve common checkpoints for ordinary posts before adding extra checks for promising posts. Keep all timestamps in UTC and display local times.

A backfill provides old posts and current counts. It cannot recover their earlier counts. Do not fabricate growth curves. Until enough observations exist, show Latest, topic matches and objectively observed changes where permitted. Show an expected next check only when one is scheduled.

### 2. Compare like with like

Use the same platform, channel, format, metric definition, eligible audience and observation age. Separate Shorts, long videos, live streams, Reels and other formats. Treat unknown format separately. Do not classify Shorts from duration alone. Separate sponsored posts when identified. Keep raw counters from different providers apart unless their definitions match.

Proposed tuning values for a pilot, subject to replay tests:

- Take up to 30 previous distinct comparable posts in the last 90 days, shortened by retention limits. Use the nearest observation within 15% of each age checkpoint, once per post. Exclude the candidate, duplicates, incomplete timestamps, invalid counters and observations unavailable at decision time.
- Calculate **lift** as the observed count divided by the median count at the same age. Require at least eight comparisons and a positive median. Show the sample size. Label 8–14 provisional. Require at least 15 for a strong recommendation. If normal variation is large, require the candidate to exceed the historical 90th percentile as well.
- Calculate **pace** from the difference between two valid observations divided by actual elapsed hours. Compare against the median pace for the same interval on prior posts. Require matched pairs. Ignore counter resets, rounded values that obscure the change, and gaps outside tolerance. Never substitute lifetime views per hour.
- Classify **Breakout** at 2× lift and above the 90th percentile. Classify **Rising** at 2× normal pace and at least 1.25× lift. A breakout can slow down. Show both facts. Suppress rank on tiny denominators until the absolute gain clears a per-metric floor calibrated from pilot data. Do not impose one global view minimum on small channels.
- When counts disappear or a check is overdue, retain the last permitted evidence with its timestamp. Remove stale items from Rising. Recompute on correction. Do not interpret deletions as declining popularity.

### 3. Recommend for this team

First exclude dismissed, imported, unavailable, stale and disallowed results. Apply explicit topic exclusions, languages and markets. Keep unknown geography discoverable. Match user-supplied keywords, aliases, caption phrases and hashtags where permitted. Do not infer language from a creator's nationality.

Start with clear rules. Reserve up to eight places for strong, relevant breakouts or rising posts and two for exploration. Order strong picks by explicit topic fit, then relative lift or pace within their own metric group, then recency. Limit each creator to two places and each repeated creative to one. Rotate eligible groups where permitted. Never sort different platforms by raw views or mix likes and views into one number. Keep restricted datasets in separate sections. If there are insufficient strong picks, show fewer. Clearly label exploration and recent links.

Track patterns separately. Group matching topic and format phrases, such as “what €X buys in [area]”, using permitted metadata and curated aliases. Combine confirmed reposts and linked creator identities. Keep platform-specific observations intact. Require three independent creators with qualifying posts in 72 hours. Compare the share of active monitored creators using the pattern against the preceding four equivalent windows on a stable panel. Flag a trend at twice the usual share. Label zero or sparse history “New pattern” without a multiplier. Show supporting posts, creator count, window and coverage. Do not claim platform-wide popularity. Combine across platforms only with explicit data-use permission. Let reviewers split false matches.

### 4. Learn from review

Keep shortlist, import, dismissal reason and subsequent idea use as separate events. Distinguish “already seen” from “off topic”. Never let one dismissal mute a channel. Use the team's explicit preferences first. Add personalization only after it beats simple ranking on unseen weeks. No generative model, audio download, transcript or Knowledge job is required for discovery.

## Fit with this repository

Use one code path and one Studio schema. Scope every read, action, unique key, queue and cache to the active app and Location. Check same-realm membership and current connection authority at dispatch, before external work and at commit. Only managers enable recurring monitors and budgets. Members review shared public contenders under normal Studio permissions. Keep personal subscriptions, browser history and account grants private. Share only explicitly selected public posts or results from approved team monitors.

| Existing surface | Proposed change |
| --- | --- |
| [Library route](../app/(main)/studio/(tenant)/library/page.tsx) and [browse component](../app/(main)/studio/_components/library-browse.tsx) | Keep the current sources query as Imported. Add a dedicated trends query and component. Keep channels as management. Do not mount LibraryAutoEnrich for contenders. Preserve current platform filters and deep links. |
| [Watched records](../lib/studio/library.ts) and [YouTube settings](../lib/studio/youtube.ts) | Link a monitor to the existing channel record and validated external identity. Reconcile approved YouTube channels by stable ID with explicit consent. Never merge by display name. |
| [Scheduled discovery](../lib/studio/worker/youtube-discovery.ts) and [database completion function](../prisma/migrations/20261028100000_studio_schema/migration.sql#L1532) | The SQL completion function calls studio_save_youtube_bookmark. Add a separate Trends destination with its own atomic completion. Keep current schedules unchanged. Offer an explicit switch and warn about overlapping direct-save schedules. Verify the deployed function before migration. |
| [Import](../lib/studio/library-import.ts), [transcription](../lib/studio/source-transcription.ts) and [AI contract](ai-workflows.md) | The local candidate can enqueue work on save. Separate source persistence from processing before reusing it. Preserve direct-import behavior. Explicitly guard later automatic enrichment for link-only imports. The Mac URL transcription candidate is YouTube-specific and has no assumed production availability. |
| [Schedules](../lib/studio/schedule-dispatcher.ts) and [device routing](../lib/device-tunnel/policy.ts) | Use existing scheduled dispatch and hosted workers with bounded jobs, retries, leases and quotas. Add separate device capabilities only after review. Use the existing cron owner if another tick is necessary. |

### Minimal persistent model

Use additive migrations in the CRM PostgreSQL studio schema. These are proposed logical records, not a second content library.

- **Monitor** stores channel or query, connection reference, consent version, permitted fields and operations, route, cadence, budget, last cursor and status.
- **Contender** stores platform and stable post ID, canonical public URL, author ID, format, publication time, permitted display fields, expiry and optional source ID. Use a normalized URL when no ID exists. Merge aliases transactionally after verification. Retain all discovery origins separately.
- **Observation** stores metric name, definition version, precision, value, observed time, provider, authorization context and deletion deadline. Deduplicate retries by sampling job and metric. Index channel, format, age checkpoint and date.
- **Review** stores one team decision and version with actor and time. Keep seen state per member. Store recommendation reasons, comparator count, algorithm version and input expiry for reproducibility. Rebuild derived data on deletion.
- **Processing request** reuses existing Studio jobs. Use a transactionally recorded intent per source, version and operation. Do not create another queue for AI.

Use bounded pagination with a saved cursor. Commit a page and its cursor together. Retry rate limits with backoff and provider retry instructions. Pause on revoked grants. A partial failure on one platform must leave the others usable. Budget calls by app, connection and Location. For example, 20 channels checked hourly and 40 new posts per day at eight checkpoints give 800 daily lookup operations before batching, retries or pagination. Measure actual API costs separately.

### Import contract

**Import link** is the default from Trends. Resolve the contender on the server and verify access, availability and current version. Reuse an existing reference by stable platform ID or canonical URL. Preserve titles, notes, provenance, transcripts and edits. Link the creator where verified. Commit the source link and decision together. Concurrent clicks return the same source. Any failed transaction leaves the contender reviewable.

**Import and process** is an explicit option for eligible sources. Show available steps, device readiness and expected funding before confirmation. Require permitted media access separately from permission to display a URL. Offer user-provided authorized media or an existing transcript where appropriate. A missing Mac must not lose the saved source. Queue only supported, authorized work. Wait for the selected evidence version before summarizing. Keep Knowledge extraction subject to the existing evidence, funding and review rules. Never publish or reuse footage automatically.

## Delivery order and release tests

1. **Prove access first.** On each app, test one owned, one eligible rival and one inaccessible account per priority platform. Capture redacted field availability at two times. Start with Instagram, TikTok and Facebook. Verify YouTube permissions in parallel. If no rival metric can be collected repeatedly and scored, release a review inbox only. Do not market it as automatic trend detection.
2. **Ship the review path behind a flag.** Add the switch, shared URL intake, monitor setup, review state and link-only import. Test with fixtures in both editions. Confirm zero source writes and zero processing jobs before import. Test refresh, back navigation, mobile, keyboard, offline and empty states.
3. **Start collecting permitted observations immediately after approval.** Run the first eligible connector through a full cycle. Replay fixed data before exposing rankings. Expand connector by connector. Test quota exhaustion, delayed posts, duplicate URLs, counter corrections, missed checkpoints, removed posts and grant expiry.
4. **Enable recommendations and pattern detection separately.** Replay in time order with no future data. Compare equal-sized lists against Latest and a simple same-format median. Track reviewer-rated useful picks per ten, time to first useful find, subsequent 24h breakout precision, missed breakouts, creator diversity and calls per useful import. Include quiet posts and channels. Report sample sizes and cold-start coverage. Keep the simpler ranking if quality does not improve.
5. **Add remote execution after isolation tests.** Verify cross-Location denial, device loss mid-request, logout, session deletion and zero direct traffic on route failure. Keep the local share path usable independently. Add opt-in processing only after duplicate and rights tests pass.

Require automated fixtures for 24,000 ÷ 6,000 = 4×, one huge historical outlier, zero median, hidden likes, insufficient peers, stale observations, a repost across three accounts and three genuinely independent examples. Test simultaneous imports by two teammates, withdrawal of a member during a job, and an existing edited source. Disable collection, ranking, browser execution and processing independently. Rollback must preserve imported sources and user notes while continuing required data deletion.

## Research choices

Borrow the same-format median from [ytiq](https://github.com/owainlewis/ytiq), channel and niche discovery from [youtube-niche-finder](https://github.com/pandich93/youtube-niche-finder), and comparison against nearby posts from [youtube-outlier-finder](https://github.com/PeterGaitho/youtube-outlier-finder). Keep [viral-ops](https://github.com/tabato/viral-ops) style creative analysis for selected sources only. These are design references. No third-party runtime, code or data license is assumed.

The key improvement is matching observation age. A six-hour post can outperform its peers today while still trailing their lifetime totals. Recording ordinary posts from the start makes that distinction measurable.
