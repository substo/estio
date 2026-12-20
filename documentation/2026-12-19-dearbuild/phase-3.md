# DearBuild Phase 3 — Review the running app

[Implementation plan](../dearbuild-implementation-plan.md) · [Prototype](picker-prototype.md) · [Comparison](picker-comparison.md)

## 3.1c — Use the DearBuild picker for Studio Library

The decision applies to a private pilot. The prototype still runs only in an offline fixture. It stores one note in memory. A test supplies the original JSON after a reload. No real review client, grant, database submission or agent delivery is active.

The main risk is attaching a genuine preference to the wrong feature. The second risk is activating an application control while the reviewer tries to comment. Both risks matter more than package size.

- **DearBuild.** Use a declared placement key, its semantic version, the route template and a point relative to the selected control. The same key can keep a pin after a label change. An uncertain target requires reattachment. The tested keyboard and pointer selections left the Library action counters at zero.
- **SitePing 0.12.7.** In the in-memory widget test, a replacement button inherited the pin when it reused the missing button's label. The marker gave no approximation warning. Keyboard input could activate a Library button. The captured source row included a synthetic private title.
- **Loupe 1.0.1.** With the Chrome content script and a simulated extension bridge, the pin stayed at its document coordinates after resize. Keyboard input could activate the underlying button. The captured context included synthetic URL parameters, a fragment and source markup.

These results apply to the tested versions and configurations. The [comparison report](picker-comparison.md) identifies source artifacts, asset boundaries, test instrumentation and untested paths. We did not install a browser extension or add a runtime dependency.

### Combined verification at eeee2b54

Local integration included `33b86f3c` as `eeee2b54`. The comparison originally used the picker from `587c86ca`. The rerun included the [selection correction](picker-prototype.md#selection-during-a-library-update) from `7d8aabe7`.

- All seven picker tests passed. The two revised assets total 5,280 bytes minified and 2,324 bytes compressed separately. The comparison's original size table refers to the previous version.
- Verified the two browser archives against the recorded digests. Repeated all five comparison checks using Chrome 159.0.8154.108. Each check reproduced the documented behavior. A passing comparison check can confirm an unwanted result.
- Two additional scratch cases passed. At 390 px, the test gave both buttons the same label, reversed their order and replayed the saved note after reload. The pin stayed on the original control. Removing it required reattachment. A route change during editing blocked the save, kept the comment and goal visible and allowed Escape to restore focus.
- Targeted strict TypeScript, comparison script syntax and Git whitespace checks passed. Source inspection found no picker entry in the application or dependency manifests. Verify the actual assets delivered to ordinary sessions after integration.
- The script removed temporary downloads and source copies. The clean unpublished task checkout stays available for integration. It had no build output to reclaim. This check used synthetic content and intercepted requests. No live application, shared data, full build, worker, push or deployment was involved.

## 3.2 — Authorize review separately from ordinary Studio access

Start on the Estio origin with an authorized Studio Library session. The [workspace gate](../../lib/build/access.ts) permits an Estio administrator to open DearBuild without a Location. The [Studio gate](../../lib/studio/access.ts) also checks the active Location and profile. Preserve both rules. Review must never select a customer Location on the user's behalf.

| Step | Scope | Acceptance |
| --- | --- | --- |
| 3.2a · Verify the reviewer | Use the signed-in Estio session, administrator check, explicit active pilot membership, registered environment and origin, and current Studio access. Derive the target on the server. | Deny impersonation, revoked membership, missing or changed Location, changed session, unrelated host, edition or route. Verify the original actor again at commit. Use only synthetic accounts. |
| 3.2b · Issue and redeem a review grant | Issue a short-lived single-use grant for the verified session and Library target. Store only a verifier and bounded server-side binding. Separate grant redemption from the limited review session. | Race two redemptions. Only one succeeds. Verify expiry, revocation, rollback, restored records and concurrent tabs. A grant cannot fetch other project data, approve guidance or start a task. |
| 3.2c · Open the signed-in Library | Launch a separate first-party tab from an explicit owner action. Keep credentials and reviewer data out of addresses, referrers, persistent browser storage and logs. Verify both ends of the handoff. | A copied link, ordinary Library visit or unrelated tab cannot enter Review. Recheck the authorized target before loading review code. Test middleware, actual handlers and disabled defaults. |
| 3.2d · End review | Recheck access for every request. Remove the overlay and sensitive state on denial, sign-out or a changed context. Restore normal interaction when review ends. | Stop late responses from restoring the overlay. Verify that normal sessions download no review bundle. Check revocation with two tabs and an outstanding save. |

The [project migration](project-migration.md) seeds separate Estio and Substo origins. It grants no membership. Keep the two realms separate. A Substo review needs its own verified app session and an explicit reviewer mapping before the pilot can cover it. Do not copy Estio credentials or infer an account match from an email address.

## 3.3–3.5 — Connect a pin to a decision

1. **Declare placements.** Give the Library header and empty-state buttons separate keys. Both can point to the same import feature. A search control can point to a different feature. Check edition, route, release and declared meaning before showing a pin. Never use a matching label alone.
2. **Capture intent.** Keep the original comment and optional goal. Use plain text. Handle element, region and page selections separately. Do not silently downgrade an uncertain element to a page comment. Save no DOM text, URL parameters, customer IDs, screenshots or field values automatically.
3. **Record once.** Bind the client event ID to the authorized reviewer and original request. After a lost response, repeat only the exact submission. Preserve reattachment and classification history. A comment creates no implementation approval.
4. **Return to context.** Use the [Product overview](product-overview-api.md) for a confirmed feature and concrete edition. Distinguish guidance, proposals, active work and observed release evidence. Offer correction when the target is unclear. Keep the original feedback available through the approved access path.

Before live use, check physical touch, keyboard and screen-reader operation, signed-in navigation, access expiry and recovery. Keep review disabled until the chosen rollout and rollback paths both work.

## 3.2a — Verify the reviewer

Local revision `62849297` includes `edf375c5`. The [Review authority service](review-authority.md) verifies the original Estio administrator, session, pilot membership, registered origin, selected Location and Library access. It checks database authority again before commit. Opening DearBuild still needs no Location. Review cannot select one for the user.

The service has no route or caller. The proposed request path and environment setting are inactive. No real account received membership. A Clerk-only revocation during an existing request can remain invisible to that request.

The [combined check](phase-2.md#integration-evidence) included 92 targeted tests with zero skips, focused strict TypeScript and seven Python recovery tests. The inventory returned 2,474 nodes, 9,363 links and 161 pages. A second reconciliation changed zero records. Missing evidence, incomplete inventory and repeated startup authorization failed as expected. The workspace omitted the private receipt.

Next, exchange one short-lived grant for a separate, limited review session. A second redemption must fail. Verify session and Location changes, two tabs, expiry, access loss, rollback and deliberate exit before connecting a signed-in tab. Keep the picker disconnected until the target verifies the same authority.

## 3.2b — Issue and redeem a one-time grant

Included `390441e4` from `t3/single-use-review-grant` as `a1b81cbc`. The [server service](review-grant.md) uses a 30-second single-use grant and a separate 10-minute session. These are pilot defaults. The session does not renew. Every operation checks the original authority and a separate proof for the tab. No live membership, route or browser launch was added by this task.

The [migration](../../prisma/migrations/20261219314000_dearbuild_review_grant/migration.sql) stores a verifier and rotates the membership version on changes. Concurrent redemption produces one session. A lost response after commit requires a new launch. A rollback before commit leaves the original grant intact. Follow the [restore procedure](review-grant.md#binding-and-recovery) for every restored copy. A data-only rewind in a running database can revive older ticket rows.

### Next browser steps

1. **3.2c1.** Test the private HTTP route with Review disabled by default. Keep grant and session secrets inaccessible to client scripts. Check two simultaneous launches and reject ambiguous inputs.
2. **3.2c2.** Open a first-party Library tab only after the owner asks. Confirm the exact origin, window, route and current Location at both ends. Generate a fresh tab proof in volatile memory. A copied URL must have no authority.
3. **3.2d.** Check the session before loading the picker. Remove the overlay on expiry, exit, access loss or a change of destination. Discard delayed results. Verify ordinary Library visits load no Review client.
4. **3.3a.** Prepare stable control keys for the header, empty state and search. Confirm the actual actions on the page. Separate placement from feature identity. Keep the keys inert outside Review.

### Combined verification for 2.2d3b, 2.6b3b and 3.2b

The [combined recipe](combined-checks.md) passed 741 Node tests with zero skips at `50b208ad`. The expanded TypeScript check found that the isolated Git test environment lacked the Next declaration for `NODE_ENV`. Revision `a2a9a2ba` explicitly sets the value to `test` in that fixture. It changes no application code. All 92 targeted tests passed again with no skips. Focused strict TypeScript and seven Python recovery tests passed. The counts overlap.

Both runs checked legacy and current clients on empty, populated, repeated and restored migration fixtures. Both inventories returned 2,478 nodes, 9,385 links and 161 pages. Repeating the scan changed zero records. Missing evidence, incomplete inventory and repeated startup authorization failed as expected. The workspace omitted the private receipt.

The orchestration pass completed the pending checkout registration. All three clean unpublished task checkouts remain available for integration. None had application build output to reclaim. Temporary copies and disposable databases were removed. The [extra Library scenario](phase-2.md#22d3b--compare-two-purposes-on-one-library-page) ran separately. No live sign-in, worker activation, shared database change, full build, push, release merge or deployment occurred.

## 3.3a — Distinguish two buttons for one import action

Local commit `e84bea5a` includes `391e5deb` from `t3/dearbuild-library-placements`. The [three Library keys](library-placements.md) identify the header import button, the empty-state import button and search. Both import buttons open the same dialog. Each key identifies where the owner left a note. It cannot grant access or confirm a Product feature.

The [closed-dialog test](../../app/(main)/studio/_components/library-browse.test.tsx) could not load the server-only destination lookup under Node. The same failure occurred before and after the placement change. Revision `3e557a9e` isolates the lookup during test import and fails on any call. It checks the unmarked Studio overview and both marked buttons. The closed markup contains no Location value. Application behavior is unchanged by the test fix.

### Pin recovery across a change in Library contents

A temporary Git merge tree combined `0f35cd4b` with release revision `6c601eb0` for an offline check. Neither branch moved. Chrome used the Library browse, dialog trigger and toolbar components with the prototype picker. Navigation, data, import form contents and styling were simplified.

- At 320, 390 and 1280 px, both import buttons had identical labels. The test pinned a comment and goal to the empty-state button.
- Adding Library content removed that button. The pin stayed detached even after the empty view returned in the same session.
- Explicit keyboard reattachment moved the pin to the header. The comment and goal survived. The header pin remained when content returned. An unmarked dialog could not receive the pin.
- No Library action ran. No external request occurred. The test used temporary in-memory notes.

**3.3b** should resolve only the declared visible control on a verified Library view. Test missing and duplicate keys, incompatible meaning, rerendering, and navigation away. Keep the picker outside ordinary visits. Durable feedback requires a verified session and a separate save operation.

## 3.2c1 — Verify the private Review request

Local revision `0bbc10ae` includes `61ce605c` from `t3/dearbuild-review-endpoint`. The [private endpoint](review-endpoint.md) supports issue, exchange, check and end. Middleware and the handler both require the two explicit Review settings. The default response is a closed route. The session confers no feedback write or execution authority.

The [offline Chrome test](../../lib/build/review-endpoint.db.test.ts) shares one HTTPS cookie jar across tabs. Each launch receives its own HttpOnly cookie. The browser also needs the matching proof held by that Library tab. A second exchange cannot clear the first session. Closing one session leaves the other usable. Tests simulate Clerk and inject Host and Fetch Metadata at interception. They cannot establish production proxy behavior.

### Connect the separate tab

- **3.2c2a.** Verify the two windows, exact paths, origin, active document, account, session and Location. Use one short-lived channel. Exercise issue, exchange and check across two tabs. Discard delayed results on navigation and denial.
- **3.2c2b.** Add an explicit action in the private workspace. Check the real Library entry point, sign-in redirects and browser isolation headers. A blocked launch must leave the ordinary Library usable. Verify a copied address grants no Review access. Keep the picker out of ordinary visits.
- **3.2d.** Verify the serving revision before loading the picker. Remove it on logout, expiry, exit or a changed context. Test ordinary assets, focus restoration, two tabs and an outstanding save. Recheck authority inside each future write transaction.

## 3.3b — Resolve the exact control

Local revision `96d60980` includes `2c69f83d` from `t3/dearbuild-library-pin-resolver`. The [resolver](library-pin-resolution.md) accepts three declared placements in the saved-source and watched-channel views. It requires the current Library root, the declared version and a unique visible button. The caller must retain the reattachment state until the reviewer chooses a new target. Trends remains outside the pilot.

The [browser tests](../../tests/dearbuild-picker/library-pin.browser.test.ts) exercise actual Library controls with synthetic content and offline action boundaries. They cover normal actions, selection, resize, rerender, missing or hidden controls and duplicate keys. The integration resolved a test recipe conflict by retaining the Library checks and including both picker test files. There is no application caller yet.

### Save a comment once

1. **3.4a.** Validate the original comment, optional goal, event ID and one element, page or region target. Reject unexpected metadata. A page selection cannot replace a missing element without an owner choice.
2. **3.4b.** Rehearse an additive migration and restore. Keep original observations separate from confirmed guidance. Bind the event to the authenticated reviewer, project, edition, target and serving release. Record target corrections separately. Use the same event ID only for the exact original submission. Test concurrent saves, expiry during a write, lost receipts and retries.
3. **3.4c.** Connect the protected save after verifying the current Review session and release. A stale page must retain its draft and ask for review. A save grants no approval. Verify one record after an interrupted response and zero new jobs.
4. **3.5.** Show the confirmed feature, competing matches, approved decisions and related open work. Require a deliberate choice when multiple features share a page. Keep correction history and make the original observation available to authorized reviewers.

## 3.4a — Keep the original note intact during a retry

Local revision `a9720ebf` includes `7387be75` from `t3/library-review-note-contract`. The [note contract](review-note.md) accepts an element, a page or a region. It keeps the original comment and optional goal. The browser prepares an event ID and a fixed JSON body for each new submission. An explicit retry reuses both. A different target or edited message requires another event. Later corrections to a saved note must reference the original receipt.

### What the integration test showed

The orchestration check extended the [Library picker fixture](../../tests/dearbuild-picker/library-pin.browser.test.ts) in a temporary archive. It used the real Library controls, offline Chrome at 390 px and a test adapter for the new contract.

1. Selected the empty-state import button with the keyboard. Prepared the comment and goal before adding a row. Saved a copy of the exact request bytes in test memory.
2. Added a row. The empty-state target disappeared. Removing the row did not restore the pin automatically.
3. Explicitly moved the pin to the header. Preparing that selection generated a different event ID and preserved the original text. The initial request still referenced the empty-state button. Its retry matched the saved bytes exactly.
4. Confirmed the original request excluded the synthetic Location, record, query and fragment. The underlying Library actions remained idle.

All 39 focused tests passed with zero skips. Strict targeted TypeScript for the contract and its tests passed. The added scenario ran in the temporary copy only. The checkout remains clean and retained for integration. It had no application build output. No live access, persistence, release merge, push or deployment occurred.

### Next storage checks

- **3.4b1.** Store an immutable observation and stable receipt in a new migration. Rehearse concurrent insertion, rollback, restore, membership revocation and ticket cleanup. Original feedback must survive session expiry. Release and reviewer information must come from verified server context.
- **3.4b2.** Check authorization, session lifetime and the serving release when recording a note. Verify the event and original request bytes before returning an existing receipt. Bind the receipt to the authenticated reviewer, project, edition and capture context. A conflict must not reveal another person's submission. Keep changed targets and classification history separate.
- **3.4c.** Validate the bounded original request before applying the contract. Reject duplicate JSON members. Hash the original bytes before normalizing coordinates. In a separate check, `0.5` and `0.5001` produced the same normalized point but different request bodies. They cannot be treated as an identical retry. Two 4,000-unit fields filled with escaped control characters produced a 48,258-byte element request. The transport limit remains 65,536 bytes.
- **3.3c.** Align the visible input limits with the contract before connecting the real editor. The prototype currently allows a 2,000-unit comment and a 240-unit single-line goal. The contract accepts up to 4,000 units for each. Avoid silently shortening restored text. Page and region editing still need a user interface. Keep an uncertain region detached until the reviewer selects it again.

## 3.2c2a — Verify the two Library Review tabs

The combined candidate includes all three changes from `t3/dearbuild-review-handshake`. Local revisions `ca6e5b68`, `c96ceeab` and `25e24e01` correspond to `c012dd33`, `274185f6` and `4b551c5d`. The [handoff](review-handshake.md) is available to the offline fixture. No application page imports it. Review remains disabled.

The owner must start Review with a click. The launcher checks the new window and both live documents. Library creates its own proof. The launcher can report that it sent a selector. Only Library can report readiness after Exchange and Check. A copied URL has no launch authority. Keep the two tabs open for this pilot.

### What changes the visible workflow

Three extra offline Chrome checks exercised the exact route requirements in a temporary test copy.

1. The launcher rejected `/dearbuild#!subject/library`. It opened no tab and requested no grant.
2. After readiness, following a Product link in the launcher stopped Review in the Library tab.
3. Changing Library history to a search URL also stopped Review. In both navigation cases, subsequent Check and End calls returned false without another request. A server session can remain until expiry.

The pilot therefore starts at the plain workspace URL and reviews the current Library view. A [Product link](../../app/(main)/dearbuild/product-navigation.ts) can add a fragment. Preserve that selection and any unsent drafts. When launch is unavailable, explain how to open the plain workspace separately. Do not silently rewrite the owner's location. Explain that navigating either tab ends this session. Future support for moving between views requires fresh target checks.

### Page integration order

- **3.2c2b1.** Gate the initial document before loading Review code. Avoid extra database work on ordinary visits. The [Location resolver](../../lib/auth/active-location-policy.ts) can select a sole or default Location even without a valid explicit choice. Require the exact selected cookie and current Studio access. DearBuild itself must still open without a Location.
- **3.2c2b2.** Connect the live host callbacks. The [active Location cookie](../../lib/auth/active-location.ts) is HttpOnly. A browser cannot inspect it directly. The [existing guard](../../app/(main)/studio/_components/tenant-session-guard.tsx) checks the [current tenant](../../app/api/studio/tenant-context/route.ts) on visibility and focus. This cannot prove uninterrupted access. Recheck account, session, impersonation and Location before any sensitive action. Abort on change or uncertainty. Keep issuer and session checks on the server.
- **3.2c2b3.** Add a small launch action to the eligible workspace and a conditional receiver to Library. Keep the picker separate. Test a blocked popup, missing browser support, a copied address, redirects, stale tabs, focus and explicit exit. Verify the served application assets on an ordinary visit before rollout.
- **3.2d.** Require verified release evidence and a current session before mounting. Recheck after asynchronous loading. Stop on expiry or revocation and discard delayed results. Test recovery of unsent feedback separately from retaining a Review session.

### Combined verification at 25e24e01

A temporary extension to the [tab fixture](../../tests/dearbuild-picker/review-handshake.browser.test.ts) passed the browser requests through the actual Next matcher, middleware, POST handler and session service. Two tabs launched with separate cookies. Ending the first left the second valid. Revoking membership denied the next check and stopped the second tab. The nine calls returned eight 204 responses and one 403. The fixture simulated Clerk, host callbacks and Next request state. It supplied Host and Fetch Metadata at interception. No live proxy or sign-in was involved.

One Chrome instance stalled while opening the note test context. The first run passed 92 of 93 checks after that instance was stopped. A fresh run passed all 93 with zero skips, focused strict TypeScript and seven recovery tests. The three extra navigation cases ran separately. Migration checks used private Prisma clients and disposable PostgreSQL. Repeating the 2,490-node, 9,433-link and 161-page inventory changed no records.

The clean unpublished task checkout remains available for integration. It had no application build output. Temporary copies and databases were removed. The checks excluded full Next dispatch, production asset loading, live access, activation, push and deployment.

## 3.4b1 and 3.2c2b1 — Keep the original note and check the page

The [note migration](review-note-migration.md) from `15309c74` entered the local candidate as `353a0a12`. The project and event ID identify one observation. The original bytes distinguish retries even when rounding maps two coordinates to the same point. The database preserves the original comment, optional goal and target after ticket removal. A note cannot establish feature identity or approval.

The [document check](review-host-gate.md) from `8ec5faf2` entered as `57897fed`. A successful result permits a later comparison of the account, session and explicit Location. Each sensitive operation must still verify access. The pages do not load this helper yet.

1. Connect the browser identity checks on both sides of the [tab handoff](review-handshake.md). Stop on identity changes or unverified access. Keep the Location cookie private.
2. Verify the original request and private response before loading either page component. Test ordinary Library visits, client navigation, redirects, copies and restored tabs. Verify that ordinary visitors receive no Review client.
3. Exercise the note transaction with a synthetic [publication](phase-4.md) and the original session. Check authority again after waits. Reauthorize an exact retry before returning a receipt. Test lost responses, release changes and revocation.
4. Keep capture disabled until the server can also verify the publication that the reviewer saw. A check of the current server alone cannot identify a stale browser tab.

## 3.4b2a — Save a note under a current session

The [note transaction](review-note-transaction.md) from `558918b0` entered the test candidate as `28314f7a`. It shares the authorization module with the [document eligibility check](review-host-gate.md). The integration retained separate access modes. A page may check eligibility with read access. Grant and note operations verify write access before reading the body and check the relevant authority rows again under lock.

### Save and retry across a publication change

A temporary extension to the [release fixture](../../lib/build/release-evidence.test.ts) called the real session and note services. The test read the simulated slot on each verification. It used the first local match as synthetic evidence of the original Library document. Production still requires independent document and routing evidence.

1. Interrupt the request during deferred commit. The caller received no receipt. PostgreSQL retained one original note.
2. Repeat the exact bytes with the original session. The service returned the stored event ID and original insert time. An extra space in the body prevented recovery. A rollback drain marker also blocked recovery.
3. Block a second note on the session ticket. Publish the same build one microsecond later. The pending insert failed. The earlier capture could no longer retrieve the first receipt. Using a fresh capture with the first event ID also failed. The original row stayed unchanged.
4. Save the second note under the new capture. An exact retry returned its receipt. Revoke membership while another retry waits on the membership row. Both that request and a later retry failed. Two original notes remained. No job, discussion or decision event appeared.

### Remaining connection work

- **3.3c.** Let the reviewer enter a multiline comment and optional goal. Keep the selection visible. Preserve the exact prepared note after an uncertain response. Require deliberate retry.
- **3.4b2b.** Add a note action to the [existing Review transport](review-endpoint.md). Use the same path, launch selector, protected cookie and tab proof. Keep those values inside the handshake. Pass the untouched body to the transaction. Deny saves when a verified capture is unavailable. Leave the other four action contracts intact.
- **3.4b2c.** Bind the [publication checks](phase-4.md#remaining-checks-for-review) to the original document, session and tab. A current server observation cannot identify what an old tab displayed. Hold on uncertainty. Repeat the interrupted response through the actual editor, middleware and handler before activation.
- **3.5.** Let the owner inspect where a note belongs. Preserve corrections separately. A receipt proves storage only. It cannot grant an agent permission to implement the comment.

### Local evidence at 28314f7a

The combined run passed 153 focused Node tests with zero skips, strict targeted TypeScript, 11 deployment guard tests and Git whitespace checks. The [migration and inventory checks](combined-checks.md) passed. The map contained 2,497 nodes, 9,463 links and 161 pages. A second scan changed zero records. The test used disposable PostgreSQL, private Prisma clients, simulated Clerk and offline browser fixtures. It removed its temporary copy.

The private HTTP endpoint still handles only session operations. No production verifier, live authentication, shared database, full build, worker activation, push or deployment was involved. The clean unpublished task checkout stays available for integration. It had no application build output.

## 3.2c2b2 — Compare the two open tabs

The local candidate includes the [Review host hook](review-host-signals.md) from `2e7dbd70` as `64b33b5e`. Offline Chrome opened the Library tab and completed Issue, Exchange, Check and End. The test simulated Clerk and intercepted HTTP responses. The hook cannot inspect the HttpOnly Location cookie. The server must check the actual selection and current access on every operation. Page integration and verification of the serving publication remain open.

### Slow Location check after switching tabs

Two additional tests failed on `64b33b5e`. The fixture launched a valid session and delayed a matching tenant response after a focus event. The test ran once on the opener and once on Library. In both cases the session ended before the matching response arrived. The hook temporarily returned no identity. The handshake checks every 250 milliseconds and treated that state as permanent loss of access.

For 3.2c2b2a, pause actions while either host checks the same identity. Preserve the existing deadlines. Allow continued use only after both tabs revalidate successfully. End the session on denial, changed identity, timeout, lost tab or expiry. Test late responses and prevent silent resubmission. Repeat both slow cases with the page components before enabling Review.

## 3.4b2b and 3.3c — Save a comment and recover its receipt

The local candidate includes the [private note action](review-note-http.md) from `65e7d96a` as `cbfd3cfc` and the [editor](review-editor.md) from `8f2b50b8` as `1a8c3e9a`. The [Next handler](../../app/api/build/review/route.ts) still has no production capture verifier. Review remains disabled. No application page mounts this editor.

### Lost response after save

A temporary extension to the [endpoint test](../../lib/build/review-endpoint.db.test.ts) used the [editor fixture](../../tests/dearbuild-picker/review-editor.test.fixture.tsx) in Chrome. It intercepted HTTPS in two Library tabs. The test supplied Host and Fetch Metadata, simulated Clerk and used real browser cookies. A test adapter took the editor's exact prepared body and submitted it from the original tab. The requests passed through Estio middleware. Only the internal handler received synthetic document and publication evidence.

1. With the fixture settings on, the exported handler returned an empty 403 before reading a valid note. No row appeared.
2. With matching synthetic evidence, the internal handler saved a page note. An exact retry returned the same event ID and time. Extra whitespace, a different session, a mismatched launch and a publication one microsecond later all failed. The two session cookies remained intact.
3. In the first tab, the reviewer entered two lines, an emoji and a goal for the Library header action. The test withheld the successful receipt and reported an interrupted request to the editor. The editor made no second attempt on its own.
4. The reviewer pressed Enter on **Try again**. The second body matched the first byte for byte. The handler returned the original receipt. The editor displayed **Comment saved**. PostgreSQL contained one header note alongside the earlier page note. The comment, goal, surrounding spaces, placement key and request digest matched. Each tab could still end its own session.

### Verification and limits

The endpoint run passed 176 focused tests at `cbfd3cfc`. The editor run passed 79 focused tests at `1a8c3e9a`. The runs overlap. Both had zero skips. Strict targeted TypeScript, seven Python recovery tests and [migration rehearsals](combined-checks.md) passed on each run. The latter inventory found 2,502 nodes, 9,476 links and 161 pages. A repeat scan changed zero records. The checks used disposable PostgreSQL and private Prisma clients. Both clean, unpublished task checkouts remain available for integration. Neither had application build output.

### Next acceptance checks

- **3.3d** — Connect the first-party picker to the editor in the real Library fixture. Block underlying controls during selection. Keep the draft if a target disappears. Require explicit reattachment.
- **3.4b2b2** — Connect Save inside the [tab handshake](review-handshake.md) after the [Location fix](#slow-location-check-after-switching-tabs). Repeat the lost response with the actual adapter. Suppress late results on exit. Never send a paused draft automatically.
- **3.4b2c** — Verify the original document, active session and serving publication. Test a release change during the transaction. Repeat with signed-in Next dispatch and production-equivalent forwarding before activation.
- **3.5a** — Retrieve a stored observation under current reviewer or owner authority. Test leaving Review and returning after a rename. Retain the original comment, goal and placement. Do not rely on an expired ticket or event ID for access.
- **3.5b** — Show the confirmed feature, approved guidance and pending work. Test two distinct purposes on one page. Require a deliberate choice on ambiguity. Preserve a correction separately and verify that the original note remains intact. A saved comment starts no work.

## 3.2c2b2a — Preserve an unsent draft during a Location check

The [revalidation fix](review-revalidation.md) from `fe10d2c6` entered the test candidate as `8225d767`. The two [previously failing focus checks](#slow-location-check-after-switching-tabs) now pass. Once Review is ready, either tab can pause the session. A pending check blocks operations and invalidates earlier successes. Both tabs must match again. One continuous pause has a 15-second limit. Each Location read still has eight seconds. A pause cannot extend the original session.

### Two tabs with an unsent comment

A temporary extension to the [host tests](../../tests/dearbuild-picker/review-host-signals.browser.test.ts) mounted the [editor fixture](../../tests/dearbuild-picker/review-editor.test.fixture.tsx) in the Library tab. The fixture connected session cancellation to editor access loss. Chrome ran the real host hooks and handshake. The test simulated Clerk, focus events and HTTP responses.

1. Enter a multiline comment with an emoji and a goal with surrounding spaces. Hold both Location requests. Return a match to DearBuild first. Keep Library pending for another 1.5 seconds. Check returned false and sent no request. The draft stayed in memory.
2. Return the original Location to Library. Both fields retained the exact text. The same Review session passed a fresh Check. Explicit End cleared the editor.
3. Repeat with a different Library Location. Review stopped and removed the text fields. Neither case called Save. The browser received no second session.

The run passed 165 tests with zero skips, strict targeted TypeScript, seven Python recovery tests and Git whitespace checks. The [private database rehearsal](combined-checks.md) passed for empty, populated, repeated and restored fixtures. The 2,502-node inventory remained unchanged on the second scan. The clean unpublished task checkout stays available for integration. It had no build output to reclaim.

The fixture did not attempt a manual save during the pause. Test that action separately in the picker and save adapter. Keep Exit available during suspension. Discard a delayed receipt across a pause. Require a deliberate retry after fresh authorization. Verify the same behavior on the actual pages with signed-in sessions before activation.

## Connect workspace launch, selection and history

| Local change | Task revision | Candidate | Current boundary |
| --- | --- | --- | --- |
| [Workspace and Library entry](review-page-entry.md) | `f2254545` | `887bc928` | Eligible components can launch and end a session in fixtures. The ordinary app lacks verified request evidence. |
| [Opening publication](review-document-binding.md) | `dfe2678e` | `905aea28` | A one-time reference binds the original document to one session. Preexisting sessions have no opening digest. |
| [Library target selection](library-selection.md) | `4ed3af49` | `9c3e015f` | Control, region and page selection work with the editor. The picker has no runtime mount. |
| [Private editor transport](review-note-transport.md) | `149071bf` | `59759a9b` | A verified test tab can recover a lost receipt. The transport fixture uses a fixed target. |
| [Owner history](review-note-history.md) | `812b7133` | `35f56ec1` | The original pilot owner can read earlier notes. The workspace has no caller yet. |
| [Request classification](review-ingress.md) | `bfe62a1f` | `667902f5` | A small stock Next fixture received simulated original-request evidence. The application does not yet use this path. |

### Slow Location checks on the page components

Six temporary cases at `26b63074` launched the actual workspace and Library components through an offline Chrome popup. The fixture used simulated Clerk and HTTP responses. The workspace ran at 1,280 pixels and Library also ran at 390 pixels. Each tab held a Location read for 1.5 seconds.

- A matching Location preserved the session. Keyboard exit sent one End request.
- A different Location stopped Review. Exit during a pending check closed the local session without sending End. The server ticket can remain until expiry.
- **Add source** opened normally after each outcome. The six cases form part of the [358-test run](phase-2.md#use-a-lease-from-the-store).

### Read the original after restoration

The [migration](../../prisma/migrations/20261219316000_dearbuild_review_document/migration.sql) adds a nullable session digest. The earlier client could drain both session types and create an unbound ticket. The previous application cannot backfill opening evidence. Rollback and restore require the [ticket purge](review-grant.md#binding-and-recovery). Preserve the notes.

A temporary extension of the [document test](../../lib/build/review-document-binding.db.test.ts) used an OWNER membership. It saved one page observation and recovered the receipt once. The test restored PostgreSQL, rejected old credentials and cleared all tickets. A new owner session read the history with capture disabled and no selected Location. The reference list omitted prose. Detail preserved whitespace, CRLF, emoji, goal, revision and build ID. Demotion to REVIEWER denied the same lookup. No task, conversation or decision appeared.

The history reader serves DearBuild product observations only. It requires the original author and current owner authority. Its 20 recent references have a partial flag. Library still requires authorized Studio access and an explicit Location. A history read cannot recover a receipt or prove the current placement of a pin.

### Selection and save during a Location check

At `905aea28`, 205 focused tests passed with no skips. The run covered migration, rollback, restore and compatibility with the earlier client. Strict targeted TypeScript and seven recovery checks passed.

At `667902f5`, four additional temporary Chrome cases connected the page session to the selector and an injected save callback. They paused each tab in turn for 1.5 seconds. The editor disabled its controls and blocked a form submission. A matching Location preserved the exact draft. The owner could then save once. A different Location stopped Review and removed the text. **Add source** still worked after Review closed.

A separate [transport test](review-note-transport.md) sent a fixed selection through the real handler to private PostgreSQL. It recovered a lost response with the same request bytes. The two tests still need a combined check with the selected target, opening document and serving publication.

Two earlier Chrome runs stalled. A new run with GPU acceleration disabled in the temporary launch settings passed all 173 tests with zero skips. Strict targeted TypeScript and seven Python recovery checks also passed. All authentication and publication evidence used fixtures. Review remains disabled.

### Next checks before opening Review

1. **3.3e** — Bind each selected target to the private save operation. Recheck draft retention and interrupted saves with a real handler.
2. **3.4b2c2 and 3.4b2c3** — Hold server commit `fc5f14e1` for its matching browser change. The [transport fixture](../../tests/dearbuild-picker/review-note-transport.browser.test.ts) still supplies one callback. The new server expects independent document and capture evidence. Verify the one-time exchange and reject any downgrade.
3. **3.5a2 and 3.5b** — Expose authorized owner history through the private memory API. Let the owner review a proposed feature association. Keep corrections separate from the original comment.
4. **3.2c2b5** — Verify the [original HTTPS request](review-ingress.md) before proxy normalization. An ordinary forwarded header cannot provide this evidence. Verify both web slots, publication changes, real sign-in and the assets delivered to ordinary visitors.

Nine clean task checkouts from this group, including the assignment test and the held server change, remain unpublished. Retain them for integration. No build output required cleanup. No full Estio build, real proxy check, live sign-in, model call, worker activation, shared database change, push or deployment occurred.

## 3.3e — Save the selected control and read it again

Local candidate `f7a6818f` includes `c0ab49f7`. The [picker and private save integration](selection-transport.md) connects actual Library controls, selection, the editor, two verified test tabs and a PostgreSQL write. It replaces the fixed target in the transport test. The pilot remains disabled. No application page mounts this picker yet.

### Owner recovery after a lost reply

A temporary extension of the [browser test](../../tests/dearbuild-picker/review-note-transport.browser.test.ts) gave the original reviewer the pilot owner role. The test used the real middleware and internal handler with simulated Clerk, capture and publication evidence.

1. Select the header **Add source** control. Submit the comment and goal. Drop the reply after the commit.
2. Pause both tabs during Location verification. Confirm that no automatic save occurs. Retry explicitly and compare the request bytes, event ID and time. Confirm one stored note.
3. Reject recovery in another tab. Close Review and wait for the End response. Clear the selected Location in the owner fixture.
4. Read the [owner history](review-note-history.md). Verify one reference without comment or goal. Open it and compare both original fields, the complete selection, the stored time and the release revision.
5. Revoke access on a subsequent submission. Verify one unchanged note, no tasks and no conversations.

All 38 selection and transport tests passed with zero skips on the final repeat. The combined sources passed strict targeted TypeScript. An earlier Chrome process stalled and the cached testing browser failed at launch. The repeat used installed Chrome with GPU acceleration disabled in the temporary fixtures.

The first extension replaced the simulated request headers as soon as the editor closed. This caused an outstanding End request to return 403. The corrected test waited for its response before changing the simulated request context. Local exit alone cannot establish server termination.

The new document exchange still needs a compatible browser fixture. Exercise issue, exchange, check, save and exit under the same evidence provider. Recheck a changed release and a lost receipt. Verify the [routing examples](phase-4.md#41--route-a-saved-library-note) only after an authorized feature match. This change made no live request, release merge, push or deployment. The clean task checkout remains unpublished and retained. It has no application build output.

## 3.5a2 — Read saved comments from the workspace

Local revision `92ec320c` includes `66f81ec2`. The [private Product memory API](review-history-api.md) lists up to 20 recent references. Only an explicit detail read returns the original comment, optional goal, target and recorded release. An absent note and an inaccessible note return the same result. The application still needs the Saved comments view.

All memory actions now check the active Clerk session before reading the request body. Only the two history reads also require the original author and current pilot owner membership. The owner needs no selected Studio Location to read an existing observation. Opening Library Review still requires one. The memory switch stays disabled by default.

The [Library owner journey](library-owner-flow.md) passed all five checks on the combined candidate with the stronger session check. It covered the rename, separate editions, Talk preview, lost receipt and replacement decision through actual handlers. The run used offline Chrome with GPU acceleration disabled, simulated Clerk and disposable PostgreSQL. It did not exercise the future Saved comments view.

## 3.4b2c4 — Combine document proof with the picker

The browser change at `d4217ae6` depends on `180e2b40`. Its prerequisite has the same stable patch ID as `fc5f14e1`. Include the server change once. Hold the pair outside this candidate until the following combined check passes.

- Resolve the overlapping browser test and React fixture. Preserve both the live selection reader and the original document reference. Supply a different reference to each Library tab.
- Update the new [history API test](../../lib/build/review-history-api.db.test.ts) to use the document-aware handler for the full Review session. A single capture callback no longer satisfies the contract.
- Verify a full offline journey. Select **Add source**, save, lose the response, retry and finish the HTTP End request. Open a new owner session without a Location. Read exactly one reference and compare its full detail with the original capture.
- Reject a cross-tab replay, changed publication and revoked authority. Keep the application closed until the real page, ingress and publication checks pass.

Both task checkouts remain clean, registered and retained. Neither checkout had application build output. No push, release integration, deployment or switch change occurred.

## 3.5b1 — Identify a feature without moving the note

Local candidate `c37c3e35` integrates `82376b47`. The [feature matcher](review-note-features.md) uses the original comment and goal, declared control, confirmed names and approved aliases. The server checks the current Library page, revision, edition and direct feature links. The matcher cannot file a note or start work.

The history API and matcher both changed the [owner reader](../../lib/build/review-note-history.ts). The combined reader keeps the original request, administrator and session for HTTP detail reads. Exact detail and related graph reads share a repeatable database snapshot. The recent list retains its original isolation. The new server matcher currently has no API caller.

### Integration check

All 146 focused tests passed with no skips. Strict targeted TypeScript and Git whitespace checks passed. The run used simulated authentication and private PostgreSQL. A temporary extension of the [feature fixture](../../lib/build/review-note-features.db.test.ts) made the following additional checks.

1. With **Import video** and **Search saved sources** on the same Library page, open the original note through the Product memory POST. Compare it with the original capture.
2. Call the matcher separately on that event. Require both permanent IDs and an explicit choice. Leave both unselected even when one matches the text and placement.
3. Block the detail query, replace the simulated session and release the lock. Require HTTP 403. Compare the saved observations, graph, queue, discussions, memory and tickets with their initial values.

The separate single-feature cases verified a suggestion after a rename using an approved alias. A common button label alone provided insufficient evidence. The matcher uses English phrases and can miss paraphrases. It withholds suggestions for incomplete links, changed revisions or more than 12 choices.

### Next steps

- **3.5b2** — Return choices through the same private memory API. Preserve the request and original owner checks. Correlate each response with the selected event.
- **3.5b3** — Show the original note and the eligible feature purposes side by side. Let the owner open the current feature overview or leave the note unfiled. Discard choices on selection change.
- **3.5c** — Recheck the complete match before saving an association. Append each explicit correction or removal separately. A concurrent change requires a fresh comparison. A retry of the identical confirmed choice must return the original result. Preserve the original note and guidance.
- **4.1** — Use the confirmed association revision for the [routing preview](phase-4.md#41--route-a-saved-library-note). Keep a correction after a possible delivery on hold until the previous attempt is reconciled.

The clean task checkout is registered and retained for unpublished integration. No build output required cleanup. No live access, activation, push or deployment occurred.

## 3.4b2c and 3.5a — Recover the selected Library note in a new session

Local candidate `4673370f` already contains the [picker](selection-transport.md) and [Product memory reads](review-history-api.md). The [HTTP change](review-document-http.md) entered as `f855b35c` from `180e2b40`. The [browser change](review-browser-document.md) followed as `3968a5a5` from `d4217ae6`. Review stays disabled. Only the offline fixtures supply the document reference and publication evidence.

### Permanent acceptance journey

The [Chrome test](../../tests/dearbuild-picker/review-note-transport.browser.test.ts) connects the original Library response, picker, editor, middleware and private Review handler. The [history API tests](../../lib/build/review-history-api.db.test.ts) also issue and exchange a document grant before saving.

1. The test opens a Library document for each popup. Only Exchange sends the original reference. The fixture checks the Issue commitment independently. An omitted or substituted reference, a later publication and a lost Exchange reply prevent entry. The receiver makes no ordinary fallback attempt.
2. At 1280 × 844, Enter selects **Add source** in the Library header. The underlying action and navigation counters stay at zero. The exported Review handler refuses the note before reading it. With synthetic evidence, the private handler commits it. The fixture drops that reply.
3. Both tabs hold matching Location checks for 1.5 seconds. The picker blocks forced submissions during the overlap, after one match and during a separate document check. Neither match sends the note. Enter on **Try again** sends the original UTF-8 bytes and recovers the first event ID and time. A separate editor case exercises deliberate retries directly against the suspended adapter.
4. A different tab cannot recover the receipt. **Done** sends one End. The test waits for Chrome to finish the 204 response and checks that the original session ticket disappeared. Only then does it replace the simulated request context.
5. The same author starts a fresh session without a Location, cookie or Review credentials. The fixture disables Review. The [Product memory POST](../../app/api/build/product-memory/route.ts) denies both reads for a reviewer. The fixture grants OWNER to that author. The list returns one reference without prose. Detail preserves the exact comment, goal, placement, position, viewport, time, revision and build ID.
6. Fresh Library tabs fail to save after a one-microsecond publication change or revocation after Check. Revocation also blocks both history reads. PostgreSQL retains one unchanged observation. No Product memory event, node, edge, queue control, job or conversation appears.

The fixture simulates Clerk, Next request state, missing forwarding and Fetch Metadata, document delivery, focus and publication observations. It uses intercepted Chrome requests and private PostgreSQL sockets. This leaves real ingress, signed-in Next dispatch, private delivery, release changes and physical-device behavior unverified. No application page connects the picker to delivery. The [Review route](../../app/api/build/review/route.ts) still passes null evidence.

### Offline checks

The [combined setup](combined-checks.md) used the staged Git tree, both guarded private Prisma 6.19.2 clients and disposable PostgreSQL 17.10. The migration rehearsal passed on empty, populated, repeated and restored fixtures. Strict targeted TypeScript passed. The two disjoint runs passed 465 and 35 tests with zero failures and zero skips on tree `f675487fc3a60c4145de980189e28520862f7959`.

To repeat, check `python3 scripts/local-heavy-work.py status` first. Use the guarded archive through the legacy client export. Run the migration script with `--prepared-clients`. Keep the offline fetch guard from [selection transport](selection-transport.md). Use the union of the strict includes and focused tests from that check, [browser document](review-browser-document.md), [note HTTP](review-note-http.md) and [history API](review-history-api.md). Include all `lib/build/review-*.test.ts` files once. Run one test file at a time. Add `--disable-gpu` to the Chrome launch arguments in the temporary copies only, including `tests/dearbuild-picker/library-browser.ts`.

The final test changes retain the visible-text privacy check, require exactly one End and compare session tickets in a stable order. All 48 tests in the transport and history API files passed again with zero skips on tree `3c8590b4ebd320d759130458ca25bb451dcf5422`. This repeat overlaps the earlier run. The expanded strict TypeScript check passed again on the same tree. The unpublished task checkout stays available for local integration. No full build, live sign-in, worker, shared database, provider call, push, activation or deployment occurred.

## Combined owner and agent checks

Candidate `27174f29` includes the server exchange at `ccfe6b20`, browser exchange at `e85e2c39` and permanent acceptance test at `f6f8db5f`. This replaces the earlier hold on the two document changes. Production still lacks trusted request and publication evidence.

- **3.5a3** — The [Saved comments dialog](review-history-view.md) from `ab297e29` opens from the workspace. It lists recent references and loads the original comment and goal on selection. A historical placement describes the recorded selection.
- **3.5b2** — The [feature choices API](review-note-features-api.md) from `01eb84ad` accepts the event reference only. The original owner can compare current candidates without an active Studio Location. A suggestion creates no association.
- **Integration check** — A temporary extension of the permanent Chrome test requested feature choices for the recovered note. With no product map, the API returned `review`, `library-unavailable`, a partial indicator and zero candidates. Before owner access and after revocation, the same request returned 403. The original observation remained intact.

All 163 selected tests passed with zero skips on the combined candidate. Strict targeted TypeScript and whitespace checks passed. The run covered the first-question and assigned-task adapters, routing preview, Review handler, picker, history, feature choices and Saved comments. The dialog tests used intercepted responses. The picker test exercised the real handlers separately with synthetic sign-in, document and publication evidence. The run used offline Chrome with GPU acceleration disabled in scratch, private Prisma clients and disposable PostgreSQL.

Next, show feature choices beside a saved comment. Preserve the owner's association and any correction separately from the note. Test the picker through the actual Library receiver before considering activation. Verify real ingress, sign-in, page delivery and publication independently.

All five completed task checkouts are registered, clean and retained for unpublished integration. None contained application build output. No shared database, live worker, model call, push, release merge or deployment occurred.

## 3.5c1 — Preserve the original and the owner’s corrections

The [20 December integration check](../2026-12-20-dearbuild/association-checks.md) covers an idea, a correction, removal and a fresh selection after restore. The storage layer has no application caller. The next step verifies the original owner and current choices before a change can commit.

## 3.5f7 — From a private pin to the next answer

The [single-comment rehearsal](../2026-12-20-dearbuild/one-library-story.md) used the same saved event throughout. Filing connected the original to **Import video**. Sharing created project feedback and a proposal. A separate acceptance made the rule available to the Estio briefing. The owner could open both cited revisions in a fresh lookup session.

The cue for the next question was the approved alias **Add source**. This test did not require the system to infer the feature. It checked the prepared prompt without contacting an agent. The browser, handlers and database used simulated sign-in and release evidence. The [capture decision](../2026-12-20-dearbuild/capture-boundary.md) still applies before any live save.


## 3.4b2d4 — Owner decision on Library Save

On 20 December 2026, the owner approved the [Reviewer-reported design](../2026-12-20-dearbuild/capture-boundary.md) for the pilot. The browser reports the selected area. The server checks authorization, the active session, the opening document and the release. These checks do not prove which pixels were visible. A submitted Save can finish after the tab closes. A lost reply leaves the result uncertain until the reviewer checks the receipt or saved history.

Follow the [implementation sequence](../dearbuild-implementation-plan.md#what-a-saved-comment-means). The decision does not activate Review, permit shared writes or authorize agent delivery.

### 3.4b2d4a — Preserve the original selection source

The [storage check](../2026-12-20-dearbuild/reported-selection-storage.md) covered the original owner's exact detail, lost replies, mismatched retries, legacy reads and writes, revocation and database recovery. All 211 focused tests passed. The private test clients retained the existing Prisma `SetNull` warning. Older notes have no selection source. The verified release and the reported selection have separate meanings. No migration ran on a shared database.

### 3.4b2d4b — Check access and release independently of the selection

The [server protocol](../2026-12-20-dearbuild/reported-selection-server.md) binds a launch to one mode. It checks the report against the exact request. It rechecks authority, session, opening document and release through commit. A report cannot substitute for an independent observation. The application route supplies no reporting dependencies.

### 3.4b2d4c1 — Explain Save before the reviewer submits

The [pilot editor](../2026-12-20-dearbuild/reported-selection-editor.md) keeps the selection source with the original target. Changing the source invalidates that selection. Only a matching receipt shows success. The 36 checks included keyboard and touch input, cancellation, lost replies and retries with the original bytes. Chrome used simulated replies. No production caller supplies the new mode.

### 3.4b2d4c2–3 — Keep the label with the original selection

The [owner views](../2026-12-20-dearbuild/reported-selection-history.md) use the saved source only when the owner opens the exact original. The [browser receiver](../2026-12-20-dearbuild/reported-selection-browser.md) gives the editor both its label and its Save action. It checks the original target after preparing the report and again after the last session check.

At `e7cef037`, the reported receiver passed the offline tests for explicit submission, closing a draft, closing after submission, lost replies and changed targets. The observer test sent no report. The full focused repeat passed 230 checks with zero skips. One earlier Chrome process ended with SIGKILL. The cause remains unknown.

A source check found the new receiver only in its definition and the offline capture client. The application POST still supplies null evidence. Standalone esbuild browser bundles for reported, observer, session and placement receivers all included the report prefix because they share code. None imported the server authority module or Prisma. These checks cover isolated browser bundles. The deployed Next.js assets and sign-in remain unverified.

### 3.4b2d4d — Recover one original in both owner views

The [combined offline journey](../2026-12-20-dearbuild/reported-selection-journey.md) at `8c513fe4` passed all 38 checks with zero skips. The first browser lost the Save reply. A deliberate retry recovered the original receipt. The owner then opened a fresh browser session without the original Review credentials. **Saved comments** showed the original selection, goal, text and label. Choosing a feature and **Idea** left the comment unfiled until the owner chose **Confirm filing**.

**Product → Filed comments** then showed the same original. The database held one unchanged note and one filing. No sharing, approval, routing or work followed. Older originals stayed unlabelled. The test used simulated sign-in, forwarding and release evidence. Live saves remain off.

## 3.5f8 — Try a separate owner decision locally

The [offline decision trial](../2026-12-20-dearbuild/local-decision-trial.md) starts after filing. The owner writes new project text. Sharing a proposal leaves the answer unchanged. Separate acceptance makes the Estio rule and both citations available in lookup. Switching to lookup closes writing for the rest of the session. A new run starts with a fresh sample.

This trial uses a simulated owner and a private PostgreSQL database. The sample never starts work. The original [read-only trial](../2026-12-20-dearbuild/local-owner-trial.md) remains available separately.

The combined run at `9f0be8a18` passed `--check-decision` with the [selection storage migration](../2026-12-20-dearbuild/reported-selection-storage.md). This run checked the sample owner journey, focused strict TypeScript and 11 related tests with zero skips. The launcher removed the temporary files. The trial starts from an existing comment. It does not test a new Save. The visible window and the full 20-minute timer remain unverified.
