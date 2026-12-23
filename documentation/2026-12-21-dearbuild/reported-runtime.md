# Library comments in the owner dashboard

The candidate supports a private owner workflow. The live proxy has no enrolled signer for this protocol. Leave the additional permissions off.

## Owner actions

1. Open DearBuild on Estio. Start Library Review in the signed-in Location. Select a control, the page or a region. Review the **Reviewer-reported** label. Save the comment and optional goal.
2. Before dispatch, a change to the editor, visibility, selection or authorization stops the attempt. After dispatch, the browser permits that one request to finish within its timeout. The server verifies the session, Location, opening release and admission. It cannot verify the screen. A network disconnect can still interrupt the operation.
3. Check **Saved comments** after an uncertain reply. In the same active editor, **Try again** reuses the event ID and exact bytes. Reopening never resubmits.
4. Choose **Review filing** to file or correct the original. This action preserves the private comment. It does not send anything to a discussion.
5. Choose **Project guidance** to write separate project feedback and a proposal. Preview the audience and exact wording. Confirm sharing. Approve or dismiss the proposal separately. Only an approved rule can supply later guidance.

## Operator controls

The pilot uses DEARBUILD_OWNER_LOOKUP_ONLY=1. Each permission requires the original authorized Estio owner. Keep ordinary memory writes off. All additional switches require the value 1.

| Capability | Requirements |
| --- | --- |
| Read history | DEARBUILD_OWNER_HISTORY_ENABLED and DEARBUILD_REVIEW_ENVIRONMENT=production |
| Capture | History, DEARBUILD_OWNER_REPORTED_ENABLED, DEARBUILD_REVIEW_ENABLED, DEARBUILD_REPORTED_SELECTION_ENABLED, the separate database login, [restricted access functions](../2026-12-23-dearbuild/review-session.md#restricted-database-access) and trusted ingress below |
| File and correct | History, DEARBUILD_OWNER_FILING_ENABLED and an independent 32-byte DEARBUILD_ASSOCIATION_REVIEW_KEY encoded as lowercase hex |
| Share and decide | Filing, DEARBUILD_OWNER_GUIDANCE_ENABLED, DEARBUILD_GUIDANCE_ENABLED and the [three restricted database logins, keys and admission](guidance-runtime.md) |
| Preview routing | History and DEARBUILD_OWNER_ROUTING_READ_ENABLED. No send permission. |

Filing remains independent of new capture. Switching off a required permission blocks subsequent submissions, including a confirmation after a preview. The pilot actor has no ordinary Build write grant. An authorized share can append one pair in the current transaction. A second operation needs a new check.

## Trusted ingress

The [listener](../../lib/build/reported-ingress.ts) requires the exact original path, current web process, slot, build fingerprint, release and gate generation. The [adapter](../../scripts/build/review-wire.ts) accepts a direct TLS connection for estio.co on port 443 with HTTP/1.1. It rejects forwarded requests. Never sign a reconstructed target from a proxy.

The [private session](../2026-12-23-dearbuild/review-session.md#listener-contract) accepts the same TLS stream on a dedicated loopback socket at port 18443. The browser still uses estio.co on port 443. The operator must verify the private path independently. The earlier ephemeral port substitutions below apply only to historical tests.

Use a separate private Ed25519 signing key at the trusted first hop. Only the public key belongs in DEARBUILD_REVIEW_INGRESS_PUBLIC_KEY, encoded as base64url DER SPKI. Use a separate random 32-byte DEARBUILD_REPORTED_LAUNCH_KEY in lowercase hex. The operator must independently establish the destination and current admission generation. No production key or role was created.

The existing Cloudflare and Caddy route needs a trusted source for the original request before normalization. The direct adapter cannot supply that source behind Cloudflare. Plain forwarding headers cannot grant admission. The application requires an explicit public port for the original GET and both POST targets. The origin must receive a consistent forwarded address. Next supplies its own address when this field is missing. The fixture verifies rejection of that mismatch.

The application consumes a signed envelope before Next processing. A process cache rejects immediate repeats. The [database claim](../../prisma/migrations/20261221150000_dearbuild_review_ingress/migration.sql) then reserves the random nonce once under the current gate generation. The database checks its own clock against the 15-second window. A fresh signed request can retry identical Note bytes. The retry must still pass all session and release checks.

### Direct TLS and release observation · 22 December 2026

**Keep public Review closed.** Cloudflare documents that [raw.http.request.uri](https://developers.cloudflare.com/ruleset-engine/rules-language/fields/reference/raw.http.request.uri/) may already contain normalization by its HTTP server. The [normalization examples](https://developers.cloudflare.com/rules/normalization/how-it-works/) include combining repeated slashes. The current public path cannot prove the original browser request with these fields. A new header on the existing proxy cannot authorize Review.

The following contract is for a trusted first TLS listener with control of the original request. The public route, DNS, Caddy configuration and running services have no changes from this check. No command below opens admission.

1. Complete the [operator checks](../2026-12-20-dearbuild/publication-rehearsal.md#operator-checklist-for-a-future-authorized-integration) for a separately authorized opening. Verify the actual destination through the intended uncached path. Reading the Caddy configuration cannot establish where traffic went.
2. Run the [operator helper](../../scripts/deploy-review-admission.py) with arguments `route TOKEN LIVE_REVISION` under the independent release lease. The operator supervisor must supply a private anonymous pipe on file descriptor 3. Keep it separate from stdout, logs and network requests. No deployment script requests this action. The checks compare the current manifest, active link, build ID, source fingerprint and publication marker before and after the database read. A drain signal, lease loss or changed file stops the operation.
3. The operator reads only `review_admission.sample(false)` through the Review login. It emits one line with the current publication and generation. Require successful exit and one complete line from the protected pipe. Never accept this line from a browser. Keep the signer separate from the deployment lease and database credentials.
4. Initialize [reviewForwarder(line, port, key)](../../scripts/build/review-forward.ts) with the independently selected port and private signing key. Call `handle(req, res)` before any body parser or rewrite on the direct HTTP/1.1 TLS listener. Match only GET /dearbuild, POST /studio/library and POST /api/build/review. The intake limits reads to 65,536 bytes and ten seconds. It checks the original target and fields again after the read.
5. Keep the listener on the same host as the checked Next process. Route other traffic separately without issuing or accepting an internal envelope. Disable request logging and tracing of headers and bodies. Never retry a failed forward through another route. Call `close()` before replacing the listener or route. This stops signing pending bodies and dispatching prepared requests. Retire the line and obtain a fresh observation for each opening.
6. Treat a signed request as one input to the server. Admission can close after signing. The serving process checks the approved release, current generation, replay claim, owner, session and Location. The note transaction still needs the release lock.

The observation describes one instant. It cannot certify continued visibility or continued admission. A host must still supply an approved first TLS listener and protected control channel. The existing public deployment has neither. Never install this adapter at an origin behind a normalizing proxy.

### Direct HTTPS listener

The [private session process](../2026-12-23-dearbuild/review-session.md) connects this listener to a separate operator. It accepts a prebound loopback socket. It has no production installation or runtime grant.

The [listener factory](../../scripts/build/review-listener.ts) creates an unbound server. Importing it starts no service. The same supervised route handles the three signed requests and the ordinary dashboard requests.

1. Use the supervised session below. Wait for a successful `route.ready`. Keep the TLS private key separate from the signing key.
2. Call `createReviewListener({cert, key}, route)` with the TLS certificate chain and key as buffers. Supply the original supervised route. No additional proxy callback is required.
3. Only an authorized operator can bind `listener.server` on a verified first hop. Require direct TLS for estio.co on port 443. Do not mount this behind Cloudflare or Caddy. The current public deployment cannot provide that connection.
4. Monitor listener errors and `route.closed`. Use `listener.close()` before replacing a listener. It withdraws the route before draining connections. Withdrawal prevents new dispatches. It cannot undo a submitted Save.

The listener rejects forwarded fields and caller-supplied proofs before selecting either handler. It checks the raw method and target against the same three entries as the signer. Failed signed requests never go to the ordinary handler. HTTP upgrades, tunneling and expectations cannot trigger signing.

The [signed browser journey](../../tests/dearbuild-review-runtime/signed.browser.test.ts) used the factory on both loopback slots. Each slot rejected eight requests across the dashboard and ordinary Library paths before either handler ran. Cases covered a supplied proof, forwarded host, wrong host and an expectation. The listener did not offer to receive the body. The browser then exercised launch, Save, lost reply, retry, Locate and withdrawal.

The commands below passed 21 browser checks, nine forwarding and intake checks, and nine operator checks on the local candidate. Focused TypeScript passed. The browser runner used source tree `6c159c9b6c59f1a251024f0529d0fa56da0c44d8`. It substituted an ephemeral local port in the isolated copy of the port check. Certificates, sign-in, ordinary forwarding and operator lease evidence were fixtures. The existing Prisma SetNull, protobufjs and Node module registration warnings remain.

### Dashboard requests during Review

The [application handler](../../scripts/build/review-forward.ts) sends ordinary requests to the same loopback slot without issuing a proof. It permits GET and HEAD for the Library, dashboard snapshot, owner panels, Location check and static Next files. It permits JSON POSTs to the exact owner chat, Product, setup, filing and guidance paths. The original handlers still check each session, permission and feature switch. The transport does not grant read or write access.

The handler rejects other paths, query strings on POST, Review fields, and bodies above 65,536 bytes. It checks the original request again after the upload. A changed destination or withdrawn route stops dispatch. Responses stay private and cannot pass an internal proof to the browser. Closing the supervised route stops both kinds of traffic through this listener. It does not change ordinary production access through Caddy.

This listener serves an already signed-in owner during a bounded Review session. It does not serve the whole site, run sign-in or expose the Mac relay. Do not send general Estio traffic to it.

The [browser test](../../tests/dearbuild-review-runtime/signed.browser.test.ts) removed its own unsigned proxy. It checked the outgoing request methods, paths and presence of the proof header. Only the three Review targets received proofs. The Home panel returned HTTP 200 with private caching. Saved comments reopened the original. Work displayed the serving release. Both the Review action and the history read returned private HTTP 503 after withdrawal.

The commands in the next section passed 23 browser checks, 10 forwarding and intake checks, nine operator checks and 11 guard checks. No test skipped. Source tree `e43bd490527a0c612c27ccb03249bdf04fc4b995` passed focused strict TypeScript. The test used two local slots, disposable PostgreSQL, simulated identity and a temporary TLS port. This run did not exercise the optional setup, filing or guidance writes. No live permissions changed.

### Supervised Review window · 22 December 2026

The local candidate adds [supervised forwarding](../../scripts/build/review-supervisor.ts) for a bounded operator session. The one-time pipe above still supports isolated checks. It cannot detect a lost supervisor. Use a supervised session for a listener that must stop on loss of contact.

1. Establish an authorized **direct** TLS listener and check its actual destination independently. The trusted process manager creates an unnamed local Unix stream socket pair before starting either process. Give only the two intended processes their respective endpoints. Close unused copies. Do not expose a named socket, network control port, web action or shell relay.
2. The independent operator runs the existing helper with `watch-route TOKEN LIVE_REVISION` and its endpoint on descriptor 3. It needs the current release lease and the existing read-only Review login. Keep the token and database credentials out of the listener. The helper cannot acquire a lease or open admission. An active lease prevents another rollout. End this bounded session before releasing the lease or switching slots.
3. Give the other endpoint to the isolated listener as a fresh binary duplex stream. Call `supervisedReview(control, port, key)` with the independently verified slot port and the listener's own signing key. Require `await route.ready` to return true before accepting traffic. Call `route.handle(req, res)` only for the three exact targets above. Stop routing on `route.closed`. Call `route.close()` on shutdown. Do not restart the session from a previous observation or retry a failed forward through another path.

The listener sends one fresh challenge every 15 seconds. The helper checks the lease, destination files and current gate again and replies on the same socket. It accepts no SQL, destination or revision from the listener. The listener checks the reply against its challenge and original route. Each successful observation expires 30 seconds from the start of the check. Loss of the control stream, a malformed reply or a changed generation ends that session. An event loop delay cannot extend the signing or dispatch deadline.

The database still checks the current release and authorization on each submission. A request already dispatched can finish. A prepared request cannot cross into a replacement session. A closed listener returns a private 503 to new requests. A fresh listener requires new operator evidence. No part of this change provisions a public endpoint, changes Cloudflare, opens admission or grants database access.

The [two-slot browser journey](../../tests/dearbuild-review-runtime/signed.browser.test.ts) used a real child process and a private socket pair. Each challenge queried disposable PostgreSQL as the Review login. The test simulated sign-in, the lease and Caddy selection. A separate [operator suite](../../scripts/deploy-review-route.test.py) exercised the release guard in a temporary directory.

Stopping the child before dispatch prevented the prepared Save. Stopping it after dispatch and dropping the reply still allowed exact receipt recovery. Closing admission stopped forwarding on the next check without another browser action. Both slots returned a private 503 after withdrawal. No new work, filing or decision appeared.

The focused checks passed with zero skips. They covered 17 browser checks, 9 intake and forwarding checks, 9 operator tests, 11 guard tests and 19 database and release checks. Strict TypeScript passed. Prisma retained the existing SetNull warning.

```sh
python3 -B scripts/deploy-review-route.test.py
PYTHONDONTWRITEBYTECODE=1 python3 -B scripts/deploy-server-guard.test.py
node --import tsx --test scripts/build/review-wire.test.ts scripts/build/review-forward.test.ts
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B tests/dearbuild-review-runtime/run.py --reported-browser
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py scripts/deploy-review-admission.db.test.ts lib/build/review-publication-admission.db.test.ts lib/build/serving-review-evidence.db.test.ts
```

### Direct forwarding verification · 22 December 2026

The [browser test](../../tests/dearbuild-review-runtime/signed.browser.test.ts) uses the supervised forwarder for both kinds of requests. It runs a private TLS server on an ephemeral port. The temporary source copy substitutes only that local port in the TLS check. The browser uses port 443 through a private tunnel. The fixture simulates sign-in and the release observation.

The forwarder rebuilds transport fields from the actual connection. It sends once to the selected loopback port and sets a 60-second upstream deadline. A lost reply leaves the result uncertain. The browser can check Saved comments or explicitly retry the same event. Each retry needs fresh request evidence. A previously dispatched Save can finish after the tab closes.

Seven intake and forwarding tests passed. They covered withdrawal, disconnection, request changes, concurrent preparation, untrusted fields, separate cookies and private caching. All 13 browser checks passed on the two slots with disposable PostgreSQL. The fixture used `prepare` and `send` to delay a Note or lose its receipt. A second dispatch from the same preparation failed. Revocation and release closure blocked new writes. Strict focused TypeScript passed. Prisma reported the existing SetNull warning.

```sh
node --import tsx --test scripts/build/review-wire.test.ts scripts/build/review-forward.test.ts
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B tests/dearbuild-review-runtime/run.py --reported-browser
```

This verifies the adapter only. The public edge, private keys, direct listener supervision and production permissions remain unprovisioned. Keep public Review closed.

### Direct intake verification

The 14-file run at `dd1214b7c` passed 130 checks with zero skips. The deployment guard passed 11 tests. The [operator route tests](../../scripts/deploy-review-route.test.py) passed six. They used the real local lease implementation, a temporary slot tree, an isolated Caddyfile and simulated database replies. They covered lease loss, changed artifacts, replacement during the query and pipe-only output.

The [Chrome journey](../../tests/dearbuild-review-runtime/signed.browser.test.ts) passed 11 checks with zero skips. It used the real admission sample from disposable PostgreSQL and the operator pipe. The test simulated deployment ownership and sign-in. It connected Chrome through a private loopback port. The test archive replaces only the direct signer’s port check with that temporary port. The production signer still requires 443. This browser test did not use the installed proxy, an actual production lease, a live database or real signing keys.

The focused TypeScript check covered 253 changed files and imports with a temporary Prisma client. The instrumentation entry was excluded. The initial typed test double failed validation. The rerun used Node’s IncomingMessage and passed.

```zsh
python3 -B scripts/deploy-review-route.test.py
PYTHONDONTWRITEBYTECODE=1 python3 -B scripts/deploy-server-guard.test.py
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B tests/dearbuild-review-runtime/run.py --reported-browser
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py \
  lib/build/{reported-runtime,review-authority,review-endpoint,review-launch,review-launch-http,review-reserved-note,review-host-gate,review-publication-admission,serving-review-evidence,owner-lookup}.db.test.ts \
  tests/dearbuild-ingress/classification.test.ts scripts/build/review-wire.test.ts \
  scripts/deploy-review-admission.db.test.ts scripts/caddyfile-contract.test.mjs
```

### Database and rollback

Use a direct database connection. Configure DEARBUILD_REVIEW_DB_PASSWORD for estio_review_app as a separate random 32-byte value encoded as lowercase hex. The [private pool](../../lib/build/review-database.ts) uses the application host and database. It substitutes the Review credentials only for Review operations. Keep the general web login separate. Restart drained processes when changing credentials. Never make the ordinary application account a member of the Review role.

The new migration creates a private table and one restricted operation. It grants no access. Keep the [admission owner and operator separate](../2026-12-20-dearbuild/publication-admission.md). The Review login needs schema usage and direct EXECUTE on review_admission.sample(boolean) and review_admission.claim_ingress(text,text,bigint). It also needs the existing ticket, membership, Location, profile and note permissions. It must have no direct privileges on either admission table. The operator needs no execution rights on the new operation. The fixtures use disposable test permissions. Verify actual service roles separately before activation.

The local reported-selection candidate also requires the [private row lock functions](../2026-12-23-dearbuild/review-session.md#restricted-database-access). A missing or unsafe grant hides the Review launch. Do not grant the Review login permission to edit account, Location or project access records.

The table contains only a nonce and expiry time. It keeps entries for one minute. Each accepted claim can clear up to 32 expired rows. A filtered restore can omit this schema. Recreate it closed and verify the function grants before enabling Review. Never reopen with a restored generation. Disable capture and drain processes before a rollback to code without database replay protection. Keep admission closed during a switch or rollback. Drain requests before replacing web processes or keys. Retain the journal, correction history, receipts and historical verification keys.

## Verification

The isolated Next fixture exercised the actual request observer, middleware, server document function and Review route with minimal pages. Both slots passed. The owner trial used port 3002. The normal workspace used port 3001. Each stored one note after an exact retry. Closing publication stopped admission. All three checks passed with zero skips.

The phone-width story used a separate offline Chrome fixture. It opened filing and guidance against real handlers. The test confirmed one private original, separate owner consent, no briefing from the draft and paired citations for Estio after approval. No job or delivery started. The visibility regression reproduced a cancelled Save before the fix. The new test received HTTP 200 after the editor stopped. The stopped editor displayed no receipt.

These checks used simulated sign-in, synthetic ingress and publication observations, test keys and disposable PostgreSQL. They did not exercise a live phone, public edge or serving database.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 18 python3 -B tests/dearbuild-review-runtime/run.py --reported
NODE_ENV=test DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node --import tsx --test --test-concurrency=1 scripts/build/review-wire.test.ts lib/build/{reported-runtime,review-authority,review-endpoint,review-launch,review-launch-http,review-reserved-note,review-host-gate,review-publication-admission,serving-review-evidence,owner-lookup}.db.test.ts tests/dearbuild-ingress/classification.test.ts tests/dearbuild-capture/*.browser.test.ts 'app/(main)/dearbuild/'{owner-dashboard,owner-lookup-journey}.browser.test.ts lib/build/{review-note-association-api,review-history-api,review-guidance-http,review-guidance-owner}.db.test.ts 'app/(main)/dearbuild/'{one-library-story,guidance-owner-journey,filing-owner-journey}.browser.test.ts
```

The combined suite passed 202 tests with zero skips. Focused strict TypeScript passed for 37 changed files and imports with a temporary Prisma client. The instrumentation entry bundled separately. Adding all background workers through instrumentation exceeded the 3 GB TypeScript heap. No full application build or full repository typecheck pass is claimed.

## Find a saved selection

The authorized owner page shares its Library launcher with Saved comments. **Locate in Library** opens a new placement-only tab. A transient same-origin window reference selects the receiver before the handshake. It contains no note, target or authorization. The receiver still verifies the tab, the server reservation and the current session. A placement tab never installs Save. The original owner view keeps the comment and goal private.

Dismissal clears a pending marker immediately. Missing controls and stale identity require reattachment. The capture and reopen Chrome journey exercises the reported placement receiver with simulated authority. All 74 capture, reopen, picker and dashboard checks passed with no skips. Scoped TypeScript passed for ten changed files and imports. Live launches remain disabled.

### Older originals and related requests · 22 December 2026

Open **Saved comments**. Use **Older comments** and **Newer comments** to browse the original owner's Library observations. Unfiled comments stay in this list. Open one and return to the same row. Use **Refresh comments** to start with the latest page.

The first read still uses `recent-review-notes`. Each page holds up to 20 private references without prose. The new `page-review-notes` action requires the direction, event ID and time of the boundary row. The server checks the original owner and project again. The query requires the same edition, origin, environment and Library route. It orders by recorded time and uses the event ID to resolve ties. A new comment does not shift the boundary. A missing, foreign or exhausted boundary gives the same empty result. Refresh remains available if an earlier server rejects this action.

Each read sees the current database. The browser checks the page direction and boundary before it shows the result. It checks the ID, time, selection type and placement key before it shows an original. No new table, key or permission is necessary. Test query time again before expanding beyond the pilot. The current reviewer index does not cover the full sort order.

With filing enabled, choose **Review filing** and then **Check guidance and requests**. This option needs an exact feature and revision in the current choices. An unfiled comment or an earlier feature revision cannot select a new target automatically. The screen shows accepted Estio and shared guidance with reasons and both citations.

Use **Older filings** and **Newer filings** to find other requests without leaving the original. Each page checks up to 20 private filings for the current feature. The list excludes ideas, undecided items and the starting comment. A page can have no requests even when older pages contain requests. Each move reads the page again and closes any open request. **Check again** starts at the newest page. A server restart can invalidate a page boundary. Refresh the filing to start again.

Choose **Read request** to open one other private original. The browser reads that text only on selection. It rechecks the selected filing on the same page and the starting assignment before display. A correction during those reads can withhold the result. Use **Refresh filing** after a change. These reads preserve an unsent correction. They do not file, share, send or approve anything. The result describes the last check. Changes made elsewhere after the final read require a fresh check.

#### Verify private history

The [history test](../../app/%28main%29/dearbuild/saved-comments-pages.browser.test.ts) opens 45 tied originals at 390 and 1440 pixels. It inserts a newer comment, reconnects the database client and opens the oldest unfiled original. It checks both directions, Refresh, keyboard focus, unchanged database contents between inserts and access loss.

The [context test](../../app/%28main%29/dearbuild/filed-feature-context.browser.test.ts) checks the real private routes with disposable PostgreSQL and simulated sign-in. It corrects the related request while its text is in transit. It then corrects the starting comment before the final filing read. Neither obsolete result appears. A late denial after closing the check clears the private workspace. Phone and desktop checks used Chrome. No live owner data was used.

The [three-page test](../../app/%28main%29/dearbuild/filed-feature-context-pages.browser.test.ts) puts 39 equally dated ideas between the starting comment and the other request. At 390 and 1440 pixels the owner moves forward twice, back once and forward again. Each page rechecks the filing. Only an explicit selection fetches the request text. The test checks keyboard focus, draft preservation and unchanged records before it tests corrections. Each test file starts a separate process because the database fixture requires a fresh Prisma client.

The focused rerun passed 40 checks in eight files with zero skips, including both context journeys. Strict TypeScript passed for the four changed files and their imports. The first combined run timed out in headless Chrome. That browser had no active page renderer when checked. The cause remains unknown. The rerun used the same candidate with Playwright browser diagnostics enabled.

Run the suite in zsh from the candidate checkout.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py \
  lib/build/{review-history-api.db,review-note-history.db,feature-comments.db,feature-comments-api,owner-lookup.db}.test.ts \
  'app/(main)/dearbuild/'{filed-feature-context*,saved-comments*,filed-comments*,owner-dashboard,owner-lookup-journey,filing-owner-journey,review-note-features-view,review-note-filing,guidance,locate-saved-comment,routing-clarification,compare-owner-journey}.browser.test.ts
```

All 168 checks in 19 files passed on `92bbd00bc` with zero skips. Earlier checks caught two test fixtures whose second row reused the first row's timestamp. The corrected fixtures use the selected row's timestamp. One headless Chrome launch stalled before opening a page. An isolated repeat and the full focused rerun passed.

## Find a comment from a feature

With owner history enabled, open Product, select Estio, then select a confirmed Studio feature. **Filed comments** uses the same paged reference reader as the full workspace. It checks the current page before opening an original. Without delivery access, it checks that page again after reading the note. With delivery access it verifies the current assignment against the status record. Both paths respect the latest filing revision observed in the workspace.

The combined history, Product, lookup and owner journey run passed 87 checks without skips. The phone journey verified the original text, no delivery details, no Substo entry, and denial after withdrawal of the history switch. It used simulated authentication and disposable PostgreSQL. Strict TypeScript passed for seven changed files and imports.

## Keep filing separate from routing writes

The shared filing helper originally admitted a private inbox recovery when the pilot filing switch was on. No browser route exposed recovery. The regression test reproduced the unwanted inbox insert on disposable PostgreSQL. Inbox writes, recovery, conditional staging and reconciliation now require the normal operator writer. Pilot history, filing and routing reads cannot grant that authority. All 122 routing and association checks passed with zero skips.

## Signed requests through the proxy

The original TLS test returned the ordinary dashboard. The Caddy rule omitted the public port for the opening GET. After correcting that rule, the request still failed because Caddy adds a Via field. The dashboard now accepts one exact Caddy value for HTTP/1.1 or HTTP/2. Neither a port nor a Via field can attest a request. Separate tests rejected aliases, duplicate headers, unsupported hops, incorrect host names and missing proof.

The [TLS fixture](../../tests/dearbuild-review-runtime/reported.test.ts) verified the checked-in matcher through Caddy 2.10.2. It used the [recorded archive and digest](../2026-12-20-dearbuild/filing-proxy.md#local-verification). Both web slots opened the dashboard and completed Begin, render, Collect, Exchange, Save, exact retry and End. After closure, the fixture returned the ordinary dashboard. Five checks passed with zero skips. The normal web login could neither read admission nor access the three Review tables. A separate restricted login executed the operation. These tests use a locally signed message and synthetic authentication. They do not prove that the public edge can supply the signature.

The previous implementation accepted a recently used signed request after replacing the listener. The new [regression test](../../lib/build/reported-runtime.db.test.ts) rejects it. Only one of eight concurrent claims succeeded. Missing or changed credentials, revoked access, excessive grants, a different generation and expired messages prevented admission. The combined run passed 122 checks with no skips. Strict TypeScript passed for 70 files and imports. Five Caddy configuration tests, seven slot tests and eleven release guard tests passed.

Stage the candidate changes first. Set CADDY_BIN to the verified absolute executable path before starting the private suite.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 18 python3 -B tests/dearbuild-review-runtime/run.py --reported-proxy
NODE_ENV=test DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node --import tsx --test --test-concurrency=1 lib/build/{reported-runtime,review-authority,review-endpoint,review-launch,review-launch-http,review-reserved-note,review-host-gate,review-publication-admission,serving-review-evidence,owner-lookup}.db.test.ts tests/dearbuild-ingress/classification.test.ts scripts/build/review-wire.test.ts scripts/deploy-review-admission.db.test.ts
```

## Chrome through the signed listener

The [browser test](../../tests/dearbuild-review-runtime/signed.browser.test.ts) connects Chrome to a private HTTPS listener. The listener signs complete requests before forwarding them to a production-mode Next server. The test uses the DearBuild page, owner dashboard, Studio Library page, editor, Location handler, Review handler and Product memory handler. Each slot uses a separate browser profile and a temporary signing key.

### Review a populated Library

The earlier test supplied an empty list directly to LibraryBrowse. The current test builds the [Studio route](../../app/%28main%29/studio/%28tenant%29/library/page.tsx) unchanged. It uses simulated Clerk identities, a [minimal tenant layout](../../tests/dearbuild-review-runtime/signed.layout.tsx) and disposable PostgreSQL. The fixture checks that exactly one compiled Library entry contributes to the release fingerprint.

Chrome showed one imported source during Save and Locate. Another Location, Substo, archived and deleted references, and a channel stayed out of the document. Ordinary visits showed the populated list and an empty second page without a private render identifier or marker. Save after tab closure, exact retry, access withdrawal and Locate passed. The six Studio rows remained unchanged.

Run the `--reported-browser` command above. All 19 checks passed with zero skips on source tree `3e70f7bb05a4b5b674b4ada32fac6b91797d9de9`. The two slots used 390 and 1360 pixel widths. Focused TypeScript passed. Prisma warned about SetNull, webpack reported a dynamic dependency in protobufjs and Node warned about module.register(). This check excludes the full account shell, live authentication and the public edge. Keep live saves off.

### Earlier browser findings

This test found two failures that separate server and browser tests missed.

- Chrome sent `Sec-Fetch-Site: none` for direct navigation. The owner check rejected the dashboard after the listener had verified the request. The exception now requires a verified initial GET for the exact DearBuild document. It checks navigation, destination, origin and referrer. The exception cannot authorize an API request.
- Chrome sent `Cache-Control: max-age=0` on the launch form. Next merged the response policy into the page headers. The page now accepts this one change to `private, no-store`. Authorization still uses the original signed fields. Changes to other cache policies or the Location cookie failed the check.

### Acceptance

Both slots passed. The first used 390 × 844 and the second used 1360 × 940.

1. Chrome selected Add source and showed the reviewer-reported label and the warning about tab closure.
2. The listener held the complete submission. The test closed the tab and checked the database before forwarding the submission. The database gained one original after forwarding.
3. The owner found the original through recent history and exact lookup. Saved comments displayed the original comment, goal and selection source. Locate in Library marked the header control. The new Library document contained none of the private prose or original event ID.
4. A separate submission committed, but the listener replaced the receipt with HTTP 502. Try again reused identical request bytes. The retry recovered the receipt without adding another row. End returned HTTP 204.
5. The test revoked membership or closed release admission after the final Check and before forwarding Save. Each submission returned HTTP 403. The dashboard still offered Saved comments after closure. It no longer offered Review Library.
6. No jobs, discussions, Product memory events, filings, sharing consent or routing records appeared.

The browser suite passed 11 checks. The listener regression passed three. The focused service, admission and ingress suite passed 123. All ran without skips. The first two commands use the staged source tree. Run them in sequence.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B tests/dearbuild-review-runtime/run.py --reported-browser
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B tests/dearbuild-review-runtime/run.py --reported
NODE_ENV=test DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node --import tsx --test --test-concurrency=1 lib/build/{reported-runtime,review-authority,review-endpoint,review-launch,review-launch-http,review-reserved-note,review-host-gate,review-publication-admission,serving-review-evidence,owner-lookup}.db.test.ts tests/dearbuild-ingress/classification.test.ts scripts/build/review-wire.test.ts scripts/deploy-review-admission.db.test.ts
```

### Limits

The CONNECT tunnel permits only estio.co on port 443 and directs it to loopback. The runner changes the expected listener port only in the temporary signer copy. It uses an ephemeral local port. The production signer still requires port 443. The browser test uses the release startup arguments and restricts the listening socket to loopback. The temporary web role can read notes for history and cannot insert, change or delete them. The Review role performs the actual save.

This checks a completed browser submission. It cannot guarantee delivery during network loss or process termination. The fixture uses disposable PostgreSQL, a local operator and synthetic releases. It excludes public Cloudflare forwarding, Caddy, real sign-in, physical phones and live credentials. Keep live capture disabled until the edge, database and operator requirements above pass independently.

## Use Library capture and owner approval together

The first combined rehearsal saved and filed a reviewer-reported selection. **Project guidance** disappeared on both slots. Both restricted services connected and local release evidence matched. Only the approval service could not read the open gate.

The original approval reader rejected every additional execution grant in `review_admission`. The later signed Library listener requires `estio_review_app` to execute `claim_ingress(text,text,bigint)`. The [compatibility migration](../../prisma/migrations/20261222130000_dearbuild_guidance_ingress/migration.sql) adds that single operation to the reader's permission check. It replaces the existing function in place. It grants no privileges, adds no login and leaves the gate unchanged. Keep both services closed if either role has unexpected privileges. Never grant the ingress function to the approval login.

Run the following checks separately. The browser runner uses staged sources. The migration runner uses the checkout files.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B tests/dearbuild-review-runtime/run.py --reported-guidance
python3 -B scripts/local-heavy-work.py run typecheck nice -n 18 node scripts/test-dearbuild-project-migration.cjs
```

The [test](../../tests/dearbuild-review-runtime/signed-guidance.fixture.ts) creates one confirmed shared Studio feature in disposable PostgreSQL. The browser uses the actual filing, sharing, approval and Product memory routes. Separate login roles use local socket authentication. The two web processes share temporary evidence keys. They have separate browser profiles and publication generations. The same candidate runs in both slots.

This test uses simulated Clerk, a local TLS tunnel and a fixture operator. It does not validate production keys, passwords, role grants, public forwarding or a live cutover. The existing production switches remain unchanged.

### Verification on 22 December 2026

All six checks passed without skips on staged tree `50c2c83cb3ee606af1a9ad200aa4b258acedc46e`. Focused strict TypeScript passed. The prior database reader rejected the Library grant. The new reader accepted that grant and rejected an extra grant to the approval login. Removing the extra grant restored the expected closed state.

On blue at 390 pixels the owner selected **Add source**, saved one private observation and filed it as a request. Preview created no project records. Explicit sharing recorded one consent, one feedback event and one pending decision. Neither edition returned the pending rule.

On green at 1360 pixels the owner reopened the proposal. No outcome was selected. Preview left the decision pending. **Confirm acceptance** recorded one review and the third memory event. Estio returned the accepted decision at revision 2 and its feedback citation at revision 1. Both record IDs matched the database. Substo returned no guidance. Neither preview disclosed the tested private comment, goal or filing text. The original observation and Studio records stayed unchanged. No chat turn, routing inbox item, discussion or job appeared.

The migration rehearsal applied all 29 DearBuild migrations in order on PostgreSQL 17.10. Empty, populated, repeated and restored databases passed. An injected error rolled back the replacement. The successful migration preserved the function identity, owner, permissions and gate row. The filtered restore retained the corrected reader and kept admission closed. Both isolated Prisma clients passed validation and generation with the existing SetNull warning. The four backup tests passed.

The original `--reported-browser` suite passed all 23 checks on the same staged sources with the optional guidance configuration absent.
