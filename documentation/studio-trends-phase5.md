# Studio Trends Phase 5

Phase 5 connects real browsers and devices to Trends and adds optional processing. See the [product plan](studio-trends-plan.md), the [delivery order](studio-trends-delivery.md#phase-5--connect-real-browsers-and-add-optional-processing) and the [Phase 4 handoff](studio-trends-phase4.md#phase-5-handoff).

Status: in progress. Nothing in this phase is enabled in production. Every new switch defaults off.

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

## Switches

All default off. Values are allowlists of Location IDs unless noted. Subtask 1 fixed these names. Only the exact value `1` turns a switch on. All names are in `lib/studio/trends/devices/switches.ts`.

| Switch | Meaning |
| --- | --- |
| `STUDIO_TRENDS_DEVICES_ENABLED` | Main switch. Also the only switch `local_browser_share` needs. |
| `STUDIO_TRENDS_DEVICES_LOCATION_IDS` | Comma-separated Location allowlist. An empty list means no Location. |
| `STUDIO_TRENDS_DEVICES_LOCAL_BROWSER_READ_ENABLED` | Allows `local_browser_read`. |
| `STUDIO_TRENDS_DEVICES_DEVICE_RELAY_ENABLED` | Allows `device_relay`. |
| `STUDIO_TRENDS_DEVICES_CLOUD_BROWSER_ENABLED` | Allows `cloud_browser`. |
| `STUDIO_TRENDS_REMOTE_EXECUTION_VERIFIED` | Stays false. `device_relay` and `cloud_browser` leases refuse to open while it is not `1`. |

## Subtasks

| # | Scope | Status | Model | Commit |
| --- | --- | --- | --- | --- |
| 1 | Device consent: grants, leases, stop and disconnect | done (local, not pushed) | claude-sonnet-5-5 high | see "Subtask 1 record" |
| 2 | Mac companion: dedicated browser profile and Send to Trends | pending | | |
| 3 | Restricted relay: gateway listener, Mac and Android clients | pending | | |
| 4 | Cloud browser: isolated session bound to a device route | pending | | |
| 5 | Import and process: intents, evidence versions, Knowledge review | pending | | |
| 6 | UI: Trends processing dialog and device controls in both apps | pending | | |
| 7 | Proof, migration rehearsal and operator documentation | pending | | |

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
