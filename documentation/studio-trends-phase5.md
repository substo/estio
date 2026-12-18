# Studio Trends Phase 5

Phase 5 connects real browsers and devices to Trends and adds optional processing. See the [product plan](studio-trends-plan.md), the [delivery order](studio-trends-delivery.md#phase-5--connect-real-browsers-and-add-optional-processing) and the [Phase 4 handoff](studio-trends-phase4.md#phase-5-handoff).

Status: integrated and verified locally through T7. Publication and real-account acceptance remain open. Every new switch defaults off.

## Integration base

Branch `t3/studio-phase-five-delivery` fast-forwarded to Phase 4 `9c48581bf681d7d515cd14e39134eb01dd9de5b3`. That commit already contains canonical release `73857a903b90acecee1841be547ab0200fde68a9`. Both histories are preserved with no merge commit.

## Rules for every subtask

- Work only in this checkout. Own only the files your subtask lists. Do not edit another subtask's files unless the brief says so.
- Read `AGENTS.md`, `documentation/how-the-app-works.md`, `documentation/current-status.md`, `documentation/ui-design-principles.md`, `documentation/ai-workflows.md` (when AI or processing changes), the Trends plan, delivery and Phase 1–4 documents. Follow `video-editor/AGENTS.md` and `SIMRelay` guidance for native code.
- Estio and Substo share one code path. Scope every read, write, key, queue and cache to app, Location and Account. Derive the actor from the server session or device credential. Never trust a client claim of provider permission.
- Preserve WhatsApp and SMS device grants, the WhatsApp gateway listener, the existing Studio YouTube egress listener and iPhone interactive sharing. Mac transcription pairing is not a browser or relay grant. SMS pairing is not network authority.
- Never export or copy personal browser cookies or profiles. Never inspect unrelated tabs, private feeds or messages. Never bypass logins, challenges, consent or access controls. Collect only fields allowed by the Phase 1 capability register.
- No general proxy. No direct fallback when a route fails. Deny private networks, link-local, loopback and cloud metadata addresses. Fail closed.
- Keep cookies, credentials, page HTML and screenshots out of job payloads, logs and team results. Encrypt persisted session state. Erase it on revoke and disconnect.
- Keep existing API jobs independent of device availability. Browsing never imports or processes. Nothing publishes automatically.
- Use additive migrations in the `studio` schema, after `20261219302000`. Follow the Phase 2–4 pattern for `estio_app` runtime grants and security-definer reads. Migrations must apply with legacy roles absent and must be repeatable through the Prisma rehearsal.
- Tests use synthetic accounts and providers only. Database tests use a disposable PostgreSQL 17 cluster on a private Unix socket, `LC_ALL=C`, and explicit local `DATABASE_URL` and `DIRECT_URL`. Never read a shared `.env` database. No production changes, paid services, real credentials or real user sessions. Do not install on real devices.
- Before a full typecheck or build, run `python3 scripts/local-heavy-work.py status` and use `npm run typecheck` / `npm run build`. Prefer targeted `tsc` and focused `vitest` runs.
- Commit verified work with a clear message. Do not push. Record exact commands and results in this document under your subtask.

## Model rule

Owner routing, updated 18 December 2026 (replaces the earlier Claude-only pause). Use Claude first: Opus 5.5 high for orchestration and complex work, Sonnet 5.5 high for bounded subtasks. When Claude reaches a usage limit, or a visible reading shows less than 10% remaining (five-hour or weekly), continue with Codex `gpt-6.2-sol` high; use `gpt-6.3-astra` high only for exceptional complexity. After a weekly limit, stay on OpenAI until the weekly reset or confirmed replenishment; a daily or five-hour reset is not evidence. Do not retry Claude during that lockout. Never infer a percentage. If the limit type is unclear, record the provider message. Pass this rule to anyone assigning subtasks.

Baseline note: `54121918` fixed the route-list assumption in the Clerk middleware regression test. The test passed at T7.

## Switches

All switches default off. Only the exact value `1` turns a switch on. The device settings live in `lib/studio/trends/devices/switches.ts`. The processing setting lives in `lib/studio/trends/processing-policy.ts`.

| Switch | Meaning |
| --- | --- |
| `STUDIO_TRENDS_DEVICES_ENABLED` | Main switch. Also the only switch `local_browser_share` needs. |
| `STUDIO_TRENDS_DEVICES_LOCATION_IDS` | Comma-separated Location allowlist. An empty list means no Location. |
| `STUDIO_TRENDS_DEVICES_LOCAL_BROWSER_READ_ENABLED` | Allows `local_browser_read`. |
| `STUDIO_TRENDS_DEVICES_DEVICE_RELAY_ENABLED` | Allows `device_relay`. |
| `STUDIO_TRENDS_DEVICES_CLOUD_BROWSER_ENABLED` | Allows `cloud_browser`. |
| `STUDIO_TRENDS_REMOTE_EXECUTION_VERIFIED` | Stays false. `device_relay` and `cloud_browser` leases refuse to open while it is not `1`. |
| `STUDIO_TRENDS_PROCESSING_ENABLED` | Allows explicit transcript summarization. Requires the main Trends opt-in and its Location setting. Independent of device browser and relay switches. |

## Subtasks

| # | Scope | Status | Model | Commit |
| --- | --- | --- | --- | --- |
| 1 | Device consent: grants, leases, stop and disconnect | done (local, not pushed) | claude-sonnet-5-5 high | `2e914967` |
| 2 | Mac companion: dedicated browser profile and Send to Trends | done (local, not pushed) | claude-sonnet-5-5 | `89bc5f21` |
| 3 | Restricted relay: gateway listener, Mac and Android clients | done (local, not pushed) | claude-sonnet-5-5 | see `git log`: "Add Studio Trends restricted device relay" |
| 4 | Cloud browser: isolated session bound to a device route | runtime wired and fixture-tested locally; enablement blocked | gpt-6.2-sol high | see `git log`: "Bind Studio Trends cloud visits to owner device leases" |
| 5 | Import and process: intents, evidence versions, Knowledge review | implemented and fixture-tested locally | gpt-6.2-sol high | see `git log`: "Add rights-aware Studio Trends processing" |
| 6 | UI: Trends processing dialog and device controls in both apps | implemented and fixture-tested locally | gpt-6.2-sol high | see `git log` for "Add Studio Trends processing and device controls" |
| 7 | Proof, migration rehearsal and operator documentation | local checks complete, rollout gates open | gpt-6.2-sol high | see `git log` for "Verify Studio Trends Phase 5 integration" |

## Subtask records

Each subtask appends its record here: files, migrations, switches, commands, results and open gaps.

### Subtask 1 record: device consent

Status: done in this checkout. Not pushed, not deployed. No switch is on.

#### Identity inventory

| Identity | Where it lives | Credential | Used for |
| --- | --- | --- | --- |
| Mac companion | `studio.studio_devices` (uuid `id`, `location_id`, `app`, `created_by` = pairing user, `seen_at`, `paused`, `revoked_at`, `processing_enabled`, `allowed_kinds`) | Bearer `studio_device_<43 chars>`; the database stores only `token_hash`. `studio_device_identity(token_hash, app)` returns the Location and the approving user. For Estio the route re-checks that the approving user is still a Location ADMIN. | `local_browser_share`, `local_browser_read` |
| Android tunnel | Prisma tables `SmsRelayDevice` (`id`, `locationId`, `platform`, `paired`, `tunnelRevokedAt`) and `DeviceTunnelBinding` (`deviceId`, `status`, `lastSeenAt`; fresh within 45 s) | Device-tunnel binding of the existing gateway. | `device_relay`, `cloud_browser` route |
| iPhone | `SmsRelayDevice.platform = 'ios'` | none for the network | Unsupported. A grant for it is refused with `device_unsupported`. |
| SMS and WhatsApp pairing | Same tables as above, plus the WhatsApp gateway | Pairing is not network authority. | Never a Trends identity. Not read or changed. |
| Trends connection | `google_youtube:`, `meta_instagram:`, `meta_facebook:` or `tiktok:` + `<app>:<user>` | Account's own provider connection (Phase 3). | A grant may bind it. Platforms must match it. Meta and TikTok also bind `connection_version`. |

Binding by operation:

| Operation | Device kind | Bound to |
| --- | --- | --- |
| `local_browser_share` | `mac_companion` | The Mac row. The granting account must be the pairing user (`created_by`). |
| `local_browser_read` | `mac_companion` | The same. |
| `device_relay` | `android_relay` | The Android row. A Location ADMIN grants it, because the device serves the whole Location. |
| `cloud_browser` | `android_relay` | The same route. Subtask 4 binds the session to the lease. |

The Mac processing grants (`processing_enabled`, `allowed_kinds`) and the WhatsApp, SMS and tunnel rows are not modified. A digest of those rows is checked before and after in the SQL assertions and in `devices.db.test.ts`.

#### Model

- Tables `studio.studio_trends_device_grants` and `studio.studio_trends_device_leases`. RLS is on. No role holds a table privilege.
- One active grant per app, Location, Account, device, operation and connection. Expiry is at most 30 days (default 7). Each grant has a version and revoke fields.
- Grant limits (bytes, seconds, requests) have hard maxima: 1 GiB, 7200 s, 100000 requests. Defaults by operation are in `OPERATION_LIMITS` in `policy.ts`.
- A lease binds one grant and one session id. The lease window (TTL) is 10 minutes by default and 30 at most. The grant's `limit_seconds` caps the total active time.
- At most 3 active leases per grant and 6 per account. An advisory lock serializes the count.
- Opening and renewing re-check membership, realm, owner, Trends switch, device, expiry, version, platform, limits and the switches. Business denials return `{ok:false, reason}`, so a denial that stops a lease can commit its stop.
- Revoking a grant, or revoking a Mac, stops its leases in the same transaction. Pausing a Mac stops its leases only.
- The owner uses the grant. A Location manager can list and revoke. A grant never transfers.
- Lock order: device, grant, lease. Advisory locks come first.
- The server passes `p_allowed_operations` and `p_remote_verified` to lease open and renew. A missing list refuses everything. Renewal with an operation switched off stops the lease with `devices_disabled`.

#### Files

- Migration: `prisma/migrations/20261219303000_studio_trends_device_grants/migration.sql`.
- Service: `lib/studio/trends/devices/` with `policy.ts` (pure), `switches.ts`, `store.ts`, `service.ts`, `route-handlers.ts`, `devices.ts` (server wiring).
- Routes: `app/api/studio/trends/devices/route.ts` (GET summary, POST command) and `app/api/studio/device/trends-lease/route.ts` (Mac renew and stop with the device token).
- `middleware.ts`: `trends-lease` added to the device endpoints that bypass Clerk.
- Tests: `policy.test.ts`, `switches.test.ts`, `store.test.ts`, `service.test.ts`, `route-handlers.test.ts`, `devices.db.test.ts`; `studio/tests/trends-devices-{fixture,assertions,runtime-assertions}.sql`, `studio/tests/trends-devices-concurrency.sh`; runner `scripts/test-studio-trends-devices.sh`.

#### Service API for later subtasks

All in `lib/studio/trends/devices/store.ts`. `Principal = { app, locationId, userId }`. Results are `{ ok: true, data } | { ok: false, error: DeviceFailure }`. Wiring: `deviceStore` in `devices.ts`.

- `openLease(p, { grantId, expectedVersion, sessionId, platform, ttlSeconds? })`
- `renewLease(p, { leaseId, bytes?, requests? })`
- `stopLease(p, { leaseId, ended?, bytes?, requests? })`
- `stopAll(p, { deviceKind?, deviceId? })`
- `assertGrant(p, { grantId, expectedVersion?, platform?, requireOnline? })` (read only)
- `listGrants(p, 'mine' | 'location')`, `createGrant`, `updateGrant`, `revokeGrant`
- `deviceRenew({ tokenHash, app, locationId, leaseId, bytes?, requests? })`, `deviceStop({ tokenHash, app, leaseId })` (Mac, token hash)
- `disconnectDevice({ app, locationId, deviceKind, deviceId, reason?, revokeGrants? })` and `sweepExpiredLeases(limit = 200)` (system)

#### Denial reasons

`devices_disabled`, `operation_disabled`, `trends_disabled`, `remote_execution_unverified`, `not_member`, `role_required`, `impersonating`, `wrong_realm`, `not_owner`, `device_not_owned`, `device_unsupported`, `device_offline`, `grant_not_found`, `grant_exists`, `grant_expired`, `grant_revoked`, `version_stale`, `limit_reached`, `platform_not_granted`, `destination_not_allowed`, `session_in_use`, `lease_not_found`, `lease_stopped`, `lease_expired`, `connection_unavailable`, `device_unauthorized`, `invalid_request`, `unavailable`. Lease stop reasons include `limit_reached`, `membership_removed`, `device_revoked`, `device_paused`, `devices_disabled`, `session_ended`, `user_stop`, `expired`.

#### Commands and results

The repository has no vitest. It uses `node:test` through `tsx --test`. Unit tests use that.

| Command | Result |
| --- | --- |
| `LC_ALL=C node_modules/.bin/tsx --test lib/studio/trends/devices/*.test.ts` | 49 tests: 43 pass, 0 fail. The 6 `*.db.test.ts` tests skip without the database variables. |
| `bash scripts/test-studio-trends-devices.sh` | Pass. 215 Studio migrations applied. SQL assertions, runtime privilege assertions and concurrency scenarios 1–8 pass. Role-free cluster (no `anon`, `authenticated`, `service_role`, `estio_app`) applies 10 migrations and passes the assertions. The 6 `devices.db.test.ts` tests pass as `estio_app`. About 10 s. |
| `bash scripts/test-studio-trends-monitor.sh` | Pass (Phase 4 regression, includes this migration). |
| `node_modules/.bin/tsc -p <temporary tsconfig of the device files, both routes and middleware.ts>` | 0 diagnostics. |
| `npm run typecheck` | Failed: JavaScript heap out of memory in this checkout (full repository). Not a type error. The targeted run above is the evidence. |

Concurrency scenarios: same-session double open; one session across two grants; five-way cap race; revoke during renew; simultaneous create; device revoke during open; device revoke during renew; simultaneous renew over a limit.

#### Open gaps

- No Android tunnel-revoke trigger. Subtask 3 must call `disconnectDevice` when a tunnel is revoked. Until then, renewal fails closed.
- A connection revoke does not revoke grants. Opens and renewals fail at the next check. The Phase 3 hook `studio_trends_connections_revoked` is not replaced.
- `sweepExpiredLeases` is not scheduled. `scripts/install-cron.sh` is owned elsewhere.
- Mac capability negotiation is not checked at lease open. Subtask 2 owns it.
- `PLATFORM_DESTINATIONS` is a conservative list. Subtasks 3 and 4 own the final list, including login hosts.
- `device_leases_stopped` is a no-op hook. Subtask 4 replaces it with `CREATE OR REPLACE` to end cloud sessions.
- No audit or events table. Subtask 6 can read grant and lease rows.
- The remote execution flag stays false. Nothing in subtask 1 can open a relay or cloud lease.
- Studio device-token calls for Estio re-check the approving ADMIN. Substo has no such re-check, as for other Substo device routes.

### Subtask 2 record: Mac companion local browser

Status: done in this checkout. Not pushed, not deployed. No switch is on. The paired Mac companion was not restarted.

#### Versions

| Item | Value |
| --- | --- |
| Companion version string | `studio-companion-109` (was `studio-companion-108`) |
| `trends_browser` protocol version | `1` (`TRENDS_BROWSER_PROTOCOL_VERSION`) |
| Server minimum | `1` (`MIN_TRENDS_BROWSER_PROTOCOL`, `lib/studio/trends/devices/companion.ts`) |
| Operations reported | `local_browser_share`, `local_browser_read` |
| Migration | `20261219304000_studio_trends_mac_browser` |

Older companions keep working for every existing job. Only a lease open, a renewal or a share for `local_browser_*` checks the version.

#### What was built

- **Negotiation.** The heartbeat report carries `trendsBrowser: { protocolVersion, operations, profileId, profile }`. `safeDeviceCapabilities` whitelists it. SQL `studio_trends_device_companion_denial` returns `companion_update_required` when the object is missing or the version is below the minimum. It fails closed. A raised minimum stops an active browser lease with `companion_outdated`. The open, renew and renew-by-device functions are wrapped. The wrappers take `p_min_companion_protocol` (default 1).
- **Dedicated profile.** The `trends-browser` command starts system Chrome with its own `--user-data-dir` (default `~/Library/Application Support/Estio Studio/trends-browser`, env `STUDIO_TRENDS_PROFILE`). It uses `--remote-debugging-pipe`, no TCP port. It refuses the personal Chrome, Chromium, Edge, Brave and YouTube profile paths. It never copies cookies or profiles. The user signs in by hand. A random profile id lives in `estio-trends-profile.json` (mode 0600, folder 0700). SQL trigger `studio_trends_device_profile_changed` runs when a heartbeat reports a different or missing id after an earlier one. It revokes that Mac's `local_browser_*` grants (`profile_changed`) and stops their leases. A first report does not fire it.
- **Send to Trends.** The `trends-send [--url <https link>]` command reads the URL of the active tab of the dedicated window only. The tab is chosen by visibility and focus. The URL comes from the browser's target list, not from the page. It posts `{ url, requestKey }` to `POST /api/studio/device/trends-share` and nothing else. It sends no other tab, history, cookie, HTML or screenshot. One retry reuses the same request key.
- **Share route.** `POST /api/studio/device/trends-share`. The Mac token authenticates. Request `{ url, requestKey }`. Unknown fields are dropped. Response `{ contenderId, created, state }`. App and Location come from the device and its active `local_browser_share` grant. A Location in the body is ignored. The URL goes through Phase 2 link intake (`parseTrendsLink`, `authorizeManualLink` as the grant owner, `studio_trends_submit_link`). The result is one inbox contender with origin `mac_browser` and `studio_trends_origins.device_id`. A duplicate reuses the contender. No source, no job, no import, no fetch. Limit: the grant's `limit_requests` per device per 10 minutes. Denials: `companion_update_required` (409), `invalid_link` (400), `not_permitted` (403), plus the existing device denials. Credentials, private hosts, `http` and root-only URLs are refused.
- **Approved reads.** Only the plumbing exists. `createLeaseRunner` opens a lease, renews it with usage, stops it and cancels it. `authorizeBrowserRead` refuses with `not_permitted` unless the operation is `local_browser_read`, the switch is on, the grant holds the platform, the route is enabled and the Phase 1 register allows the field. No reader exists. Today every read returns `not_permitted` with `why: route_not_enabled`. The register has no `local_browser` entry. `TRENDS_ENABLED_ROUTES` does not include the route. No scraping was written.
- **Lifecycle.** `createLeaseRunner` returns `{ ok: true, value }` or `{ ok: false, reason }` with `server_stopped`, `expired`, `sleep`, `profile_changed`, `cancelled` or `already_stopped`. A clock jump past `maxClockGapMs` counts as sleep. The work stops. The runner never resumes. A stopped lease id never runs again. A fresh lease needs a fresh approval. SIGTERM closes the pipe, stops the lease and removes the control socket. The companion never types credentials and never solves challenges.
- **Origin value.** `mac_browser` is now allowed in the origins check, `studio_trends_submit_link` and the Phase 3 purge (kept as a person origin). The TypeScript `ContenderOrigin` type in `lib/studio/trends/inbox-service.ts` includes it. The UI label is subtask 6.

#### Files

New: `prisma/migrations/20261219304000_studio_trends_mac_browser/migration.sql`; `app/api/studio/device/trends-share/route.ts`; `lib/studio/trends/devices/{companion,browser-read,share}.ts`; `lib/studio/companion/trends-browser-{profile,api,chrome,lease,send,command}.ts`; tests `lib/studio/trends/devices/{companion,browser-read,share}.test.ts`, `lib/studio/trends/devices/mac-browser.db.test.ts`, `lib/studio/companion/trends-browser{,-lease,-chrome}.test.ts`.

Changed: `lib/studio/devices-policy.ts`, `lib/studio/trends/devices/{policy,store,route-handlers,devices}.ts`, `lib/studio/trends/inbox-service.ts`, `middleware.ts` (allowlist adds `trends-share`), `scripts/studio-companion.ts`, `scripts/test-studio-trends-devices.sh`, `studio/tests/trends-devices-{fixture,assertions,runtime-assertions}.sql`.

#### API for subtasks 3 to 6

- `lib/studio/trends/devices/companion.ts`: `companionAllows(report, operation, min)`, `trendsBrowserCapability`, `readTrendsBrowserCapability`, `MIN_TRENDS_BROWSER_PROTOCOL`, `TRENDS_BROWSER_PROTOCOL_VERSION`, `isTrendsBrowserOperation`, `isProfileId`.
- `lib/studio/trends/devices/browser-read.ts`: `authorizeBrowserRead`, `createBrowserReadHandler({ context, readers })`, `BrowserReader`. Subtask 5 adds a reader and a register entry.
- `lib/studio/trends/devices/share.ts`: `createTrendsShareService`. Wiring `trendsShare` in `devices.ts`. Store: `deviceStore.shareGrant`, `deviceStore.shareSubmit`. `openLease` and `deviceRenew` now pass the minimum version.
- `lib/studio/companion/trends-browser-lease.ts`: `createLeaseRunner`, `UsageMeter`, `hasStopped`. `trends-browser-api.ts`: `createTrendsDeviceApi(credentials)` with `share`, `renew`, `stop`. `trends-browser-chrome.ts`: `launchTrendsBrowser`, `selectActiveTab`.

#### Design notes

- The server sends no command to the Mac. The existing pattern only has provider login and logout. The companion opens a lease when a local command asks for it. Subtask 5 decides how an approved read starts.
- The profile trigger fires only when a heartbeat carries a `trendsBrowser` object with a different or missing id after an earlier id.

#### Commands and results

| Command | Result |
| --- | --- |
| `bash scripts/test-studio-trends-devices.sh` | Pass. All Studio migrations applied. SQL assertions, runtime privilege assertions and concurrency scenarios 1–8 pass. Role-free cluster passes. `devices.db.test.ts` 6 of 6 and `mac-browser.db.test.ts` 11 of 11 pass as `estio_app`. |
| `LC_ALL=C node_modules/.bin/tsx --test lib/studio/trends/devices/{policy,route-handlers,service,store,switches,share,companion,browser-read}.test.ts lib/studio/devices-policy.test.ts lib/studio/devices-http.test.ts lib/studio/companion/{companion,http-queue,route,trends-browser,trends-browser-lease,trends-browser-chrome}.test.ts` | 179 tests: 179 pass, 0 fail. |
| Subtask 2 files alone | companion + browser-read 7; share 8; lease 12; chrome 7 (includes the real headless Chrome test); trends-browser 13. All pass. |
| Real Chrome test | System Chrome headless, temp profile under `/tmp/estio-tb-*`, two tabs, fake local server. The server received only `{ url, requestKey }` for the selected tab. The profile was removed. |
| `LC_ALL=C node_modules/.bin/tsx --test lib/studio/trends/inbox-service*.test.ts` | 30 tests: 17 pass, 0 fail, 13 skip (database variables). |
| `bash scripts/test-studio-trends-inbox.sh`, `-monitor-migration.sh`, `-monitor.sh` | All pass (regression: the migration patches `submit_link` and the purge). |
| `node_modules/.bin/tsc -p <temporary tsconfig>` over all changed server and companion files, the new tests, `scripts/studio-companion.ts` and `middleware.ts` | 0 diagnostics. |
| `npm run typecheck` | Not run. Subtask 1 recorded a heap overrun for the full repository. |

#### Not tested: needs a real Mac

- Real platform sign-in in the dedicated window.
- Real sleep and wake. Tests use a fake clock jump.
- LaunchAgent restart and rollout of `studio-companion-109`.
- A live heartbeat that carries `trendsBrowser` to production.
- Headful window behaviour, Chrome quit and focus or visibility rules beyond headless.
- A real `https` tab send end to end. The Chrome test uses a local `http` page with an injected check. The production `https` check is tested separately and returns `not_https`.
- `trends-send` with Keychain credentials.

#### Open gaps

- `sweepExpiredLeases` is still not scheduled.
- Direct SQL callers of open and renew use the switch default of 1 for the operation switch.
- The SQL assertion file for the role-free cluster has no new section for subtask 2. The TypeScript database test covers the profile trigger, negotiation and share on the main cluster.
- The UI label for `mac_browser` is not set (subtask 6).

### Subtask 3 record: restricted device relay

Status: done in this checkout. Not pushed, not deployed. No switch is on. `STUDIO_TRENDS_REMOTE_EXECUTION_VERIFIED` stays off, so every relay lease and every relay token refuse. The gateway, the paired Mac companion and every Android phone were not restarted or installed.

#### Versions

| Item | Value |
| --- | --- |
| Companion version string | `studio-companion-110` (was `studio-companion-109`) |
| `trends_relay` protocol version | `1` (`TRENDS_RELAY_PROTOCOL_VERSION`, `lib/studio/trends/devices/relay-policy.ts`) |
| Server minimum Mac protocol | `1` (`MIN_TRENDS_RELAY_PROTOCOL`) |
| Android app (`SIMRELAY_VERSION_CODE` / `NAME`) | `2` / `1.1` (was `1` / `1.0`), in `SIMRelay/simrelay-android/gradle.properties` |
| Server minimum Android app | `1.1` (`MIN_ANDROID_TRENDS_RELAY_VERSION`; SQL `studio_trends_device_version_at_least`) |
| Migration | `20261219305000_studio_trends_relay` (additive) |

The Mac reports `trendsRelay: { protocolVersion }` in its heartbeat. The Android app reports its `VERSION_NAME` as `app_version` in every heartbeat and `trendsRelay: { protocolVersion }` in its `hello` frame. SQL refuses a relay lease (`companion_update_required`) for a Mac with no or a lower protocol, and for an Android device whose reported app version is missing or below the minimum. An open lease for a device that falls below the minimum is stopped at its next renewal (`companion_outdated`). Older apps keep working for WhatsApp, SMS and every other job. iPhone and SMS-only devices have no routing capability: the SQL never offers or opens `device_relay` for them (assertions in `studio/tests/trends-devices-assertions.sql`, section M).

#### Destination list per platform

The list lives in `PLATFORM_DESTINATIONS` (`lib/studio/trends/devices/policy.ts`) and is embedded in Kotlin (`TrendsRelayPolicy.kt`). A test compares the two. A stream may open only to a host inside BOTH the grant's destinations and this list.

| Platform | Suffixes | Why |
| --- | --- | --- |
| instagram | `instagram.com`, `cdninstagram.com`, `fbcdn.net` | Pages and API, image and video CDN, Meta's shared static CDN used by instagram pages. |
| facebook | `facebook.com`, `fbcdn.net` | Pages and API, Meta's shared CDN. |
| tiktok | `tiktok.com`, `tiktokcdn.com`, `tiktokcdn-us.com`, `ttwstatic.com` | Pages and API, video CDN (global and US), static assets. |
| youtube | `youtube.com`, `ytimg.com`, `accounts.google.com`, `gstatic.com`, `ggpht.com`, `yt3.googleusercontent.com` | Pages and player API, thumbnails, sign-in (host only, not `google.com`), static assets, avatars. |

Left out on purpose: `googlevideo.com` (the video bytes of YouTube; the first use of the relay is a read of public pages, and the bulk media would be the most abusable and costly path; subtask 4 may ask for it with an owner decision) and bare `google.com`. The first two lists are unverified on a real device. Platform hosts change; a real run may need more suffixes. Each change must edit the TypeScript list, the Kotlin list and a test.

#### What was built

- **Gateway listener** (`lib/device-tunnel/trends-relay.ts`, wired in `scripts/device-tunnel-gateway.ts`). It is separate from the WhatsApp listener and the Studio YouTube listener. `createTrendsRelayManager({ authority })` opens a SOCKS5 listener on `127.0.0.1` with an ephemeral port for one lease, only after the server fence (`studio_trends_device_relay_lease_verify`) confirms the lease is active for `device_relay` on that exact device, at that grant version. It repeats the fence every 3 s (read only) and reports usage through `renewLease` every 30 s. It ends the lease with `stopLease` when it closes. It closes on a stop, revoke, expiry, version change, route disconnect or route change, a drain, two failed fences in a row, an idle listener, or a usage cap. A closed lease id is remembered and never reopens. Its streams never touch the WhatsApp stream map or send-proof counters (`handleFrame` runs before that code; a contract test pins the order).
- **Per stream limits.** SOCKS CONNECT only (BIND and UDP ASSOCIATE get a refusal), domain name only (no IPv4 or IPv6 literal), port 443 only, no early data, host inside the lease's suffixes, `localhost`, `*.internal`, `*.local` and metadata names refused, 16 streams, 60 s stream idle, 5 min listener idle, 48 KiB frames, a byte cap per stream of the lease's remaining bytes (at most 128 MiB).
- **Frames.** The gateway's `open` frame is `{ type: "open", streamId, host, port: 443, listener: "trends", platform, maxBytes }`. An `open` without the tag is a WhatsApp open and is unchanged.
- **Android disconnect.** `lib/studio/trends/devices/android-disconnect.ts` calls `deviceStore.disconnectDevice` (both apps, `device_revoked`, grants revoked) after the CRM unlink in both call sites (`app/api/sms-relay/devices/[deviceId]/route.ts`, `app/(main)/settings/integrations/sms-relay/actions.ts`). It is best effort, loads the Studio store lazily and logs codes only. The gateway also calls `disconnectDevice` (grants kept, reason `device_disconnected`) when an Android tunnel route drops while a Trends listener is open. WhatsApp semantics are unchanged.
- **Mac relay client** (`lib/studio/companion/trends-relay.ts`, command `trends-relay --lease <uuid>`). The Mac asks `POST /api/studio/device/trends-relay-token` for a 60 s, single-use HS256 token (audience `trends-relay-gateway`, bound to lease, grant version, device, Location, app and protocol) and connects to `wss://…/v1/trends-device`. The gateway checks the token, consumes its id and runs the fence before it accepts the socket. The client resolves DNS itself, requires EVERY answer to be public (private, loopback, link-local, carrier-grade NAT `100.64/10`, unique-local, site-local, multicast, metadata `169.254.169.254`, IPv4 hidden in IPv6 mapped, compatible, 6to4 or NAT64, Teredo and documentation ranges), dials the validated address (not the name again), and has no fallback dial. NAT64 of a public IPv4 is allowed (IPv6-only networks). The command stops on a server stop or denial, expiry, sleep or clock jump (`createLeaseRunner`), and Ctrl+C. It accepts a gateway URL only if it is `wss`, ends in `/v1/trends-device`, and sits on the app host, a subdomain, or the shared gateway domain `estio.co`.
- **Android client** (`TrendsRelayPolicy.kt`, `DeviceTunnelClient.kt`). A Trends stream is accepted only with `listener = "trends"`, a known platform, a host inside the app's own embedded list, port 443, no IP literal and at most 16 Trends streams. The WhatsApp list (`whatsapp.com`, `whatsapp.net`, `fbcdn.net`) is unchanged for untagged opens, and any other tag is refused. All streams now also refuse addresses in CGNAT `100.64/10`, ULA `fc00::/7`, link-local, NAT64 mapping to a private IPv4, 6to4 to a private IPv4 and `169.254.169.254`. For Trends, one non-public DNS answer refuses the stream. Each Trends stream counts bytes in both directions against `min(frame maxBytes, 128 MiB)` and closes at the cap.
- **App side binding.** `lib/device-tunnel/trends-relay-client.ts` (see below).

#### Fencing of the test hooks

`createTrendsRelayClient(options, testOnly?)` takes `{ resolve, dial }` as a second constructor argument only. No environment variable, command-line flag or companion command passes it. The constructor throws when `NODE_ENV` is `production`. A test reads `trends-relay-command.ts` and `scripts/studio-companion.ts` and fails if either mentions the hooks. Without the hooks the client uses the system resolver and the validated-address dial. In the end-to-end test the fixture TCP server is reachable only through the dial hook, so its accept counter also counts any direct connection.

#### Files

New: `prisma/migrations/20261219305000_studio_trends_relay/migration.sql`; `app/api/studio/device/trends-relay-token/route.ts`; `lib/studio/trends/devices/{relay-policy,android-disconnect}.ts`; `lib/device-tunnel/{trends-relay,trends-relay-authority,trends-relay-token,trends-relay-client}.ts`; `lib/device-tunnel/trends-relay.testkit.ts`; `lib/studio/companion/{trends-relay,trends-relay-command}.ts`; `SIMRelay/simrelay-android/app/src/main/java/com/estio/simrelay/TrendsRelayPolicy.kt`; tests `lib/device-tunnel/{trends-relay,trends-relay.e2e,trends-relay-token,trends-relay-client,trends-relay-gateway-contract,trends-relay-android-drift}.test.ts`, `lib/studio/companion/{trends-relay,trends-relay-command}.test.ts`, `lib/studio/trends/devices/{relay-token-route,android-disconnect}.test.ts`, `SIMRelay/simrelay-android/app/src/test/java/com/estio/simrelay/TrendsRelayPolicyTest.kt`.

Changed: `scripts/device-tunnel-gateway.ts`, `scripts/studio-companion.ts`, `scripts/test-studio-trends-devices.sh`, `middleware.ts` (allowlist adds `trends-relay-token`), `lib/studio/devices-policy.ts` (+test), `lib/studio/companion/trends-browser-api.ts`, `lib/studio/trends/devices/{policy,store,route-handlers}.ts` (+tests), `app/api/sms-relay/devices/[deviceId]/route.ts`, `app/(main)/settings/integrations/sms-relay/actions.ts`, `studio/tests/trends-devices-{fixture,assertions,runtime-assertions}.sql`, `SIMRelay/simrelay-android/{gradle.properties,README.md}`, `SIMRelay/simrelay-android/app/src/main/java/com/estio/simrelay/DeviceTunnelClient.kt`.

#### API for subtask 4 (bind a cloud browser to the relay)

Server side, same host as the gateway. Needs `DEVICE_TUNNEL_INTERNAL_SECRET` (and `DEVICE_TUNNEL_GATEWAY_URL`, default `http://127.0.0.1:3220`).

```ts
import { createTrendsRelayGatewayClient } from "@/lib/device-tunnel/trends-relay-client";
const relay = createTrendsRelayGatewayClient();
const bound = await relay.open({ leaseId, grantVersion, deviceKind, deviceId, locationId }); // lease from deviceStore.openLease
if (bound.ok) { /* launch the browser with --proxy-server=socks5://127.0.0.1:${bound.proxyPort}; the SOCKS request carries the NAME, the device resolves it */ }
await relay.status(leaseId);  // { state: "open" | "closed" | "unknown" }, closed is final for that lease
await relay.close(leaseId);   // closes the listener and every stream now
```

- Gateway HTTP (internal secret header `x-device-tunnel-secret`): `POST /trends/relay/open`, `POST /trends/relay/close`, `GET /trends/relay/<leaseId>`. Open answers `{ available, reused, proxyHost: "127.0.0.1", proxyPort, leaseId, platform, closesAt }` or `{ available: false, reason }` (`lease_closed` 410, `route_closed` 503, `companion_update_required`, `destination_not_allowed`, …).
- The close signal. The listener closes, and every new or running browser connection fails, as soon as the lease stops, expires, the route drops, or the gateway drains. The app notices by `relay.status(leaseId)` returning `closed` (poll about every 5 s; the user stop reaches the gateway within one 3 s fence tick) and by its own `deviceStore.renewLease` denial. In the library, `createTrendsRelayManager().open(...)` returns `RelayHandle` with `closed: Promise<{ reason }>` and `onClose(cb)`.
- A cloud browser must launch with host resolution disabled (as `createPuppeteerEgressBrowser` does for YouTube), so no name resolves on the server.
- A Mac relay lease needs the Mac to run `trends-relay --lease <id>` first (the gateway's `open` answers `route_closed` until the Mac socket is attached). An Android lease needs the phone online with app 1.1 or newer.
- The gateway process needs the `STUDIO_TRENDS_*` switch variables in its own environment. Without them it refuses every Trends lease. This is the safe direction.
- Direct library use: `createTrendsRelayManager`, `createStoreRelayAuthority`, `issueTrendsRelayToken`, `verifyTrendsRelayToken` in `lib/device-tunnel/`; `effectiveSuffixes`, `relayHostIssue`, `relayAddressIssue`, `allPublic` in `relay-policy.ts`; `deviceStore.relayVerify` and `deviceStore.relayTokenLease`.

#### Commands and results

| Command | Result |
| --- | --- |
| `bash scripts/test-studio-trends-devices.sh` | Pass. 217 Studio migrations applied through `20261219305000_studio_trends_relay`. SQL assertions (new section M), runtime privilege assertions, concurrency scenarios and the role-free cluster pass. `devices.db.test.ts` 6 of 6 and `mac-browser.db.test.ts` 11 of 11 pass. |
| `LC_ALL=C node_modules/.bin/tsx --test --test-timeout=30000 lib/device-tunnel/*.test.ts` | 133 tests: 132 pass, 1 fail. The one failure is `operator-route-authorization.test.ts` "Clerk middleware still protects dashboard/forum and tenant admin/API paths". It fails at `HEAD` too (see gaps). All 42 new tests in this folder pass: `trends-relay` 23, `trends-relay.e2e` 4, `trends-relay-token` 3, `trends-relay-client` 3, `trends-relay-gateway-contract` 5, `trends-relay-android-drift` 4. |
| `tsx --test lib/studio/companion/trends-relay.test.ts lib/studio/companion/trends-relay-command.test.ts lib/studio/trends/devices/android-disconnect.test.ts` | 18 of 18 pass (Mac client 10, command and token API 5, Android disconnect 3). |
| Subtask 1 and 2 regression: `tsx --test lib/studio/trends/devices/{policy,route-handlers,service,store,switches,share,companion,browser-read,relay-token-route}.test.ts lib/studio/devices-policy.test.ts lib/studio/devices-http.test.ts lib/studio/companion/{companion,http-queue,route,trends-browser,trends-browser-lease,trends-browser-chrome}.test.ts` | 185 of 185 pass. |
| `cd SIMRelay/simrelay-android && ANDROID_HOME=/Users/martingreen/Library/Android/sdk ./gradlew testDebugUnitTest --console=plain --no-daemon` | `BUILD SUCCESSFUL in 2m 58s`, 25 tasks executed. Online (not offline). `TrendsRelayPolicyTest` 8 of 8 and `DeviceTunnelRoutingTest` 8 of 8 pass. Nothing was installed. The run changed tracked build files under `SIMRelay/simrelay-android/{.gradle,app/build}`; they were restored with `git checkout` and the new untracked ones removed, so they are not in the commit. |
| `node_modules/.bin/tsc -p <temporary tsconfig, target ES2020>` over the gateway script, `scripts/studio-companion.ts`, `middleware.ts`, the token route, the sms-relay unlink call sites, every new and changed relay, companion and device file and all new tests | 0 diagnostics. |
| `npm run typecheck`, `npm run build` | Not run (targeted `tsc` only, as in subtasks 1 and 2). `scripts/local-heavy-work.py status` showed another deploy running in `~/Projects/Estio-release`; it was not touched. |

What the tests prove, in the end-to-end test (`trends-relay.e2e.test.ts`: gateway manager, real `ws` socket, real Mac client, local fixture, injected resolver and dial): an allowed host reaches the fixture only through the Mac client (one dial, to the validated address, on 443); killing the relay closes the client's connection, the listener refuses new connections, the lease ends with usage, the lease never reopens, and the fixture accept count and the dial count do not move afterwards (no direct or fallback connection). Hosts outside the grant, other platforms' hosts, `google.com`, port 80 and 8443, IP literals (also as a name), `localhost`, `*.internal`, metadata names, SOCKS BIND and UDP ASSOCIATE, and DNS answers in private, loopback, link-local, carrier-grade NAT, unique-local and NAT64-to-private ranges never reach the fixture. A server-side lease stop closes a running stream within one fence tick. A dead Mac socket closes the listener and calls `routeLost`.

#### Not tested: needs a real Android phone or Mac

- Real cellular routing through an Android phone. Real carrier DNS (including IPv6-only and NAT64 networks) and a real Trends page load through a phone.
- Real DNS on a Mac. Tests use a fake resolver and a local fixture.
- Real Mac sleep and wake. Tests use a fake clock jump. A real socket lost during sleep.
- The Android client on a device: OkHttp socket behaviour, `Network.getAllByName`, battery and Doze limits, Play rollout of 1.1. Only the policy classes have unit tests. `DeviceTunnelClient` itself has no instrumented test.
- The `wss://` path through Cloudflare and Caddy to `/v1/trends-device`.
- The facebook, tiktok and youtube host lists on real pages.

#### Open gaps

- Caddy. The existing rule `handle_path /device-tunnel/*` (Caddyfile) already forwards `/device-tunnel/v1/trends-device` to the gateway as `/v1/trends-device`. No Caddy change was needed or made. It was not tested through Caddy and Cloudflare.
- The gateway process needs the Studio database connection and the `STUDIO_TRENDS_*` switches in its environment. It reads the Studio SQL directly (`createStudioDb`), not the app over HTTP.
- A user stop in Studio closes the listener at the next fence (up to 3 s). The optional gateway `close` endpoint is not called by the stop service yet. Subtask 4 or 6 may call `relay.close` for an immediate close.
- `sweepExpiredLeases` is still not scheduled.
- `lib/device-tunnel/operator-route-authorization.test.ts` has one failing test ("Clerk middleware still protects dashboard/forum and tenant admin/API paths"). It fails at `HEAD` too (its regex expects an older `createRouteMatcher` list; `middleware.ts` at `HEAD` already has `/studio(.*)` in it). Not caused by this subtask and not fixed here.
- The usage cap: the byte cap per lease comes from the grant's limits. The Mac relay reports usage from the gateway, not from the Mac.
- `googlevideo.com` is not allowed (see the table).

### Subtask 4 record

The shared checkout implements a bounded visit to one canonical public post. The Phase 1 register and route gate still refuse cloud browsing. No switch, grant, device or live setting changed.

- The signed-in owner prepares a `cloud_browser` lease through the existing device API. The new POST route claims it once at the expected grant version. SQL checks the same app, Location, owner, platform, device, grant and optional connection. The cloud and relay switches and the remote verification gate must all pass.
- The gateway opens a loopback SOCKS listener for the claimed lease and exact destination hostname. Mac and Android keep their device-side DNS checks. A failed DNS decision closes the cloud listener. A Mac socket carries one lease, so its loss only stops that lease. An Android tunnel still carries the listeners bound to that tunnel.
- Each visit starts a new sandboxed Chrome process and private context. The Linux runtime uses a private profile directory on tmpfs. The browser uses its lease's SOCKS port and blocks host resolution outside the proxy. The controller checks the gateway generation, port and lease deadline. It aborts on refusal, loss of route, or timeout and removes the profile directory.
- Chromium accepts one HTTPS document GET at the canonical URL. It blocks other requests, redirects, attachments and media responses. It disables page JavaScript and stops at access prompts. The result carries the lease ID and visit state. The browser sends no page content or session credentials back to Studio.
- An authorized single stop calls the gateway close endpoint after the database commits. Bulk stop and remote grant changes request a scoped gateway recheck. The gateway also checks active cloud leases each second and closes their streams if authority fails or times out. The existing five-minute `studio-schedules` cron calls `sweepExpiredLeases` through the authenticated route and reports failures.

#### T5 and T6 interface

1. Prepare a lease with `open_lease` on `POST /api/studio/trends/devices` using the selected cloud grant and platform. Use a fresh session ID for each visit.
2. For a Mac, attach its route with the existing `trends-relay --lease <id>` command before visiting. For Android, use the already connected, compatible device on the selected grant.
3. Send `{ leaseId, expectedVersion, url }` to `POST /api/studio/trends/devices/cloud-browser` with `X-Studio-Tenant` and the matching Origin. The response is `{ leaseId, state: "visited" }` or the existing device error shape. Access prompts return `browser_access_required`. A used lease requires a fresh session.
4. Read the device summary and use `stop_lease`, `stop_all` or `revoke` on the existing device API. T5 has no content or processing input from this visit. Explicit import and processing retain their separate authority.

#### Local verification

```sh
LC_ALL=C bash scripts/test-studio-trends-devices.sh
LC_ALL=C node_modules/.bin/tsx --test --test-timeout=30000 \
  lib/studio/trends/devices/{policy,route-handlers,service,store,switches,share,companion,browser-read,relay-token-route,android-disconnect}.test.ts \
  lib/studio/trends/devices/cloud-browser/*.test.ts lib/device-tunnel/trends-relay*.test.ts \
  lib/studio/devices-{policy,http}.test.ts \
  lib/studio/companion/{trends-relay,trends-relay-command,trends-browser,trends-browser-lease,trends-browser-chrome}.test.ts
```

- The PostgreSQL 17 run applied 218 Studio migrations on a private socket. It passed the role-free rehearsal, runtime privileges, eight existing concurrency scenarios and all 18 runtime tests. The new runtime test races two claims and checks expiry and sweep through `estio_app`.
- The focused suite passed 204 tests, including seven installed-Chrome fixtures and seven cloud service and route tests. The Chrome fixtures used loopback TLS, a real Trends SOCKS listener and the Mac relay client with synthetic DNS. They checked simultaneous profile isolation, private subrequests, access prompts, a media response, private DNS, owner revoke and route loss mid-response.
- Targeted `tsc -p <temporary tsconfig>` passed with ES2022 and zero diagnostics. It covered the app routes, the device and relay modules and tests, and the gateway script. `git diff --check` passed.

#### Enablement blocks

This checkpoint provides anonymous, document-only visits. Interactive owner sign-in and broader browser use still need a separately verified control path. Pages that need subresources can stop at the request fence. The production Linux sandbox, paired Mac and Android devices, provider terms and live platform pages still need verification. Keep remote execution disabled until those checks and the route-specific capability review pass.

### Subtask 5 record

The processing API previews allowed actions, transcript rights, Mac readiness, the selected subscription and funding. Explicit confirmation saves the Library source and one existing `studio.library_summary` job. Jobs use the confirmed evidence and route. Device claim and completion recheck the original authority. The requester can review the result and choose Knowledge actions on the Library source.

Migration `20261219307000_studio_trends_processing` adds confirmation receipts and the lease fences. The default-off processing switch is independent of browser and relay permissions. The existing link-only import remains available. The [T6 API, states and local evidence](2026-12-18-trends-phase5/t5-processing.md) cover both apps.

The focused suite passed 151 tests. The PostgreSQL 17 rehearsal passed all seven runtime tests and applied 14 Trends migrations without the runtime or legacy roles. Targeted strict TypeScript passed.

Live Mac, subscription and signed-in UI acceptance remain open. Linked media access remains blocked by the capability register.

### Subtask 6 record

The shared Trends review shows Import and process beside Import link or Open source. The dialog checks transcript availability, requires rights and shows the selected Mac subscription, model, funding and readiness. It recovers a lost confirmation using the original request body. It refreshes conflicts and checks whether the summary applies to the current evidence. Knowledge review opens a separate Library tab. The existing Content upload and Mac transcription path now exposes the finished text under Details.

Settings → Computer discloses the current account’s Trends permissions. Admins can choose the Location or Brand scope. The controls show selected routes, online state and session usage. They allow local Mac link sharing, stop and revoke. Remote routes and cloud visits stay disabled. The original Mac, WhatsApp and SMS controls remain in their existing views.

The filtered Chrome run passed all three T6 cases in both editions at 1280 × 800 and 390 × 844. Targeted strict TypeScript and `git diff --check` passed. No migration or switch change was required. The [T6 evidence record](2026-12-18-trends-phase5/t6-ui.md) contains the commands, fixture limits and T7 smoke paths. Signed-in acceptance, real companion and phone checks, authorized uploads and real subscription execution remain open.

### Subtask 7 record

Candidate `c9c44701` retains T6 `995473e6` and canonical release `d2c4d3f5`. It keeps Mac companion version 110, both Trends protocols and private subscription allowance reporting. The five Phase 5 SQL files retain their original contents.

Prisma applied all five Phase 5 migrations in order. A second deploy found no pending migrations. The separate role-free rehearsal applied all 14 Trends migrations and also produced a no-op on repeat. Processing and device ACL checks used `estio_app`. Targeted strict TypeScript passed for 116 files. All 22 Chrome UI fixtures passed. Direct calls to the processing and Devices routes passed in both editions with synthetic sessions and real SQL.

The [verification record](2026-12-18-trends-phase5/t7-verification.md) lists the exact checks and two wider baseline test failures. The [operator notes](2026-12-18-trends-phase5/t7-operator-notes.md) list migration order, versions, distribution, stop and rollback steps, and smoke paths.

T4 remains an anonymous, document-only visit. Interactive sign-in, Linux production isolation, platform capability, and real Mac and Android acceptance remain open. Real pairing, uploads, processing and signed-in UI acceptance are also open. Keep the new switches off. The parent thread owns publication and release handoff.

### Owner-controlled browser follow-up

The owner-control candidate adds an isolated interactive session through one approved device route and provider connection. Estio and Substo use the same Settings controls. Local Mac browsing stays available through the existing dedicated browser. The anonymous cloud path keeps its document limit.

The candidate adds migration `20261219308000_studio_trends_interactive_browser` and independent default-off switches. Synthetic Chrome login and navigation, owner and tenant checks, route loss, PostgreSQL and desktop and mobile fixtures passed. Linux container and real platform acceptance remain publication gates for the interactive feature.

[Implementation and exact test evidence](2026-12-18-trends-phase5/t8-owner-browser.md) · [Operator setup](2026-12-18-trends-phase5/t7-operator-notes.md#interactive-browser-candidate)
