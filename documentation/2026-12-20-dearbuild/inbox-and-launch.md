# Library filing and delivery checks

**20 December 2026 · Local integration**. The [routing inbox](routing-inbox.md) entered the test candidate at `505e9ea5` from `6f05ba95`. The [launch experiment](review-delivery-path.md) followed at `b4bc9c48` from `8abba387`. Both changes remain unpublished. Neither starts a worker or enables Review.

## What happens after a correction

A temporary extension to the [filing API test](../../lib/build/review-note-association-api.db.test.ts) used the real middleware, private handler, routing reader and inbox service. The test supplied synthetic authority, history proof, policy and destination evidence. It simulated a receipt without sending a message.

| Owner action | Current filing | Delivery evidence |
| --- | --- | --- |
| Save an idea for Import video | Revision 1 | Recovery created one inbox entry. The idea could not start an attempt. |
| Change it to a request for Search saved sources | Revision 2 | One attempt remained uncertain. A competing attempt failed. |
| Remove the feature and retry the original filing command | Revision 3, unfiled | The pending attempt still referred to revision 2. Neither feature could start a new attempt. |
| Receive a late confirmation for the search discussion | Revision 3, unfiled | The confirmation matched revision 2. The database held one inbox entry, one attempt and one receipt. |

All seven checks in this temporary fixture passed. The owner screen should show the latest choice separately from earlier delivery. A save receipt confirms the note. A delivery receipt concerns one attempt. Neither grants permission to implement the request.

## Database verification

All **164 combined tests passed with zero skips**. Focused strict TypeScript and Git whitespace checks passed. For the [inbox rehearsal](routing-inbox.md#local-rehearsal), include the [older clients](../2026-12-19-dearbuild/review-note-association-storage.md#local-rehearsal) and the pre-inbox schema at `070dc1f5`. Add the owner filing API, feature comparison API, owner history API and Product middleware suites.

All six Prisma clients validated and generated inside a temporary source archive. Each schema retained its earlier warning about `SetNull` on a required field. The empty, populated, repeated and restored migration checks passed on disposable PostgreSQL 17.10. The pre-inbox client read the original and appended an owner correction. The temporary source copies and databases were removed.

## Library launch

The first combined run of the [offline Next.js and Chrome experiment](review-delivery-path.md#offline-evidence) failed. One popup received no render ID. The concurrent launch and later privacy subtests failed, as did their parent. The failure output did not identify which privacy assertion failed. The experiment requires a minimum number of credentials from earlier launches. An incomplete launch can invalidate that check.

A separate diagnostic copy recorded only presence flags and counts. All four pointer launches carried the activation header in that run. No window retained a name or exposed script-readable cookies or storage. The scan found none of the 20 test values on the checked surfaces. The diagnostic copy collected these measurements in place of two assertions. It cannot certify a failed run.

The unchanged [original suite](../../tests/dearbuild-ingress/delivery/delivery.test.ts) passed all six checks on repeat. Focused strict TypeScript passed. Pointer admission remains intermittent. The keyboard probe also found that Chrome omitted the activation header for Enter and Space. Keep the existing gates closed.

### Next acceptance

1. Test an authenticated, single-use launch reservation with keyboard and pointer input. Reject mismatched tabs, replay, changed authority, cancellation and navigation. Verify ordinary Library visits load no Review code.
2. Keep the first-party browser responsible for reporting the selection in the prototype. Require independent server checks of identity, the original render, current publication and session. The server cannot verify continuous visibility after submission. Keep this distinction explicit before any live rollout.
3. Show the owner which filing revision a receipt concerns. Check the latest revision again before any action. Rehearse simultaneous consumers, worker loss, late confirmation and restart with a simulated harness. Require independent proof before any live delivery.

Both clean task checkouts remain registered and retained for integration. Neither had application build output. The launch test used disposable Next.js pages, loopback TLS and Chrome. No live credentials, shared database, full Estio build, worker activation, release merge, push or deployment occurred.
