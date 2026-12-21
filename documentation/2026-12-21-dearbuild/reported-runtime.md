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
| Capture | History, DEARBUILD_OWNER_REPORTED_ENABLED, DEARBUILD_REVIEW_ENABLED and DEARBUILD_REPORTED_SELECTION_ENABLED |
| File and correct | History, DEARBUILD_OWNER_FILING_ENABLED and an independent 32-byte DEARBUILD_ASSOCIATION_REVIEW_KEY encoded as lowercase hex |
| Share and decide | Filing, DEARBUILD_OWNER_GUIDANCE_ENABLED, DEARBUILD_GUIDANCE_ENABLED and the [three restricted database logins, keys and admission](guidance-runtime.md) |
| Preview routing | History and DEARBUILD_OWNER_ROUTING_READ_ENABLED. No send permission. |

Filing remains independent of new capture. Switching off a required permission blocks subsequent submissions, including a confirmation after a preview. The pilot actor has no ordinary Build write grant. An authorized share can append one pair in the current transaction. A second operation needs a new check.

## Trusted ingress

The [listener](../../lib/build/reported-ingress.ts) requires the exact original path, current web process, slot, build fingerprint, release and gate generation. The [adapter](../../scripts/build/review-wire.ts) accepts a direct TLS connection for estio.co on port 443 with HTTP/1.1. It rejects forwarded requests. Never sign a reconstructed target from a proxy.

Use a separate private Ed25519 signing key at the trusted first hop. Only the public key belongs in DEARBUILD_REVIEW_INGRESS_PUBLIC_KEY, encoded as base64url DER SPKI. Use a separate random 32-byte DEARBUILD_REPORTED_LAUNCH_KEY in lowercase hex. The operator must independently establish the destination and current admission generation. No production key or role was created.

The existing Cloudflare and Caddy route needs a trusted source for the original request before normalization. The direct adapter cannot supply that source behind Cloudflare. Plain forwarding headers cannot grant admission. The application requires an explicit public port for the original GET and both POST targets. The origin must receive a consistent forwarded address. Next supplies its own address when this field is missing. The fixture verifies rejection of that mismatch.

The application consumes a signed envelope before Next processing. Its replay cache covers one process for 15 seconds. The reservation, document exchange and Note event use independent database controls. The cache cannot prove global single use across restarts or processes. Keep admission closed during a switch or rollback. Drain requests before replacing web processes or keys. Retain the journal, correction history, receipts and historical verification keys.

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

## Find a comment from a feature

With owner history enabled, open Product, select Estio, then select a confirmed Studio feature. **Filed comments** uses the same paged reference reader as the full workspace. It checks the current page before opening an original. Without delivery access, it checks that page again after reading the note. With delivery access it verifies the current assignment against the status record. Both paths respect the latest filing revision observed in the workspace.

The combined history, Product, lookup and owner journey run passed 87 checks without skips. The phone journey verified the original text, no delivery details, no Substo entry, and denial after withdrawal of the history switch. It used simulated authentication and disposable PostgreSQL. Strict TypeScript passed for seven changed files and imports.

## Keep filing separate from routing writes

The shared filing helper originally admitted a private inbox recovery when the pilot filing switch was on. No browser route exposed recovery. The regression test reproduced the unwanted inbox insert on disposable PostgreSQL. Inbox writes, recovery, conditional staging and reconciliation now require the normal operator writer. Pilot history, filing and routing reads cannot grant that authority. All 122 routing and association checks passed with zero skips.
