# Private owner entry for Library guidance · 3.5f4d

Local candidate on `t3/dearbuild-owner-flow` from `30670b9d25f4057b3b72e591c225472f0487963c`. **Both app routes stay disabled.** Only disposable tests supply the trusted dependencies. No switch, grant, secret, proxy rule, browser view or deployment comes with this change.

## Private HTTP contract

The [handler](../../lib/build/review-guidance-http.ts) binds each exact POST to one service before reading the body. The two paths let the server select the database login without reading an action or trusting a caller header. The existing filing and Product memory routes keep their own contracts.

| Exact path on `https://estio.co` | Action | Successful result |
| --- | --- | --- |
| [`/api/build/review-guidance`](../../app/api/build/review-guidance/route.ts) | `pending` | Current filing and a page of pending proposals for the selected original |
| Same | `preview` | Exact project copy, citation, selected outcome, reason and a new review event ID |
| Same | `confirm` or `recover` | Only `status: "saved"`, `reviewEventId` and original `recordedAt` |
| [`/api/build/review-guidance-share`](../../app/api/build/review-guidance-share/route.ts) | `review` | Submission preview with `reviewed` and opaque `reviewRef` |
| Same | `confirm` or `recover` | Only `status: "saved"`, `consentId` and original `recordedAt` |

Require the exact Host, Origin, same-origin Fetch Metadata, forwarded host, HTTPS and forwarded port 443. Reject query strings, other methods, aliases and overrides. [Middleware](../../middleware.ts) requires Clerk continuation or a rewrite to the identical URL. The [Node observer](../../lib/auth/association-ingress.ts) binds a loopback listener request to its raw path and port. It rejects duplicate or unknown raw fields. A different operation cannot reuse that observation. Without observer context, only the exact public URL can pass. See [listener limits](association-next-route.md). The observer cannot prove what a proxy removed. Verify both web slots, trusted forwarding, real sign-in and the original TLS request before activation.

The [owner gate](../../lib/build/review-note-history.ts) checks the active Estio platform administrator, Clerk user and session, pilot OWNER membership and authority versions before reading. Require `DEARBUILD_OWNER_MEMORY_ENABLED=1`, `DEARBUILD_REVIEW_ENVIRONMENT=production` and no impersonation. The two app exports then return private 404 for an authorized owner without reading any body. They have no way to enable guidance through an environment variable or request. With trusted dependencies, each service checks release admission before parsing. It verifies original authorship before any filing, proposal or receipt lookup. An unknown event and another owner's event both return HTTP 200 with JSON `null`.

Use strict UTF-8 `application/json` within 65,536 bytes. Duplicate and unknown fields fail. Use the [browser contract](../../lib/build/review-guidance-api.ts) for requests and operation-specific responses. Preserve exact Unicode and whitespace. Render prose as untrusted text. Each text or reason must be nonblank and fit 4,000 UTF-16 units. Keep the entire private exchange in memory. Exclude it from URLs, storage, captures, logs, traces, prompts, search, shared snapshots and analytics.

## Handoff for Saved comments · 3.5f5

Use the existing session abort signal with `mode: "same-origin"`, `redirect: "error"` and `cache: "no-store"`. Discard delayed results on refresh, selection change, close or session change. Always honor a late access denial. Keep authorized drafts separate from confirmed copy. The examples below show separate user actions. Do not run them as a sequence.

1. Open an original with the existing `read-review-note` action. Keep its private comment and goal separate. Use its event ID directly. Never ask the owner to copy an identifier.

   ```ts
   const lookup = reviewRequest.parse({ action: "pending", eventId: note.eventId })
   const page = pendingFor(note.eventId, highestFilingRevision).parse(json)
   ```

   On `null`, clear the selection. A null `current` means no filing. A null `current.target` records removal at that revision. Show disposition and target separately from the submissions. Only a non-null `current.shareFeature` offers a new submission. Show its exact name, purpose, app and revision. Show each proposal's original feature, filing revision, submission time, feedback, decision, both reasons and citation. Only `eligible` proposals support a fresh review. A correction, removal or stale comparison can leave pending proposals visible but unavailable.

   The service scans five submissions per page, newest first by consent time and then draft event ID. It verifies the original, journal, linked uses and receipt before omitting a completed decision. An empty page can have older results. Pass the previous non-null `before` unchanged into the next request and `pendingFor(eventId, minimumRevision, before)`. Stop at null. The response echoes the requested cursor. Discard mixed filings, duplicate proposals and repeated cursors. Refresh from the start after any change. Pages are separate authorized reads.

2. Start four empty fields. Write new project feedback, a proposed decision and one reason for each. Never prefill from private Review data. Send only the preview on the owner's request.

   ```ts
   const input = sharePreviewFor(page, feedback, decision)
   const result = shareResultFor(input, page).parse(json)
   ```

   Show the exact `reviewed` copy, audience, feature and filing. Both messages and both reasons become project-visible. The proposed rule applies to Estio only. Keep the opaque reference with this preview. Require a separate explicit **Share with project** action.

   ```ts
   const submission = shareConfirmation.parse({
     action: "confirm", consent: "share-with-project", reviewed, reviewRef
   })
   const receipt = shareReceiptFor(submission).parse(json)
   ```

   A saved submission leaves the proposal pending. Refresh the lookup. Never start a review or accept a proposal on submission.

3. Select one eligible item from the page. Start with no outcome and an empty reason. Ask the owner to choose `accept` or `dismiss`. Either choice publishes the new reason to the project.

   ```ts
   const input = reviewPreviewFor(item, outcome, reason)
   const result = reviewResultFor(input, item).parse(json)
   ```

   Show the complete returned `reviewed` value, including both revisions, absent predecessor, feedback citation, outcome and new reason. Require a separate explicit confirmation of that outcome. Any edit requires a new preview.

   ```ts
   const command = reviewConfirmation.parse({
     action: "confirm", consent: "publish-review-reason", reviewed
   })
   const receipt = reviewReceiptFor(command).parse(json)
   ```

4. Offer **Check receipt** after an uncertain reply. Reauthorize first. Use the exact retained display for that operation. Send only the matching read below. Validate the response with the matching receipt parser. Never automatically resend a confirmation, mint a replacement ID or infer a decision from a missing proposal.

   ```ts
   shareRecovery.parse({ action: "recover", reviewed: submission.reviewed, reviewRef: submission.reviewRef })
   reviewRecovery.parse({ action: "recover", reviewed: command.reviewed })
   ```

   Recovery cannot append, issue or claim. An exact committed receipt survives filing correction, removal, a new authorized session and fresh admission. Retain the signing keys needed for verification. A failed claim or rollback requires fresh review and confirmation. If the browser loses the exact display, lookup can reopen pending proposals but cannot reconstruct a lost receipt request.

All handler replies use `Cache-Control: private, no-store`. Validate errors with `guidanceFailure(status)`. On 401 or 403, abort requests and clear all private state even without JSON. A denial can follow commit. Only the exact 404 `Guidance disabled` means this action is disabled. A 400 requests corrected input. A 409 requires refreshed comparison or indicates no matching receipt. Treat 503, transport loss, malformed data and unexpected replies as uncertain after submission. A receipt proves only the original operation.

## Authority, release and recovery

The [sharing service](../../lib/build/review-guidance.ts) uses `estio_guidance_share`. The [owner service](../../lib/build/review-guidance-owner.ts) uses `estio_guidance_review`. Both take the ledger and project locks before sampling the release on that same read-committed transaction. Both check admission, authority and release again through commit and before delivery. The handler uses [local release evidence](../../lib/build/release-evidence.ts) independently of the gate. The revision, build ID, fingerprint, slot and exact publication time must match. A release opening changes the generation even for identical files. Changes invisible to all session samples remain a limitation.

The [additive migration](../../prisma/migrations/20261220080000_dearbuild_guidance_share/migration.sql) adds only `guidance_evidence.sample_share()`. It strips default execution grants. It uses the existing gate row and authorization function under the common non-login owner. It takes `FOR SHARE` through commit and refuses operator schema access or decision authority for the sharing login. It leaves [approval admission](guidance-admission.md) and its grants unchanged. The separate proof login retains one-use claims independently of decision rollback. No application code depends on fixture functions, sample keys or test lock columns. Keep actual credentials, owner lock adapters, receipt access, key management and policies under separate review.

Follow [private evidence recovery](guidance-evidence.md) and [approval restore restrictions](guidance-review-storage.md). Drain writers. Restore matching public and private histories in isolation. Rebuild a closed admission gate. Never restore an open generation. A public and studio restore omits both private schemas. Restoring evidence without ACLs can reopen function execution to PUBLIC. Remove that access and audit all effective privileges before any opening. Reconcile all historical decisions independently. No receipt, filing or proposal grants work, spending, dispatch or release authority.

## Local verification

Follow the [private archive procedure](../2026-12-19-dearbuild/combined-checks.md) and [five-client checklist](guidance-consent-storage.md#local-checks). Check `python3 scripts/local-heavy-work.py status` first. Run the isolated script under `python3 scripts/local-heavy-work.py run typecheck zsh -f <script>`. Archive the staged tree. Use an empty home, dummy URLs, blocked fetch and exit cleanup. Copy both Prisma packages privately. Check every schema, sole generator, package and resolved output before each validation and generation.

Run `node scripts/test-dearbuild-project-migration.cjs --prepared-clients`. Use the suites below for strict TypeScript with no emit or incremental output. Include `middleware.ts`, `lib/ops/process-diagnostics.ts`, `lib/build/review-guidance*.ts` and both new app routes in the compiler inputs. Run serially in the same private archive.

```zsh
suites=(
  lib/build/review-guidance*.test.ts
  lib/auth/{dearbuild-product-routing,host-routing-policy}.test.ts
  lib/build/{review-note-association-api,review-note-association-api.db,agent-briefing.db}.test.ts
  lib/build/{review-note-association.db,review-note-history.db,review-note-storage.db,review-note-association-storage.db}.test.ts
  lib/build/{routing-inbox.db,routing-owner-status.db,product-memory-api.db,product-memory-store.db,product-memory.db,product-memory,product-identity-store.db,subject-briefing.db,operator-recheck.db}.test.ts
  lib/build/{review-publication-admission.db,review-reserved-note.db,review-launch.db,review-launch-http.db,review-document-binding.db}.test.ts
  lib/build/{review-grant.db,review-authority.db,review-host-gate.db,review-note-transaction.db,release-evidence}.test.ts
  lib/build/{briefing-assignment-flow.db,feature-comments.db,review-history-api.db,review-note,review-note-features.db,review-note-features-api.db}.test.ts
)
node --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-timeout=150000 --test-reporter=tap "$suites[@]"
```

The [HTTP test](../../lib/build/review-guidance-http.db.test.ts) uses simulated Clerk, Next request state, synthetic keys and disposable PostgreSQL. It runs the middleware, disabled routes, configured handler, both services and the existing release reader against private files. It exercises the proposed browser actions through the browser-safe schemas. The [cold process fixture](../../lib/build/review-guidance-process.test.fixture.ts) simulates the release observation and starts a fresh Node process for each review request. No live sign-in, proxy, browser view, shared database, agent, provider, worker, full build or deployment entered these checks.

### Results

Staged code tree `9eb6a5a8888fb564e7df6f68fa0fa9a3484cb4a3` passed **447 tests with zero failures and zero skips**, strict focused TypeScript, browser bundling and Git whitespace checks. Only this handoff changed afterward.

- PostgreSQL 17.10 ran on private Unix sockets. Empty, populated, repeated, forced failure, full restore, filtered restore and Prisma Build schema checks passed. All five private Prisma 6.19.2 schemas retained the existing unrelated `SetNull` warning.
- The sharing transaction blocked the operator on the same backend through deferred commit. Closure withheld the reply. A read-only check recovered the exact submission. A close before sharing blocked the write. A new opening invalidated the preview. Approval used its own restricted reader.
- Both disabled routes left the body unread. The tests rejected invalid origin, listener substitution, stale build files, extra privileges, invalid bytes, wrong author, logout and revoked access. Multiple pages reopened exact proposals. A changed alternative, correction or removal prevented new review.
- A cold process reopened pending proposals. A rollback left the proof consumed. Rotation blocked a pending confirmation and preserved committed receipts. Both outcomes survived restart. Recovery left event, consent, receipt, issuance and claim counts unchanged.
- The Estio briefing included the accepted rule, review reason and both citations. It excluded private details and the dismissed proposal. Substo received neither rule.

## Combined verification

Local candidate `49a36054` includes the handler from `89c97eae`, the [capture experiment](capture-boundary.md) and the [operator rehearsal](publication-rehearsal.md). All 180 tests in the integration selection passed with zero skips. They covered guidance, owner routing, filing, feature comments, comment history, briefing, the two capture experiments and the capture and reopen browser journey. These tests overlap the original selection. They do not connect the owner interface to the new routes.

Focused strict TypeScript and the five-client migration rehearsal passed. Older clients retained their previous access. The existing Prisma `SetNull` warning remains. The [separate release rehearsal](publication-rehearsal.md#combined-verification-with-proposal-sharing) required a fixture correction at `a9238bd2`. No application behavior changed in that correction.
