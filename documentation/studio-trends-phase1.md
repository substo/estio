# Studio Trends · Phase 1: access audit, connector contract and capability checks

18 December 2026 · Estio and Substo · Plan: [studio-trends-plan.md](studio-trends-plan.md) (delivery step 1, "Prove access first")

## Result in one paragraph

Phase 1 ships code that cannot collect anything by itself. It adds an evidence register, a default-deny capability policy, read-only official-API connectors that run only with a grant the policy issued, a redacted probe harness for authorized accounts, and server wiring that checks app, Location, membership, connection, permissions, fields, provenance, route and retention. No API capability is `verified`, because no authorized platform credential was available to probe. The only capability that the policy grants today is a manual public link. Trends is opt-in and off by default. No route, page, schedule, migration or UI was added.

## What exists in the code

| File | Purpose |
| --- | --- |
| `lib/studio/trends/contract.ts` | Shared vocabulary: apps, platforms, real account types, operations, provenance, scope, routes, evidence, connection, request, grant, deny reasons, post and observation shapes. |
| `lib/studio/trends/capability-register.ts` | Evidence register. One entry per app, platform, account type, scope, operation and route, with status, required grant, allowed fields, provenance, retention, reviewed terms and review expiry. |
| `lib/studio/trends/capability-policy.ts` | `decideTrendsCapability` (pure, default deny) and `recheckGrant` (commit-stage re-check). Only this module issues grants; `isIssuedGrant` rejects any hand-built object. |
| `lib/studio/trends/retention.ts` | Delete-by dates from the observation time. Refreshing a value never renews older snapshots. A derived value expires with its earliest input. |
| `lib/studio/trends/link-intake.ts` | Manual public links for Instagram, TikTok, Facebook and YouTube. A recognized URL implies no monitoring, media, score or processing (`MANUAL_LINK_IMPLIES`). Short links are not followed. |
| `lib/studio/trends/http/read-only-fetch.ts` | Fixed host per platform, HTTPS, GET only (POST only on two TikTok read paths), no redirects, timeouts, tokens only in headers, safe error codes without provider text. |
| `lib/studio/trends/platforms/*.ts` | Thin read-only clients: Instagram (Facebook Login path, Business Discovery, own media, insights), Facebook Pages (managed and public), TikTok Display API, YouTube Data API. Page tokens stay in memory and are never returned. |
| `lib/studio/trends/connectors.ts` | `runTrendsConnector(grant, …)`. Refuses grants that the policy did not issue, wrong stage or wrong route before any request. Keeps only allowed fields, lists dropped field names, records hidden counts as hidden (never zero), and sets each observation's delete-by date. |
| `lib/studio/trends/probes/*.ts`, `scripts/studio-trends-probe.ts` | Redacted repeated-sample probes for operators. See [Probes](#probes). |
| `lib/studio/trends/opt-in.ts`, `actor.ts`, `connection-sources.ts`, `authority.ts` | Server wiring: Location opt-in, same-realm membership role, user connection loading (never secrets) and the authority used at dispatch, before external work and at commit. |

### Rules the policy enforces

1. Trends must be enabled for the Location (`STUDIO_TRENDS_ENABLED=1` and the Location id in `STUDIO_TRENDS_LOCATION_IDS`; both unset in production, so it is off).
2. The Location's app must equal the request app (`cross_app`), and the actor must have a direct membership role in it (`not_member`). Platform-admin access without a membership row does not count.
3. Only `manual` and `api_hosted` routes exist. Both browser routes return `route_not_available` until the phase 5 isolation tests pass.
4. A capability needs an evidence entry that is `verified`, inside its review date and covering the app. `documented_unverified`, `blocked`, unknown and expired entries deny.
5. Provenance must match. A scheduled read needs a separately verified monitor capability, an admin actor and a connection that its owner shared with that Location.
6. On-demand reads use the actor's own connection or one shared with this Location. Another user's private connection is `connection_not_owned`.
7. Revoked, expired and needs-reconnect connections deny. Missing permissions or platform product access deny. Requested fields outside the allowed list deny.
8. At commit, `recheckGrant` repeats every check and also denies a changed connection version or changed evidence.

## Grant and capability audit

Reviewed 2026-12-18 against official documentation (links in each register entry). Every entry's review expires 2027-06-18.

**Real account types.** Instagram: professional (Business or Creator, linked to a Facebook Page) or personal. TikTok: any user authorizing the Display API. Facebook: Page or personal profile. YouTube: channel.

**What this repository holds today.**

- YouTube: a per-account read-only OAuth connection (`youtube.readonly`) in `studio.platform_google_youtube_connections`, used by existing discovery. Phase 1 maps it into a Trends connection without reading the refresh token. No YouTube Analytics scope is requested, so owned insights deny with `missing_permission` even after verification. The code reads `YOUTUBE_DATA_API_KEY` for public lookups; the production env file has no such key.
- Meta: only `META_APP_SECRET`, used for WhatsApp webhook signatures. There is no Meta app configuration, Facebook Login, Instagram product or Page Public Content Access for Trends, and no stored user connection.
- TikTok: no app, no Login Kit and no Display API configuration.

**Capability register (non-manual entries).** Manual public links are `verified` for every platform, account type and scope; they collect no provider data.

| Platform | Account type | Scope | Operation | Status | Grant needed | Retention | Reason or note |
| --- | --- | --- | --- | --- | --- | --- | --- |
| instagram | instagram_professional | own_account | account.read_own_media | documented_unverified | instagram_basic, pages_show_list (app review) | 90 d |  |
| instagram | instagram_professional | own_account | account.read_own_insights | documented_unverified | instagram_manage_insights (app review) | 90 d |  |
| instagram | instagram_professional | rival_public | account.discover_public | documented_unverified | instagram_basic, pages_show_list, pages_read_engagement (app review) | 90 d | Rival plays, reach and saves are not exposed. like_count may be hidden by the owner; record it as hidden, never zero. |
| instagram | instagram_professional | rival_public | post.read_public_metrics | documented_unverified | instagram_basic, pages_show_list, pages_read_engagement (app review) | 90 d | like_count may be hidden by the owner. |
| instagram | instagram_professional | rival_public | monitor.schedule | documented_unverified | instagram_basic, pages_show_list, pages_read_engagement (app review) | 90 d |  |
| instagram | instagram_professional | rival_public | score.derive | documented_unverified | app credential | 90 d |  |
| instagram | instagram_professional | rival_public | media.access | blocked | — | none | No permission to download or process other accounts' media |
| instagram | instagram_professional | rival_public | processing.run | blocked | — | none | No permission to download or process other accounts' media |
| instagram | instagram_professional | rival_public | account.read_own_insights | blocked | — | none | Insights are owner-only; rival plays, reach and saves are not available |
| instagram | instagram_personal | rival_public | account.discover_public | blocked | — | none | Instagram Graph API covers professional accounts only; personal accounts have no equivalent coverage |
| instagram | instagram_personal | rival_public | monitor.schedule | blocked | — | none | Instagram Graph API covers professional accounts only; personal accounts have no equivalent coverage |
| instagram | instagram_personal | own_account | account.read_own_media | blocked | — | none | Instagram Graph API covers professional accounts only; personal accounts have no equivalent coverage |
| instagram | instagram_personal | own_account | monitor.schedule | blocked | — | none | Instagram Graph API covers professional accounts only; personal accounts have no equivalent coverage |
| tiktok | tiktok_user | own_account | account.read_own_media | documented_unverified | user.info.basic, video.list, product: display_api (app review) | 30 d |  |
| tiktok | tiktok_user | own_account | account.read_own_insights | blocked | product: display_api | none | Display API exposes counts only, no insights |
| tiktok | tiktok_user | rival_public | account.discover_public | blocked | product: display_api | none | Display API returns only the authorizing user's data; Research API is restricted to eligible researchers and Commercial Content API covers a different dataset; no approved route for unattended rival metrics |
| tiktok | tiktok_user | rival_public | post.read_public_metrics | blocked | product: display_api | none | Display API returns only the authorizing user's data; Research API is restricted to eligible researchers and Commercial Content API covers a different dataset; no approved route for unattended rival metrics |
| tiktok | tiktok_user | rival_public | post.read_public_metadata | blocked | product: display_api | none | Display API returns only the authorizing user's data; Research API is restricted to eligible researchers and Commercial Content API covers a different dataset; no approved route for unattended rival metrics |
| tiktok | tiktok_user | rival_public | monitor.schedule | blocked | product: display_api | none | Display API returns only the authorizing user's data; Research API is restricted to eligible researchers and Commercial Content API covers a different dataset; no approved route for unattended rival metrics |
| tiktok | tiktok_user | rival_public | media.access | blocked | product: display_api | none | No permission to download or process other accounts' media |
| tiktok | tiktok_user | rival_public | processing.run | blocked | product: display_api | none | No permission to download or process other accounts' media |
| facebook | facebook_page | own_account | account.read_own_media | documented_unverified | pages_show_list, pages_read_engagement (app review) | 90 d |  |
| facebook | facebook_page | own_account | account.read_own_insights | documented_unverified | pages_read_engagement, read_insights (app review) | 90 d |  |
| facebook | facebook_page | rival_public | account.discover_public | documented_unverified | pages_read_engagement, product: page_public_content_access (app review) | 90 d |  |
| facebook | facebook_page | rival_public | post.read_public_metrics | documented_unverified | pages_read_engagement, product: page_public_content_access (app review) | 90 d |  |
| facebook | facebook_page | rival_public | monitor.schedule | documented_unverified | pages_read_engagement, product: page_public_content_access (app review) | 90 d |  |
| facebook | facebook_page | rival_public | score.derive | documented_unverified | app credential | 90 d |  |
| facebook | facebook_page | rival_public | account.read_own_insights | blocked | — | none | A Page post grant does not give access to rival video insights |
| facebook | facebook_page | rival_public | media.access | blocked | — | none | No permission to download or process other accounts' media |
| facebook | facebook_page | rival_public | processing.run | blocked | — | none | No permission to download or process other accounts' media |
| facebook | facebook_profile | rival_public | account.discover_public | blocked | — | none | Personal profiles, private groups and personal feeds are excluded from unattended collection |
| facebook | facebook_profile | rival_public | monitor.schedule | blocked | — | none | Personal profiles, private groups and personal feeds are excluded from unattended collection |
| facebook | facebook_profile | own_account | account.read_own_media | blocked | — | none | Personal profiles, private groups and personal feeds are excluded from unattended collection |
| facebook | facebook_profile | own_account | monitor.schedule | blocked | — | none | Personal profiles, private groups and personal feeds are excluded from unattended collection |
| youtube | youtube_channel | rival_public | post.read_public_metadata | documented_unverified | app credential | 30 d |  |
| youtube | youtube_channel | rival_public | post.read_public_metrics | documented_unverified | app credential | 30 d |  |
| youtube | youtube_channel | rival_public | monitor.schedule | documented_unverified | app credential | 30 d |  |
| youtube | youtube_channel | rival_public | score.derive | documented_unverified | app credential | 30 d | Confirm the derived metrics amendment covers this comparison, ranking and storage before verifying. |
| youtube | youtube_channel | own_account | account.read_own_media | documented_unverified | https://www.googleapis.com/auth/youtube.readonly (app review) | 30 d |  |
| youtube | youtube_channel | own_account | account.read_own_insights | documented_unverified | https://www.googleapis.com/auth/yt-analytics.readonly (app review) | 30 d |  |
| youtube | youtube_channel | rival_public | media.access | blocked | — | none | Developer policies prohibit downloading or caching audiovisual content without authorization |
| youtube | youtube_channel | rival_public | processing.run | blocked | — | none | Developer policies prohibit downloading or caching audiovisual content without authorization |

### Precise blocked cases

| Case | Status | Why |
| --- | --- | --- |
| Rival media download, embed or processing on any platform | Blocked by policy | No permission to access other accounts' media. YouTube developer policies forbid audiovisual download without authorization. |
| Instagram personal accounts (API) | Blocked by policy | The Instagram Graph API covers professional accounts only. Manual links still work. |
| Instagram rival plays, reach, saves | Blocked by policy | Insights are owner-only. Business Discovery exposes like and comment counts, and likes may be hidden. |
| TikTok rival metadata, metrics and monitoring | Blocked by policy | The Display API returns only the authorizing user's data. Research API eligibility and the Commercial Content dataset do not fit. |
| TikTok owned insights | Blocked by policy | The Display API exposes counts only. |
| Facebook rival video insights | Blocked by policy | A Page post grant does not give rival video insights. |
| Facebook personal profiles, private groups, personal feeds | Blocked by policy | Excluded from unattended collection. Manual links still work. |
| Every Instagram and Facebook probe, both apps | Blocked: no credential | No Meta app with Facebook Login, Instagram product or Page Public Content Access exists for either app, and no authorized user token was available. |
| TikTok owned-video probe, both apps | Blocked: no credential | No TikTok app or Display API approval exists. |
| YouTube public lookups and owned uploads, both apps | Blocked: no credential | No `YOUTUBE_DATA_API_KEY` in the production env file. Stored profile tokens are encrypted with the server key and were not decrypted for probing. |
| Browser routes (local Mac browser, cloud browser through a device) | Not available | Separate device capabilities and isolation tests are phase 5 gates. |

Evidence for the no-credential runs (two samples each, no network): [2026-12-18-trends-probes/](2026-12-18-trends-probes/). Each report shows targets only as per-run hashes.

## Probes

The probe harness makes only read requests to the official API hosts above, on accounts the operator is authorized to use. It writes no data to any platform, changes no account, uses no paid service and writes no production record.

1. Set credentials in the shell environment only: `TRENDS_PROBE_META_TOKEN` (user token from the app's own Meta app, with the permissions in the table), `TRENDS_PROBE_TIKTOK_TOKEN` (Display API user token), `TRENDS_PROBE_YOUTUBE_API_KEY` and/or `TRENDS_PROBE_YOUTUBE_TOKEN`. The CLI refuses tokens as arguments and never prints them.
2. Confirm the current Meta Graph API version and pass it with `--graph-version` (default `v24.0`, unconfirmed).
3. Preview with `--dry-run`. It shows each case, the evidence entry it supports and whether the needed variable is set.
4. Run per app and platform with one owned, one eligible rival and one inaccessible target, at least two samples:
   `npx tsx scripts/studio-trends-probe.ts --platform instagram --app estio --samples 2 --interval-minutes 30 --rival <professional username> --inaccessible <personal username>`
5. The report (default `documentation/<date>-trends-probes/`) holds field-presence shapes, item counts, change directions, safe error codes and a verdict per case. It never holds tokens, ids, usernames, URLs, captions or count values; a self-check refuses to write a report that would.
6. To verify an entry: the case verdict must be `available_repeatedly` on that app's real grant, and the reviewer re-reads the linked terms. Then change the entry to `verified` in `capability-register.ts` with `sampleShape` (from the report), the review date and a new `reviewExpiresOn`, and commit it with the report. That commit is the evidence record.

## Pending live checks

- Create or confirm each app's Meta app (Facebook Login, Instagram Graph API, `pages_read_engagement`, `instagram_basic`, `pages_show_list`, `instagram_manage_insights`, `read_insights`) and request Page Public Content Access. Run Instagram and Facebook probes on both apps.
- Create or confirm each app's TikTok app with Login Kit and Display API (`user.info.basic`, `video.list`). Run the owned-video probe on both apps.
- Configure a YouTube Data API key for probing, or run with an operator's own OAuth token. Run public and owned probes on both apps. Confirm that the derived metrics amendment covers comparison, ranking and storage before `score.derive` is verified.
- If no rival metric can be collected repeatedly, phase 2 ships a review inbox only and is not marketed as automatic trend detection (plan, delivery step 1).

## Integration handoff for phases 2 to 5

Use one path everywhere: build a `TrendsOperationInput`, call `defaultTrendsAuthority().authorize(…)` at dispatch, call it again with `stage: "pre_external"` immediately before any connector call, pass the grant to `runTrendsConnector`, and call `recheck(grant, …)` inside the transaction that stores results. Store `evidenceId`, `provenance` and each observation's `deleteBy`. Never bypass the policy for "internal" jobs. A grant is valid only in the process that issued it (`isIssuedGrant`); never serialize one into a job payload. A worker stores the operation input and authorizes again when it runs.

**Phase 2 · review path behind a flag.**
- Replace `envOptInSource` with the per-Location Studio switch (a new settings domain or Studio row). Keep the env pair as a server kill switch; both must allow.
- Shared URL intake calls `authorizeManualLink(access, url)`. It returns the parsed link and a `link.manual_submit` grant. A manual link never creates a monitor, media job or score.
- Add the Contender and Review records from the plan's minimal model in the CRM `studio` schema (additive migration). Store `canonicalUrl`, `externalId`, the grant's `evidenceId` and provenance `manual_link`.
- Link-only import must commit zero source processing jobs; test it.

**Phase 3 · permitted observations.**
- Add Instagram, Facebook and TikTok user connections in the encrypted settings store (`documentation/credentials.md`), with granted permissions, product access, expiry and a version that changes on reconnect. Implement them in `connection-sources.ts` (they return `null` today).
- Add explicit owner sharing of a connection with a Location (`sharedLocationIds`) for team monitors. Only admins enable monitors. `authority.ts` loads only the actor's own connection today; add a Location-share lookup there before a monitor can use a connection that another member owns.
- Add the Monitor and Observation records. Write observations only from connector results, with `deleteBy`, and run a deletion job that removes expired observations and their dependent comparisons and caches.
- Run monitors through the existing schedule dispatcher and hosted worker with bounded pages, saved cursors and per-app, connection and Location budgets. Revocation pauses a monitor.
- Mark an entry `verified` only after the probe procedure above.

**Phase 4 · recommendations and patterns.**
- `score.derive` stays denied until its own entry is verified (YouTube needs the derived metrics amendment). Scores take `derivedDeleteBy` of their inputs.
- Compare only within one platform, format and metric definition. Hidden counts are unknown, never zero.

**Phase 5 · remote execution.**
- Add `local_browser` or `cloud_browser_device` to `TRENDS_ENABLED_ROUTES` only after separate device capabilities and the isolation tests in the plan pass. Add route-specific evidence entries; existing API entries do not cover browser routes.

## Verification

- `npx tsx --test lib/studio/trends/*.test.ts`: all pass (see the release report for counts). Fixtures cover positive and negative cases, including cross-app, cross-Location, other users' connections, revocation, reconnect, expiry, removed membership, disabled opt-in, forged grants, field filtering, hidden counts, retention, redaction leaks and zero network calls on refusal.
- Strict TypeScript over `lib/studio/trends` and the probe CLI.
- No live platform call was made.
