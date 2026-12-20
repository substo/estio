# DearBuild 3.2k2a · Serving evidence for reserved Library Review

The [two-slot runtime test](serving-review-runtime.md) now covers the original Node request and Next.js listener URL. The live route remains disconnected.

**Disconnected server candidate. Keep Review disabled.** Branch `t3/dearbuild-serving-review-evidence` starts at `5b35e3b842e702af36ee8a8a2268d073d9b3d737`. The [application route](../../app/api/build/review/route.ts) still supplies null evidence. Only the [offline test](../../lib/build/serving-review-evidence.db.test.ts) calls the [adapter](../../lib/build/serving-review-evidence.ts).

## Contract

Create one `servingReviewEvidence(request, readIngress, readResponder)` for the original request. Both synchronous readers must use independently verified, current server context. Neither receives the expected request, scope, gate result or data from its peer. Return null if either source is unavailable. Never populate these records from browser claims.

- Use `read` with the dedicated launch key for Begin, Cancel, the initial Library form, Collect and reserved Exchange. Use `readAdmission` with a separate [independent capture reader](reserved-note-http.md) for Note. Issue, Check and End retain their existing ticket checks. Check cannot authorize a save.
- Each call passes the service transaction directly to [readReviewPublication](../../lib/build/review-publication-admission.ts). The shared row lock lasts through commit. Calls outside a transaction only sample the gate. After any lock wait, [readLocalReleaseEvidence](../2026-12-19-dearbuild/release-evidence.md) verifies the web process, slot, files, marker, drain status and committed manifest.
- After those reads, compare both observations with the same request object and open generation. Match the routed port and all five publication fields against the gate and local observation. Preserve slot, revision, fingerprint, build ID and the original UTC timestamp, including microseconds. Require the exact action, target, frozen service scope and saved-source view. Only the initial Library document can supply the reserved form.
- Pass only the required fields to the existing [launch and Note checks](../../lib/build/review-launch-evidence.ts). They compare repeated samples and enforce the original opening and independent capture. A fresh generation cannot revive an earlier reservation or session. Keep all evidence, request data, credentials and errors private. Never retry under another protocol.

## Before application use

1. Establish trusted ingress before any edge or framework normalization. Bind the exact HTTPS Estio origin, raw POST target, action and original Library form bytes to one request. Reject duplicates, rewrites, ambiguous forwarding, cache replays and altered inputs. Verify the active uncached route and destination port for that request. The adapter also rejects a different handler URL or action. Verify the canonical URL survives the real framework path.
2. Establish independent response evidence for each operation. Bind the actual loaded process and immutable startup artifact to the serving slot and publication. Verify the authorized reviewer, Location and Library target. For render, verify the initial saved-source document, HTML and client assets. A filesystem marker cannot establish what code responded or reached the tab.
3. Preserve the request association across waits. Supply both sources with the verified opening generation. Never relabel an in-flight request after a switch. Integrate the [gate protocol](publication-admission.md) with every switch, drain, rollback and restore under the release lease. Verify private file access and database privileges. Keep the gate closed on uncertainty.
4. Verify real sign-in and independent tab, view, session and prepared draft evidence. The adapter cannot verify continued visibility or the bytes seen by the reviewer. Keep capture separate from the submitted Note. Rehearse the full application and proxy path on both slots before activation.

## Offline verification

Use the [private staged archive](../2026-12-19-dearbuild/combined-checks.md) and [five guarded Prisma clients](guidance-consent-storage.md#local-checks). Follow the [admission checks](publication-admission.md#local-checks). Include `lib/build/serving-review-evidence.db.test.ts` in the focused strict compiler and serial test list.

The [fixture](../../lib/build/serving-review-evidence.test.fixture.ts) redirects the fixed deployment root and process identity inside the release reader's test VM. It writes temporary manifests, slot links and artifact files. PostgreSQL uses private Unix sockets. The fixture simulates Clerk, framework context, operator observations, ingress, the responding artifact and capture. It does not exercise a live service, proxy, browser, deployment or full application build.

### Results

Staged code tree `5904f23b848c6ef53f85af3d09a2064e3607fec2` passed **189 tests with zero skips**, focused strict TypeScript and Git whitespace checks. Only this record followed. Node 26.6.0 used PostgreSQL 17.10. The Build migration rehearsal passed on empty, populated, repeated and restored fixtures. All five private Prisma 6.19.2 schemas retained the existing required-field `SetNull` warning.

- Both slots completed Begin, render, Collect, Issue, reserved Exchange and Save. An exact retry returned the same receipt. Denials returned no private details. Crossed requests, wrong routes, changed actions, invalid forms, mismatched renders, stale processes, altered files and a one-microsecond publication difference failed.
- Reopening the gate during the reservation wait rolled back Begin. A drain, changed route or changed responding artifact during the admission lock wait prevented storage. An operator close timed out while a deferred trigger held the save at commit. The save completed, then closure succeeded.
- A closed gate refused new work and retries. Switching slots at the same revision and returning to the exact original publication rejected earlier sessions and pending Exchange. Reopening identical files again required fresh admission. A new launch saved successfully.

## Combined verification

Local candidate `19efa27d` includes the server adapter from `5d18ad7e`. All 409 tests passed with zero skips. Add `lib/build/serving-review-evidence.db.test.ts` to the [400 owner and release checks](guidance-owner-review.md#combined-verification). The repeat used focused strict TypeScript, private PostgreSQL 17.10 and five isolated Prisma clients. Migration, restore and whitespace checks passed. Prisma retained the existing `SetNull` warning.

The service rejected prior sessions on a slot change, a rollback to identical files and a new opening of the same publication. A fresh session saved successfully. The operator could close the gate after the deferred save committed. Request and response observations came from test code. This repeat did not exercise a real Next.js listener. Verify how Next.js represents the listener URL under Caddy before using the adapter in the application.
