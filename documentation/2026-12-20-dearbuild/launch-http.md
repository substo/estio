# DearBuild Review · Reserved Library launch over HTTP

**Local server candidate only. Keep both Review settings off.** The [application route](../../app/api/build/review/route.ts) still passes `null`. It cannot reserve, collect, exchange a document or save a note. Only the [offline tests](../../lib/build/review-launch-http.db.test.ts) inject reserved mode. This change adds no Library entry, browser code, deployment fence, setting, key or schema.

## Browser contract for a future client

Use the [keyboard and pointer protocol](review-accessible-launch.md) for all launches. Keep both original documents, the exact popup handle and the challenge-bound port. Stop on closure, navigation, restoration, logout or any change to the original authority. Check again after each wait.

Send every fetch to exactly `https://estio.co/api/build/review`. Use POST, same-origin mode and credentials, same-origin referrer policy, no-store cache and redirect error. Omit query and fragment. Require Host `estio.co`, Origin `https://estio.co` and the full same-origin Referer for the path below. Require Fetch Metadata Site and Mode `same-origin` and Dest `empty`. Omit Sec-Fetch-User. Let the browser supply transport headers.

Send one `X-DearBuild-Review-Action` and one `X-Studio-Tenant`. Match the selected `active_location_id` exactly. Preserve the [original authority](../2026-12-19-dearbuild/review-authority.md), active Clerk session, direct administrator, pilot membership, edition, Location and Studio access. Never select a Location automatically. Reject aliases, repeated credentials, forwarding conflicts, bearers, caller evidence, action overrides, prefetch and Flight. Keep the [cookie limits](../2026-12-19-dearbuild/review-endpoint.md) of 8,192 ASCII bytes and eight launches.

### Reservation and delivery

Generate a fresh 32-byte random seed S. Encode all binary values and digest results as lowercase hex. Compute C as SHA-256 of UTF-8 `library-v1:` followed by encoded S. Open the fresh blank window synchronously on the trusted click. Hold it while Begin runs.

Use exactly `Content-Type: text/plain;charset=UTF-8` for these three fetches. Require the exact Content-Length shown. Omit all proof, launch and document headers. Unrelated valid Review cookies can remain. No successful response sets a cookie or returns a selector.

| Action | Referer path | Exact ASCII body | Bytes | Success |
| --- | --- | --- | --- | --- |
| `begin` | `/dearbuild` | `library-v1:<C>` | 75 | Empty 204 |
| `cancel` | `/dearbuild` | `library-v1:<C>` | 75 | Empty 204 |
| `collect` | `/studio/library` | `<D>:<S>` | 97 | 200, `text/plain`, exactly 64 lowercase hex characters R |

Replace angle brackets and their contents with the indicated value. Add no newline. After Begin, recheck both documents. Submit a separate `text/plain` form to exactly `https://estio.co/studio/library` in the pinned blank. Send exactly `reserved=<C>\r\n` with a final CRLF, 75 bytes. Only this navigation can omit the activation field or supply `?1`. The unfiltered saved-source render consumes C and returns only public D, 16 random bytes. This server test calls the [render service](launch-reservation.md) directly. No application form admission exists.

Pass S only through the verified port to that receiver. Collect once with its D. Bound the response reader and keep R in receiver memory only. Cancel stops local delivery immediately. Send Cancel once on a best-effort basis, even if Begin might still be in flight. Cancellation can precede Begin or invalidate a pending delivery. A committed Collect wins over later Cancel.

### Ticket requests

Use `Content-Type: application/json` and exactly `{"routeTemplate":"/studio/library"}`. The shared reader validates strict UTF-8 JSON, duplicate keys, shape, declared length and the 64 KiB limit. Generate an independent 32-byte tab proof P in the receiver. Give the opener only the [document commitment](../2026-12-19-dearbuild/review-document-http.md) H over the verified port. Compute H as SHA-256 of UTF-8 `dearbuild.review.document.v1:` + R + `:` + P.

| Action | Referer path | X-DearBuild-Review-Proof | X-DearBuild-Review-Launch | X-DearBuild-Review-Document | Empty 204 result |
| --- | --- | --- | --- | --- | --- |
| `issue` | `/dearbuild` | H | Omit | Omit | Read the 32-character selector L from X-DearBuild-Review-Launch. Receive the 30-second grant cookie. |
| `exchange` | `/studio/library` | P | L | R | Consume both grants. Receive the 600-second session cookie. |
| `check` | `/studio/library` | P | L | Omit | Verify the session without renewal. |
| `end` | `/studio/library` | P | L | Omit | Delete that session and expire its cookie. |

Serialize Issue across cooperating tabs. Return L to the matched receiver only. Use the same host-only `__Secure-DearBuild-Review-<L>` cookie with Secure, HttpOnly, SameSite=Strict and Path=/api/build/review. Discard R after Exchange. Require Check before use. Send End once on exit while authorized. Clear local state even on failure. Launch-only mode rejects Note before reading the body. The [reserved note handler](reserved-note-http.md) requires two additional server checks for a save.

Require private, no-store responses. The handler also sets `Referrer-Policy: no-referrer`. A disabled handler returns empty 404. Other handler denials return empty 403 without any cookie, selector or reason. Middleware can refuse earlier. Treat every unexpected result, stale reply or uncertain outcome as terminal. Never downgrade or reuse a seed. Committed operations stay spent. Keep credentials, cookies, headers, tenant data and bodies out of URLs, logs, traces, analytics, shared storage and caches.

## Server boundary and limits

The [middleware](../../middleware.ts) and [handler](../../lib/build/review-post.ts) share a [header classifier](../../lib/auth/dearbuild-review-http.ts). Edge leaves the body unread. Only the original request reaches the selected service. Both gates require the existing exact enable and environment settings. The server argument alone selects the protocol.

- `null` keeps session-only Issue and Exchange. The complete existing reader pair keeps initial GET document behavior. Neither accepts reservation actions.
- `{ mode: "reserved", key, read }` requires the dedicated 32-byte secret KeyObject and the [trusted admission reader](launch-reservation.md#evidence-and-keys). Mixed or incomplete dependencies fail closed. Begin, Cancel, Collect and reserved Exchange use fresh server evidence. Exchange matches the exact publication and generation. Issue uses the existing document proof. Check and End verify the session ticket. They cannot establish current generation, publication or visibility. Writes need a separate generation-aware capture verifier.
- The HTTP adapter assigns one bit of the 32-hex selector to distinguish reserved launches from both older paths. The other 127 bits are random. The ticket proof binds the complete selector. A supplied selector can only disqualify a request. It cannot select the server mode. Drain old tickets before any transition. Older untagged selectors can overlap either range. Do not mix server versions.

PostgreSQL allows four seconds for a reservation and 30 seconds for delivery. The original document ticket has its own 30-second deadline. Keep the [capacity, replay and restore limits](launch-reservation.md#storage-expiry-and-recovery). The tests simulate Clerk, Next context, ingress, publication and deployment locking. They cannot establish raw proxy behavior, browser visibility, immediate remote revocation or a real [deployment fence](review-delivery-path.md#provenance-and-deployment-before-writes). Verify those boundaries and log exclusions before any activation.

## Local verification

**200 selected tests passed. Zero failed or skipped.** The command excluded the offline Chrome case by name. Focused strict TypeScript and Git whitespace checks passed. The run used Node 26.6.0, TypeScript 5.9.3, Prisma 6.19.2 and PostgreSQL 17.10 on private Unix sockets.

The new fixture uses the real matcher, middleware, null-evidence POST, injected handler, authority, render service and ticket transactions. It checks exact private responses, denial before body reads, cancellation order, replay, crossed IDs and references, wrong modes, invalid headers, changed session and Location, generation changes and republication one microsecond later. Reader failures after commit suppress Begin, Collect and Exchange replies. No second delivery or error logging occurred. The wider suite covers the original document, session and note paths. No browser, live service, shared database, full build or deployment ran.

Use the [guarded private archive](../2026-12-19-dearbuild/combined-checks.md) through the legacy client export in a fresh temporary zsh script. Use `git archive HEAD` for the committed candidate. The run used `git archive "$(git write-tree)"` for staged source. Without a local dependency link, set the Python source `mods` to `(pathlib.Path.home()/"Projects/Estio-release/node_modules").resolve(strict=True)`. Keep both private package copies, all path checks, both guarded generations and EXIT cleanup. Append these commands inside the same script.

```zsh
echo '{"extends":"./tsconfig.json","include":["middleware.ts","lib/auth/dearbuild-*.ts","lib/auth/host-routing-policy*.ts","lib/build/review-*.ts","lib/build/test-postgres.ts","app/api/build/review/route.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap --test-skip-pattern='offline Chrome' \
  lib/build/{review-launch-http.db,review-launch.db,review-document-binding.db,review-grant.db,review-authority.db,review-host-gate.db,review-endpoint.db,review-page-entry.db,review-note-transaction.db,review-note-storage.db,access,operator-recheck.db,project-access.db}.test.ts \
  lib/auth/{dearbuild-product-routing,host-routing-policy,active-location-policy,host-brand,request-origin-policy,tenant-context,estio-public-site-policy}.test.ts \
  lib/studio/{route-context,access-policy}.test.ts | tee result.log
grep -q '^# skipped 0$' result.log
```

Set `script` to the temporary script path. Run the entire script through the local gate from the task checkout.

```zsh
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run typecheck nice -n 18 zsh "${script:?missing guarded script}"
git diff --check
git diff --cached --check
```

## Local integration with the existing browser and note services

The test candidate combines these local changes.

| Change | Source | Candidate |
| --- | --- | --- |
| Review reservation handler | `d83fcea3` | `51d3da1f` |
| [Private consent storage](guidance-consent-storage.md) | `51cfe762` | `90dc78f4` |
| [Reserved note service](reserved-note.md) | `27d2ec5b` | `a6d61aec` |
| [Shared filing revision checks](feature-comments-view.md#shared-revision-verification) | `702b0d8f` | `5c40d337` |

Both initial runs showed a 403 in the ordinary session check. The fixture generated its own random selector before using the HTTP handler. The reserved bit could select the opposite mode. At `994e232f`, the [test](../../lib/build/review-document-binding.db.test.ts) uses the ordinary HTTP issuer and exchange. It checks the selector format and confirms that a valid session still lacks document evidence. No runtime rule changed in this correction.

The combined run passed 386 tests with zero skips, focused strict TypeScript and Git whitespace checks. Use the five isolated clients in the [consent storage guide](guidance-consent-storage.md#local-checks). The earlier Build migration rehearsal at `90dc78f4` passed on empty, populated, repeated and restored fixtures. The existing required-field warning for `SetNull` remains.

Use the server suites above without the Chrome exclusion. Include the following additional tests. Limit concurrency to one and use a 90-second test timeout. Include the Workspace and added browser entry points in the strict typecheck.

```zsh
tests/dearbuild-picker/{review-note-transport,review-handshake,review-page-entry}.browser.test.ts
'app/(main)/dearbuild/'{filed-comments,filed-comments-owner-journey,filing-owner-journey,review-note-filing}.browser.test.ts
lib/build/{review-reserved-note.db,review-guidance-consent.db,review-guidance.db,review-note-association-storage.db,product-memory.db}.test.ts
```

The existing browser tests cover the original launch modes. At this checkpoint the reserved HTTP and note checks used separate fixtures. The [later handler test](reserved-note-http.md) joins them with synthetic evidence. No browser test here proves a complete reserved launch and save. No production verifier, live authentication, deployment lock or shared permission was exercised. The application still passes null evidence.
